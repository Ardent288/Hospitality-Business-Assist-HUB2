import {
  collection,
  deleteDoc,
  doc,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../firebase';
import { BRIDPORT_PARK_CENTER } from '../data/bridportParkGeoref';
import type { LatLngPoint } from './parkPlanningService';

export type ParkMapLayerKind = 'vector' | 'image';
export type ParkMapLayerSourceFormat =
  | 'kml'
  | 'kmz'
  | 'geojson'
  | 'gpx'
  | 'png'
  | 'jpeg'
  | 'webp'
  | 'gif'
  | 'svg';

export interface ParkMapLayerBounds {
  north: number;
  south: number;
  east: number;
  west: number;
}

export interface ParkMapLayerImagePlacement {
  centerLat: number;
  centerLng: number;
  widthMeters: number;
  heightMeters: number;
  rotationDeg: number;
  lockAspect: boolean;
  naturalWidth: number;
  naturalHeight: number;
}

export interface ParkMapLayerVectorItem {
  id: string;
  kind: 'point' | 'line' | 'polygon';
  name: string;
  description: string;
  color: string;
  strokeWidth: number;
  fillOpacity: number;
  points: LatLngPoint[];
}

export interface ParkMapLayer {
  id: string;
  propertyId: string;
  name: string;
  layerKind: ParkMapLayerKind;
  sourceFormat: ParkMapLayerSourceFormat;
  fileName: string;
  visible: boolean;
  opacity: number;
  color: string;
  notes: string;
  bounds: ParkMapLayerBounds;
  imageDataUrl: string;
  imagePlacement: ParkMapLayerImagePlacement;
  vectorItems: ParkMapLayerVectorItem[];
  featureCount: number;
  createdByUid: string;
  createdByName: string;
  updatedByUid: string;
  updatedByName: string;
  createdAt: string;
  updatedAt: string;
}

export interface ParkMapLayerActor {
  uid: string;
  name: string;
}

export interface CreateParkMapLayerInput {
  propertyId: string;
  name: string;
  layerKind: ParkMapLayerKind;
  sourceFormat: ParkMapLayerSourceFormat;
  fileName: string;
  visible?: boolean;
  opacity?: number;
  color?: string;
  notes?: string;
  bounds: ParkMapLayerBounds;
  imageDataUrl?: string;
  imagePlacement?: ParkMapLayerImagePlacement;
  vectorItems?: ParkMapLayerVectorItem[];
  featureCount?: number;
}

export interface UpdateParkMapLayerPatch {
  name?: string;
  visible?: boolean;
  opacity?: number;
  color?: string;
  notes?: string;
  bounds?: ParkMapLayerBounds;
  imagePlacement?: ParkMapLayerImagePlacement;
  vectorItems?: ParkMapLayerVectorItem[];
  featureCount?: number;
}

const LAYERS_COLLECTION = 'parkMapLayers';
export const MAX_LAYER_VECTOR_ITEMS = 150;
export const MAX_LAYER_POINTS_PER_ITEM = 120;
export const MAX_LAYER_IMAGE_DATA_URL_CHARS = 540000;

const VALID_FORMATS: ParkMapLayerSourceFormat[] = [
  'kml',
  'kmz',
  'geojson',
  'gpx',
  'png',
  'jpeg',
  'webp',
  'gif',
  'svg',
];

function cacheKey(propertyId: string): string {
  return `hba_park_map_layers_v1_${propertyId}`;
}

function timestampToIso(val: unknown): string {
  if (val instanceof Timestamp) return val.toDate().toISOString();
  if (typeof val === 'string' && val.trim()) return val;
  if (
    val &&
    typeof val === 'object' &&
    'toDate' in val &&
    typeof (val as { toDate: () => Date }).toDate === 'function'
  ) {
    try {
      return (val as { toDate: () => Date }).toDate().toISOString();
    } catch {
      return new Date().toISOString();
    }
  }
  return new Date().toISOString();
}

function clampStr(val: unknown, max: number, fallback = ''): string {
  const s = typeof val === 'string' ? val.trim() : '';
  return (s || fallback).slice(0, max);
}

function clampNum(val: unknown, min: number, max: number, fallback: number): number {
  const n = typeof val === 'number' && Number.isFinite(val) ? val : fallback;
  return Math.max(min, Math.min(max, n));
}

function normalizeHexColor(raw: unknown, fallback = '#2563EB'): string {
  const candidate = typeof raw === 'string' ? raw.trim() : '';
  if (/^#[0-9a-fA-F]{3,8}$/.test(candidate) && candidate.length >= 4 && candidate.length <= 16) {
    return candidate;
  }
  return fallback;
}

function normalizeImageDataUrl(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (
    trimmed.length <= MAX_LAYER_IMAGE_DATA_URL_CHARS &&
    /^data:image\/(png|webp|jpeg|gif);base64,[A-Za-z0-9+/=]+$/.test(trimmed)
  ) {
    return trimmed;
  }
  return '';
}

export function computeImagePlacementBounds(
  placement: ParkMapLayerImagePlacement
): ParkMapLayerBounds {
  const halfW = Math.max(1, placement.widthMeters) / 2;
  const halfH = Math.max(1, placement.heightMeters) / 2;
  const rad = (placement.rotationDeg * Math.PI) / 180;
  const cosA = Math.abs(Math.cos(rad));
  const sinA = Math.abs(Math.sin(rad));
  const rotHalfW = halfW * cosA + halfH * sinA;
  const rotHalfH = halfW * sinA + halfH * cosA;

  const metersPerDegLat = 111132;
  const metersPerDegLng = Math.max(
    1000,
    111320 * Math.cos((placement.centerLat * Math.PI) / 180)
  );
  const dLat = rotHalfH / metersPerDegLat;
  const dLng = rotHalfW / metersPerDegLng;

  return {
    north: Number(Math.max(-90, Math.min(90, placement.centerLat + dLat)).toFixed(6)),
    south: Number(Math.max(-90, Math.min(90, placement.centerLat - dLat)).toFixed(6)),
    east: Number(Math.max(-180, Math.min(180, placement.centerLng + dLng)).toFixed(6)),
    west: Number(Math.max(-180, Math.min(180, placement.centerLng - dLng)).toFixed(6)),
  };
}

export function computeVectorItemsBounds(
  items: ParkMapLayerVectorItem[],
  fallback?: ParkMapLayerBounds
): ParkMapLayerBounds {
  let north = -90;
  let south = 90;
  let east = -180;
  let west = 180;
  let found = false;

  for (const item of items) {
    for (const pt of item.points) {
      if (!Number.isFinite(pt.lat) || !Number.isFinite(pt.lng)) continue;
      found = true;
      if (pt.lat > north) north = pt.lat;
      if (pt.lat < south) south = pt.lat;
      if (pt.lng > east) east = pt.lng;
      if (pt.lng < west) west = pt.lng;
    }
  }

  if (!found) {
    return (
      fallback ?? {
        north: Number((BRIDPORT_PARK_CENTER.lat + 0.0025).toFixed(6)),
        south: Number((BRIDPORT_PARK_CENTER.lat - 0.0025).toFixed(6)),
        east: Number((BRIDPORT_PARK_CENTER.lng + 0.0025).toFixed(6)),
        west: Number((BRIDPORT_PARK_CENTER.lng - 0.0025).toFixed(6)),
      }
    );
  }

  if (north === south) {
    north = Math.min(90, north + 0.0008);
    south = Math.max(-90, south - 0.0008);
  }
  if (east === west) {
    east = Math.min(180, east + 0.0008);
    west = Math.max(-180, west - 0.0008);
  }

  return {
    north: Number(north.toFixed(6)),
    south: Number(south.toFixed(6)),
    east: Number(east.toFixed(6)),
    west: Number(west.toFixed(6)),
  };
}

function escapeKmlXml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function cssHexToKmlColor(hex: string, alpha = 1): string {
  const clean = hex.trim().replace(/^#/, '');
  const full =
    clean.length === 3
      ? `${clean[0]}${clean[0]}${clean[1]}${clean[1]}${clean[2]}${clean[2]}`
      : clean.length >= 6
      ? clean.slice(0, 6)
      : '2563EB';
  const rr = full.slice(0, 2);
  const gg = full.slice(2, 4);
  const bb = full.slice(4, 6);
  const aa = Math.max(0, Math.min(255, Math.round(alpha * 255)))
    .toString(16)
    .padStart(2, '0');
  return `${aa}${bb}${gg}${rr}`.toLowerCase();
}

/**
 * Serializes a ParkMapLayer (including any added/edited features) into a standard KML 2.2 document.
 */
export function exportLayerToKmlString(layer: ParkMapLayer): string {
  const placemarks = layer.vectorItems
    .map((item) => {
      const col = item.color || layer.color || '#2563EB';
      const lineKmlColor = cssHexToKmlColor(col, 1);
      const fillKmlColor = cssHexToKmlColor(col, item.fillOpacity || 0.25);
      const strokeW = Math.max(1, item.strokeWidth || 2.5);

      let geometryXml = '';
      if (item.kind === 'point' && item.points.length > 0) {
        const pt = item.points[0];
        geometryXml = `<Point><coordinates>${pt.lng},${pt.lat},0</coordinates></Point>`;
      } else if (item.kind === 'line' && item.points.length >= 2) {
        const coords = item.points.map((p) => `${p.lng},${p.lat},0`).join(' ');
        geometryXml = `<LineString><tessellate>1</tessellate><coordinates>${coords}</coordinates></LineString>`;
      } else if (item.kind === 'polygon' && item.points.length >= 3) {
        const closed = [...item.points, item.points[0]];
        const coords = closed.map((p) => `${p.lng},${p.lat},0`).join(' ');
        geometryXml = `<Polygon><tessellate>1</tessellate><outerBoundaryIs><LinearRing><coordinates>${coords}</coordinates></LinearRing></outerBoundaryIs></Polygon>`;
      }
      if (!geometryXml) return '';

      return [
        '    <Placemark>',
        `      <name>${escapeKmlXml(item.name)}</name>`,
        item.description
          ? `      <description>${escapeKmlXml(item.description)}</description>`
          : '',
        '      <Style>',
        `        <IconStyle><color>${lineKmlColor}</color></IconStyle>`,
        `        <LineStyle><color>${lineKmlColor}</color><width>${strokeW}</width></LineStyle>`,
        `        <PolyStyle><color>${fillKmlColor}</color><fill>${
          item.fillOpacity > 0 ? 1 : 0
        }</fill><outline>1</outline></PolyStyle>`,
        '      </Style>',
        `      ${geometryXml}`,
        '    </Placemark>',
      ]
        .filter(Boolean)
        .join('\n');
    })
    .filter(Boolean)
    .join('\n');

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<kml xmlns="http://www.opengis.net/kml/2.2">',
    '  <Document>',
    `    <name>${escapeKmlXml(layer.name)}</name>`,
    layer.notes ? `    <description>${escapeKmlXml(layer.notes)}</description>` : '',
    placemarks,
    '  </Document>',
    '</kml>',
  ]
    .filter(Boolean)
    .join('\n');
}

export function defaultImagePlacement(): ParkMapLayerImagePlacement {
  return {
    centerLat: Number(BRIDPORT_PARK_CENTER.lat.toFixed(6)),
    centerLng: Number(BRIDPORT_PARK_CENTER.lng.toFixed(6)),
    widthMeters: 0,
    heightMeters: 0,
    rotationDeg: 0,
    lockAspect: true,
    naturalWidth: 0,
    naturalHeight: 0,
  };
}

function sanitizeBounds(raw: unknown): ParkMapLayerBounds {
  const fallback: ParkMapLayerBounds = {
    north: Number((BRIDPORT_PARK_CENTER.lat + 0.004).toFixed(6)),
    south: Number((BRIDPORT_PARK_CENTER.lat - 0.004).toFixed(6)),
    east: Number((BRIDPORT_PARK_CENTER.lng + 0.004).toFixed(6)),
    west: Number((BRIDPORT_PARK_CENTER.lng - 0.004).toFixed(6)),
  };
  if (!raw || typeof raw !== 'object') return fallback;
  const obj = raw as Record<string, unknown>;
  const north = Number(clampNum(obj.north, -90, 90, fallback.north).toFixed(6));
  const south = Number(clampNum(obj.south, -90, 90, fallback.south).toFixed(6));
  const east = Number(clampNum(obj.east, -180, 180, fallback.east).toFixed(6));
  const west = Number(clampNum(obj.west, -180, 180, fallback.west).toFixed(6));
  return {
    north: Math.max(north, south),
    south: Math.min(north, south),
    east: Math.max(east, west),
    west: Math.min(east, west),
  };
}

function sanitizeImagePlacement(raw: unknown): ParkMapLayerImagePlacement {
  const def = defaultImagePlacement();
  if (!raw || typeof raw !== 'object') return def;
  const obj = raw as Record<string, unknown>;
  return {
    centerLat: Number(clampNum(obj.centerLat, -90, 90, def.centerLat).toFixed(6)),
    centerLng: Number(clampNum(obj.centerLng, -180, 180, def.centerLng).toFixed(6)),
    widthMeters: Number(clampNum(obj.widthMeters, 0, 50000, 0).toFixed(2)),
    heightMeters: Number(clampNum(obj.heightMeters, 0, 50000, 0).toFixed(2)),
    rotationDeg: Number(clampNum(obj.rotationDeg, -360, 360, 0).toFixed(2)),
    lockAspect: typeof obj.lockAspect === 'boolean' ? obj.lockAspect : true,
    naturalWidth: Math.round(clampNum(obj.naturalWidth, 0, 20000, 0)),
    naturalHeight: Math.round(clampNum(obj.naturalHeight, 0, 20000, 0)),
  };
}

function sanitizeVectorPoints(raw: unknown): LatLngPoint[] {
  if (!Array.isArray(raw)) return [];
  const valid: LatLngPoint[] = [];
  for (const pt of raw) {
    if (
      pt &&
      typeof pt === 'object' &&
      typeof (pt as { lat?: unknown }).lat === 'number' &&
      typeof (pt as { lng?: unknown }).lng === 'number' &&
      Number.isFinite((pt as { lat: number }).lat) &&
      Number.isFinite((pt as { lng: number }).lng)
    ) {
      valid.push({
        lat: Number(Math.max(-90, Math.min(90, (pt as { lat: number }).lat)).toFixed(6)),
        lng: Number(Math.max(-180, Math.min(180, (pt as { lng: number }).lng)).toFixed(6)),
      });
    }
  }
  if (valid.length <= MAX_LAYER_POINTS_PER_ITEM) return valid;
  // Uniformly resample while preserving start and end points
  const resampled: LatLngPoint[] = [];
  const step = (valid.length - 1) / (MAX_LAYER_POINTS_PER_ITEM - 1);
  for (let i = 0; i < MAX_LAYER_POINTS_PER_ITEM; i++) {
    resampled.push(valid[Math.round(i * step)]);
  }
  return resampled;
}

function sanitizeVectorItems(
  raw: unknown,
  fallbackColor: string
): ParkMapLayerVectorItem[] {
  if (!Array.isArray(raw)) return [];
  const out: ParkMapLayerVectorItem[] = [];
  for (let i = 0; i < Math.min(raw.length, MAX_LAYER_VECTOR_ITEMS); i++) {
    const item = raw[i];
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const kind: 'point' | 'line' | 'polygon' =
      obj.kind === 'polygon' || obj.kind === 'line' || obj.kind === 'point'
        ? obj.kind
        : 'point';
    const pts = sanitizeVectorPoints(obj.points);
    if (kind === 'point' && pts.length === 0) continue;
    if (kind === 'line' && pts.length < 2) continue;
    if (kind === 'polygon' && pts.length < 3) continue;

    out.push({
      id: clampStr(obj.id, 64, `v-${i + 1}`).replace(/[^a-zA-Z0-9_-]/g, '_'),
      kind,
      name: clampStr(obj.name, 160, `Feature ${i + 1}`),
      description: clampStr(obj.description, 1200, ''),
      color: normalizeHexColor(obj.color, fallbackColor),
      strokeWidth: Number(clampNum(obj.strokeWidth, 0.5, 20, 2.5).toFixed(1)),
      fillOpacity: Number(clampNum(obj.fillOpacity, 0, 1, kind === 'polygon' ? 0.25 : 0).toFixed(2)),
      points: pts,
    });
  }
  return fitVectorItemsToDocBudget(out);
}

/**
 * Ensures dense KML/GeoJSON layers with many polygons/lines stay well below
 * Firestore's 1 MiB document limit by progressively reducing vertices per feature.
 */
function fitVectorItemsToDocBudget(items: ParkMapLayerVectorItem[]): ParkMapLayerVectorItem[] {
  const MAX_JSON_BYTES = 520_000;
  if (items.length === 0) return items;
  if (JSON.stringify(items).length <= MAX_JSON_BYTES) return items;

  let current = items;
  for (const maxPts of [60, 32, 16, 8]) {
    current = current.map((item) => {
      if (item.points.length <= maxPts) return item;
      const resampled: LatLngPoint[] = [];
      const step = (item.points.length - 1) / (maxPts - 1);
      for (let i = 0; i < maxPts; i++) {
        resampled.push(item.points[Math.round(i * step)]);
      }
      return { ...item, points: resampled };
    });
    if (JSON.stringify(current).length <= MAX_JSON_BYTES) return current;
  }

  // Final safety cap if descriptions + items are still unusually large
  const trimmed: ParkMapLayerVectorItem[] = [];
  let runningBytes = 2;
  for (const item of current) {
    const compact: ParkMapLayerVectorItem = {
      ...item,
      description: item.description.slice(0, 300),
    };
    const size = JSON.stringify(compact).length + 2;
    if (runningBytes + size > MAX_JSON_BYTES) break;
    trimmed.push(compact);
    runningBytes += size;
  }
  return trimmed;
}

function mapDocToLayer(docId: string, data: Record<string, unknown>): ParkMapLayer {
  const layerKind: ParkMapLayerKind = data.layerKind === 'image' ? 'image' : 'vector';
  const rawFmt = typeof data.sourceFormat === 'string' ? data.sourceFormat : '';
  const sourceFormat: ParkMapLayerSourceFormat = VALID_FORMATS.includes(
    rawFmt as ParkMapLayerSourceFormat
  )
    ? (rawFmt as ParkMapLayerSourceFormat)
    : layerKind === 'image'
    ? 'png'
    : 'kml';
  const color = normalizeHexColor(data.color, layerKind === 'image' ? '#0F766E' : '#2563EB');

  return {
    id: typeof data.id === 'string' && data.id ? data.id : docId,
    propertyId: data.propertyId === 'DEMO-RMS' ? 'DEMO-RMS' : 'BSCP',
    name: clampStr(data.name, 140, 'Custom Map Layer'),
    layerKind,
    sourceFormat,
    fileName: clampStr(data.fileName, 180, 'layer'),
    visible: typeof data.visible === 'boolean' ? data.visible : true,
    opacity: Number(clampNum(data.opacity, 0, 1, layerKind === 'image' ? 0.72 : 0.92).toFixed(2)),
    color,
    notes: clampStr(data.notes, 2000, ''),
    bounds: sanitizeBounds(data.bounds),
    imageDataUrl: normalizeImageDataUrl(data.imageDataUrl),
    imagePlacement: sanitizeImagePlacement(data.imagePlacement),
    vectorItems: sanitizeVectorItems(data.vectorItems, color),
    featureCount: Math.round(clampNum(data.featureCount, 0, 5000, 0)),
    createdByUid: clampStr(data.createdByUid, 128, 'staff'),
    createdByName: clampStr(data.createdByName, 120, 'Park Staff'),
    updatedByUid: clampStr(data.updatedByUid, 128, 'staff'),
    updatedByName: clampStr(data.updatedByName, 120, 'Park Staff'),
    createdAt: timestampToIso(data.createdAt),
    updatedAt: timestampToIso(data.updatedAt),
  };
}

export function loadCachedMapLayers(propertyId: string): ParkMapLayer[] {
  try {
    const raw = window.localStorage.getItem(cacheKey(propertyId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as ParkMapLayer[]) : [];
  } catch {
    return [];
  }
}

function saveCachedMapLayers(propertyId: string, layers: ParkMapLayer[]): void {
  try {
    // Avoid blowing up localStorage quota if user has many large image layers
    const serialized = JSON.stringify(layers);
    if (serialized.length <= 2_500_000) {
      window.localStorage.setItem(cacheKey(propertyId), serialized);
    }
  } catch {
    // Best-effort local cache only
  }
}

function generateLayerId(sourceFormat: ParkMapLayerSourceFormat): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `layer_${sourceFormat}_${Date.now()}_${rand}`.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64);
}

export const parkMapLayerService = {
  subscribeLayers(
    propertyId: string,
    onChange: (layers: ParkMapLayer[]) => void,
    onError?: (err: unknown) => void
  ): () => void {
    const q = query(
      collection(db, LAYERS_COLLECTION),
      where('propertyId', '==', propertyId)
    );
    return onSnapshot(
      q,
      (snapshot) => {
        const layers = snapshot.docs
          .map((d) => mapDocToLayer(d.id, d.data() as Record<string, unknown>))
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
        saveCachedMapLayers(propertyId, layers);
        onChange(layers);
      },
      (error) => {
        try {
          handleFirestoreError(error, OperationType.LIST, LAYERS_COLLECTION);
        } catch (wrapped) {
          onError?.(wrapped);
        }
      }
    );
  },

  async createLayer(
    input: CreateParkMapLayerInput,
    actor: ParkMapLayerActor
  ): Promise<ParkMapLayer> {
    const id = generateLayerId(input.sourceFormat);
    const propertyId = input.propertyId === 'DEMO-RMS' ? 'DEMO-RMS' : 'BSCP';
    const color = normalizeHexColor(
      input.color,
      input.layerKind === 'image' ? '#0F766E' : '#2563EB'
    );
    const imagePlacement = sanitizeImagePlacement(input.imagePlacement);
    const bounds = sanitizeBounds(input.bounds);
    const imageDataUrl = normalizeImageDataUrl(input.imageDataUrl);
    const vectorItems = sanitizeVectorItems(input.vectorItems ?? [], color);
    const featureCount = Math.round(
      clampNum(
        input.featureCount ?? vectorItems.length,
        0,
        5000,
        vectorItems.length
      )
    );

    const effectiveUid = clampStr(auth.currentUser?.uid || actor.uid, 128, 'staff');
    const effectiveName = clampStr(
      actor.name || auth.currentUser?.displayName || 'Park Staff',
      120,
      'Park Staff'
    );

    const payload = {
      id,
      propertyId,
      name: clampStr(input.name, 140, 'Uploaded Layer'),
      layerKind: input.layerKind,
      sourceFormat: input.sourceFormat,
      fileName: clampStr(input.fileName, 180, 'layer'),
      visible: input.visible ?? true,
      opacity: Number(
        clampNum(
          input.opacity ?? (input.layerKind === 'image' ? 0.72 : 0.92),
          0,
          1,
          0.8
        ).toFixed(2)
      ),
      color,
      notes: clampStr(input.notes ?? '', 2000, ''),
      bounds,
      imageDataUrl,
      imagePlacement,
      vectorItems,
      featureCount,
      createdByUid: effectiveUid,
      createdByName: effectiveName,
      updatedByUid: effectiveUid,
      updatedByName: effectiveName,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    try {
      await setDoc(doc(db, LAYERS_COLLECTION, id), payload);
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, `${LAYERS_COLLECTION}/${id}`);
    }

    const nowIso = new Date().toISOString();
    return {
      ...payload,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
  },

  async updateLayer(
    layerId: string,
    patch: UpdateParkMapLayerPatch,
    actor: ParkMapLayerActor
  ): Promise<void> {
    const updateData: Record<string, unknown> = {
      updatedByUid: clampStr(auth.currentUser?.uid || actor.uid, 128, 'staff'),
      updatedByName: clampStr(
        actor.name || auth.currentUser?.displayName || 'Park Staff',
        120,
        'Park Staff'
      ),
      updatedAt: serverTimestamp(),
    };

    if (patch.name !== undefined) {
      updateData.name = clampStr(patch.name, 140, 'Uploaded Layer');
    }
    if (patch.visible !== undefined) {
      updateData.visible = Boolean(patch.visible);
    }
    if (patch.opacity !== undefined) {
      updateData.opacity = Number(clampNum(patch.opacity, 0, 1, 0.8).toFixed(2));
    }
    if (patch.color !== undefined) {
      updateData.color = normalizeHexColor(patch.color, '#2563EB');
    }
    if (patch.notes !== undefined) {
      updateData.notes = clampStr(patch.notes, 2000, '');
    }
    if (patch.imagePlacement !== undefined) {
      const cleanPlacement = sanitizeImagePlacement(patch.imagePlacement);
      updateData.imagePlacement = cleanPlacement;
      if (patch.bounds === undefined && cleanPlacement.widthMeters > 0) {
        updateData.bounds = computeImagePlacementBounds(cleanPlacement);
      }
    }
    if (patch.vectorItems !== undefined) {
      const cleanItems = sanitizeVectorItems(
        patch.vectorItems,
        normalizeHexColor(patch.color, '#2563EB')
      );
      updateData.vectorItems = cleanItems;
      updateData.featureCount = Math.round(
        clampNum(patch.featureCount ?? cleanItems.length, 0, 5000, cleanItems.length)
      );
      if (patch.bounds === undefined && cleanItems.length > 0) {
        updateData.bounds = computeVectorItemsBounds(cleanItems);
      }
    } else if (patch.featureCount !== undefined) {
      updateData.featureCount = Math.round(clampNum(patch.featureCount, 0, 5000, 0));
    }
    if (patch.bounds !== undefined) {
      updateData.bounds = sanitizeBounds(patch.bounds);
    }

    try {
      await updateDoc(doc(db, LAYERS_COLLECTION, layerId), updateData);
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `${LAYERS_COLLECTION}/${layerId}`);
    }
  },

  async deleteLayer(layerId: string): Promise<void> {
    try {
      await deleteDoc(doc(db, LAYERS_COLLECTION, layerId));
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `${LAYERS_COLLECTION}/${layerId}`);
    }
  },
};
