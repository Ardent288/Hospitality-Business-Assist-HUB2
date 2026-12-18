/**
 * Shared Georeferenced Points of Interest (POI) & Ground Control Points (GCP) Service.
 *
 * Points of Interest and Ground Control Points share this single underlying data store.
 * Ground Control Points are POI records with category === 'Ground Control Point' and
 * an attached `surveyControl` record.
 *
 * Flight waypoints remain completely separate (stored under `hba.bridport.droneFlightPlans.v1`).
 */

export type PoiCategory =
  | '360 Photo Location'
  | 'Street View Photo Location'
  | 'Drone Photo Location'
  | 'Ground Control Point'
  | 'Survey Reference Point'
  | 'Site Photograph'
  | 'Infrastructure'
  | 'Inspection Location'
  | 'Other';

export const DEFAULT_POI_CATEGORIES: PoiCategory[] = [
  '360 Photo Location',
  'Street View Photo Location',
  'Drone Photo Location',
  'Ground Control Point',
  'Survey Reference Point',
  'Site Photograph',
  'Infrastructure',
  'Inspection Location',
  'Other',
];

export type GcpVerificationStatus = 'Proposed' | 'Measured' | 'Verified' | 'Retired';
export type CoordinateSource = 'GPS' | 'Manual' | 'Map' | 'Photo EXIF' | 'Import';

export interface PoiPhotoAttachment {
  id: string;
  name: string;
  dataUrl: string;
  addedAt: string;
  exifExtracted?: boolean;
}

export interface SurveyControlInfo {
  gcpId: string;
  gcpRefNumber?: string; // legacy alias
  easting?: string; // preserved exact string precision (e.g. "531200.453")
  northing?: string; // preserved exact string precision (e.g. "5461150.802")
  elevation?: string; // preserved exact string precision (e.g. "4.852")
  horizontalCrs: string; // e.g. 'GDA2020 / MGA Zone 55' or user-specified — never silently assumed
  epsgCode: string; // e.g. 'EPSG:7855'
  verticalDatum: string; // e.g. 'AHD'
  surveyMethod: string; // e.g. 'RTK GNSS', 'Total Station'
  equipment: string; // e.g. 'Trimble R12i'
  horizontalAccuracy?: string; // e.g. '0.015' (m)
  verticalAccuracy?: string; // e.g. '0.025' (m)
  surveyDate: string; // YYYY-MM-DD
  surveyOperator: string;
  controlDescription: string;
  controlPhotoUrl?: string;
  controlPhotoName?: string;
  verificationStatus: GcpVerificationStatus;
  verificationDate: string;
  verificationNotes: string;
  displayDerivedFromProjected?: boolean;
}

export interface PointOfInterest {
  id: string;
  name: string;
  category: string;
  description: string;
  referenceNumber: string;
  projectId: string;
  projectName: string;
  lat: number;
  lng: number;
  rawLatitude?: string; // preserves exact user-entered decimal string
  rawLongitude?: string; // preserves exact user-entered decimal string
  elevation?: number;
  rawElevation?: string;
  crs: string; // original CRS / datum string (never silently overwritten)
  coordinateSource: CoordinateSource;
  coordinateAccuracy?: number; // reported accuracy in meters (e.g. from device GPS)
  reportedAccuracy?: number; // legacy alias kept in sync
  verticalAccuracy?: number;
  dateRecorded: string; // YYYY-MM-DD
  photos: PoiPhotoAttachment[];
  photoUrl?: string; // primary photo preview / legacy alias
  webUrl?: string; // 360 viewer / external URL
  pano360Url?: string; // 360 photo viewer URL
  streetViewUrl?: string;
  notes: string;
  equipment?: string;
  operator?: string;
  tags: string[];
  surveyControl?: SurveyControlInfo;
  createdAt: string;
  updatedAt: string;
  createdByName: string;
}

export const POI_STORAGE_KEY = 'hba.bridport.poiSystem.v1';
const CUSTOM_CATEGORIES_KEY = 'hba.bridport.poiCustomCategories.v1';

const INITIAL_DEFAULT_POIS: PointOfInterest[] = [
  {
    id: 'poi-1',
    name: 'GCP 1 - Main Northern Entrance Gate',
    category: 'Ground Control Point',
    description:
      'Primary survey control marker established at Entrance 6 gate pillar for drone photogrammetry and orthomosaic registration.',
    referenceNumber: 'BSCP-GCP-01',
    projectId: 'bridport-orthomosaic-2026',
    projectName: 'Bridport Drone Orthomosaic 2026',
    lat: -40.991028,
    lng: 147.389431,
    rawLatitude: '-40.991028',
    rawLongitude: '147.389431',
    elevation: 4.85,
    rawElevation: '4.850',
    crs: 'GDA2020 / MGA Zone 55',
    coordinateSource: 'Manual',
    coordinateAccuracy: 0.012,
    reportedAccuracy: 0.012,
    verticalAccuracy: 0.018,
    dateRecorded: '2026-06-10',
    photos: [],
    notes: 'Brass survey mark set flush in concrete pillar base; clear sky view.',
    equipment: 'Trimble R12i RTK GNSS',
    operator: 'A. Surveyor (TasSurveys)',
    tags: ['GCP', 'Survey', 'North Precinct'],
    surveyControl: {
      gcpId: 'BSCP-GCP-01',
      gcpRefNumber: 'BSCP-GCP-01',
      easting: '532772.450',
      northing: '5462141.800',
      elevation: '4.850',
      horizontalCrs: 'GDA2020 / MGA Zone 55',
      epsgCode: 'EPSG:7855',
      verticalDatum: 'AHD',
      surveyMethod: 'RTK GNSS',
      equipment: 'Trimble R12i',
      horizontalAccuracy: '0.012',
      verticalAccuracy: '0.018',
      surveyDate: '2026-06-10',
      surveyOperator: 'A. Surveyor',
      controlDescription: 'Brass disc set in concrete driveway foundation at Entrance 6',
      verificationStatus: 'Verified',
      verificationDate: '2026-06-12',
      verificationNotes: 'Checked against AUSGeoid2020. Residuals < 1.5 cm.',
    },
    createdAt: '2026-06-10T02:00:00.000Z',
    updatedAt: '2026-06-12T04:15:00.000Z',
    createdByName: 'Admin User',
  },
  {
    id: 'poi-2',
    name: '360 Tour - Main Amenities & Camp Kitchen',
    category: '360 Photo Location',
    description:
      'High-resolution equirectangular 360-degree photo capture of the central amenities block and camp kitchen.',
    referenceNumber: 'PANO-360-01',
    projectId: 'park-virtual-tour-2026',
    projectName: 'Park Virtual Tour 2026',
    lat: -40.99245,
    lng: 147.38912,
    rawLatitude: '-40.992450',
    rawLongitude: '147.389120',
    elevation: 3.5,
    rawElevation: '3.5',
    crs: 'WGS84',
    coordinateSource: 'GPS',
    coordinateAccuracy: 2.5,
    reportedAccuracy: 2.5,
    dateRecorded: '2026-08-14',
    photos: [],
    webUrl: '',
    pano360Url: '',
    notes: 'Captured at 1.6m tripod height facing northeast toward foreshore.',
    equipment: 'Insta360 One RS 1-Inch 360',
    operator: 'HBA Media Team',
    tags: ['360', 'Virtual Tour', 'Amenities'],
    createdAt: '2026-08-14T01:30:00.000Z',
    updatedAt: '2026-08-14T01:30:00.000Z',
    createdByName: 'Admin User',
  },
  {
    id: 'poi-3',
    name: 'Drone Photo Point - Foreshore Lookout',
    category: 'Drone Photo Location',
    description:
      'Reference aerial photography vantage point overlooking coastal powered sites and foreshore access.',
    referenceNumber: 'DRN-PHO-01',
    projectId: 'bridport-orthomosaic-2026',
    projectName: 'Bridport Drone Orthomosaic 2026',
    lat: -40.9941,
    lng: 147.3888,
    rawLatitude: '-40.994100',
    rawLongitude: '147.388800',
    elevation: 2.9,
    rawElevation: '2.9',
    crs: 'WGS84',
    coordinateSource: 'Map',
    dateRecorded: '2026-09-01',
    photos: [],
    notes: 'Clear visual line of sight; confirm wind speed below 10 m/s.',
    equipment: 'DJI Mavic 3 Pro',
    operator: 'Flight Ops',
    tags: ['Drone', 'Foreshore', 'Photography'],
    createdAt: '2026-09-01T03:00:00.000Z',
    updatedAt: '2026-09-01T03:00:00.000Z',
    createdByName: 'Admin User',
  },
];

function normalizePoiRecord(raw: Partial<PointOfInterest>): PointOfInterest | null {
  const lat = Number(raw.lat);
  const lng = Number(raw.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
    return null;
  }
  const nowIso = new Date().toISOString();
  const accuracy =
    raw.coordinateAccuracy !== undefined
      ? Number(raw.coordinateAccuracy)
      : raw.reportedAccuracy !== undefined
      ? Number(raw.reportedAccuracy)
      : undefined;

  const existingPhotos: PoiPhotoAttachment[] = Array.isArray(raw.photos)
    ? raw.photos.filter((p) => p && typeof p.dataUrl === 'string')
    : [];
  if (existingPhotos.length === 0 && raw.photoUrl) {
    existingPhotos.push({
      id: `photo-legacy-${raw.id ?? Date.now()}`,
      name: 'Attached photograph',
      dataUrl: raw.photoUrl,
      addedAt: raw.updatedAt ?? nowIso,
    });
  }

  let surveyControl: SurveyControlInfo | undefined = undefined;
  if (raw.category === 'Ground Control Point' || raw.surveyControl) {
    const sc = raw.surveyControl as Partial<SurveyControlInfo> | undefined;
    const validStatuses: GcpVerificationStatus[] = ['Proposed', 'Measured', 'Verified', 'Retired'];
    const rawStatus = sc?.verificationStatus;
    const verificationStatus: GcpVerificationStatus =
      rawStatus && validStatuses.includes(rawStatus) ? rawStatus : 'Proposed';

    if (raw.category === 'Ground Control Point' || sc) {
      const gcpId = (sc?.gcpId || sc?.gcpRefNumber || raw.referenceNumber || 'GCP-01').trim();
      surveyControl = {
        gcpId,
        gcpRefNumber: gcpId,
        easting:
          sc?.easting !== undefined && sc?.easting !== null && String(sc.easting).trim() !== ''
            ? String(sc.easting)
            : '',
        northing:
          sc?.northing !== undefined && sc?.northing !== null && String(sc.northing).trim() !== ''
            ? String(sc.northing)
            : '',
        elevation:
          sc?.elevation !== undefined && sc?.elevation !== null && String(sc.elevation).trim() !== ''
            ? String(sc.elevation)
            : raw.rawElevation ?? (raw.elevation !== undefined ? String(raw.elevation) : ''),
        horizontalCrs: sc?.horizontalCrs ?? '',
        epsgCode: sc?.epsgCode ?? '',
        verticalDatum: sc?.verticalDatum ?? '',
        surveyMethod: sc?.surveyMethod ?? '',
        equipment: sc?.equipment ?? '',
        horizontalAccuracy:
          sc?.horizontalAccuracy !== undefined && sc?.horizontalAccuracy !== null
            ? String(sc.horizontalAccuracy)
            : '',
        verticalAccuracy:
          sc?.verticalAccuracy !== undefined && sc?.verticalAccuracy !== null
            ? String(sc.verticalAccuracy)
            : '',
        surveyDate: sc?.surveyDate ?? '',
        surveyOperator: sc?.surveyOperator ?? '',
        controlDescription: sc?.controlDescription ?? '',
        controlPhotoUrl: sc?.controlPhotoUrl ?? '',
        controlPhotoName: sc?.controlPhotoName ?? '',
        verificationStatus,
        verificationDate: sc?.verificationDate ?? '',
        verificationNotes: sc?.verificationNotes ?? '',
        displayDerivedFromProjected: Boolean(sc?.displayDerivedFromProjected),
      };
    }
  }

  const projectName = (raw.projectName || raw.projectId || '').trim();
  const projectId = (raw.projectId || projectName || '').trim();
  const panoUrl = (raw.pano360Url || raw.webUrl || '').trim();

  return {
    id: raw.id || `poi-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    name: (raw.name || 'Untitled Point').trim(),
    category: (raw.category || 'Other').trim(),
    description: (raw.description || '').trim(),
    referenceNumber: (raw.referenceNumber || surveyControl?.gcpId || '').trim(),
    projectId,
    projectName,
    lat,
    lng,
    rawLatitude: raw.rawLatitude ?? String(lat),
    rawLongitude: raw.rawLongitude ?? String(lng),
    elevation:
      raw.elevation !== undefined && Number.isFinite(Number(raw.elevation))
        ? Number(raw.elevation)
        : undefined,
    rawElevation:
      raw.rawElevation ?? (raw.elevation !== undefined ? String(raw.elevation) : undefined),
    crs: raw.crs !== undefined ? String(raw.crs) : '',
    coordinateSource: raw.coordinateSource || 'Manual',
    coordinateAccuracy: Number.isFinite(accuracy as number) ? accuracy : undefined,
    reportedAccuracy: Number.isFinite(accuracy as number) ? accuracy : undefined,
    verticalAccuracy:
      raw.verticalAccuracy !== undefined && Number.isFinite(Number(raw.verticalAccuracy))
        ? Number(raw.verticalAccuracy)
        : undefined,
    dateRecorded: raw.dateRecorded || nowIso.slice(0, 10),
    photos: existingPhotos,
    photoUrl: existingPhotos[0]?.dataUrl || raw.photoUrl || '',
    webUrl: panoUrl,
    pano360Url: panoUrl,
    streetViewUrl: (raw.streetViewUrl || '').trim(),
    notes: (raw.notes || '').trim(),
    equipment: (raw.equipment || '').trim(),
    operator: (raw.operator || '').trim(),
    tags: Array.isArray(raw.tags) ? raw.tags.map((t) => String(t).trim()).filter(Boolean) : [],
    surveyControl,
    createdAt: raw.createdAt || nowIso,
    updatedAt: raw.updatedAt || nowIso,
    createdByName: raw.createdByName || 'HBA Operator',
  };
}

function escapeCsv(val: unknown): string {
  const s = String(val ?? '');
  if (s.includes(',') || s.includes('"') || s.includes('\n') || s.includes('\r')) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/** RFC-4180 CSV parser supporting quoted newlines and escaped quotes. */
function parseCsvRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const next = text[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        field += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
    } else {
      if (ch === '"') {
        inQuotes = true;
      } else if (ch === ',') {
        row.push(field);
        field = '';
      } else if (ch === '\r' && next === '\n') {
        row.push(field);
        rows.push(row);
        row = [];
        field = '';
        i++;
      } else if (ch === '\n' || ch === '\r') {
        row.push(field);
        rows.push(row);
        row = [];
        field = '';
      } else {
        field += ch;
      }
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.some((cell) => cell.trim() !== ''));
}

export interface PoiImportResult {
  imported: PointOfInterest[];
  skipped: number;
  warnings: string[];
}

export const poiSystemService = {
  loadStoredPoints(): PointOfInterest[] {
    try {
      const raw = window.localStorage.getItem(POI_STORAGE_KEY);
      if (raw === null) {
        window.localStorage.setItem(POI_STORAGE_KEY, JSON.stringify(INITIAL_DEFAULT_POIS));
        return INITIAL_DEFAULT_POIS;
      }
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) {
        return INITIAL_DEFAULT_POIS;
      }
      return parsed
        .map((item) => normalizePoiRecord(item))
        .filter((item): item is PointOfInterest => item !== null);
    } catch {
      return INITIAL_DEFAULT_POIS;
    }
  },

  saveStoredPoints(points: PointOfInterest[]): void {
    try {
      window.localStorage.setItem(POI_STORAGE_KEY, JSON.stringify(points));
    } catch (err) {
      console.error('Failed to save POIs to localStorage:', err);
    }
  },

  loadCustomCategories(): string[] {
    try {
      const raw = window.localStorage.getItem(CUSTOM_CATEGORIES_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed)
        ? parsed.map((c) => String(c).trim()).filter(Boolean)
        : [];
    } catch {
      return [];
    }
  },

  saveCustomCategories(categories: string[]): void {
    try {
      const unique = Array.from(
        new Set(
          categories
            .map((c) => c.trim())
            .filter((c) => c && !DEFAULT_POI_CATEGORIES.includes(c as PoiCategory))
        )
      );
      window.localStorage.setItem(CUSTOM_CATEGORIES_KEY, JSON.stringify(unique));
    } catch {
      // Ignore storage errors
    }
  },

  exportGeoJson(points: PointOfInterest[]): string {
    const features = points.map((p) => ({
      type: 'Feature',
      geometry: {
        type: 'Point',
        coordinates:
          p.elevation !== undefined ? [p.lng, p.lat, p.elevation] : [p.lng, p.lat],
      },
      properties: {
        id: p.id,
        name: p.name,
        category: p.category,
        description: p.description,
        referenceNumber: p.referenceNumber,
        projectId: p.projectId,
        projectName: p.projectName,
        rawLatitude: p.rawLatitude ?? String(p.lat),
        rawLongitude: p.rawLongitude ?? String(p.lng),
        elevation: p.elevation ?? null,
        rawElevation: p.rawElevation ?? null,
        crs: p.crs,
        coordinateSource: p.coordinateSource,
        coordinateAccuracy: p.coordinateAccuracy ?? null,
        dateRecorded: p.dateRecorded,
        pano360Url: p.pano360Url ?? '',
        streetViewUrl: p.streetViewUrl ?? '',
        webUrl: p.webUrl ?? p.pano360Url ?? '',
        notes: p.notes,
        equipment: p.equipment ?? '',
        tags: p.tags,
        surveyControl: p.surveyControl
          ? {
              ...p.surveyControl,
              // Omit large embedded base64 data from GeoJSON if huge; retain URL/name
              controlPhotoName: p.surveyControl.controlPhotoName ?? '',
            }
          : null,
        createdAt: p.createdAt,
        updatedAt: p.updatedAt,
        createdByName: p.createdByName,
      },
    }));

    return JSON.stringify(
      {
        type: 'FeatureCollection',
        name: 'Bridport_Points_Of_Interest_And_GCPs',
        exportedAt: new Date().toISOString(),
        features,
      },
      null,
      2
    );
  },

  exportCsv(points: PointOfInterest[]): string {
    const headers = [
      'id',
      'name',
      'category',
      'referenceNumber',
      'projectName',
      'latitude',
      'longitude',
      'elevation',
      'crs',
      'coordinateSource',
      'coordinateAccuracy',
      'dateRecorded',
      'description',
      'notes',
      'pano360Url',
      'streetViewUrl',
      'equipment',
      'tags',
      'gcpId',
      'easting',
      'northing',
      'gcpElevation',
      'horizontalCrs',
      'epsgCode',
      'verticalDatum',
      'surveyMethod',
      'surveyEquipment',
      'horizontalAccuracy',
      'verticalAccuracy',
      'surveyDate',
      'surveyOperator',
      'controlDescription',
      'verificationStatus',
      'verificationDate',
      'verificationNotes',
    ];

    const rows = points.map((p) => {
      const sc = p.surveyControl;
      return [
        escapeCsv(p.id),
        escapeCsv(p.name),
        escapeCsv(p.category),
        escapeCsv(p.referenceNumber),
        escapeCsv(p.projectName),
        escapeCsv(p.rawLatitude ?? p.lat),
        escapeCsv(p.rawLongitude ?? p.lng),
        escapeCsv(p.rawElevation ?? p.elevation ?? ''),
        escapeCsv(p.crs),
        escapeCsv(p.coordinateSource),
        escapeCsv(p.coordinateAccuracy ?? ''),
        escapeCsv(p.dateRecorded),
        escapeCsv(p.description),
        escapeCsv(p.notes),
        escapeCsv(p.pano360Url ?? p.webUrl ?? ''),
        escapeCsv(p.streetViewUrl ?? ''),
        escapeCsv(p.equipment ?? ''),
        escapeCsv(p.tags.join('; ')),
        escapeCsv(sc?.gcpId ?? ''),
        escapeCsv(sc?.easting ?? ''),
        escapeCsv(sc?.northing ?? ''),
        escapeCsv(sc?.elevation ?? ''),
        escapeCsv(sc?.horizontalCrs ?? ''),
        escapeCsv(sc?.epsgCode ?? ''),
        escapeCsv(sc?.verticalDatum ?? ''),
        escapeCsv(sc?.surveyMethod ?? ''),
        escapeCsv(sc?.equipment ?? ''),
        escapeCsv(sc?.horizontalAccuracy ?? ''),
        escapeCsv(sc?.verticalAccuracy ?? ''),
        escapeCsv(sc?.surveyDate ?? ''),
        escapeCsv(sc?.surveyOperator ?? ''),
        escapeCsv(sc?.controlDescription ?? ''),
        escapeCsv(sc?.verificationStatus ?? ''),
        escapeCsv(sc?.verificationDate ?? ''),
        escapeCsv(sc?.verificationNotes ?? ''),
      ];
    });

    return [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
  },

  exportKml(points: PointOfInterest[], documentName = 'Bridport Points of Interest & GCPs'): string {
    const placemarks = points
      .map((p) => {
        const isGcp = p.category === 'Ground Control Point';
        const styleId = isGcp ? '#poi-style-gcp' : '#poi-style-general';
        const sc = p.surveyControl;
        const descLines = [
          `Category: ${p.category}`,
          p.referenceNumber ? `Reference: ${p.referenceNumber}` : '',
          p.projectName ? `Project: ${p.projectName}` : '',
          `Coordinates: ${p.rawLatitude ?? p.lat}, ${p.rawLongitude ?? p.lng}`,
          p.crs ? `CRS: ${p.crs}` : '',
          `Source: ${p.coordinateSource}${
            p.coordinateAccuracy !== undefined ? ` (±${p.coordinateAccuracy}m)` : ''
          }`,
          p.description ? `Description: ${p.description}` : '',
          p.notes ? `Notes: ${p.notes}` : '',
          p.pano360Url ? `360 Viewer URL: ${p.pano360Url}` : '',
          p.streetViewUrl ? `Street View URL: ${p.streetViewUrl}` : '',
          sc ? `GCP ID: ${sc.gcpId}` : '',
          sc?.easting || sc?.northing ? `Grid (E, N): ${sc.easting ?? ''}, ${sc.northing ?? ''}` : '',
          sc?.horizontalCrs ? `Survey CRS: ${sc.horizontalCrs} ${sc.epsgCode || ''}`.trim() : '',
          sc?.verticalDatum ? `Vertical Datum: ${sc.verticalDatum}` : '',
          sc?.verificationStatus ? `Verification Status: ${sc.verificationStatus}` : '',
          sc?.horizontalAccuracy || sc?.verticalAccuracy
            ? `Survey Accuracy: H ±${sc.horizontalAccuracy || '?'}m / V ±${sc.verticalAccuracy || '?'}m`
            : '',
        ].filter(Boolean);

        const extPairs: Array<[string, string]> = [
          ['id', p.id],
          ['category', p.category],
          ['referenceNumber', p.referenceNumber],
          ['projectName', p.projectName],
          ['crs', p.crs],
          ['coordinateSource', p.coordinateSource],
          ['coordinateAccuracy', p.coordinateAccuracy !== undefined ? String(p.coordinateAccuracy) : ''],
          ['dateRecorded', p.dateRecorded],
          ['pano360Url', p.pano360Url ?? ''],
          ['streetViewUrl', p.streetViewUrl ?? ''],
          ['notes', p.notes],
        ];

        if (sc) {
          extPairs.push(
            ['gcpId', sc.gcpId],
            ['easting', sc.easting ?? ''],
            ['northing', sc.northing ?? ''],
            ['horizontalCrs', sc.horizontalCrs],
            ['epsgCode', sc.epsgCode],
            ['verticalDatum', sc.verticalDatum],
            ['surveyMethod', sc.surveyMethod],
            ['surveyEquipment', sc.equipment],
            ['horizontalAccuracy', sc.horizontalAccuracy ?? ''],
            ['verticalAccuracy', sc.verticalAccuracy ?? ''],
            ['surveyDate', sc.surveyDate],
            ['surveyOperator', sc.surveyOperator],
            ['verificationStatus', sc.verificationStatus],
            ['verificationDate', sc.verificationDate],
            ['verificationNotes', sc.verificationNotes]
          );
        }

        const extXml = extPairs
          .filter(([, val]) => val !== '')
          .map(
            ([k, v]) =>
              `          <Data name="${escapeXml(k)}"><value>${escapeXml(v)}</value></Data>`
          )
          .join('\n');

        return `    <Placemark>
      <name>${escapeXml(p.name)}</name>
      <styleUrl>${styleId}</styleUrl>
      <description>${escapeXml(descLines.join('\n'))}</description>
      <ExtendedData>
${extXml}
      </ExtendedData>
      <Point>
        <altitudeMode>clampToGround</altitudeMode>
        <coordinates>${p.lng},${p.lat},${p.elevation ?? 0}</coordinates>
      </Point>
    </Placemark>`;
      })
      .join('\n');

    return `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
  <Document>
    <name>${escapeXml(documentName)}</name>
    <description>${escapeXml(
      `Exported ${points.length} georeferenced record(s) from HBA Drones & Mapping POI/GCP System (separate from drone flight waypoints).`
    )}</description>
    <Style id="poi-style-gcp">
      <IconStyle>
        <scale>1.2</scale>
        <Icon><href>https://maps.google.com/mapfiles/kml/shapes/target.png</href></Icon>
      </IconStyle>
    </Style>
    <Style id="poi-style-general">
      <IconStyle>
        <scale>1.05</scale>
        <Icon><href>https://maps.google.com/mapfiles/kml/pushpin/purple-pushpin.png</href></Icon>
      </IconStyle>
    </Style>
${placemarks}
  </Document>
</kml>`;
  },

  exportJsonBackup(points: PointOfInterest[]): string {
    return JSON.stringify(
      {
        schema: 'hba.poi-gcp-backup',
        schemaVersion: 1,
        exportedAt: new Date().toISOString(),
        recordCount: points.length,
        points,
      },
      null,
      2
    );
  },

  importFromGeoJsonOrBackup(rawText: string, defaultCategory?: string): PoiImportResult {
    const warnings: string[] = [];
    const imported: PointOfInterest[] = [];
    let skipped = 0;

    let parsed: unknown;
    try {
      parsed = JSON.parse(rawText);
    } catch {
      return { imported: [], skipped: 0, warnings: ['File is not valid JSON / GeoJSON.'] };
    }

    const obj = parsed as Record<string, unknown>;

    // Case 1: Full JSON Backup
    if (Array.isArray(obj.points)) {
      for (const entry of obj.points) {
        const normalized = normalizePoiRecord(entry as Partial<PointOfInterest>);
        if (normalized) {
          imported.push(normalized);
        } else {
          skipped++;
        }
      }
      return { imported, skipped, warnings };
    }

    // Case 2: GeoJSON FeatureCollection
    if (obj.type === 'FeatureCollection' && Array.isArray(obj.features)) {
      for (const feat of obj.features as Array<Record<string, unknown>>) {
        const geom = feat.geometry as { type?: string; coordinates?: unknown[] } | undefined;
        const props = (feat.properties || {}) as Record<string, unknown>;

        if (!geom || geom.type !== 'Point' || !Array.isArray(geom.coordinates) || geom.coordinates.length < 2) {
          skipped++;
          continue;
        }
        const lng = Number(geom.coordinates[0]);
        const lat = Number(geom.coordinates[1]);
        const elev = geom.coordinates.length >= 3 && geom.coordinates[2] !== null ? Number(geom.coordinates[2]) : undefined;

        if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
          skipped++;
          continue;
        }

        const cat = String(props.category || defaultCategory || 'Other').trim();
        const scRaw = (props.surveyControl && typeof props.surveyControl === 'object'
          ? props.surveyControl
          : undefined) as Partial<SurveyControlInfo> | undefined;

        const normalized = normalizePoiRecord({
          id: typeof props.id === 'string' && props.id.trim() ? props.id.trim() : `poi-imp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          name: String(props.name || props.title || 'Imported Point').trim(),
          category: cat,
          description: String(props.description || ''),
          referenceNumber: String(props.referenceNumber || scRaw?.gcpId || ''),
          projectId: String(props.projectId || props.projectName || ''),
          projectName: String(props.projectName || props.projectId || ''),
          lat,
          lng,
          rawLatitude: props.rawLatitude ? String(props.rawLatitude) : String(lat),
          rawLongitude: props.rawLongitude ? String(props.rawLongitude) : String(lng),
          elevation: props.elevation !== undefined && props.elevation !== null ? Number(props.elevation) : elev,
          rawElevation: props.rawElevation ? String(props.rawElevation) : elev !== undefined ? String(elev) : undefined,
          crs: String(props.crs || ''),
          coordinateSource: (props.coordinateSource as CoordinateSource) || 'Import',
          coordinateAccuracy:
            props.coordinateAccuracy !== undefined && props.coordinateAccuracy !== null
              ? Number(props.coordinateAccuracy)
              : props.reportedAccuracy !== undefined && props.reportedAccuracy !== null
              ? Number(props.reportedAccuracy)
              : undefined,
          dateRecorded: String(props.dateRecorded || new Date().toISOString().slice(0, 10)),
          pano360Url: String(props.pano360Url || props.webUrl || ''),
          streetViewUrl: String(props.streetViewUrl || ''),
          notes: String(props.notes || ''),
          equipment: String(props.equipment || ''),
          tags: Array.isArray(props.tags) ? props.tags.map(String) : [],
          surveyControl: scRaw
            ? ({
                ...scRaw,
                // Preserve imported verification status verbatim; never auto-upgrade to Verified
                verificationStatus: scRaw.verificationStatus || 'Proposed',
              } as SurveyControlInfo)
            : cat === 'Ground Control Point'
            ? {
                gcpId: String(props.gcpId || props.referenceNumber || `GCP-${imported.length + 1}`),
                easting: String(props.easting || ''),
                northing: String(props.northing || ''),
                elevation: elev !== undefined ? String(elev) : '',
                horizontalCrs: String(props.horizontalCrs || props.crs || ''),
                epsgCode: String(props.epsgCode || ''),
                verticalDatum: String(props.verticalDatum || ''),
                surveyMethod: String(props.surveyMethod || ''),
                equipment: String(props.surveyEquipment || props.equipment || ''),
                horizontalAccuracy: String(props.horizontalAccuracy || ''),
                verticalAccuracy: String(props.verticalAccuracy || ''),
                surveyDate: String(props.surveyDate || ''),
                surveyOperator: String(props.surveyOperator || ''),
                controlDescription: String(props.controlDescription || ''),
                verificationStatus: (props.verificationStatus as GcpVerificationStatus) || 'Proposed',
                verificationDate: String(props.verificationDate || ''),
                verificationNotes: String(props.verificationNotes || ''),
              }
            : undefined,
        });

        if (normalized) {
          imported.push(normalized);
        } else {
          skipped++;
        }
      }
      return { imported, skipped, warnings };
    }

    return {
      imported: [],
      skipped: 0,
      warnings: ['Unrecognized JSON format. Expected a GeoJSON FeatureCollection or POI JSON backup.'],
    };
  },

  importFromCsv(csvText: string, defaultCategory?: string): PoiImportResult {
    const warnings: string[] = [];
    const imported: PointOfInterest[] = [];
    let skipped = 0;

    const rows = parseCsvRows(csvText);
    if (rows.length < 2) {
      return { imported: [], skipped: 0, warnings: ['CSV file has no data rows.'] };
    }

    const headerMap = new Map<string, number>();
    rows[0].forEach((h, idx) => {
      headerMap.set(h.trim().toLowerCase().replace(/[^a-z0-9]/g, ''), idx);
    });

    const getCell = (row: string[], ...aliases: string[]): string => {
      for (const alias of aliases) {
        const idx = headerMap.get(alias.toLowerCase().replace(/[^a-z0-9]/g, ''));
        if (idx !== undefined && row[idx] !== undefined) {
          return row[idx].trim();
        }
      }
      return '';
    };

    for (let r = 1; r < rows.length; r++) {
      const row = rows[r];
      const latStr = getCell(row, 'latitude', 'lat');
      const lngStr = getCell(row, 'longitude', 'lng', 'lon', 'long');
      const lat = Number(latStr);
      const lng = Number(lngStr);

      if (!latStr || !lngStr || !Number.isFinite(lat) || !Number.isFinite(lng)) {
        skipped++;
        warnings.push(`Row ${r + 1}: Missing or invalid latitude/longitude.`);
        continue;
      }

      const category = getCell(row, 'category', 'type') || defaultCategory || 'Other';
      const name = getCell(row, 'name', 'title', 'label') || getCell(row, 'gcpid', 'referencenumber') || `Imported Point ${r}`;
      const elevStr = getCell(row, 'elevation', 'elevationm', 'altitude', 'z');
      const accStr = getCell(row, 'coordinateaccuracy', 'accuracym', 'reportedaccuracy', 'accuracy');
      const gcpId = getCell(row, 'gcpid', 'gcpref', 'gcprefnumber');
      const easting = getCell(row, 'easting', 'x');
      const northing = getCell(row, 'northing', 'y');
      const vStatusRaw = getCell(row, 'verificationstatus', 'status');
      const validStatuses: GcpVerificationStatus[] = ['Proposed', 'Measured', 'Verified', 'Retired'];
      const verificationStatus: GcpVerificationStatus = validStatuses.includes(
        vStatusRaw as GcpVerificationStatus
      )
        ? (vStatusRaw as GcpVerificationStatus)
        : 'Proposed';

      const isGcp = category === 'Ground Control Point' || Boolean(gcpId);

      const normalized = normalizePoiRecord({
        id: getCell(row, 'id') || `poi-csv-${Date.now()}-${r}-${Math.random().toString(36).slice(2, 5)}`,
        name,
        category: isGcp ? 'Ground Control Point' : category,
        referenceNumber: getCell(row, 'referencenumber', 'ref', 'code') || gcpId,
        projectName: getCell(row, 'projectname', 'project'),
        projectId: getCell(row, 'projectid', 'projectname', 'project'),
        lat,
        lng,
        rawLatitude: latStr,
        rawLongitude: lngStr,
        elevation: elevStr && Number.isFinite(Number(elevStr)) ? Number(elevStr) : undefined,
        rawElevation: elevStr || undefined,
        crs: getCell(row, 'crs', 'datum', 'coordinatereferencesystem'),
        coordinateSource: (getCell(row, 'coordinatesource', 'source') as CoordinateSource) || 'Import',
        coordinateAccuracy: accStr && Number.isFinite(Number(accStr)) ? Number(accStr) : undefined,
        dateRecorded: getCell(row, 'daterecorded', 'date') || new Date().toISOString().slice(0, 10),
        description: getCell(row, 'description'),
        notes: getCell(row, 'notes'),
        pano360Url: getCell(row, 'pano360url', 'weburl', '360url', 'url'),
        streetViewUrl: getCell(row, 'streetviewurl'),
        equipment: getCell(row, 'equipment'),
        tags: getCell(row, 'tags')
          .split(/[;,]/)
          .map((t) => t.trim())
          .filter(Boolean),
        surveyControl: isGcp
          ? {
              gcpId: gcpId || getCell(row, 'referencenumber') || `GCP-${r}`,
              easting,
              northing,
              elevation: getCell(row, 'gcpelevation', 'elevation', 'elevationm'),
              horizontalCrs: getCell(row, 'horizontalcrs', 'crs'),
              epsgCode: getCell(row, 'epsgcode', 'epsg'),
              verticalDatum: getCell(row, 'verticaldatum'),
              surveyMethod: getCell(row, 'surveymethod', 'method'),
              equipment: getCell(row, 'surveyequipment', 'equipment'),
              horizontalAccuracy: getCell(row, 'horizontalaccuracy', 'hacc'),
              verticalAccuracy: getCell(row, 'verticalaccuracy', 'vacc'),
              surveyDate: getCell(row, 'surveydate'),
              surveyOperator: getCell(row, 'surveyoperator', 'operator'),
              controlDescription: getCell(row, 'controldescription'),
              verificationStatus,
              verificationDate: getCell(row, 'verificationdate'),
              verificationNotes: getCell(row, 'verificationnotes'),
            }
          : undefined,
      });

      if (normalized) {
        imported.push(normalized);
      } else {
        skipped++;
      }
    }

    return { imported, skipped, warnings };
  },
};
