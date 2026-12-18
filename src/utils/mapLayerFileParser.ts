import JSZip from 'jszip';
import { BRIDPORT_PARK_CENTER } from '../data/bridportParkGeoref';
import {
  computeImagePlacementBounds,
  defaultImagePlacement,
  MAX_LAYER_IMAGE_DATA_URL_CHARS,
  MAX_LAYER_POINTS_PER_ITEM,
  MAX_LAYER_VECTOR_ITEMS,
  type CreateParkMapLayerInput,
  type ParkMapLayerBounds,
  type ParkMapLayerImagePlacement,
  type ParkMapLayerSourceFormat,
  type ParkMapLayerVectorItem,
} from '../services/parkMapLayerService';
import type { LatLngPoint } from '../services/parkPlanningService';

export interface ParsedMapLayerResult {
  input: Omit<CreateParkMapLayerInput, 'propertyId'>;
  warnings: string[];
}

const LAYER_PALETTE = [
  '#2563EB',
  '#0D9488',
  '#D97706',
  '#9333EA',
  '#DC2626',
  '#0284C7',
  '#16A34A',
  '#E11D48',
];

let paletteCursor = 0;
function nextDefaultLayerColor(): string {
  const color = LAYER_PALETTE[paletteCursor % LAYER_PALETTE.length];
  paletteCursor += 1;
  return color;
}

function stripExtension(fileName: string): string {
  return fileName.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim() || 'Uploaded Layer';
}

function detectFileFormat(file: File): ParkMapLayerSourceFormat | null {
  const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
  const mime = file.type.toLowerCase();
  if (ext === 'kml' || mime.includes('kml')) return 'kml';
  if (ext === 'kmz' || mime.includes('kmz')) return 'kmz';
  if (ext === 'geojson' || ext === 'json' || mime.includes('geo+json')) return 'geojson';
  if (ext === 'gpx' || mime.includes('gpx')) return 'gpx';
  if (ext === 'png' || mime === 'image/png') return 'png';
  if (ext === 'jpg' || ext === 'jpeg' || mime === 'image/jpeg') return 'jpeg';
  if (ext === 'webp' || mime === 'image/webp') return 'webp';
  if (ext === 'gif' || mime === 'image/gif') return 'gif';
  if (ext === 'svg' || mime === 'image/svg+xml') return 'svg';
  return null;
}

/**
 * Safely strips HTML markup from KML/GeoJSON descriptions into clean plain text
 * using DOMParser (never injected as raw HTML into the live DOM).
 */
function sanitizePlainText(raw: string, maxLen = 1200): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (!/[<>]/.test(trimmed)) {
    return trimmed.replace(/\s+\n/g, '\n').replace(/\n{3,}/g, '\n\n').slice(0, maxLen);
  }
  try {
    const parser = new DOMParser();
    const doc = parser.parseFromString(trimmed, 'text/html');
    const text = (doc.body?.textContent ?? '')
      .replace(/[ \t]+/g, ' ')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
    return text.slice(0, maxLen);
  } catch {
    return trimmed.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, maxLen);
  }
}

/**
 * Converts KML color format (aabbggrr) to standard CSS #RRGGBB and alpha (0..1).
 */
function parseKmlColor(raw: string | null | undefined): { hex: string; alpha: number } | null {
  if (!raw) return null;
  const clean = raw.trim().replace(/^#/, '');
  if (clean.length === 8 && /^[0-9a-fA-F]{8}$/.test(clean)) {
    const aa = parseInt(clean.slice(0, 2), 16);
    const bb = clean.slice(2, 4);
    const gg = clean.slice(4, 6);
    const rr = clean.slice(6, 8);
    return {
      hex: `#${rr}${gg}${bb}`.toUpperCase(),
      alpha: Number((aa / 255).toFixed(2)),
    };
  }
  if (clean.length === 6 && /^[0-9a-fA-F]{6}$/.test(clean)) {
    return { hex: `#${clean}`.toUpperCase(), alpha: 1 };
  }
  return null;
}

function parseKmlCoordinateString(raw: string): LatLngPoint[] {
  const pts: LatLngPoint[] = [];
  const tokens = raw.trim().split(/\s+/);
  for (const token of tokens) {
    if (!token) continue;
    const parts = token.split(',');
    if (parts.length < 2) continue;
    const lng = Number(parts[0]);
    const lat = Number(parts[1]);
    if (
      Number.isFinite(lat) &&
      Number.isFinite(lng) &&
      lat >= -90 &&
      lat <= 90 &&
      lng >= -180 &&
      lng <= 180
    ) {
      pts.push({
        lat: Number(lat.toFixed(6)),
        lng: Number(lng.toFixed(6)),
      });
    }
  }
  return pts;
}

function downsamplePoints(points: LatLngPoint[], maxPoints: number): LatLngPoint[] {
  if (points.length <= maxPoints) return points;
  const out: LatLngPoint[] = [];
  const step = (points.length - 1) / (maxPoints - 1);
  for (let i = 0; i < maxPoints; i++) {
    out.push(points[Math.round(i * step)]);
  }
  return out;
}

function computeVectorBounds(
  items: ParkMapLayerVectorItem[],
  fallbackCenter: LatLngPoint
): ParkMapLayerBounds {
  let north = -90;
  let south = 90;
  let east = -180;
  let west = 180;
  let found = false;

  for (const item of items) {
    for (const pt of item.points) {
      found = true;
      if (pt.lat > north) north = pt.lat;
      if (pt.lat < south) south = pt.lat;
      if (pt.lng > east) east = pt.lng;
      if (pt.lng < west) west = pt.lng;
    }
  }

  if (!found) {
    return {
      north: Number((fallbackCenter.lat + 0.0025).toFixed(6)),
      south: Number((fallbackCenter.lat - 0.0025).toFixed(6)),
      east: Number((fallbackCenter.lng + 0.0025).toFixed(6)),
      west: Number((fallbackCenter.lng - 0.0025).toFixed(6)),
    };
  }

  // Ensure non-zero bounding box for single-point layers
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

function mergeBounds(a: ParkMapLayerBounds, b: ParkMapLayerBounds): ParkMapLayerBounds {
  return {
    north: Math.max(a.north, b.north),
    south: Math.min(a.south, b.south),
    east: Math.max(a.east, b.east),
    west: Math.min(a.west, b.west),
  };
}

function childText(parent: Element, localName: string): string {
  for (let i = 0; i < parent.children.length; i++) {
    const child = parent.children[i];
    if (child.localName === localName) {
      return (child.textContent ?? '').trim();
    }
  }
  return '';
}

function elementsByLocalName(root: Document | Element, localName: string): Element[] {
  const all = root.getElementsByTagName('*');
  const matched: Element[] = [];
  for (let i = 0; i < all.length; i++) {
    if (all[i].localName === localName) {
      matched.push(all[i]);
    }
  }
  return matched;
}

interface ParsedKmlStyle {
  lineColor?: string;
  lineWidth?: number;
  polyColor?: string;
  polyFillOpacity?: number;
  polyFill?: boolean;
  iconColor?: string;
}

function extractKmlStyleFromElement(styleEl: Element): ParsedKmlStyle {
  const result: ParsedKmlStyle = {};

  const lineStyles = elementsByLocalName(styleEl, 'LineStyle');
  if (lineStyles.length > 0) {
    const col = parseKmlColor(childText(lineStyles[0], 'color'));
    if (col) result.lineColor = col.hex;
    const widthNum = Number(childText(lineStyles[0], 'width'));
    if (Number.isFinite(widthNum) && widthNum > 0) {
      result.lineWidth = Math.max(1, Math.min(12, widthNum));
    }
  }

  const polyStyles = elementsByLocalName(styleEl, 'PolyStyle');
  if (polyStyles.length > 0) {
    const col = parseKmlColor(childText(polyStyles[0], 'color'));
    if (col) {
      result.polyColor = col.hex;
      result.polyFillOpacity = Math.max(0.08, Math.min(0.85, col.alpha));
    }
    const fillFlag = childText(polyStyles[0], 'fill');
    if (fillFlag === '0') result.polyFill = false;
  }

  const iconStyles = elementsByLocalName(styleEl, 'IconStyle');
  if (iconStyles.length > 0) {
    const col = parseKmlColor(childText(iconStyles[0], 'color'));
    if (col) result.iconColor = col.hex;
  }

  return result;
}

function extractKmlExtendedDataSummary(placemark: Element): string {
  const lines: string[] = [];
  const dataEls = elementsByLocalName(placemark, 'Data');
  for (const el of dataEls) {
    const key = (el.getAttribute('name') ?? '').trim();
    const val = childText(el, 'value');
    if (key && val) lines.push(`${key}: ${val}`);
    if (lines.length >= 12) break;
  }
  if (lines.length === 0) {
    const simpleEls = elementsByLocalName(placemark, 'SimpleData');
    for (const el of simpleEls) {
      const key = (el.getAttribute('name') ?? '').trim();
      const val = (el.textContent ?? '').trim();
      if (key && val) lines.push(`${key}: ${val}`);
      if (lines.length >= 12) break;
    }
  }
  return lines.join('\n');
}

interface ParsedKmlGroundOverlay {
  name: string;
  href: string;
  north: number;
  south: number;
  east: number;
  west: number;
  rotationDeg: number;
}

function parseKmlXmlString(
  xmlText: string,
  defaultColor: string
): {
  docName: string;
  vectorItems: ParkMapLayerVectorItem[];
  totalDiscovered: number;
  groundOverlay: ParsedKmlGroundOverlay | null;
  warnings: string[];
} {
  const parser = new DOMParser();
  const xmlDoc = parser.parseFromString(xmlText, 'application/xml');
  const parseErr = xmlDoc.getElementsByTagName('parsererror');
  if (parseErr.length > 0) {
    throw new Error('This KML file contains invalid XML and could not be parsed.');
  }

  const warnings: string[] = [];
  const stylesById = new Map<string, ParsedKmlStyle>();
  const styleMapToStyleId = new Map<string, string>();

  for (const styleEl of elementsByLocalName(xmlDoc, 'Style')) {
    const id = styleEl.getAttribute('id');
    if (id) {
      stylesById.set(id, extractKmlStyleFromElement(styleEl));
    }
  }

  for (const smEl of elementsByLocalName(xmlDoc, 'StyleMap')) {
    const id = smEl.getAttribute('id');
    if (!id) continue;
    const pairs = elementsByLocalName(smEl, 'Pair');
    for (const pair of pairs) {
      const key = childText(pair, 'key');
      const styleUrl = childText(pair, 'styleUrl').replace(/^#/, '');
      if (styleUrl && (key === 'normal' || !styleMapToStyleId.has(id))) {
        styleMapToStyleId.set(id, styleUrl);
      }
    }
  }

  const resolveStyle = (placemark: Element): ParsedKmlStyle => {
    const inlineStyles = elementsByLocalName(placemark, 'Style');
    if (inlineStyles.length > 0) {
      return extractKmlStyleFromElement(inlineStyles[0]);
    }
    const rawUrl = childText(placemark, 'styleUrl').replace(/^#/, '');
    if (!rawUrl) return {};
    const mappedId = styleMapToStyleId.get(rawUrl) ?? rawUrl;
    return stylesById.get(mappedId) ?? {};
  };

  const docEls = elementsByLocalName(xmlDoc, 'Document');
  const docName = docEls.length > 0 ? childText(docEls[0], 'name') : '';

  const placemarks = elementsByLocalName(xmlDoc, 'Placemark');
  const vectorItems: ParkMapLayerVectorItem[] = [];
  let totalDiscovered = 0;

  for (let pIdx = 0; pIdx < placemarks.length; pIdx++) {
    const pm = placemarks[pIdx];
    const baseName = childText(pm, 'name') || `Placemark ${pIdx + 1}`;
    const descText = sanitizePlainText(childText(pm, 'description'), 1000);
    const extText = extractKmlExtendedDataSummary(pm);
    const combinedDesc = [descText, extText].filter(Boolean).join('\n').slice(0, 1200);
    const style = resolveStyle(pm);

    const pushGeometry = (
      kind: 'point' | 'line' | 'polygon',
      pts: LatLngPoint[],
      subIndex: number
    ) => {
      totalDiscovered += 1;
      if (vectorItems.length >= MAX_LAYER_VECTOR_ITEMS) return;
      const simplified = downsamplePoints(pts, MAX_LAYER_POINTS_PER_ITEM);
      if (kind === 'point' && simplified.length === 0) return;
      if (kind === 'line' && simplified.length < 2) return;
      if (kind === 'polygon' && simplified.length < 3) return;

      const color =
        kind === 'polygon'
          ? style.polyColor || style.lineColor || defaultColor
          : kind === 'line'
          ? style.lineColor || defaultColor
          : style.iconColor || style.lineColor || defaultColor;

      vectorItems.push({
        id: `kml_${pIdx + 1}_${subIndex + 1}`,
        kind,
        name: baseName.slice(0, 160),
        description: combinedDesc,
        color,
        strokeWidth: style.lineWidth ?? (kind === 'line' ? 3 : 2.5),
        fillOpacity:
          kind === 'polygon'
            ? style.polyFill === false
              ? 0
              : style.polyFillOpacity ?? 0.24
            : 0,
        points: simplified,
      });
    };

    let subIdx = 0;

    // Polygons
    for (const polyEl of elementsByLocalName(pm, 'Polygon')) {
      const outerEls = elementsByLocalName(polyEl, 'outerBoundaryIs');
      const coordSource = outerEls.length > 0 ? outerEls[0] : polyEl;
      const coordEls = elementsByLocalName(coordSource, 'coordinates');
      if (coordEls.length > 0) {
        const pts = parseKmlCoordinateString(coordEls[0].textContent ?? '');
        if (pts.length >= 3) {
          pushGeometry('polygon', pts, subIdx++);
        }
      }
    }

    // LineStrings
    for (const lineEl of elementsByLocalName(pm, 'LineString')) {
      const coordEls = elementsByLocalName(lineEl, 'coordinates');
      if (coordEls.length > 0) {
        const pts = parseKmlCoordinateString(coordEls[0].textContent ?? '');
        if (pts.length >= 2) {
          pushGeometry('line', pts, subIdx++);
        }
      }
    }

    // gx:Track (Google Earth GPS tracks)
    for (const trackEl of elementsByLocalName(pm, 'Track')) {
      const gxCoords = elementsByLocalName(trackEl, 'coord');
      const pts: LatLngPoint[] = [];
      for (const c of gxCoords) {
        const parts = (c.textContent ?? '').trim().split(/\s+/);
        if (parts.length >= 2) {
          const lng = Number(parts[0]);
          const lat = Number(parts[1]);
          if (Number.isFinite(lat) && Number.isFinite(lng)) {
            pts.push({ lat: Number(lat.toFixed(6)), lng: Number(lng.toFixed(6)) });
          }
        }
      }
      if (pts.length >= 2) {
        pushGeometry('line', pts, subIdx++);
      }
    }

    // Points
    for (const ptEl of elementsByLocalName(pm, 'Point')) {
      const coordEls = elementsByLocalName(ptEl, 'coordinates');
      if (coordEls.length > 0) {
        const pts = parseKmlCoordinateString(coordEls[0].textContent ?? '');
        if (pts.length > 0) {
          pushGeometry('point', [pts[0]], subIdx++);
        }
      }
    }
  }

  if (totalDiscovered > MAX_LAYER_VECTOR_ITEMS) {
    warnings.push(
      `Imported the first ${MAX_LAYER_VECTOR_ITEMS} of ${totalDiscovered} KML features to keep cloud sync fast.`
    );
  }

  // Optional KML GroundOverlay
  let groundOverlay: ParsedKmlGroundOverlay | null = null;
  const overlays = elementsByLocalName(xmlDoc, 'GroundOverlay');
  if (overlays.length > 0) {
    const ov = overlays[0];
    const boxEls = elementsByLocalName(ov, 'LatLonBox');
    const iconEls = elementsByLocalName(ov, 'Icon');
    const href = iconEls.length > 0 ? childText(iconEls[0], 'href') : '';
    if (boxEls.length > 0 && href) {
      const box = boxEls[0];
      const north = Number(childText(box, 'north'));
      const south = Number(childText(box, 'south'));
      const east = Number(childText(box, 'east'));
      const west = Number(childText(box, 'west'));
      const rotRaw = Number(childText(box, 'rotation'));
      if (
        Number.isFinite(north) &&
        Number.isFinite(south) &&
        Number.isFinite(east) &&
        Number.isFinite(west)
      ) {
        groundOverlay = {
          name: childText(ov, 'name') || docName,
          href,
          north,
          south,
          east,
          west,
          // KML rotation is counter-clockwise degrees; CSS rotate() is clockwise
          rotationDeg: Number.isFinite(rotRaw) ? Number((-rotRaw).toFixed(2)) : 0,
        };
      }
    }
  }

  return {
    docName,
    vectorItems,
    totalDiscovered,
    groundOverlay,
    warnings,
  };
}

function latLonBoxToImagePlacement(
  north: number,
  south: number,
  east: number,
  west: number,
  rotationDeg: number,
  naturalWidth: number,
  naturalHeight: number
): ParkMapLayerImagePlacement {
  const centerLat = (north + south) / 2;
  const centerLng = (east + west) / 2;
  const metersPerDegLat = 111132;
  const metersPerDegLng = Math.max(1000, 111320 * Math.cos((centerLat * Math.PI) / 180));
  const widthMeters = Math.max(5, Math.abs(east - west) * metersPerDegLng);
  const heightMeters = Math.max(5, Math.abs(north - south) * metersPerDegLat);
  return {
    centerLat: Number(centerLat.toFixed(6)),
    centerLng: Number(centerLng.toFixed(6)),
    widthMeters: Number(widthMeters.toFixed(2)),
    heightMeters: Number(heightMeters.toFixed(2)),
    rotationDeg: Number(rotationDeg.toFixed(2)),
    lockAspect: true,
    naturalWidth,
    naturalHeight,
  };
}

function parseGeoJsonString(
  jsonText: string,
  defaultColor: string
): {
  vectorItems: ParkMapLayerVectorItem[];
  totalDiscovered: number;
  warnings: string[];
} {
  const parsed = JSON.parse(jsonText) as Record<string, unknown>;
  const warnings: string[] = [];
  const vectorItems: ParkMapLayerVectorItem[] = [];
  let totalDiscovered = 0;

  const toLatLng = (coord: unknown): LatLngPoint | null => {
    if (!Array.isArray(coord) || coord.length < 2) return null;
    const lng = Number(coord[0]);
    const lat = Number(coord[1]);
    if (
      Number.isFinite(lat) &&
      Number.isFinite(lng) &&
      lat >= -90 &&
      lat <= 90 &&
      lng >= -180 &&
      lng <= 180
    ) {
      return { lat: Number(lat.toFixed(6)), lng: Number(lng.toFixed(6)) };
    }
    return null;
  };

  const handleGeometry = (
    geom: Record<string, unknown> | null | undefined,
    props: Record<string, unknown>,
    featureIdx: number
  ) => {
    if (!geom || typeof geom !== 'object') return;
    const type = String(geom.type ?? '');
    const coords = geom.coordinates;
    const name = String(
      props.name ?? props.title ?? props.label ?? props.Name ?? `Feature ${featureIdx + 1}`
    ).slice(0, 160);
    const desc = sanitizePlainText(
      String(props.description ?? props.notes ?? props.Description ?? ''),
      1200
    );
    const propColor =
      typeof props.stroke === 'string'
        ? props.stroke
        : typeof props.fill === 'string'
        ? props.fill
        : typeof props.color === 'string'
        ? props.color
        : defaultColor;
    const color = /^#[0-9a-fA-F]{3,8}$/.test(propColor) ? propColor : defaultColor;

    const push = (kind: 'point' | 'line' | 'polygon', pts: LatLngPoint[], sub: number) => {
      totalDiscovered += 1;
      if (vectorItems.length >= MAX_LAYER_VECTOR_ITEMS) return;
      const simplified = downsamplePoints(pts, MAX_LAYER_POINTS_PER_ITEM);
      if (kind === 'point' && simplified.length === 0) return;
      if (kind === 'line' && simplified.length < 2) return;
      if (kind === 'polygon' && simplified.length < 3) return;
      vectorItems.push({
        id: `geo_${featureIdx + 1}_${sub + 1}`,
        kind,
        name,
        description: desc,
        color,
        strokeWidth: kind === 'line' ? 3 : 2.5,
        fillOpacity: kind === 'polygon' ? 0.25 : 0,
        points: simplified,
      });
    };

    if (type === 'Point') {
      const pt = toLatLng(coords);
      if (pt) push('point', [pt], 0);
    } else if (type === 'MultiPoint' && Array.isArray(coords)) {
      coords.forEach((c, idx) => {
        const pt = toLatLng(c);
        if (pt) push('point', [pt], idx);
      });
    } else if (type === 'LineString' && Array.isArray(coords)) {
      const pts = coords.map(toLatLng).filter((x): x is LatLngPoint => Boolean(x));
      if (pts.length >= 2) push('line', pts, 0);
    } else if (type === 'MultiLineString' && Array.isArray(coords)) {
      coords.forEach((line, idx) => {
        if (!Array.isArray(line)) return;
        const pts = line.map(toLatLng).filter((x): x is LatLngPoint => Boolean(x));
        if (pts.length >= 2) push('line', pts, idx);
      });
    } else if (type === 'Polygon' && Array.isArray(coords) && Array.isArray(coords[0])) {
      const pts = (coords[0] as unknown[])
        .map(toLatLng)
        .filter((x): x is LatLngPoint => Boolean(x));
      if (pts.length >= 3) push('polygon', pts, 0);
    } else if (type === 'MultiPolygon' && Array.isArray(coords)) {
      coords.forEach((poly, idx) => {
        if (!Array.isArray(poly) || !Array.isArray(poly[0])) return;
        const pts = (poly[0] as unknown[])
          .map(toLatLng)
          .filter((x): x is LatLngPoint => Boolean(x));
        if (pts.length >= 3) push('polygon', pts, idx);
      });
    } else if (type === 'GeometryCollection' && Array.isArray(geom.geometries)) {
      (geom.geometries as Record<string, unknown>[]).forEach((g) =>
        handleGeometry(g, props, featureIdx)
      );
    }
  };

  if (parsed.type === 'FeatureCollection' && Array.isArray(parsed.features)) {
    (parsed.features as Record<string, unknown>[]).forEach((feat, idx) => {
      const props =
        feat.properties && typeof feat.properties === 'object'
          ? (feat.properties as Record<string, unknown>)
          : {};
      handleGeometry(feat.geometry as Record<string, unknown>, props, idx);
    });
  } else if (parsed.type === 'Feature') {
    const props =
      parsed.properties && typeof parsed.properties === 'object'
        ? (parsed.properties as Record<string, unknown>)
        : {};
    handleGeometry(parsed.geometry as Record<string, unknown>, props, 0);
  } else if (typeof parsed.type === 'string') {
    handleGeometry(parsed, {}, 0);
  }

  if (totalDiscovered > MAX_LAYER_VECTOR_ITEMS) {
    warnings.push(
      `Imported the first ${MAX_LAYER_VECTOR_ITEMS} of ${totalDiscovered} GeoJSON features.`
    );
  }

  return { vectorItems, totalDiscovered, warnings };
}

function parseGpxXmlString(
  xmlText: string,
  defaultColor: string
): {
  vectorItems: ParkMapLayerVectorItem[];
  totalDiscovered: number;
  warnings: string[];
} {
  const parser = new DOMParser();
  const xmlDoc = parser.parseFromString(xmlText, 'application/xml');
  if (xmlDoc.getElementsByTagName('parsererror').length > 0) {
    throw new Error('This GPX file contains invalid XML and could not be parsed.');
  }

  const vectorItems: ParkMapLayerVectorItem[] = [];
  let totalDiscovered = 0;
  const warnings: string[] = [];

  const wpts = elementsByLocalName(xmlDoc, 'wpt');
  wpts.forEach((wpt, idx) => {
    const lat = Number(wpt.getAttribute('lat'));
    const lng = Number(wpt.getAttribute('lon'));
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
    totalDiscovered += 1;
    if (vectorItems.length >= MAX_LAYER_VECTOR_ITEMS) return;
    vectorItems.push({
      id: `gpx_wpt_${idx + 1}`,
      kind: 'point',
      name: (childText(wpt, 'name') || `Waypoint ${idx + 1}`).slice(0, 160),
      description: sanitizePlainText(childText(wpt, 'desc') || childText(wpt, 'cmt'), 1200),
      color: defaultColor,
      strokeWidth: 2.5,
      fillOpacity: 0,
      points: [{ lat: Number(lat.toFixed(6)), lng: Number(lng.toFixed(6)) }],
    });
  });

  const trks = elementsByLocalName(xmlDoc, 'trk');
  trks.forEach((trk, tIdx) => {
    const trkName = childText(trk, 'name') || `Track ${tIdx + 1}`;
    const trkDesc = sanitizePlainText(childText(trk, 'desc'), 1200);
    const segs = elementsByLocalName(trk, 'trkseg');
    segs.forEach((seg, sIdx) => {
      const pts: LatLngPoint[] = [];
      for (const ptEl of elementsByLocalName(seg, 'trkpt')) {
        const lat = Number(ptEl.getAttribute('lat'));
        const lng = Number(ptEl.getAttribute('lon'));
        if (Number.isFinite(lat) && Number.isFinite(lng)) {
          pts.push({ lat: Number(lat.toFixed(6)), lng: Number(lng.toFixed(6)) });
        }
      }
      if (pts.length < 2) return;
      totalDiscovered += 1;
      if (vectorItems.length >= MAX_LAYER_VECTOR_ITEMS) return;
      vectorItems.push({
        id: `gpx_trk_${tIdx + 1}_${sIdx + 1}`,
        kind: 'line',
        name: trkName.slice(0, 160),
        description: trkDesc,
        color: defaultColor,
        strokeWidth: 3,
        fillOpacity: 0,
        points: downsamplePoints(pts, MAX_LAYER_POINTS_PER_ITEM),
      });
    });
  });

  const rtes = elementsByLocalName(xmlDoc, 'rte');
  rtes.forEach((rte, rIdx) => {
    const pts: LatLngPoint[] = [];
    for (const ptEl of elementsByLocalName(rte, 'rtept')) {
      const lat = Number(ptEl.getAttribute('lat'));
      const lng = Number(ptEl.getAttribute('lon'));
      if (Number.isFinite(lat) && Number.isFinite(lng)) {
        pts.push({ lat: Number(lat.toFixed(6)), lng: Number(lng.toFixed(6)) });
      }
    }
    if (pts.length < 2) return;
    totalDiscovered += 1;
    if (vectorItems.length >= MAX_LAYER_VECTOR_ITEMS) return;
    vectorItems.push({
      id: `gpx_rte_${rIdx + 1}`,
      kind: 'line',
      name: (childText(rte, 'name') || `Route ${rIdx + 1}`).slice(0, 160),
      description: sanitizePlainText(childText(rte, 'desc'), 1200),
      color: defaultColor,
      strokeWidth: 3,
      fillOpacity: 0,
      points: downsamplePoints(pts, MAX_LAYER_POINTS_PER_ITEM),
    });
  });

  if (totalDiscovered > MAX_LAYER_VECTOR_ITEMS) {
    warnings.push(
      `Imported the first ${MAX_LAYER_VECTOR_ITEMS} of ${totalDiscovered} GPX items.`
    );
  }

  return { vectorItems, totalDiscovered, warnings };
}

function loadHtmlImageFromBlob(blob: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Could not decode this image file. Please try PNG, JPEG, WebP, GIF, or SVG.'));
    };
    img.src = url;
  });
}

/**
 * Compresses & scales an uploaded image into a crisp base64 data URL guaranteed
 * to fit comfortably inside Firestore's document limit (<= 510KB chars).
 * Preserves alpha transparency for PNG/WebP/SVG/GIF wherever possible.
 */
async function compressImageBlobToDataUrl(
  blob: Blob,
  sourceFormat: ParkMapLayerSourceFormat
): Promise<{ dataUrl: string; naturalWidth: number; naturalHeight: number; compressed: boolean }> {
  const img = await loadHtmlImageFromBlob(blob);
  const naturalWidth = Math.max(1, Math.round(img.naturalWidth || img.width || 1000));
  const naturalHeight = Math.max(1, Math.round(img.naturalHeight || img.height || 1000));

  const preserveAlpha =
    sourceFormat === 'png' ||
    sourceFormat === 'webp' ||
    sourceFormat === 'svg' ||
    sourceFormat === 'gif';
  const maxTargetChars = Math.min(510000, MAX_LAYER_IMAGE_DATA_URL_CHARS);

  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Browser canvas is unavailable for image processing.');
  }

  const maxDims = [1800, 1400, 1100, 860, 680];
  let bestUrl = '';
  let wasCompressed = false;

  for (const maxDim of maxDims) {
    const scale = Math.min(1, maxDim / Math.max(naturalWidth, naturalHeight));
    const w = Math.max(1, Math.round(naturalWidth * scale));
    const h = Math.max(1, Math.round(naturalHeight * scale));
    if (scale < 1) wasCompressed = true;
    canvas.width = w;
    canvas.height = h;
    ctx.clearRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);

    // Try WebP with alpha first for PNG/SVG/WebP (much smaller while preserving transparency!)
    if (preserveAlpha) {
      const webpAlpha = canvas.toDataURL('image/webp', 0.86);
      if (webpAlpha.startsWith('data:image/webp;base64,') && webpAlpha.length <= maxTargetChars) {
        bestUrl = webpAlpha;
        break;
      }
      const pngUrl = canvas.toDataURL('image/png');
      if (pngUrl.length <= maxTargetChars) {
        bestUrl = pngUrl;
        break;
      }
      const webpMed = canvas.toDataURL('image/webp', 0.72);
      if (webpMed.startsWith('data:image/webp;base64,') && webpMed.length <= maxTargetChars) {
        bestUrl = webpMed;
        wasCompressed = true;
        break;
      }
    }

    // Standard JPEG fallback (or primary for JPEG uploads)
    for (const quality of [0.85, 0.72, 0.58]) {
      if (preserveAlpha) {
        // Composite over white only if we must drop to JPEG
        ctx.save();
        ctx.globalCompositeOperation = 'destination-over';
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, w, h);
        ctx.restore();
      }
      const jpgUrl = canvas.toDataURL('image/jpeg', quality);
      if (jpgUrl.length <= maxTargetChars) {
        bestUrl = jpgUrl;
        wasCompressed = true;
        break;
      }
    }
    if (bestUrl) break;
  }

  if (!bestUrl) {
    // Guaranteed final fallback at 520px JPEG
    const scale = Math.min(1, 520 / Math.max(naturalWidth, naturalHeight));
    canvas.width = Math.max(1, Math.round(naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(naturalHeight * scale));
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    bestUrl = canvas.toDataURL('image/jpeg', 0.6);
    wasCompressed = true;
  }

  return {
    dataUrl: bestUrl,
    naturalWidth,
    naturalHeight,
    compressed: wasCompressed,
  };
}

/**
 * Parses any supported uploaded map layer file (KML, KMZ, GeoJSON, GPX, PNG, JPEG, WebP, GIF, SVG)
 * into a ready-to-save ParkMapLayer payload.
 */
export async function parseUploadedMapLayerFile(
  file: File,
  defaultCenter: LatLngPoint = BRIDPORT_PARK_CENTER
): Promise<ParsedMapLayerResult> {
  const format = detectFileFormat(file);
  if (!format) {
    throw new Error(
      `Unsupported file format "${file.name}". Please upload KML, KMZ, GeoJSON, GPX, PNG, JPEG, WebP, GIF, or SVG files.`
    );
  }

  const color = nextDefaultLayerColor();
  const baseTitle = stripExtension(file.name).slice(0, 140);

  // 1. Standalone Image Overlay (PNG, JPEG, WebP, GIF, SVG)
  if (
    format === 'png' ||
    format === 'jpeg' ||
    format === 'webp' ||
    format === 'gif' ||
    format === 'svg'
  ) {
    const warnings: string[] = [];
    const { dataUrl, naturalWidth, naturalHeight, compressed } = await compressImageBlobToDataUrl(
      file,
      format
    );
    if (compressed) {
      warnings.push('Optimized image resolution for fast map rendering & cloud sync.');
    }
    const aspect = naturalWidth / Math.max(1, naturalHeight);
    const defaultWidthMeters = 320;
    const defaultHeightMeters = Math.max(20, Math.round(defaultWidthMeters / aspect));
    const imagePlacement: ParkMapLayerImagePlacement = {
      centerLat: Number(defaultCenter.lat.toFixed(6)),
      centerLng: Number(defaultCenter.lng.toFixed(6)),
      widthMeters: defaultWidthMeters,
      heightMeters: defaultHeightMeters,
      rotationDeg: 0,
      lockAspect: true,
      naturalWidth,
      naturalHeight,
    };
    const bounds = computeImagePlacementBounds(imagePlacement);

    return {
      input: {
        name: baseTitle,
        layerKind: 'image',
        sourceFormat: format,
        fileName: file.name.slice(0, 180),
        visible: true,
        opacity: 0.72,
        color,
        notes: `Uploaded ${format.toUpperCase()} image overlay (${naturalWidth}×${naturalHeight}px). Use Align on Map to drag, scale, or rotate into position.`,
        bounds,
        imageDataUrl: dataUrl,
        imagePlacement,
        vectorItems: [],
        featureCount: 1,
      },
      warnings,
    };
  }

  // 2. KML File
  if (format === 'kml') {
    const text = await file.text();
    const parsed = parseKmlXmlString(text, color);
    if (parsed.vectorItems.length === 0) {
      throw new Error(
        `No map points, lines, or polygons were found inside "${file.name}".`
      );
    }
    const bounds = computeVectorBounds(parsed.vectorItems, defaultCenter);
    const layerName = (parsed.docName || baseTitle).slice(0, 140);
    return {
      input: {
        name: layerName,
        layerKind: 'vector',
        sourceFormat: 'kml',
        fileName: file.name.slice(0, 180),
        visible: true,
        opacity: 0.92,
        color,
        notes: `Imported ${parsed.vectorItems.length} KML feature${parsed.vectorItems.length === 1 ? '' : 's'} from ${file.name}.`,
        bounds,
        imageDataUrl: '',
        imagePlacement: defaultImagePlacement(),
        vectorItems: parsed.vectorItems,
        featureCount: parsed.totalDiscovered,
      },
      warnings: parsed.warnings,
    };
  }

  // 3. KMZ Archive (KML + optional embedded GroundOverlay image)
  if (format === 'kmz') {
    const buffer = await file.arrayBuffer();
    const zip = await JSZip.loadAsync(buffer);
    const kmlEntries = Object.values(zip.files).filter(
      (entry) => !entry.dir && entry.name.toLowerCase().endsWith('.kml')
    );
    if (kmlEntries.length === 0) {
      throw new Error(`No KML document found inside "${file.name}".`);
    }
    const mainKml =
      kmlEntries.find((e) => e.name.toLowerCase() === 'doc.kml') ?? kmlEntries[0];
    const kmlText = await mainKml.async('string');
    const parsed = parseKmlXmlString(kmlText, color);
    const warnings = [...parsed.warnings];

    let imageDataUrl = '';
    let imagePlacement = defaultImagePlacement();
    let overlayBounds: ParkMapLayerBounds | null = null;

    if (parsed.groundOverlay) {
      const ov = parsed.groundOverlay;
      const cleanHref = ov.href.replace(/^\.\//, '').replace(/^\/+/, '');
      const imgEntry =
        zip.file(cleanHref) ??
        Object.values(zip.files).find(
          (entry) =>
            !entry.dir &&
            entry.name.toLowerCase().endsWith(cleanHref.toLowerCase().split('/').pop() || '')
        );
      if (imgEntry) {
        try {
          const imgBlob = await imgEntry.async('blob');
          const imgExt = imgEntry.name.split('.').pop()?.toLowerCase() ?? 'png';
          const imgFmt: ParkMapLayerSourceFormat =
            imgExt === 'jpg' || imgExt === 'jpeg'
              ? 'jpeg'
              : imgExt === 'webp'
              ? 'webp'
              : imgExt === 'gif'
              ? 'gif'
              : 'png';
          const compressed = await compressImageBlobToDataUrl(imgBlob, imgFmt);
          imageDataUrl = compressed.dataUrl;
          imagePlacement = latLonBoxToImagePlacement(
            ov.north,
            ov.south,
            ov.east,
            ov.west,
            ov.rotationDeg,
            compressed.naturalWidth,
            compressed.naturalHeight
          );
          overlayBounds = {
            north: ov.north,
            south: ov.south,
            east: ov.east,
            west: ov.west,
          };
        } catch {
          warnings.push('Could not extract the embedded KMZ overlay image.');
        }
      }
    }

    if (parsed.vectorItems.length === 0 && !imageDataUrl) {
      throw new Error(`No vector features or ground overlay images found inside "${file.name}".`);
    }

    const vectorBounds =
      parsed.vectorItems.length > 0
        ? computeVectorBounds(parsed.vectorItems, defaultCenter)
        : null;
    const bounds =
      vectorBounds && overlayBounds
        ? mergeBounds(vectorBounds, overlayBounds)
        : overlayBounds ?? vectorBounds ?? computeVectorBounds([], defaultCenter);

    const isPureImage = parsed.vectorItems.length === 0 && Boolean(imageDataUrl);
    return {
      input: {
        name: (parsed.docName || baseTitle).slice(0, 140),
        layerKind: isPureImage ? 'image' : 'vector',
        sourceFormat: 'kmz',
        fileName: file.name.slice(0, 180),
        visible: true,
        opacity: isPureImage ? 0.78 : 0.92,
        color,
        notes: isPureImage
          ? `Imported georeferenced KMZ GroundOverlay from ${file.name}.`
          : `Imported ${parsed.vectorItems.length} feature${parsed.vectorItems.length === 1 ? '' : 's'}${imageDataUrl ? ' + georeferenced image overlay' : ''} from ${file.name}.`,
        bounds,
        imageDataUrl,
        imagePlacement,
        vectorItems: parsed.vectorItems,
        featureCount: Math.max(parsed.totalDiscovered, imageDataUrl ? 1 : 0),
      },
      warnings,
    };
  }

  // 4. GeoJSON
  if (format === 'geojson') {
    const text = await file.text();
    const parsed = parseGeoJsonString(text, color);
    if (parsed.vectorItems.length === 0) {
      throw new Error(`No valid GeoJSON geometries were found inside "${file.name}".`);
    }
    const bounds = computeVectorBounds(parsed.vectorItems, defaultCenter);
    return {
      input: {
        name: baseTitle,
        layerKind: 'vector',
        sourceFormat: 'geojson',
        fileName: file.name.slice(0, 180),
        visible: true,
        opacity: 0.92,
        color,
        notes: `Imported ${parsed.vectorItems.length} GeoJSON feature${parsed.vectorItems.length === 1 ? '' : 's'} from ${file.name}.`,
        bounds,
        imageDataUrl: '',
        imagePlacement: defaultImagePlacement(),
        vectorItems: parsed.vectorItems,
        featureCount: parsed.totalDiscovered,
      },
      warnings: parsed.warnings,
    };
  }

  // 5. GPX
  const text = await file.text();
  const parsed = parseGpxXmlString(text, color);
  if (parsed.vectorItems.length === 0) {
    throw new Error(`No waypoints, tracks, or routes were found inside "${file.name}".`);
  }
  const bounds = computeVectorBounds(parsed.vectorItems, defaultCenter);
  return {
    input: {
      name: baseTitle,
      layerKind: 'vector',
      sourceFormat: 'gpx',
      fileName: file.name.slice(0, 180),
      visible: true,
      opacity: 0.92,
      color,
      notes: `Imported ${parsed.vectorItems.length} GPX item${parsed.vectorItems.length === 1 ? '' : 's'} from ${file.name}.`,
      bounds,
      imageDataUrl: '',
      imagePlacement: defaultImagePlacement(),
      vectorItems: parsed.vectorItems,
      featureCount: parsed.totalDiscovered,
    },
    warnings: parsed.warnings,
  };
}
