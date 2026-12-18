import type { UnifiedParkFeature } from '../components/ParkFeatureListPanel';
import type { ParkWorksNote } from '../services/parkPlanningService';
import type { PlumbingPipeLine, PlumbingValveNode } from '../data/bridportPlumbingMains';
import type { ParkMapLayer } from '../services/parkMapLayerService';

export interface SiteBadgeStyle {
  bg: string;
  border: string;
  text: string;
  markerSymbol: string;
  siteType: 'powered' | 'camp' | 'annual' | 'entrance' | 'cabin' | 'facility' | 'works';
}

export function getSiteBadgeStyle(category: string): SiteBadgeStyle {
  switch (category) {
    case 'Camp Site':
      return {
        bg: '#15803D',
        border: '#DCFCE7',
        text: '#FFFFFF',
        markerSymbol: 'campsite',
        siteType: 'camp',
      };
    case 'Annual Site':
      return {
        bg: '#B45309',
        border: '#FEF3C7',
        text: '#FFFFFF',
        markerSymbol: 'home',
        siteType: 'annual',
      };
    case 'Entrance':
      return {
        bg: '#FACC15',
        border: '#991B1B',
        text: '#7F1D1D',
        markerSymbol: 'entrance',
        siteType: 'entrance',
      };
    case 'Cabin':
      return {
        bg: '#6D28D9',
        border: '#EDE9FE',
        text: '#FFFFFF',
        markerSymbol: 'lodging',
        siteType: 'cabin',
      };
    case 'Facility':
      return {
        bg: '#1E293B',
        border: '#F8FAFC',
        text: '#F8FAFC',
        markerSymbol: 'building',
        siteType: 'facility',
      };
    case 'Hazard / Tree':
      return {
        bg: '#DC2626',
        border: '#FEE2E2',
        text: '#FFFFFF',
        markerSymbol: 'danger',
        siteType: 'works',
      };
    case 'Utility / Service':
      return {
        bg: '#0F766E',
        border: '#CCFBF1',
        text: '#FFFFFF',
        markerSymbol: 'industrial',
        siteType: 'works',
      };
    case 'Infrastructure':
      return {
        bg: '#9333EA',
        border: '#F3E8FF',
        text: '#FFFFFF',
        markerSymbol: 'building',
        siteType: 'works',
      };
    case 'Upgrade Plan':
      return {
        bg: '#2563EB',
        border: '#DBEAFE',
        text: '#FFFFFF',
        markerSymbol: 'star',
        siteType: 'works',
      };
    case 'Signage / Access':
      return {
        bg: '#475569',
        border: '#F1F5F9',
        text: '#FFFFFF',
        markerSymbol: 'information',
        siteType: 'works',
      };
    case 'Works Zone':
    case 'Custom Marker':
      return {
        bg: '#D97706',
        border: '#FEF3C7',
        text: '#FFFFFF',
        markerSymbol: 'marker',
        siteType: 'works',
      };
    case 'Powered Site':
    default:
      return {
        bg: '#0284C7',
        border: '#E0F2FE',
        text: '#FFFFFF',
        markerSymbol: 'lodging',
        siteType: 'powered',
      };
  }
}

function escapeSvgText(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Generates a compact, crisp SVG data URI matching the exact numbered badge icon
 * rendered on the Park Planning Map for Powered Sites (#0284C7), Camp Sites (#15803D),
 * Annual Sites (#B45309), and other park features.
 */
export function buildSiteNumberBadgeSvgDataUri(code: string, style: SiteBadgeStyle): string {
  const cleanCode = code.trim() || '?';
  const width = Math.max(24, cleanCode.length * 7 + 12);
  const height = 18;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><rect x="0.75" y="0.75" width="${
    width - 1.5
  }" height="${height - 1.5}" rx="3" fill="${style.bg}" stroke="${
    style.border
  }" stroke-width="1.5"/><text x="${width / 2}" y="12.5" text-anchor="middle" font-family="ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace" font-size="10" font-weight="700" fill="${
    style.text
  }">${escapeSvgText(cleanCode)}</text></svg>`;
  return `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(svg)}`;
}

function triggerGeoJsonDownload(fileName: string, geojsonText: string): void {
  const blob = new Blob([geojsonText], {
    type: 'application/geo+json;charset=utf-8',
  });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
}

function slugifyFileSegment(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
}

function ensureClosedLinearRing(coords: [number, number][]): [number, number][] {
  if (coords.length < 3) return coords;
  const first = coords[0];
  const last = coords[coords.length - 1];
  if (first[0] === last[0] && first[1] === last[1]) {
    return coords;
  }
  return [...coords, [first[0], first[1]]];
}

export interface CampAndPoweredSitesGeoJsonResult {
  fileName: string;
  geojsonText: string;
  totalCount: number;
  poweredCount: number;
  campCount: number;
}

/**
 * Builds an RFC 7946 GeoJSON FeatureCollection containing all active Powered Sites
 * and Camp Sites from the Park Planning Map (including any live Firestore edits/relocations),
 * retaining site numbers, categories, simplestyle-spec marker properties, and numbered SVG badge icons.
 */
export function buildCampAndPoweredSitesGeoJson(
  activeParkFeatures: UnifiedParkFeature[],
  propertyName = 'Bridport Seaside Caravan Park'
): CampAndPoweredSitesGeoJsonResult {
  const siteFeatures = activeParkFeatures
    .filter(
      (f) => f.categoryOrType === 'Powered Site' || f.categoryOrType === 'Camp Site'
    )
    .sort((a, b) => {
      if (a.categoryOrType !== b.categoryOrType) {
        return a.categoryOrType === 'Powered Site' ? -1 : 1;
      }
      return a.code.localeCompare(b.code, undefined, { numeric: true });
    });

  let poweredCount = 0;
  let campCount = 0;

  const features = siteFeatures.map((f) => {
    const isCamp = f.categoryOrType === 'Camp Site';
    if (isCamp) campCount++;
    else poweredCount++;

    const style = getSiteBadgeStyle(f.categoryOrType);
    const lat = Number(f.lat.toFixed(7));
    const lng = Number(f.lng.toFixed(7));
    const iconSvgDataUri = buildSiteNumberBadgeSvgDataUri(f.code, style);

    const descParts = [
      `${f.label} (${f.categoryOrType})`,
      f.precinct ? `Precinct: ${f.precinct}` : '',
      `GPS: ${lat.toFixed(6)}, ${lng.toFixed(6)} (${f.dms})`,
      f.notes ? `Notes: ${f.notes}` : '',
    ].filter(Boolean);

    return {
      type: 'Feature' as const,
      id: f.id,
      geometry: {
        type: 'Point' as const,
        coordinates: [lng, lat] as [number, number],
      },
      properties: {
        id: f.id,
        siteNumber: f.code,
        code: f.code,
        name: f.label,
        title: f.label,
        category: f.categoryOrType,
        siteType: style.siteType,
        precinct: f.precinct,
        latitude: lat,
        longitude: lng,
        dms: f.dms,
        status: f.status,
        priority: f.priority,
        notes: f.notes || '',
        description: descParts.join('\n'),
        // simplestyle-spec properties (supported by geojson.io, Mapbox, Leaflet, QGIS)
        'marker-color': style.bg,
        'marker-size': 'small',
        'marker-symbol': style.markerSymbol,
        // Exact Park Planning Map badge styling & ready-to-render numbered SVG icon
        iconBg: style.bg,
        iconBorder: style.border,
        iconText: style.text,
        iconLabel: f.code,
        iconSvgDataUri,
      },
    };
  });

  const featureCollection = {
    type: 'FeatureCollection' as const,
    name: 'Bridport_Camp_And_Powered_Sites',
    metadata: {
      propertyName,
      source: 'Park Planning Map (includes live site positions & overrides)',
      crs: 'EPSG:4326 (WGS84)',
      exportedAt: new Date().toISOString(),
      counts: {
        total: features.length,
        poweredSites: poweredCount,
        campSites: campCount,
      },
      legend: {
        'Powered Site': {
          color: '#0284C7',
          border: '#E0F2FE',
          text: '#FFFFFF',
          markerSymbol: 'lodging',
        },
        'Camp Site': {
          color: '#15803D',
          border: '#DCFCE7',
          text: '#FFFFFF',
          markerSymbol: 'campsite',
        },
      },
    },
    features,
  };

  return {
    fileName: 'bridport-camp-and-powered-sites.geojson',
    geojsonText: JSON.stringify(featureCollection, null, 2),
    totalCount: features.length,
    poweredCount,
    campCount,
  };
}

export function downloadCampAndPoweredSitesGeoJson(
  activeParkFeatures: UnifiedParkFeature[],
  propertyName = 'Bridport Seaside Caravan Park'
): CampAndPoweredSitesGeoJsonResult {
  const result = buildCampAndPoweredSitesGeoJson(activeParkFeatures, propertyName);
  triggerGeoJsonDownload(result.fileName, result.geojsonText);
  return result;
}

export interface AnnualSitesGeoJsonResult {
  fileName: string;
  geojsonText: string;
  totalCount: number;
}

/**
 * Builds an RFC 7946 GeoJSON FeatureCollection containing all Annual Sites.
 */
export function buildAnnualSitesGeoJson(
  annualSites: UnifiedParkFeature[],
  propertyName = 'Bridport Seaside Caravan Park'
): AnnualSitesGeoJsonResult {
  const sorted = [...annualSites].sort((a, b) =>
    a.code.localeCompare(b.code, undefined, { numeric: true })
  );
  const style = getSiteBadgeStyle('Annual Site');

  const features = sorted.map((f) => {
    const lat = Number(f.lat.toFixed(7));
    const lng = Number(f.lng.toFixed(7));
    const iconSvgDataUri = buildSiteNumberBadgeSvgDataUri(f.code, style);
    const descParts = [
      `${f.label} (Annual Site)`,
      f.precinct ? `Precinct: ${f.precinct}` : '',
      `Status: ${f.status}`,
      `GPS: ${lat.toFixed(6)}, ${lng.toFixed(6)} (${f.dms})`,
      f.notes ? `Notes: ${f.notes}` : '',
    ].filter(Boolean);

    return {
      type: 'Feature' as const,
      id: f.id,
      geometry: {
        type: 'Point' as const,
        coordinates: [lng, lat] as [number, number],
      },
      properties: {
        id: f.id,
        siteNumber: f.code,
        code: f.code,
        name: f.label,
        title: f.label,
        category: 'Annual Site',
        siteType: 'annual',
        precinct: f.precinct,
        latitude: lat,
        longitude: lng,
        dms: f.dms,
        status: f.status,
        priority: f.priority,
        notes: f.notes || '',
        description: descParts.join('\n'),
        'marker-color': style.bg,
        'marker-size': 'small',
        'marker-symbol': style.markerSymbol,
        iconBg: style.bg,
        iconBorder: style.border,
        iconText: style.text,
        iconLabel: f.code,
        iconSvgDataUri,
      },
    };
  });

  const featureCollection = {
    type: 'FeatureCollection' as const,
    name: 'Bridport_Annual_Sites',
    metadata: {
      propertyName,
      source: 'Park Planning Map — Annual Sites',
      crs: 'EPSG:4326 (WGS84)',
      exportedAt: new Date().toISOString(),
      counts: {
        total: features.length,
        annualSites: features.length,
      },
      legend: {
        'Annual Site': {
          color: style.bg,
          border: style.border,
          text: style.text,
          markerSymbol: style.markerSymbol,
        },
      },
    },
    features,
  };

  return {
    fileName: `bridport-annual-sites-${new Date().toISOString().slice(0, 10)}.geojson`,
    geojsonText: JSON.stringify(featureCollection, null, 2),
    totalCount: features.length,
  };
}

export function downloadAnnualSitesGeoJson(
  annualSites: UnifiedParkFeature[],
  propertyName = 'Bridport Seaside Caravan Park'
): AnnualSitesGeoJsonResult {
  const result = buildAnnualSitesGeoJson(annualSites, propertyName);
  triggerGeoJsonDownload(result.fileName, result.geojsonText);
  return result;
}

export interface CurrentMapGeoJsonInput {
  propertyName?: string;
  mapFeatures: UnifiedParkFeature[];
  notesByFeatureId?: Map<string, ParkWorksNote[]>;
  plumbingPipes?: PlumbingPipeLine[];
  plumbingValves?: PlumbingValveNode[];
  customVectorLayers?: ParkMapLayer[];
  activeFilterLabel?: string;
  mapViewDate?: string;
}

export interface CurrentMapGeoJsonResult {
  fileName: string;
  geojsonText: string;
  totalCount: number;
  mapFeatureCount: number;
  plumbingCount: number;
  customLayerFeatureCount: number;
}

/**
 * Builds an RFC 7946 GeoJSON FeatureCollection mirroring the current Park Planning Map view:
 * all currently visible/filtered park features (Points, Lines, Area Polygons), plus any visible
 * plumbing mains/valves and visible custom vector layers (KML/GeoJSON/GPX), retaining icons,
 * site numbers, colours, notes, and simplestyle-spec properties.
 */
export function buildCurrentMapGeoJson(
  input: CurrentMapGeoJsonInput
): CurrentMapGeoJsonResult {
  const {
    propertyName = 'Bridport Seaside Caravan Park',
    mapFeatures,
    notesByFeatureId,
    plumbingPipes = [],
    plumbingValves = [],
    customVectorLayers = [],
    activeFilterLabel = 'All',
    mapViewDate,
  } = input;

  const features: Array<Record<string, unknown>> = [];

  // 1. Current filtered Park & Custom Works features (Points, Lines, Areas)
  for (const f of mapFeatures) {
    const style = getSiteBadgeStyle(f.categoryOrType);
    const lat = Number(f.lat.toFixed(7));
    const lng = Number(f.lng.toFixed(7));
    const attachedNotes = notesByFeatureId?.get(f.id) ?? [];
    const attachedNotesSummary = attachedNotes
      .map((n) => `[${n.status} · ${n.workType}] ${n.title}: ${n.body}`)
      .join('\n');
    const descParts = [
      `${f.label} (${f.categoryOrType})`,
      f.precinct ? `Precinct: ${f.precinct}` : '',
      `Status: ${f.status} · Priority: ${f.priority}`,
      f.startDate || f.endDate
        ? `Dates: ${f.startDate || '—'} to ${f.endDate || '—'}`
        : '',
      `GPS: ${lat.toFixed(6)}, ${lng.toFixed(6)} (${f.dms})`,
      f.notes ? `Notes: ${f.notes}` : '',
      attachedNotesSummary ? `Attached Notes:\n${attachedNotesSummary}` : '',
    ].filter(Boolean);

    const baseProps: Record<string, unknown> = {
      id: f.id,
      layer: f.kind === 'custom' ? `Custom — ${f.categoryOrType}` : f.categoryOrType,
      source: f.kind === 'custom' ? 'Custom Feature' : 'Park Feature',
      siteNumber: f.code,
      code: f.code,
      name: f.label,
      title: f.label,
      category: f.categoryOrType,
      geometryKind: f.geometryType,
      precinct: f.precinct,
      status: f.status,
      priority: f.priority,
      startDate: f.startDate || '',
      endDate: f.endDate || '',
      latitude: lat,
      longitude: lng,
      dms: f.dms,
      notes: f.notes || '',
      attachedNotesCount: attachedNotes.length,
      description: descParts.join('\n'),
    };

    if (f.geometryType === 'area' && f.polygon.length >= 3) {
      const ring = ensureClosedLinearRing(
        f.polygon.map((pt) => [Number(pt.lng.toFixed(7)), Number(pt.lat.toFixed(7))])
      );
      features.push({
        type: 'Feature',
        id: f.id,
        geometry: {
          type: 'Polygon',
          coordinates: [ring],
        },
        properties: {
          ...baseProps,
          stroke: style.bg,
          'stroke-width': 2.5,
          'stroke-opacity': 0.95,
          fill: style.bg,
          'fill-opacity': 0.28,
        },
      });
    } else if (f.geometryType === 'line' && f.polygon.length >= 2) {
      const coords = f.polygon.map((pt) => [
        Number(pt.lng.toFixed(7)),
        Number(pt.lat.toFixed(7)),
      ]);
      features.push({
        type: 'Feature',
        id: f.id,
        geometry: {
          type: 'LineString',
          coordinates: coords,
        },
        properties: {
          ...baseProps,
          stroke: style.bg,
          'stroke-width': 3,
          'stroke-opacity': 0.95,
        },
      });
    } else {
      const iconSvgDataUri = buildSiteNumberBadgeSvgDataUri(f.code, style);
      features.push({
        type: 'Feature',
        id: f.id,
        geometry: {
          type: 'Point',
          coordinates: [lng, lat],
        },
        properties: {
          ...baseProps,
          'marker-color': style.bg,
          'marker-size': 'small',
          'marker-symbol': style.markerSymbol,
          iconBg: style.bg,
          iconBorder: style.border,
          iconText: style.text,
          iconLabel: f.code,
          iconSvgDataUri,
        },
      });
    }
  }

  // 2. Visible Plumbing Mains pipes & valves
  let plumbingCount = 0;
  for (const pipe of plumbingPipes) {
    if (!pipe.points || pipe.points.length < 2) continue;
    plumbingCount++;
    features.push({
      type: 'Feature',
      id: `plumbing-pipe-${pipe.id}`,
      geometry: {
        type: 'LineString',
        coordinates: pipe.points.map((pt) => [
          Number(pt.lng.toFixed(7)),
          Number(pt.lat.toFixed(7)),
        ]),
      },
      properties: {
        id: pipe.id,
        layer: 'Plumbing Mains',
        source: 'Plumbing Layer',
        code: pipe.code || pipe.id,
        name: pipe.label,
        title: pipe.label,
        category: `Plumbing Pipe (${pipe.kind})`,
        diameterLabel: pipe.diameterLabel,
        precinct: pipe.precinct,
        notes: pipe.notes || '',
        description: `${pipe.label} (${pipe.diameterLabel})${pipe.notes ? `\n${pipe.notes}` : ''}`,
        stroke: pipe.color,
        'stroke-width': pipe.kind === 'main-100mm' ? 4 : 2.5,
        'stroke-opacity': 0.9,
      },
    });
  }

  for (const valve of plumbingValves) {
    plumbingCount++;
    const lat = Number(valve.lat.toFixed(7));
    const lng = Number(valve.lng.toFixed(7));
    const valveColor =
      valve.valveType === 'FC' || valve.valveType === 'FH' || valve.valveType === 'FHR'
        ? '#DC2626'
        : valve.valveType === 'SV'
        ? '#0284C7'
        : '#CA8A04';
    const valveStyle: SiteBadgeStyle = {
      bg: valveColor,
      border: '#FFFFFF',
      text: '#FFFFFF',
      markerSymbol: 'water',
      siteType: 'works',
    };
    features.push({
      type: 'Feature',
      id: `plumbing-valve-${valve.id}`,
      geometry: {
        type: 'Point',
        coordinates: [lng, lat],
      },
      properties: {
        id: valve.id,
        layer: 'Plumbing Valves',
        source: 'Plumbing Layer',
        code: valve.code,
        name: valve.label,
        title: `${valve.code} — ${valve.label}`,
        category: `Plumbing Valve (${valve.valveType})`,
        precinct: valve.precinct,
        isolatedSites: valve.isolatedSites.join(', '),
        isolationProcedure: valve.isolationProcedure || '',
        notes: valve.notes || '',
        description: [
          `${valve.code} — ${valve.label}`,
          valve.isolatedSites.length > 0
            ? `Isolated sites: ${valve.isolatedSites.join(', ')}`
            : '',
          valve.isolationProcedure ? `Isolation: ${valve.isolationProcedure}` : '',
          valve.notes ? `Notes: ${valve.notes}` : '',
        ]
          .filter(Boolean)
          .join('\n'),
        'marker-color': valveColor,
        'marker-size': 'small',
        'marker-symbol': 'water',
        iconBg: valveColor,
        iconBorder: '#FFFFFF',
        iconText: '#FFFFFF',
        iconLabel: valve.code,
        iconSvgDataUri: buildSiteNumberBadgeSvgDataUri(valve.code, valveStyle),
      },
    });
  }

  // 3. Visible Custom Vector Layers (KML, KMZ, GeoJSON, GPX)
  let customLayerFeatureCount = 0;
  for (const layer of customVectorLayers) {
    if (!layer.visible || layer.layerKind !== 'vector' || !Array.isArray(layer.vectorItems)) {
      continue;
    }
    const layerColor = layer.color || '#0284C7';
    const layerOpacity = typeof layer.opacity === 'number' ? layer.opacity : 0.85;

    for (const item of layer.vectorItems) {
      if (!item.points || item.points.length === 0) continue;
      const itemColor = item.color || layerColor;

      if (item.kind === 'point') {
        const pt = item.points[0];
        customLayerFeatureCount++;
        const ptStyle: SiteBadgeStyle = {
          bg: itemColor,
          border: '#FFFFFF',
          text: '#FFFFFF',
          markerSymbol: 'marker',
          siteType: 'works',
        };
        features.push({
          type: 'Feature',
          id: `layer-${layer.id}-${item.id}`,
          geometry: {
            type: 'Point',
            coordinates: [Number(pt.lng.toFixed(7)), Number(pt.lat.toFixed(7))],
          },
          properties: {
            id: item.id,
            layer: layer.name,
            source: `Custom Layer (${layer.sourceFormat.toUpperCase()})`,
            name: item.name || layer.name,
            title: item.name || layer.name,
            category: layer.name,
            description: item.description || '',
            'marker-color': itemColor,
            'marker-size': 'small',
            'marker-symbol': 'marker',
            iconBg: itemColor,
            iconBorder: '#FFFFFF',
            iconText: '#FFFFFF',
            iconLabel: (item.name || 'PT').slice(0, 8),
            iconSvgDataUri: buildSiteNumberBadgeSvgDataUri(
              (item.name || 'PT').slice(0, 8),
              ptStyle
            ),
          },
        });
      } else if (item.kind === 'line' && item.points.length >= 2) {
        customLayerFeatureCount++;
        features.push({
          type: 'Feature',
          id: `layer-${layer.id}-${item.id}`,
          geometry: {
            type: 'LineString',
            coordinates: item.points.map((p) => [
              Number(p.lng.toFixed(7)),
              Number(p.lat.toFixed(7)),
            ]),
          },
          properties: {
            id: item.id,
            layer: layer.name,
            source: `Custom Layer (${layer.sourceFormat.toUpperCase()})`,
            name: item.name || layer.name,
            title: item.name || layer.name,
            category: layer.name,
            description: item.description || '',
            stroke: itemColor,
            'stroke-width': item.strokeWidth || 3,
            'stroke-opacity': layerOpacity,
          },
        });
      } else if (item.kind === 'polygon' && item.points.length >= 3) {
        customLayerFeatureCount++;
        const ring = ensureClosedLinearRing(
          item.points.map((p) => [Number(p.lng.toFixed(7)), Number(p.lat.toFixed(7))])
        );
        features.push({
          type: 'Feature',
          id: `layer-${layer.id}-${item.id}`,
          geometry: {
            type: 'Polygon',
            coordinates: [ring],
          },
          properties: {
            id: item.id,
            layer: layer.name,
            source: `Custom Layer (${layer.sourceFormat.toUpperCase()})`,
            name: item.name || layer.name,
            title: item.name || layer.name,
            category: layer.name,
            description: item.description || '',
            stroke: itemColor,
            'stroke-width': item.strokeWidth || 2.5,
            'stroke-opacity': layerOpacity,
            fill: itemColor,
            'fill-opacity':
              typeof item.fillOpacity === 'number'
                ? item.fillOpacity
                : Math.min(0.45, layerOpacity * 0.4),
          },
        });
      }
    }
  }

  const dateSlug = (mapViewDate || new Date().toISOString().slice(0, 10)).slice(0, 10);
  const filterSlug =
    activeFilterLabel && activeFilterLabel !== 'All'
      ? `-${slugifyFileSegment(activeFilterLabel)}`
      : '';
  const fileName = `bridport-park-map${filterSlug}-${dateSlug}.geojson`;

  const featureCollection = {
    type: 'FeatureCollection' as const,
    name: `${propertyName} — Current Map`,
    metadata: {
      propertyName,
      source: 'Park Planning Map (Current Map View)',
      activeFilter: activeFilterLabel,
      mapViewDate: dateSlug,
      crs: 'EPSG:4326 (WGS84)',
      exportedAt: new Date().toISOString(),
      counts: {
        total: features.length,
        mapFeatures: mapFeatures.length,
        plumbingItems: plumbingCount,
        customLayerFeatures: customLayerFeatureCount,
      },
    },
    features,
  };

  return {
    fileName,
    geojsonText: JSON.stringify(featureCollection, null, 2),
    totalCount: features.length,
    mapFeatureCount: mapFeatures.length,
    plumbingCount,
    customLayerFeatureCount,
  };
}

export function downloadCurrentMapGeoJson(
  input: CurrentMapGeoJsonInput
): CurrentMapGeoJsonResult {
  const result = buildCurrentMapGeoJson(input);
  triggerGeoJsonDownload(result.fileName, result.geojsonText);
  return result;
}
