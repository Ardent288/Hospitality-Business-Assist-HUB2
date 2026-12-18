import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import {
  formatLatLngDms,
  latLngToMapGraphicPercent,
} from '../data/bridportParkGeoref';
import {
  BRIDPORT_PLUMBING_PIPES,
  BRIDPORT_PLUMBING_VALVES,
  BRIDPORT_SHUTOFF_ZONES,
  computePlumbingPathMeters,
  type PlumbingGeoPoint,
  type PlumbingNetworkData,
  type PlumbingPipeKind,
  type PlumbingPipeLine,
  type PlumbingShutoffZone,
  type PlumbingValveNode,
  type PlumbingValveType,
} from '../data/bridportPlumbingMains';
import type { LatLngPoint } from './parkPlanningService';

export interface PlumbingActor {
  uid: string;
  name: string;
}

export type ParkPlumbingItemKind = 'valve' | 'pipe';
export type ParkPlumbingSubType = PlumbingValveType | PlumbingPipeKind;

export interface ParkPlumbingRecord {
  id: string;
  propertyId: string;
  itemKind: ParkPlumbingItemKind;
  baseItemId: string; // '' for custom user-added items, built-in ID for overrides/soft-deletes
  deleted: boolean;
  code: string;
  label: string;
  subType: ParkPlumbingSubType;
  diameterLabel: string;
  color: string;
  precinct: string;
  lat: number;
  lng: number;
  points: LatLngPoint[];
  affectedSites: string[];
  isolationProcedure: string;
  notes: string;
  sourceSheets: string;
  updatedByUid: string;
  updatedByName: string;
  createdAt: string;
  updatedAt: string;
}

export interface UpsertPlumbingPayload {
  propertyId: string;
  itemKind: ParkPlumbingItemKind;
  deleted?: boolean;
  code: string;
  label: string;
  subType: ParkPlumbingSubType;
  diameterLabel?: string;
  color?: string;
  precinct: string;
  lat: number;
  lng: number;
  points?: LatLngPoint[];
  affectedSites?: string[];
  isolationProcedure?: string;
  notes?: string;
  sourceSheets?: string;
}

export interface DeletedBuiltInPlumbingSummary {
  baseItemId: string;
  overrideDocId: string;
  itemKind: ParkPlumbingItemKind;
  code: string;
  label: string;
}

export interface MergedPlumbingNetwork extends PlumbingNetworkData {
  deletedBuiltIns: DeletedBuiltInPlumbingSummary[];
  customCount: number;
  modifiedCount: number;
}

const PLUMBING_COLLECTION = 'parkPlumbingItems';

function cacheKey(propertyId: string): string {
  return `hba_park_plumbing_items_v1_${propertyId}`;
}

function timestampToIso(val: unknown): string {
  if (val instanceof Timestamp) return val.toDate().toISOString();
  if (typeof val === 'string' && val.trim()) return val;
  if (val && typeof val === 'object' && 'toDate' in val && typeof (val as { toDate: () => Date }).toDate === 'function') {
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

function sanitizePoints(raw: unknown): LatLngPoint[] {
  if (!Array.isArray(raw)) return [];
  const out: LatLngPoint[] = [];
  for (const pt of raw.slice(0, 60)) {
    if (
      pt &&
      typeof pt === 'object' &&
      typeof (pt as { lat?: unknown }).lat === 'number' &&
      typeof (pt as { lng?: unknown }).lng === 'number' &&
      Number.isFinite((pt as { lat: number }).lat) &&
      Number.isFinite((pt as { lng: number }).lng)
    ) {
      out.push({
        lat: Number(Math.max(-90, Math.min(90, (pt as { lat: number }).lat)).toFixed(6)),
        lng: Number(Math.max(-180, Math.min(180, (pt as { lng: number }).lng)).toFixed(6)),
      });
    }
  }
  return out;
}

export function parseAffectedSiteCodes(rawInput: string | string[]): string[] {
  const parts = Array.isArray(rawInput)
    ? rawInput
    : rawInput.split(/[,;\n\r]+/);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of parts) {
    const cleaned = part.trim().toUpperCase().slice(0, 24);
    if (!cleaned || seen.has(cleaned)) continue;
    seen.add(cleaned);
    out.push(cleaned);
    if (out.length >= 120) break;
  }
  return out;
}

function normalizeColor(raw: string | undefined, subType: ParkPlumbingSubType): string {
  const candidate = (raw ?? '').trim();
  if (/^#[0-9a-fA-F]{3,8}$/.test(candidate)) return candidate;
  if (subType === 'main-100mm') return '#F97316';
  if (subType === 'loop') return '#0284C7';
  if (subType === 'branch') return '#16A34A';
  if (subType === 'SV') return '#0369A1';
  if (subType === 'FH' || subType === 'FHR') return '#DC2626';
  return '#CA8A04';
}

function defaultDiameterLabel(subType: ParkPlumbingSubType): string {
  switch (subType) {
    case 'main-100mm':
      return '100mm Main';
    case 'loop':
      return 'Reticulation Loop';
    case 'branch':
      return 'Reticulation Branch';
    case 'SV':
      return 'Main Stop Valve';
    case 'GV':
      return 'Gate Valve';
    case 'FC':
      return 'Ferrule Cock';
    case 'TAP':
      return 'Turn-Off Tap';
    case 'FH':
      return 'Fire Hydrant';
    case 'FHR':
      return 'Fire Hose Reel';
  }
}

function toGeoPoint(lat: number, lng: number): PlumbingGeoPoint {
  const { xPct, yPct } = latLngToMapGraphicPercent(lat, lng);
  return {
    graphicX: Number(xPct.toFixed(2)),
    graphicY: Number(yPct.toFixed(2)),
    lat: Number(lat.toFixed(6)),
    lng: Number(lng.toFixed(6)),
  };
}

function mapDocToRecord(docId: string, data: Record<string, unknown>): ParkPlumbingRecord {
  const itemKind: ParkPlumbingItemKind = data.itemKind === 'pipe' ? 'pipe' : 'valve';
  const validSubTypes: ParkPlumbingSubType[] = [
    'SV', 'GV', 'FC', 'TAP', 'FH', 'FHR', 'main-100mm', 'branch', 'loop',
  ];
  const rawSub = typeof data.subType === 'string' ? data.subType : '';
  const subType: ParkPlumbingSubType = validSubTypes.includes(rawSub as ParkPlumbingSubType)
    ? (rawSub as ParkPlumbingSubType)
    : itemKind === 'pipe'
    ? 'branch'
    : 'GV';

  return {
    id: typeof data.id === 'string' && data.id ? data.id : docId,
    propertyId: data.propertyId === 'DEMO-RMS' ? 'DEMO-RMS' : 'BSCP',
    itemKind,
    baseItemId: typeof data.baseItemId === 'string' ? data.baseItemId : '',
    deleted: Boolean(data.deleted),
    code: clampStr(data.code, 24, itemKind === 'pipe' ? 'PIPE' : 'VLV'),
    label: clampStr(data.label, 160, 'Plumbing Asset'),
    subType,
    diameterLabel: clampStr(data.diameterLabel, 40, defaultDiameterLabel(subType)),
    color: normalizeColor(typeof data.color === 'string' ? data.color : undefined, subType),
    precinct: clampStr(data.precinct, 120, 'Bridport Foreshore Park'),
    lat: typeof data.lat === 'number' && Number.isFinite(data.lat) ? data.lat : -40.9963,
    lng: typeof data.lng === 'number' && Number.isFinite(data.lng) ? data.lng : 147.3912,
    points: sanitizePoints(data.points),
    affectedSites: Array.isArray(data.affectedSites)
      ? parseAffectedSiteCodes(data.affectedSites.map((x) => String(x)))
      : [],
    isolationProcedure: clampStr(data.isolationProcedure, 2000, ''),
    notes: clampStr(data.notes, 4000, ''),
    sourceSheets: clampStr(data.sourceSheets, 120, 'Field Update'),
    updatedByUid: clampStr(data.updatedByUid, 128, 'staff'),
    updatedByName: clampStr(data.updatedByName, 120, 'Park Staff'),
    createdAt: timestampToIso(data.createdAt),
    updatedAt: timestampToIso(data.updatedAt),
  };
}

export function loadCachedPlumbingRecords(propertyId: string): ParkPlumbingRecord[] {
  try {
    const raw = window.localStorage.getItem(cacheKey(propertyId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as ParkPlumbingRecord[]) : [];
  } catch {
    return [];
  }
}

export function saveCachedPlumbingRecords(
  propertyId: string,
  records: ParkPlumbingRecord[]
): void {
  try {
    window.localStorage.setItem(cacheKey(propertyId), JSON.stringify(records));
  } catch {
    // Ignore storage quota errors
  }
}

export function getBuiltInPlumbingOverrideDocId(
  propertyId: string,
  baseItemId: string
): string {
  const safeBase = baseItemId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 96);
  return `${propertyId}_${safeBase}`;
}

function buildNormalizedFields(payload: UpsertPlumbingPayload, actor: PlumbingActor) {
  const isPipe = payload.itemKind === 'pipe';
  const points = isPipe ? sanitizePoints(payload.points ?? []) : [];
  const anchorLat =
    isPipe && points.length > 0
      ? points[Math.floor(points.length / 2)].lat
      : Number(Math.max(-90, Math.min(90, payload.lat)).toFixed(6));
  const anchorLng =
    isPipe && points.length > 0
      ? points[Math.floor(points.length / 2)].lng
      : Number(Math.max(-180, Math.min(180, payload.lng)).toFixed(6));

  const subType: ParkPlumbingSubType = payload.subType;
  const code = clampStr(payload.code, 24, isPipe ? 'PIPE-NEW' : subType);
  const label = clampStr(payload.label, 160, isPipe ? 'Custom Water Line' : 'Custom Valve');
  const diameterLabel = clampStr(
    payload.diameterLabel,
    40,
    defaultDiameterLabel(subType)
  );
  const color = normalizeColor(payload.color, subType);
  const precinct = clampStr(payload.precinct, 120, 'Bridport Foreshore Park');
  const affectedSites = parseAffectedSiteCodes(payload.affectedSites ?? []);
  const isolationProcedure = clampStr(payload.isolationProcedure, 2000, '');
  const notes = clampStr(payload.notes, 4000, '');
  const sourceSheets = clampStr(payload.sourceSheets, 120, 'Field Entry');
  const updatedByUid = clampStr(actor.uid, 128, 'staff');
  const updatedByName = clampStr(actor.name, 120, 'Park Staff');

  return {
    deleted: Boolean(payload.deleted),
    code,
    label,
    subType,
    diameterLabel,
    color,
    precinct,
    lat: anchorLat,
    lng: anchorLng,
    points,
    affectedSites,
    isolationProcedure,
    notes,
    sourceSheets,
    updatedByUid,
    updatedByName,
  };
}

/**
 * Merges the static 12-sheet collated Bridport plumbing dataset with live Firestore
 * custom additions, overrides, and soft-deletes.
 */
export function mergePlumbingNetwork(records: ParkPlumbingRecord[]): MergedPlumbingNetwork {
  const overrideByBaseId = new Map<string, ParkPlumbingRecord>();
  const customRecords: ParkPlumbingRecord[] = [];

  for (const rec of records) {
    if (rec.baseItemId) {
      overrideByBaseId.set(rec.baseItemId, rec);
    } else if (!rec.deleted) {
      customRecords.push(rec);
    }
  }

  const deletedBuiltIns: DeletedBuiltInPlumbingSummary[] = [];
  let modifiedCount = 0;

  // 1) Merge built-in pipes
  const mergedPipes: PlumbingPipeLine[] = [];
  for (const base of BRIDPORT_PLUMBING_PIPES) {
    const ov = overrideByBaseId.get(base.id);
    if (ov) {
      if (ov.deleted) {
        deletedBuiltIns.push({
          baseItemId: base.id,
          overrideDocId: ov.id,
          itemKind: 'pipe',
          code: base.code,
          label: base.label,
        });
        continue;
      }
      modifiedCount++;
      const geoPoints =
        ov.points.length >= 2
          ? ov.points.map((p) => toGeoPoint(p.lat, p.lng))
          : base.points;
      const pipeKind: PlumbingPipeKind =
        ov.subType === 'main-100mm' || ov.subType === 'branch' || ov.subType === 'loop'
          ? ov.subType
          : base.kind;
      mergedPipes.push({
        ...base,
        code: ov.code,
        label: ov.label,
        kind: pipeKind,
        diameterLabel: ov.diameterLabel || defaultDiameterLabel(pipeKind),
        precinct: ov.precinct,
        color: ov.color,
        sourceSheets: ov.sourceSheets,
        servedSites: ov.affectedSites,
        notes: ov.notes,
        points: geoPoints,
        lengthMeters: computePlumbingPathMeters(geoPoints),
        isCustom: false,
        isModified: true,
        overrideDocId: ov.id,
      });
    } else {
      mergedPipes.push(base);
    }
  }

  // 2) Add custom user-created pipes
  for (const rec of customRecords) {
    if (rec.itemKind !== 'pipe' || rec.points.length < 2) continue;
    const geoPoints = rec.points.map((p) => toGeoPoint(p.lat, p.lng));
    const pipeKind: PlumbingPipeKind =
      rec.subType === 'main-100mm' || rec.subType === 'branch' || rec.subType === 'loop'
        ? rec.subType
        : 'branch';
    mergedPipes.push({
      id: rec.id,
      code: rec.code,
      label: rec.label,
      kind: pipeKind,
      diameterLabel: rec.diameterLabel || defaultDiameterLabel(pipeKind),
      precinct: rec.precinct,
      color: rec.color,
      sourceSheets: rec.sourceSheets || 'Field Entry',
      isolationValveIds: [],
      servedSites: rec.affectedSites,
      notes: rec.notes || rec.isolationProcedure,
      points: geoPoints,
      lengthMeters: computePlumbingPathMeters(geoPoints),
      isCustom: true,
      isModified: false,
    });
  }

  // 3) Merge built-in valves
  const mergedValves: PlumbingValveNode[] = [];
  for (const base of BRIDPORT_PLUMBING_VALVES) {
    const ov = overrideByBaseId.get(base.id);
    if (ov) {
      if (ov.deleted) {
        deletedBuiltIns.push({
          baseItemId: base.id,
          overrideDocId: ov.id,
          itemKind: 'valve',
          code: base.code,
          label: base.label,
        });
        continue;
      }
      modifiedCount++;
      const pt = toGeoPoint(ov.lat, ov.lng);
      const valveType: PlumbingValveType =
        ov.subType === 'SV' ||
        ov.subType === 'GV' ||
        ov.subType === 'FC' ||
        ov.subType === 'TAP' ||
        ov.subType === 'FH' ||
        ov.subType === 'FHR'
          ? ov.subType
          : base.valveType;
      mergedValves.push({
        ...base,
        code: ov.code,
        label: ov.label,
        valveType,
        precinct: ov.precinct,
        graphicX: pt.graphicX,
        graphicY: pt.graphicY,
        lat: pt.lat,
        lng: pt.lng,
        dms: formatLatLngDms(pt.lat, pt.lng),
        sourceSheets: ov.sourceSheets,
        isolatedSites: ov.affectedSites,
        isolationProcedure: ov.isolationProcedure,
        notes: ov.notes,
        isCustom: false,
        isModified: true,
        overrideDocId: ov.id,
      });
    } else {
      mergedValves.push(base);
    }
  }

  // 4) Add custom user-created valves
  for (const rec of customRecords) {
    if (rec.itemKind !== 'valve') continue;
    const pt = toGeoPoint(rec.lat, rec.lng);
    const valveType: PlumbingValveType =
      rec.subType === 'SV' ||
      rec.subType === 'GV' ||
      rec.subType === 'FC' ||
      rec.subType === 'TAP' ||
      rec.subType === 'FH' ||
      rec.subType === 'FHR'
        ? rec.subType
        : 'GV';
    mergedValves.push({
      id: rec.id,
      code: rec.code,
      label: rec.label,
      valveType,
      precinct: rec.precinct,
      graphicX: pt.graphicX,
      graphicY: pt.graphicY,
      lat: pt.lat,
      lng: pt.lng,
      dms: formatLatLngDms(pt.lat, pt.lng),
      sourceSheets: rec.sourceSheets || 'Field Entry',
      isolatedSites: rec.affectedSites,
      isolationProcedure: rec.isolationProcedure,
      notes: rec.notes,
      isCustom: true,
      isModified: false,
    });
  }

  // 5) Keep shutoff zones synchronized with surviving valves
  const survivingValveIds = new Set(mergedValves.map((v) => v.id));
  const mergedZones: PlumbingShutoffZone[] = BRIDPORT_SHUTOFF_ZONES.map((z) => ({
    ...z,
    valveIds: z.valveIds.filter((vid) => survivingValveIds.has(vid)),
  }));

  return {
    pipes: mergedPipes,
    valves: mergedValves,
    zones: mergedZones,
    deletedBuiltIns,
    customCount: customRecords.length,
    modifiedCount,
  };
}

export const parkPlumbingService = {
  subscribePlumbingItems(
    propertyId: string,
    onData: (records: ParkPlumbingRecord[]) => void,
    onError?: (err: unknown) => void
  ): () => void {
    const q = query(
      collection(db, PLUMBING_COLLECTION),
      where('propertyId', '==', propertyId)
    );
    return onSnapshot(
      q,
      (snap) => {
        const items = snap.docs.map((d) =>
          mapDocToRecord(d.id, d.data() as Record<string, unknown>)
        );
        saveCachedPlumbingRecords(propertyId, items);
        onData(items);
      },
      (err) => {
        try {
          handleFirestoreError(err, OperationType.LIST, PLUMBING_COLLECTION);
        } catch (wrapped) {
          onError?.(wrapped);
        }
      }
    );
  },

  async createCustomItem(
    payload: UpsertPlumbingPayload,
    actor: PlumbingActor
  ): Promise<string> {
    const id = `plm-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const fields = buildNormalizedFields(payload, actor);
    const ref = doc(db, PLUMBING_COLLECTION, id);
    try {
      await setDoc(ref, {
        id,
        propertyId: payload.propertyId === 'DEMO-RMS' ? 'DEMO-RMS' : 'BSCP',
        itemKind: payload.itemKind,
        baseItemId: '',
        ...fields,
        deleted: false,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      return id;
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `${PLUMBING_COLLECTION}/${id}`);
    }
  },

  async updateCustomItem(
    itemId: string,
    payload: UpsertPlumbingPayload,
    actor: PlumbingActor
  ): Promise<void> {
    const fields = buildNormalizedFields(payload, actor);
    const ref = doc(db, PLUMBING_COLLECTION, itemId);
    try {
      await updateDoc(ref, {
        ...fields,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `${PLUMBING_COLLECTION}/${itemId}`);
    }
  },

  async deleteCustomItem(itemId: string): Promise<void> {
    const ref = doc(db, PLUMBING_COLLECTION, itemId);
    try {
      await deleteDoc(ref);
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `${PLUMBING_COLLECTION}/${itemId}`);
    }
  },

  async upsertBuiltInOverride(
    baseItemId: string,
    payload: UpsertPlumbingPayload,
    actor: PlumbingActor
  ): Promise<string> {
    const propertyId = payload.propertyId === 'DEMO-RMS' ? 'DEMO-RMS' : 'BSCP';
    const docId = getBuiltInPlumbingOverrideDocId(propertyId, baseItemId);
    const ref = doc(db, PLUMBING_COLLECTION, docId);
    const fields = buildNormalizedFields(payload, actor);

    try {
      const existingSnap = await getDoc(ref);
      if (existingSnap.exists()) {
        await updateDoc(ref, {
          ...fields,
          updatedAt: serverTimestamp(),
        });
      } else {
        await setDoc(ref, {
          id: docId,
          propertyId,
          itemKind: payload.itemKind,
          baseItemId,
          ...fields,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      return docId;
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `${PLUMBING_COLLECTION}/${docId}`);
    }
  },

  async softDeleteBuiltInValve(
    valve: PlumbingValveNode,
    propertyId: string,
    actor: PlumbingActor
  ): Promise<void> {
    await this.upsertBuiltInOverride(
      valve.id,
      {
        propertyId,
        itemKind: 'valve',
        deleted: true,
        code: valve.code,
        label: valve.label,
        subType: valve.valveType,
        diameterLabel: defaultDiameterLabel(valve.valveType),
        color: normalizeColor(undefined, valve.valveType),
        precinct: valve.precinct,
        lat: valve.lat,
        lng: valve.lng,
        points: [],
        affectedSites: valve.isolatedSites,
        isolationProcedure: valve.isolationProcedure,
        notes: valve.notes,
        sourceSheets: valve.sourceSheets,
      },
      actor
    );
  },

  async softDeleteBuiltInPipe(
    pipe: PlumbingPipeLine,
    propertyId: string,
    actor: PlumbingActor
  ): Promise<void> {
    const mid = pipe.points[Math.floor(pipe.points.length / 2)] ?? {
      lat: -40.9963,
      lng: 147.3912,
    };
    await this.upsertBuiltInOverride(
      pipe.id,
      {
        propertyId,
        itemKind: 'pipe',
        deleted: true,
        code: pipe.code,
        label: pipe.label,
        subType: pipe.kind,
        diameterLabel: pipe.diameterLabel,
        color: pipe.color,
        precinct: pipe.precinct,
        lat: mid.lat,
        lng: mid.lng,
        points: pipe.points.map((p) => ({ lat: p.lat, lng: p.lng })),
        affectedSites: pipe.servedSites,
        isolationProcedure: '',
        notes: pipe.notes,
        sourceSheets: pipe.sourceSheets,
      },
      actor
    );
  },

  async restoreBuiltInItem(propertyId: string, baseItemId: string): Promise<void> {
    const docId = getBuiltInPlumbingOverrideDocId(propertyId, baseItemId);
    const ref = doc(db, PLUMBING_COLLECTION, docId);
    try {
      await deleteDoc(ref);
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `${PLUMBING_COLLECTION}/${docId}`);
    }
  },
};
