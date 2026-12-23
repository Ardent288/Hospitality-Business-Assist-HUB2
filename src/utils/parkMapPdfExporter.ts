import { jsPDF } from 'jspdf';
import {
  BRIDPORT_ENTRANCE_GCPS,
  BRIDPORT_PARK_CENTER,
  latLngToMapGraphicPercent,
} from '../data/bridportParkGeoref';
import {
  BRIDPORT_PLUMBING_PIPES,
  BRIDPORT_PLUMBING_VALVES,
  type PlumbingPipeLine,
  type PlumbingValveNode,
} from '../data/bridportPlumbingMains';
import {
  computePolygonAreaSqM,
  computePolylineLengthMeters,
  formatFeatureScheduleLabel,
  type LatLngPoint,
  type ParkWorksNote,
  type ParkWorksPriority,
} from '../services/parkPlanningService';
import type { UnifiedParkFeature } from '../components/ParkFeatureListPanel';
import type { SiteOperationalStatus } from '../utils/parkOccupancyMatcher';
import type { ParkMapLayer } from '../services/parkMapLayerService';
import { parkMapAiService } from '../services/parkMapAiService';

export type MapExportBaseStyle = 'graphic' | 'satellite' | 'hybrid';
export type MapExportCropMode =
  | 'full'
  | 'north'
  | 'central'
  | 'south'
  | 'fit-works';
export type MapExportPageFormat = 'a4-landscape' | 'a3-landscape' | 'a4-portrait';

export interface MapExportOptions {
  baseStyle: MapExportBaseStyle;
  cropMode: MapExportCropMode;
  pageFormat: MapExportPageFormat;
  planTitle: string;
  planSubtitle: string;
  planNotes: string;
  preparedBy: string;
  propertyName: string;
  propertyId: string;
  userId: string;
  mapViewDate: string;
  showCalloutNumbers: boolean;
  showFeatureLabels: boolean;
  showOccupancyLayer: boolean;
  showPlumbingMainsLayer?: boolean;
  showCustomLayers?: boolean;
  showOnMapNotesBox: boolean;
  includeWorksSchedule: boolean;
  includeAttachedNotes: boolean;
}

export interface NumberedMapPlanItem {
  index: number;
  feature: UnifiedParkFeature;
  notes: ParkWorksNote[];
  occupancy?: SiteOperationalStatus;
}

export interface RenderedMapExportImage {
  dataUrl: string;
  width: number;
  height: number;
  usedFallbackToGraphic: boolean;
  fallbackNotice?: string;
}

const PARK_GRAPHIC_URL = '/assets/aistudio/Map5d_daddb236.webp';

function priorityColorHex(priority: ParkWorksPriority, status: string): string {
  if (status === 'Completed') return '#15803D';
  switch (priority) {
    case 'Urgent':
      return '#DC2626';
    case 'High':
      return '#EA580C';
    case 'Medium':
      return '#2563EB';
    default:
      return '#475569';
  }
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Unable to load map image (${src}).`));
    img.src = src;
  });
}

// Web Mercator projection helpers for aligning features onto Google Static Maps
function projectMercatorWorld(lat: number, lng: number): { x: number; y: number } {
  const siny = Math.min(Math.max(Math.sin((lat * Math.PI) / 180), -0.9999), 0.9999);
  return {
    x: 256 * (0.5 + lng / 360),
    y: 256 * (0.5 - Math.log((1 + siny) / (1 - siny)) / (4 * Math.PI)),
  };
}

function latLngToStaticMapPixel(
  lat: number,
  lng: number,
  centerLat: number,
  centerLng: number,
  zoom: number,
  canvasWidth: number,
  canvasHeight: number,
  scaleFactor = 2
): { x: number; y: number } {
  const scale = Math.pow(2, zoom) * scaleFactor;
  const centerWorld = projectMercatorWorld(centerLat, centerLng);
  const ptWorld = projectMercatorWorld(lat, lng);
  return {
    x: canvasWidth / 2 + (ptWorld.x - centerWorld.x) * scale,
    y: canvasHeight / 2 + (ptWorld.y - centerWorld.y) * scale,
  };
}

function computeGraphicCropBounds(
  cropMode: MapExportCropMode,
  items: NumberedMapPlanItem[]
): { xMin: number; xMax: number; yMin: number; yMax: number } {
  if (cropMode === 'north') {
    return { xMin: 0, xMax: 36, yMin: 10, yMax: 84 };
  }
  if (cropMode === 'central') {
    return { xMin: 28, xMax: 68, yMin: 14, yMax: 90 };
  }
  if (cropMode === 'south') {
    return { xMin: 56, xMax: 100, yMin: 12, yMax: 86 };
  }
  if (cropMode === 'fit-works' && items.length > 0) {
    let minX = 100;
    let maxX = 0;
    let minY = 100;
    let maxY = 0;
    for (const item of items) {
      const pts: LatLngPoint[] =
        item.feature.polygon.length > 0
          ? item.feature.polygon
          : [{ lat: item.feature.lat, lng: item.feature.lng }];
      for (const pt of pts) {
        const g = latLngToMapGraphicPercent(pt.lat, pt.lng);
        minX = Math.min(minX, g.xPct);
        maxX = Math.max(maxX, g.xPct);
        minY = Math.min(minY, g.yPct);
        maxY = Math.max(maxY, g.yPct);
      }
    }
    const padX = Math.max(8, (maxX - minX) * 0.25);
    const padY = Math.max(12, (maxY - minY) * 0.35);
    const xMin = Math.max(0, minX - padX);
    const xMax = Math.min(100, maxX + padX);
    const yMin = Math.max(0, minY - padY);
    const yMax = Math.min(100, maxY + padY);
    if (xMax - xMin >= 10 && yMax - yMin >= 14) {
      return { xMin, xMax, yMin, yMax };
    }
  }
  return { xMin: 0, xMax: 100, yMin: 0, yMax: 100 };
}

function computeSatelliteView(
  cropMode: MapExportCropMode,
  items: NumberedMapPlanItem[]
): { centerLat: number; centerLng: number; zoom: number } {
  if (cropMode === 'north') {
    return { centerLat: -40.9918, centerLng: 147.3892, zoom: 17 };
  }
  if (cropMode === 'central') {
    return { centerLat: -40.9963, centerLng: 147.3905, zoom: 17 };
  }
  if (cropMode === 'south') {
    return { centerLat: -41.0001, centerLng: 147.3924, zoom: 17 };
  }
  if (cropMode === 'fit-works' && items.length > 0) {
    let minLat = 90;
    let maxLat = -90;
    let minLng = 180;
    let maxLng = -180;
    for (const item of items) {
      const pts: LatLngPoint[] =
        item.feature.polygon.length > 0
          ? item.feature.polygon
          : [{ lat: item.feature.lat, lng: item.feature.lng }];
      for (const pt of pts) {
        minLat = Math.min(minLat, pt.lat);
        maxLat = Math.max(maxLat, pt.lat);
        minLng = Math.min(minLng, pt.lng);
        maxLng = Math.max(maxLng, pt.lng);
      }
    }
    const centerLat = (minLat + maxLat) / 2;
    const centerLng = (minLng + maxLng) / 2;
    const span = Math.max(maxLat - minLat, maxLng - minLng);
    const zoom = span < 0.0012 ? 19 : span < 0.0028 ? 18 : span < 0.006 ? 17 : 16;
    return { centerLat, centerLng, zoom };
  }
  return { centerLat: BRIDPORT_PARK_CENTER.lat, centerLng: BRIDPORT_PARK_CENTER.lng, zoom: 16 };
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function wrapCanvasText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines: number
): string[] {
  const result: string[] = [];
  const paragraphs = text.split(/\r?\n/);
  for (const para of paragraphs) {
    const trimmed = para.trim();
    if (!trimmed) continue;
    const words = trimmed.split(/\s+/);
    let line = '';
    for (const word of words) {
      const test = line ? `${line} ${word}` : word;
      if (ctx.measureText(test).width > maxWidth && line) {
        result.push(line);
        line = word;
        if (result.length >= maxLines) return result;
      } else {
        line = test;
      }
    }
    if (line) {
      result.push(line);
      if (result.length >= maxLines) return result;
    }
  }
  return result.slice(0, maxLines);
}

/**
 * Renders a high-resolution, annotated map canvas (Park Graphic or Satellite Aerial)
 * with custom polygons, utility/trench lines, numbered callout pins, live occupancy dots,
 * legend, and optional on-map plan/notes callout box.
 */
export async function renderAnnotatedMapCanvas(params: {
  options: MapExportOptions;
  items: NumberedMapPlanItem[];
  allParkFeatures: UnifiedParkFeature[];
  occupancyByFeatureId: Map<string, SiteOperationalStatus>;
  plumbingPipes?: PlumbingPipeLine[];
  plumbingValves?: PlumbingValveNode[];
  customLayers?: ParkMapLayer[];
}): Promise<RenderedMapExportImage> {
  const {
    options,
    items,
    allParkFeatures,
    occupancyByFeatureId,
    plumbingPipes = BRIDPORT_PLUMBING_PIPES,
    plumbingValves = BRIDPORT_PLUMBING_VALVES,
    customLayers = [],
  } = params;

  let effectiveBase: MapExportBaseStyle = options.baseStyle;
  let usedFallbackToGraphic = false;
  let fallbackNotice: string | undefined;

  let baseImage: HTMLImageElement | null = null;
  let blobUrlToRevoke: string | null = null;

  let canvasWidth = 2200;
  let canvasHeight = 1120;
  let projectLatLng: (lat: number, lng: number) => { x: number; y: number } = () => ({
    x: 0,
    y: 0,
  });

  if (effectiveBase === 'satellite' || effectiveBase === 'hybrid') {
    const satView = computeSatelliteView(options.cropMode, items);
    try {
      blobUrlToRevoke = await parkMapAiService.fetchStaticSatelliteBlobUrl({
        userId: options.userId,
        propertyId: options.propertyId,
        lat: satView.centerLat,
        lng: satView.centerLng,
        zoom: satView.zoom,
        width: 640,
        height: 380,
        maptype: effectiveBase,
      });
      baseImage = await loadImage(blobUrlToRevoke);
      canvasWidth = baseImage.naturalWidth || 1280;
      canvasHeight = baseImage.naturalHeight || 760;
      projectLatLng = (lat, lng) =>
        latLngToStaticMapPixel(
          lat,
          lng,
          satView.centerLat,
          satView.centerLng,
          satView.zoom,
          canvasWidth,
          canvasHeight,
          2
        );
    } catch (err) {
      effectiveBase = 'graphic';
      usedFallbackToGraphic = true;
      fallbackNotice =
        err instanceof Error
          ? `${err.message} Using Park Site Plan Graphic instead.`
          : 'Satellite snapshot unavailable — using Park Site Plan Graphic instead.';
    }
  }

  let graphicCrop = { xMin: 0, xMax: 100, yMin: 0, yMax: 100 };
  if (effectiveBase === 'graphic' || !baseImage) {
    baseImage = await loadImage(PARK_GRAPHIC_URL);
    graphicCrop = computeGraphicCropBounds(options.cropMode, items);
    const srcW = ((graphicCrop.xMax - graphicCrop.xMin) / 100) * baseImage.naturalWidth;
    const srcH = ((graphicCrop.yMax - graphicCrop.yMin) / 100) * baseImage.naturalHeight;
    const aspect = srcW / Math.max(1, srcH);
    canvasWidth = 2400;
    canvasHeight = Math.max(880, Math.min(1650, Math.round(canvasWidth / aspect)));

    projectLatLng = (lat, lng) => {
      const g = latLngToMapGraphicPercent(lat, lng);
      const x = ((g.xPct - graphicCrop.xMin) / Math.max(0.01, graphicCrop.xMax - graphicCrop.xMin)) * canvasWidth;
      const y = ((g.yPct - graphicCrop.yMin) / Math.max(0.01, graphicCrop.yMax - graphicCrop.yMin)) * canvasHeight;
      return { x, y };
    };
  }

  const canvas = document.createElement('canvas');
  canvas.width = canvasWidth;
  canvas.height = canvasHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    if (blobUrlToRevoke) URL.revokeObjectURL(blobUrlToRevoke);
    throw new Error('Unable to initialise 2D canvas for map export.');
  }

  // 1) Draw base map image
  ctx.fillStyle = '#F8FAFC';
  ctx.fillRect(0, 0, canvasWidth, canvasHeight);

  if (effectiveBase === 'graphic') {
    const sx = (graphicCrop.xMin / 100) * baseImage.naturalWidth;
    const sy = (graphicCrop.yMin / 100) * baseImage.naturalHeight;
    const sw = ((graphicCrop.xMax - graphicCrop.xMin) / 100) * baseImage.naturalWidth;
    const sh = ((graphicCrop.yMax - graphicCrop.yMin) / 100) * baseImage.naturalHeight;
    ctx.drawImage(baseImage, sx, sy, sw, sh, 0, 0, canvasWidth, canvasHeight);
  } else {
    ctx.drawImage(baseImage, 0, 0, canvasWidth, canvasHeight);
  }

  if (blobUrlToRevoke) {
    URL.revokeObjectURL(blobUrlToRevoke);
  }

  const uiScale = canvasWidth / 1600;

  // 2) Optional live guest occupancy dots
  if (options.showOccupancyLayer) {
    for (const feat of allParkFeatures) {
      const occ = occupancyByFeatureId.get(feat.id);
      if (!occ) continue;
      const pos = projectLatLng(feat.lat, feat.lng);
      if (pos.x < -20 || pos.x > canvasWidth + 20 || pos.y < -20 || pos.y > canvasHeight + 20) {
        continue;
      }
      const fill =
        occ.isTurnover
          ? '#7C3AED'
          : occ.hasPendingArrival || occ.hasCheckedInArrival
          ? '#EA580C'
          : occ.hasDueDeparture || occ.hasCheckedOutDeparture
          ? '#475569'
          : occ.isShortStayOccupied
          ? '#DC2626'
          : '#059669';
      ctx.save();
      ctx.beginPath();
      ctx.arc(pos.x, pos.y, 7 * uiScale, 0, Math.PI * 2);
      ctx.fillStyle = fill;
      ctx.fill();
      ctx.lineWidth = 2 * uiScale;
      ctx.strokeStyle = '#FFFFFF';
      ctx.stroke();
      ctx.restore();
    }
  }

  // 3) Draw Entrance reference pills on satellite view so geography is immediately readable
  if (effectiveBase !== 'graphic') {
    for (const ent of BRIDPORT_ENTRANCE_GCPS) {
      const pos = projectLatLng(ent.lat, ent.lng);
      if (pos.x < 10 || pos.x > canvasWidth - 10 || pos.y < 10 || pos.y > canvasHeight - 10) {
        continue;
      }
      ctx.save();
      ctx.font = `700 ${Math.round(13 * uiScale)}px system-ui, -apple-system, sans-serif`;
      const textW = ctx.measureText(ent.code).width;
      const pillW = textW + 14 * uiScale;
      const pillH = 22 * uiScale;
      drawRoundedRect(ctx, pos.x - pillW / 2, pos.y - pillH / 2, pillW, pillH, 5 * uiScale);
      ctx.fillStyle = 'rgba(27, 35, 64, 0.85)';
      ctx.fill();
      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = 1.5 * uiScale;
      ctx.stroke();
      ctx.fillStyle = '#FFFFFF';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(ent.code, pos.x, pos.y + 0.5 * uiScale);
      ctx.restore();
    }
  }

  // 3a) Optional Uploaded Custom Map Layers (Georeferenced PNG/JPEG Images & KML/GeoJSON/GPX Vectors)
  if (options.showCustomLayers && customLayers.length > 0) {
    const visibleCustom = customLayers.filter((l) => l.visible);
    // Draw image overlays underneath vector shapes
    for (const layer of visibleCustom) {
      const pl = layer.imagePlacement;
      if (!layer.imageDataUrl || pl.widthMeters <= 0 || pl.heightMeters <= 0) continue;
      try {
        const layerImg = await loadImage(layer.imageDataUrl);
        const c = projectLatLng(pl.centerLat, pl.centerLng);
        const n = projectLatLng(pl.centerLat + 100 / 111132, pl.centerLng);
        const metersPerDegLng = Math.max(
          1000,
          111320 * Math.cos((pl.centerLat * Math.PI) / 180)
        );
        const e = projectLatLng(pl.centerLat, pl.centerLng + 100 / metersPerDegLng);

        const eastPxX = (e.x - c.x) / 100;
        const eastPxY = (e.y - c.y) / 100;
        const northPxX = (n.x - c.x) / 100;
        const northPxY = (n.y - c.y) / 100;

        const rad = (pl.rotationDeg * Math.PI) / 180;
        const cos = Math.cos(rad);
        const sin = Math.sin(rad);

        const ix = eastPxX * cos - northPxX * sin;
        const iy = eastPxY * cos - northPxY * sin;
        const jx = -eastPxX * sin - northPxX * cos;
        const jy = -eastPxY * sin - northPxY * cos;

        ctx.save();
        ctx.globalAlpha = Math.max(0.05, Math.min(1, layer.opacity));
        ctx.transform(ix, iy, jx, jy, c.x, c.y);
        ctx.drawImage(
          layerImg,
          -pl.widthMeters / 2,
          -pl.heightMeters / 2,
          pl.widthMeters,
          pl.heightMeters
        );
        ctx.restore();
      } catch {
        // Ignore broken image layer during export without aborting the rest
      }
    }

    // Draw uploaded vector shapes (polygons -> lines -> points)
    for (const layer of visibleCustom) {
      if (layer.vectorItems.length === 0) continue;
      for (const v of layer.vectorItems) {
        const strokeColor = v.color || layer.color || '#2563EB';
        if (v.kind === 'polygon' && v.points.length >= 3) {
          ctx.save();
          ctx.beginPath();
          v.points.forEach((pt, idx) => {
            const p = projectLatLng(pt.lat, pt.lng);
            if (idx === 0) ctx.moveTo(p.x, p.y);
            else ctx.lineTo(p.x, p.y);
          });
          ctx.closePath();
          ctx.globalAlpha = Math.min(0.85, (v.fillOpacity || 0.24) * layer.opacity);
          ctx.fillStyle = strokeColor;
          ctx.fill();
          ctx.globalAlpha = Math.max(0.2, Math.min(1, layer.opacity));
          ctx.lineWidth = Math.max(1.5, v.strokeWidth) * uiScale;
          ctx.strokeStyle = strokeColor;
          ctx.stroke();
          ctx.restore();
        } else if (v.kind === 'line' && v.points.length >= 2) {
          ctx.save();
          ctx.globalAlpha = Math.max(0.2, Math.min(1, layer.opacity));
          ctx.beginPath();
          v.points.forEach((pt, idx) => {
            const p = projectLatLng(pt.lat, pt.lng);
            if (idx === 0) ctx.moveTo(p.x, p.y);
            else ctx.lineTo(p.x, p.y);
          });
          ctx.lineCap = 'round';
          ctx.lineJoin = 'round';
          ctx.lineWidth = Math.max(2, v.strokeWidth) * uiScale;
          ctx.strokeStyle = strokeColor;
          ctx.stroke();
          ctx.restore();
        } else if (v.kind === 'point' && v.points.length > 0) {
          const p = projectLatLng(v.points[0].lat, v.points[0].lng);
          if (p.x < -20 || p.x > canvasWidth + 20 || p.y < -20 || p.y > canvasHeight + 20) {
            continue;
          }
          ctx.save();
          ctx.globalAlpha = Math.max(0.25, Math.min(1, layer.opacity));
          ctx.beginPath();
          ctx.arc(p.x, p.y, 6.5 * uiScale, 0, Math.PI * 2);
          ctx.fillStyle = strokeColor;
          ctx.fill();
          ctx.lineWidth = 2 * uiScale;
          ctx.strokeStyle = '#FFFFFF';
          ctx.stroke();
          ctx.restore();
        }
      }
    }
  }

  // 3b) Optional Collated Plumbing Mains Layer (100mm Water Main, Branches, SV & GV/FC Valves)
  if (options.showPlumbingMainsLayer) {
    // Draw branch lines first
    for (const pipe of plumbingPipes) {
      if (pipe.kind === 'main-100mm' || pipe.points.length < 2) continue;
      ctx.save();
      ctx.beginPath();
      pipe.points.forEach((pt, idx) => {
        const p = projectLatLng(pt.lat, pt.lng);
        if (idx === 0) ctx.moveTo(p.x, p.y);
        else ctx.lineTo(p.x, p.y);
      });
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.lineWidth = 4.5 * uiScale;
      ctx.strokeStyle = 'rgba(255,255,255,0.75)';
      ctx.stroke();
      ctx.lineWidth = 2.4 * uiScale;
      ctx.strokeStyle = pipe.color;
      ctx.setLineDash([7 * uiScale, 5 * uiScale]);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();
    }

    // Draw 100mm Water Main spine boldly with white casing + orange core
    for (const pipe of plumbingPipes) {
      if (pipe.kind !== 'main-100mm' || pipe.points.length < 2) continue;
      ctx.save();
      ctx.beginPath();
      pipe.points.forEach((pt, idx) => {
        const p = projectLatLng(pt.lat, pt.lng);
        if (idx === 0) ctx.moveTo(p.x, p.y);
        else ctx.lineTo(p.x, p.y);
      });
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.lineWidth = 8 * uiScale;
      ctx.strokeStyle = 'rgba(255,255,255,0.92)';
      ctx.stroke();
      ctx.lineWidth = 4.5 * uiScale;
      ctx.strokeStyle = pipe.color;
      ctx.stroke();
      ctx.restore();
    }

    // Draw Sub-Valves (GV/FC/TAP) and Main Stop Valves (SV)
    for (const valve of plumbingValves) {
      if (valve.valveType === 'FH' || valve.valveType === 'FHR') continue;
      const pos = projectLatLng(valve.lat, valve.lng);
      if (pos.x < -20 || pos.x > canvasWidth + 20 || pos.y < -20 || pos.y > canvasHeight + 20) {
        continue;
      }
      ctx.save();
      if (valve.valveType === 'SV') {
        const r = 13 * uiScale;
        ctx.beginPath();
        ctx.arc(pos.x, pos.y, r, 0, Math.PI * 2);
        ctx.fillStyle = '#0369A1';
        ctx.fill();
        ctx.lineWidth = 2.5 * uiScale;
        ctx.strokeStyle = '#FDE047';
        ctx.stroke();
        ctx.fillStyle = '#FFFFFF';
        ctx.font = `800 ${Math.round(9.5 * uiScale)}px system-ui, -apple-system, sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(valve.code, pos.x, pos.y + 0.5 * uiScale);
      } else {
        const pw = 22 * uiScale;
        const ph = 14 * uiScale;
        drawRoundedRect(ctx, pos.x - pw / 2, pos.y - ph / 2, pw, ph, 3 * uiScale);
        ctx.fillStyle = '#FEF08A';
        ctx.fill();
        ctx.lineWidth = 1.5 * uiScale;
        ctx.strokeStyle = '#CA8A04';
        ctx.stroke();
        ctx.fillStyle = '#1B2340';
        ctx.font = `800 ${Math.round(8.5 * uiScale)}px system-ui, -apple-system, sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(valve.valveType, pos.x, pos.y + 0.5 * uiScale);
      }
      ctx.restore();
    }
  }

  // 4) Draw Area Polygons & Lines first so numbered callout pins sit cleanly above them
  for (const item of items) {
    const f = item.feature;
    const color = priorityColorHex(f.priority, f.status);

    if (f.geometryType === 'area' && f.polygon.length >= 3) {
      ctx.save();
      ctx.beginPath();
      f.polygon.forEach((pt, idx) => {
        const p = projectLatLng(pt.lat, pt.lng);
        if (idx === 0) ctx.moveTo(p.x, p.y);
        else ctx.lineTo(p.x, p.y);
      });
      ctx.closePath();
      ctx.fillStyle = `${color}38`;
      ctx.fill();
      ctx.lineWidth = 3.5 * uiScale;
      ctx.strokeStyle = color;
      ctx.stroke();
      ctx.restore();
    } else if (f.geometryType === 'line' && f.polygon.length >= 2) {
      ctx.save();
      ctx.beginPath();
      f.polygon.forEach((pt, idx) => {
        const p = projectLatLng(pt.lat, pt.lng);
        if (idx === 0) ctx.moveTo(p.x, p.y);
        else ctx.lineTo(p.x, p.y);
      });
      // Outer white halo for contrast
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.lineWidth = 8 * uiScale;
      ctx.strokeStyle = 'rgba(255,255,255,0.92)';
      ctx.stroke();
      // Coloured dashed/solid utility/works line
      ctx.lineWidth = 4.5 * uiScale;
      ctx.strokeStyle = color;
      ctx.setLineDash([12 * uiScale, 6 * uiScale]);
      ctx.stroke();
      ctx.setLineDash([]);
      // Endpoints
      const startPt = projectLatLng(f.polygon[0].lat, f.polygon[0].lng);
      const endPt = projectLatLng(
        f.polygon[f.polygon.length - 1].lat,
        f.polygon[f.polygon.length - 1].lng
      );
      for (const ep of [startPt, endPt]) {
        ctx.beginPath();
        ctx.arc(ep.x, ep.y, 5.5 * uiScale, 0, Math.PI * 2);
        ctx.fillStyle = color;
        ctx.fill();
        ctx.lineWidth = 2 * uiScale;
        ctx.strokeStyle = '#FFFFFF';
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  // 5) Draw numbered callout badges & optional labels for every included work item
  for (const item of items) {
    const f = item.feature;
    const pos = projectLatLng(f.lat, f.lng);
    if (pos.x < -30 || pos.x > canvasWidth + 30 || pos.y < -30 || pos.y > canvasHeight + 30) {
      continue;
    }
    const color = priorityColorHex(f.priority, f.status);
    const radius = (options.showCalloutNumbers ? 16 : 10) * uiScale;

    ctx.save();
    // Subtle drop shadow
    ctx.shadowColor = 'rgba(15, 23, 42, 0.38)';
    ctx.shadowBlur = 6 * uiScale;
    ctx.shadowOffsetY = 2 * uiScale;

    ctx.beginPath();
    ctx.arc(pos.x, pos.y, radius, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
    ctx.lineWidth = 3 * uiScale;
    ctx.strokeStyle = '#FFFFFF';
    ctx.stroke();

    ctx.shadowColor = 'transparent';

    if (options.showCalloutNumbers) {
      ctx.fillStyle = '#FFFFFF';
      ctx.font = `800 ${Math.round(14 * uiScale)}px system-ui, -apple-system, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(item.index), pos.x, pos.y + 0.5 * uiScale);
    }

    if (options.showFeatureLabels) {
      const labelText = `${f.code} · ${f.label}`.slice(0, 32);
      ctx.font = `700 ${Math.round(12 * uiScale)}px system-ui, -apple-system, sans-serif`;
      const tw = ctx.measureText(labelText).width;
      const bw = tw + 14 * uiScale;
      const bh = 22 * uiScale;
      const bx = Math.min(canvasWidth - bw - 12 * uiScale, Math.max(12 * uiScale, pos.x + radius + 6 * uiScale));
      const by = Math.min(canvasHeight - bh - 12 * uiScale, Math.max(12 * uiScale, pos.y - bh / 2));

      drawRoundedRect(ctx, bx, by, bw, bh, 5 * uiScale);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.94)';
      ctx.fill();
      ctx.lineWidth = 1.5 * uiScale;
      ctx.strokeStyle = color;
      ctx.stroke();

      ctx.fillStyle = '#1B2340';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(labelText, bx + 7 * uiScale, by + bh / 2 + 0.5 * uiScale);
    }
    ctx.restore();
  }

  // 6) Stamp compact Legend box (bottom-left)
  ctx.save();
  const hasPlumbingLegend = Boolean(options.showPlumbingMainsLayer);
  const legW = (hasPlumbingLegend ? 720 : 460) * uiScale;
  const legH = 44 * uiScale;
  const legX = 18 * uiScale;
  const legY = canvasHeight - legH - 18 * uiScale;
  drawRoundedRect(ctx, legX, legY, legW, legH, 8 * uiScale);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.94)';
  ctx.fill();
  ctx.strokeStyle = '#C2C8DF';
  ctx.lineWidth = 1.5 * uiScale;
  ctx.stroke();

  const legendDots = [
    { label: 'Urgent', color: '#DC2626' },
    { label: 'High', color: '#EA580C' },
    { label: 'Medium', color: '#2563EB' },
    { label: 'Low', color: '#475569' },
    { label: 'Done', color: '#15803D' },
  ];
  let cursorX = legX + 18 * uiScale;
  ctx.font = `700 ${Math.round(12 * uiScale)}px system-ui, -apple-system, sans-serif`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  for (const d of legendDots) {
    ctx.beginPath();
    ctx.arc(cursorX, legY + legH / 2, 6 * uiScale, 0, Math.PI * 2);
    ctx.fillStyle = d.color;
    ctx.fill();
    ctx.fillStyle = '#1B2340';
    ctx.fillText(d.label, cursorX + 11 * uiScale, legY + legH / 2 + 0.5 * uiScale);
    cursorX += ctx.measureText(d.label).width + 34 * uiScale;
  }

  if (hasPlumbingLegend) {
    // Divider
    ctx.beginPath();
    ctx.moveTo(cursorX - 8 * uiScale, legY + 9 * uiScale);
    ctx.lineTo(cursorX - 8 * uiScale, legY + legH - 9 * uiScale);
    ctx.strokeStyle = '#CBD5E1';
    ctx.lineWidth = 1.5 * uiScale;
    ctx.stroke();

    // 100mm Main line swatch
    ctx.beginPath();
    ctx.moveTo(cursorX + 2 * uiScale, legY + legH / 2);
    ctx.lineTo(cursorX + 22 * uiScale, legY + legH / 2);
    ctx.strokeStyle = '#F97316';
    ctx.lineWidth = 4 * uiScale;
    ctx.stroke();
    ctx.fillStyle = '#1B2340';
    ctx.fillText('100mm Main', cursorX + 28 * uiScale, legY + legH / 2 + 0.5 * uiScale);
    cursorX += ctx.measureText('100mm Main').width + 44 * uiScale;

    // SV circle swatch
    ctx.beginPath();
    ctx.arc(cursorX, legY + legH / 2, 6.5 * uiScale, 0, Math.PI * 2);
    ctx.fillStyle = '#0369A1';
    ctx.fill();
    ctx.strokeStyle = '#FDE047';
    ctx.lineWidth = 1.5 * uiScale;
    ctx.stroke();
    ctx.fillStyle = '#1B2340';
    ctx.fillText('SV', cursorX + 11 * uiScale, legY + legH / 2 + 0.5 * uiScale);
    cursorX += 38 * uiScale;

    // GV/FC swatch
    drawRoundedRect(ctx, cursorX - 6 * uiScale, legY + legH / 2 - 5.5 * uiScale, 15 * uiScale, 11 * uiScale, 2.5 * uiScale);
    ctx.fillStyle = '#FEF08A';
    ctx.fill();
    ctx.strokeStyle = '#CA8A04';
    ctx.lineWidth = 1.2 * uiScale;
    ctx.stroke();
    ctx.fillStyle = '#1B2340';
    ctx.fillText('GV/FC', cursorX + 14 * uiScale, legY + legH / 2 + 0.5 * uiScale);
  }
  ctx.restore();

  // 7) Optional On-Map Plan & Notes Callout Box (bottom-right)
  if (options.showOnMapNotesBox && options.planNotes.trim()) {
    ctx.save();
    const boxW = Math.min(540 * uiScale, canvasWidth * 0.42);
    ctx.font = `500 ${Math.round(12 * uiScale)}px system-ui, -apple-system, sans-serif`;
    const wrapped = wrapCanvasText(ctx, options.planNotes.trim(), boxW - 28 * uiScale, 6);
    const lineH = 17 * uiScale;
    const boxH = 38 * uiScale + wrapped.length * lineH + 12 * uiScale;
    const boxX = canvasWidth - boxW - 18 * uiScale;
    const boxY = canvasHeight - boxH - 18 * uiScale;

    drawRoundedRect(ctx, boxX, boxY, boxW, boxH, 8 * uiScale);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.95)';
    ctx.fill();
    ctx.strokeStyle = '#2F3B69';
    ctx.lineWidth = 2 * uiScale;
    ctx.stroke();

    ctx.fillStyle = '#2F3B69';
    ctx.font = `800 ${Math.round(12 * uiScale)}px system-ui, -apple-system, sans-serif`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText('WORK PLAN & SITE NOTES', boxX + 14 * uiScale, boxY + 12 * uiScale);

    ctx.fillStyle = '#1B2340';
    ctx.font = `500 ${Math.round(12 * uiScale)}px system-ui, -apple-system, sans-serif`;
    wrapped.forEach((line, idx) => {
      ctx.fillText(line, boxX + 14 * uiScale, boxY + 34 * uiScale + idx * lineH);
    });
    ctx.restore();
  }

  return {
    dataUrl: canvas.toDataURL('image/png', 0.95),
    width: canvasWidth,
    height: canvasHeight,
    usedFallbackToGraphic,
    fallbackNotice,
  };
}

/**
 * Generates and downloads a multi-page vector + high-resolution map PDF containing:
 * - Page 1: Title Header, Annotated Map Image, Legend, and Work Plan / Briefing Notes
 * - Following Pages: Numbered Works Schedule & All Attached Planning Notes matching the map callouts
 */
export function downloadParkPlanningMapPdf(params: {
  renderedMap: RenderedMapExportImage;
  options: MapExportOptions;
  items: NumberedMapPlanItem[];
}): string {
  const { renderedMap, options, items } = params;

  const isPortrait = options.pageFormat === 'a4-portrait';
  const format = options.pageFormat === 'a3-landscape' ? 'a3' : 'a4';
  const orientation = isPortrait ? 'portrait' : 'landscape';

  const doc = new jsPDF({ orientation, unit: 'mm', format });
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const margin = 12;
  const contentW = pageW - margin * 2;

  const drawPageHeader = (pageTitle: string, subLine: string) => {
    doc.setFillColor(27, 35, 64);
    doc.rect(margin, margin, contentW, 15, 'F');
    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(12);
    doc.text(pageTitle.slice(0, 95), margin + 4, margin + 6.5);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.text(subLine.slice(0, 140), margin + 4, margin + 12);

    const stamp = `Date: ${options.mapViewDate}  |  Prepared by: ${options.preparedBy}`;
    doc.text(stamp, pageW - margin - 4, margin + 12, { align: 'right' });
    doc.setTextColor(27, 35, 64);
  };

  const title = options.planTitle.trim() || 'Park Planning & Works Map';
  const subtitle =
    options.planSubtitle.trim() ||
    `${options.propertyName} — ${items.length} plotted works item${items.length === 1 ? '' : 's'}`;

  // PAGE 1: Header + High-Res Annotated Map + Plan Notes Block
  drawPageHeader(title, subtitle);

  const mapTop = margin + 18;
  const hasNotesBlock = options.planNotes.trim().length > 0;
  const reservedBottom = hasNotesBlock ? 42 : 12;
  const maxMapH = pageH - mapTop - reservedBottom - margin;
  const imgAspect = renderedMap.width / Math.max(1, renderedMap.height);

  let drawW = contentW;
  let drawH = drawW / imgAspect;
  if (drawH > maxMapH) {
    drawH = maxMapH;
    drawW = drawH * imgAspect;
  }
  const drawX = margin + (contentW - drawW) / 2;

  doc.setDrawColor(194, 200, 223);
  doc.setLineWidth(0.35);
  doc.rect(drawX - 0.5, mapTop - 0.5, drawW + 1, drawH + 1);
  doc.addImage(renderedMap.dataUrl, 'PNG', drawX, mapTop, drawW, drawH, undefined, 'FAST');

  let curY = mapTop + drawH + 5;

  if (hasNotesBlock) {
    const boxH = Math.max(24, pageH - curY - margin - 5);
    doc.setFillColor(248, 249, 252);
    doc.setDrawColor(217, 221, 236);
    doc.roundedRect(margin, curY, contentW, boxH, 2, 2, 'FD');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.setTextColor(47, 59, 105);
    doc.text('WORK PLAN & SITE BRIEFING NOTES', margin + 3.5, curY + 5.5);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(27, 35, 64);
    const wrappedNotes = doc.splitTextToSize(options.planNotes.trim(), contentW - 7);
    const maxLines = Math.max(3, Math.floor((boxH - 9) / 4));
    doc.text(wrappedNotes.slice(0, maxLines), margin + 3.5, curY + 10.5);
  }

  // PAGE 2+: Numbered Works Schedule & Attached Notes (matching map #1, #2, #3...)
  if (options.includeWorksSchedule && items.length > 0) {
    doc.addPage(format, orientation);
    drawPageHeader(`${title} — Works Schedule & Attached Notes`, subtitle);
    curY = margin + 20;

    // If plan notes were longer than Page 1 box, print full plan notes cleanly at top of Page 2
    if (hasNotesBlock && options.planNotes.trim().length > 360) {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(9.5);
      doc.setTextColor(47, 59, 105);
      doc.text('Full Work Plan & Briefing Notes', margin, curY);
      curY += 4.5;
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8.5);
      doc.setTextColor(27, 35, 64);
      const fullLines = doc.splitTextToSize(options.planNotes.trim(), contentW);
      for (const line of fullLines) {
        if (curY > pageH - margin - 12) {
          doc.addPage(format, orientation);
          drawPageHeader(`${title} — Work Plan Notes (cont.)`, subtitle);
          curY = margin + 20;
        }
        doc.text(line, margin, curY);
        curY += 4.2;
      }
      curY += 4;
    }

    const ensureSpace = (neededMm: number) => {
      if (curY + neededMm > pageH - margin - 8) {
        doc.addPage(format, orientation);
        drawPageHeader(`${title} — Works Schedule (cont.)`, subtitle);
        curY = margin + 20;
      }
    };

    for (const item of items) {
      const f = item.feature;
      const geomInfo =
        f.geometryType === 'area' && f.polygon.length >= 3
          ? `Area (${Math.round(computePolygonAreaSqM(f.polygon))} m²)`
          : f.geometryType === 'line' && f.polygon.length >= 2
          ? `Line (${Math.round(computePolylineLengthMeters(f.polygon))} m)`
          : 'Point';

      const featureNotesLines = f.notes
        ? doc.splitTextToSize(`Description: ${f.notes}`, contentW - 14)
        : [];
      const attachedToShow = options.includeAttachedNotes ? item.notes : [];

      const estimatedHeight =
        16 + featureNotesLines.length * 4 + attachedToShow.length * 10;
      ensureSpace(Math.min(55, estimatedHeight));

      // Item Header Bar
      doc.setFillColor(244, 245, 250);
      doc.setDrawColor(217, 221, 236);
      doc.roundedRect(margin, curY, contentW, 8, 1.5, 1.5, 'FD');

      // Number badge
      const hex = priorityColorHex(f.priority, f.status);
      const r = parseInt(hex.slice(1, 3), 16);
      const g = parseInt(hex.slice(3, 5), 16);
      const b = parseInt(hex.slice(5, 7), 16);
      doc.setFillColor(r, g, b);
      doc.circle(margin + 4.5, curY + 4, 3, 'F');
      doc.setTextColor(255, 255, 255);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8);
      doc.text(String(item.index), margin + 4.5, curY + 5, { align: 'center' });

      // Title + Meta
      doc.setTextColor(27, 35, 64);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(9.5);
      doc.text(`${f.code} — ${f.label}`.slice(0, 75), margin + 10, curY + 5.2);

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8);
      doc.setTextColor(67, 78, 114);
      const rightMeta = `${f.categoryOrType} · ${geomInfo} · ${f.status} · ${f.priority} Priority`;
      doc.text(rightMeta, pageW - margin - 3, curY + 5.2, { align: 'right' });

      curY += 11;

      // Location, Schedule & Occupancy line
      doc.setFontSize(8);
      doc.setTextColor(94, 105, 142);
      const sched = formatFeatureScheduleLabel(f.startDate, f.endDate);
      const occTag = item.occupancy?.isShortStayOccupied
        ? '  |  LIVE GUEST ON SITE TODAY'
        : item.occupancy?.hasPendingArrival || item.occupancy?.hasCheckedInArrival
        ? '  |  GUEST ARRIVING TODAY'
        : '';
      doc.text(
        `Precinct: ${f.precinct}  |  GPS: ${f.dms}  |  Schedule: ${sched}${occTag}`,
        margin + 4,
        curY
      );
      curY += 4.5;

      // Feature notes
      if (featureNotesLines.length > 0) {
        doc.setTextColor(27, 35, 64);
        doc.setFontSize(8.5);
        for (const line of featureNotesLines) {
          ensureSpace(6);
          doc.text(line, margin + 4, curY);
          curY += 4;
        }
      }

      // Attached Works Notes
      if (attachedToShow.length > 0) {
        curY += 1;
        for (const note of attachedToShow) {
          const noteHead = `[${note.workType} · ${note.status} · ${note.priority}${
            note.targetDate ? ` · Target ${note.targetDate}` : ''
          }] ${note.title}`;
          const noteBodyLines = doc.splitTextToSize(note.body, contentW - 14);
          ensureSpace(8 + noteBodyLines.length * 3.8);

          doc.setFont('helvetica', 'bold');
          doc.setFontSize(8);
          doc.setTextColor(47, 59, 105);
          doc.text(`• ${noteHead}`, margin + 6, curY);
          curY += 4;

          doc.setFont('helvetica', 'normal');
          doc.setTextColor(67, 78, 114);
          for (const bl of noteBodyLines) {
            ensureSpace(5);
            doc.text(bl, margin + 9, curY);
            curY += 3.8;
          }
          curY += 1;
        }
      }

      curY += 3;
    }
  }

  // Page numbers footer
  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(123, 132, 166);
    doc.text(
      `${options.propertyName} · Park Planning & Works Map`,
      margin,
      pageH - 5
    );
    doc.text(`Page ${p} of ${totalPages}`, pageW - margin, pageH - 5, { align: 'right' });
  }

  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  const fileName = `${slug || 'park-planning-map'}-${options.mapViewDate}.pdf`;
  doc.save(fileName);
  return fileName;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Prints the annotated map, custom plan notes, and numbered works & notes schedule
 * using a hidden same-origin iframe (avoids window.open popups and works inside AI Studio iframe).
 */
export function printParkPlanningMap(params: {
  renderedMap: RenderedMapExportImage;
  options: MapExportOptions;
  items: NumberedMapPlanItem[];
}): void {
  const { renderedMap, options, items } = params;
  const isPortrait = options.pageFormat === 'a4-portrait';
  const pageSizeCss =
    options.pageFormat === 'a3-landscape'
      ? 'A3 landscape'
      : isPortrait
      ? 'A4 portrait'
      : 'A4 landscape';

  const title = escapeHtml(options.planTitle.trim() || 'Park Planning & Works Map');
  const subtitle = escapeHtml(
    options.planSubtitle.trim() ||
      `${options.propertyName} — ${items.length} plotted works item${items.length === 1 ? '' : 's'}`
  );
  const planNotesHtml = options.planNotes.trim()
    ? `<section class="notes-box">
        <h2>Work Plan &amp; Site Briefing Notes</h2>
        <div class="notes-body">${escapeHtml(options.planNotes.trim()).replace(/\n/g, '<br/>')}</div>
      </section>`
    : '';

  const scheduleHtml =
    options.includeWorksSchedule && items.length > 0
      ? `<section class="schedule-section">
          <h2>Works Schedule &amp; Attached Notes (${items.length})</h2>
          ${items
            .map((item) => {
              const f = item.feature;
              const color = priorityColorHex(f.priority, f.status);
              const geomInfo =
                f.geometryType === 'area' && f.polygon.length >= 3
                  ? `Area (${Math.round(computePolygonAreaSqM(f.polygon))} m²)`
                  : f.geometryType === 'line' && f.polygon.length >= 2
                  ? `Line (${Math.round(computePolylineLengthMeters(f.polygon))} m)`
                  : 'Point';
              const attachedHtml =
                options.includeAttachedNotes && item.notes.length > 0
                  ? `<ul class="attached-notes">${item.notes
                      .map(
                        (n) =>
                          `<li><strong>[${escapeHtml(n.workType)} · ${escapeHtml(
                            n.status
                          )} · ${escapeHtml(n.priority)}${
                            n.targetDate ? ` · Target ${escapeHtml(n.targetDate)}` : ''
                          }] ${escapeHtml(n.title)}:</strong> ${escapeHtml(n.body)}</li>`
                      )
                      .join('')}</ul>`
                  : '';
              return `<article class="work-card">
                <div class="work-head">
                  <div class="work-title">
                    <span class="badge" style="background:${color}">${item.index}</span>
                    <span>${escapeHtml(f.code)} — ${escapeHtml(f.label)}</span>
                  </div>
                  <div class="work-meta">${escapeHtml(f.categoryOrType)} · ${escapeHtml(
                    geomInfo
                  )} · ${escapeHtml(f.status)} · ${escapeHtml(f.priority)}</div>
                </div>
                <div class="work-sub">Precinct: ${escapeHtml(f.precinct)} | GPS: ${escapeHtml(
                  f.dms
                )} | Schedule: ${escapeHtml(
                  formatFeatureScheduleLabel(f.startDate, f.endDate)
                )}</div>
                ${
                  f.notes
                    ? `<div class="work-desc">${escapeHtml(f.notes).replace(/\n/g, '<br/>')}</div>`
                    : ''
                }
                ${attachedHtml}
              </article>`;
            })
            .join('')}
        </section>`
      : '';

  const html = `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <title>${title}</title>
    <style>
      @page { size: ${pageSizeCss}; margin: 10mm; }
      * { box-sizing: border-box; }
      body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; color: #1B2340; margin: 0; padding: 0; }
      .header { background: #1B2340; color: #fff; padding: 10px 14px; border-radius: 4px; display: flex; justify-content: space-between; align-items: flex-end; margin-bottom: 10px; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
      .header h1 { margin: 0; font-size: 16px; font-weight: 700; }
      .header .sub { font-size: 11px; opacity: 0.9; margin-top: 2px; }
      .header .meta { font-size: 10.5px; text-align: right; opacity: 0.9; }
      .map-frame { border: 1px solid #C2C8DF; border-radius: 4px; overflow: hidden; margin-bottom: 10px; background: #F8FAFC; }
      .map-frame img { display: block; width: 100%; max-height: ${isPortrait ? '145mm' : '125mm'}; object-fit: contain; }
      .notes-box { border: 1px solid #D9DDEC; background: #F8F9FC; border-radius: 4px; padding: 10px 12px; margin-bottom: 12px; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
      .notes-box h2 { margin: 0 0 6px; font-size: 11px; text-transform: uppercase; letter-spacing: 0.04em; color: #2F3B69; }
      .notes-body { font-size: 11px; line-height: 1.45; }
      .schedule-section { page-break-before: always; }
      .schedule-section h2 { font-size: 13px; margin: 0 0 8px; border-bottom: 2px solid #2F3B69; padding-bottom: 4px; }
      .work-card { border: 1px solid #D9DDEC; border-radius: 4px; padding: 8px 10px; margin-bottom: 8px; page-break-inside: avoid; }
      .work-head { display: flex; justify-content: space-between; align-items: center; gap: 8px; margin-bottom: 4px; }
      .work-title { font-weight: 700; font-size: 12px; display: flex; align-items: center; gap: 6px; }
      .badge { display: inline-flex; align-items: center; justify-content: center; width: 18px; height: 18px; border-radius: 999px; color: #fff; font-size: 10px; font-weight: 800; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
      .work-meta { font-size: 10.5px; color: #434E72; font-weight: 600; }
      .work-sub { font-size: 10px; color: #5E698E; margin-bottom: 4px; }
      .work-desc { font-size: 11px; line-height: 1.4; margin-bottom: 4px; }
      .attached-notes { margin: 4px 0 0 16px; padding: 0; font-size: 10.5px; line-height: 1.4; }
      .attached-notes li { margin-bottom: 3px; }
    </style>
  </head>
  <body>
    <div class="header">
      <div>
        <h1>${title}</h1>
        <div class="sub">${subtitle}</div>
      </div>
      <div class="meta">
        <div>Date: ${escapeHtml(options.mapViewDate)}</div>
        <div>Prepared by: ${escapeHtml(options.preparedBy)}</div>
      </div>
    </div>
    <div class="map-frame">
      <img src="${renderedMap.dataUrl}" alt="${title}" />
    </div>
    ${planNotesHtml}
    ${scheduleHtml}
  </body>
</html>`;

  const iframe = document.createElement('iframe');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  iframe.setAttribute('aria-hidden', 'true');
  document.body.appendChild(iframe);

  const cleanup = () => {
    window.setTimeout(() => {
      if (iframe.parentNode) {
        iframe.parentNode.removeChild(iframe);
      }
    }, 1500);
  };

  iframe.onload = () => {
    try {
      iframe.contentWindow?.focus();
      iframe.contentWindow?.print();
    } finally {
      cleanup();
    }
  };

  const doc = iframe.contentDocument || iframe.contentWindow?.document;
  if (doc) {
    doc.open();
    doc.write(html);
    doc.close();
  } else {
    cleanup();
  }
}
