import {
  BRIDPORT_PARK_FEATURES,
  formatLatLngDms,
  mapGraphicPercentToLatLng,
} from './bridportParkGeoref';

export const PLUMBING_SOURCE_PDF_URL =
  '/assets/aistudio/bcpscan_20261202_132606_c49f37aa.pdf';

export type PlumbingPipeKind = 'main-100mm' | 'branch' | 'loop';
export type PlumbingValveType = 'SV' | 'GV' | 'FC' | 'TAP' | 'FH' | 'FHR';

export interface PlumbingGeoPoint {
  graphicX: number;
  graphicY: number;
  lat: number;
  lng: number;
}

export interface PlumbingPipeLine {
  id: string;
  code: string;
  label: string;
  kind: PlumbingPipeKind;
  diameterLabel: string;
  precinct: string;
  color: string;
  sourceSheets: string;
  isolationValveIds: string[];
  servedSites: string[];
  notes: string;
  lengthMeters: number;
  points: PlumbingGeoPoint[];
  isCustom?: boolean;
  isModified?: boolean;
  overrideDocId?: string;
}

export interface PlumbingValveNode {
  id: string;
  code: string;
  label: string;
  valveType: PlumbingValveType;
  precinct: string;
  graphicX: number;
  graphicY: number;
  lat: number;
  lng: number;
  dms: string;
  sourceSheets: string;
  zoneId?: string;
  zoneColor?: string;
  zoneName?: string;
  isolatedSites: string[];
  isolationProcedure: string;
  notes: string;
  isCustom?: boolean;
  isModified?: boolean;
  overrideDocId?: string;
}

export interface PlumbingShutoffZone {
  id: string;
  name: string;
  precinct: string;
  color: string;
  valveIds: string[];
  mainSvPair: [string, string];
  siteCodes: string[];
  isolationProcedure: string;
  sourceSheets: string;
  polygon: PlumbingGeoPoint[];
  centroid: PlumbingGeoPoint;
}

const FEATURE_BY_CODE = new Map(
  BRIDPORT_PARK_FEATURES.map((f) => [f.code.toUpperCase(), f])
);

function ptFromGraphic(graphicX: number, graphicY: number): PlumbingGeoPoint {
  const gx = Number(graphicX.toFixed(2));
  const gy = Number(graphicY.toFixed(2));
  const { lat, lng } = mapGraphicPercentToLatLng(gx, gy);
  return {
    graphicX: gx,
    graphicY: gy,
    lat: Number(lat.toFixed(6)),
    lng: Number(lng.toFixed(6)),
  };
}

/**
 * Anchors a plumbing vertex directly to a verified georeferenced site/facility code
 * on Map5d_daddb236.png with optional fine percentage offset:
 *   dx > 0 = south-east along park, dy < 0 = toward foreshore/beach, dy > 0 = toward Bentley St.
 */
function atSite(code: string, dx = 0, dy = 0): PlumbingGeoPoint {
  const feat = FEATURE_BY_CODE.get(code.toUpperCase());
  if (!feat) {
    return ptFromGraphic(50 + dx, 50 + dy);
  }
  return ptFromGraphic(feat.graphicX + dx, feat.graphicY + dy);
}

function midSites(codeA: string, codeB: string, dx = 0, dy = 0): PlumbingGeoPoint {
  const a = FEATURE_BY_CODE.get(codeA.toUpperCase());
  const b = FEATURE_BY_CODE.get(codeB.toUpperCase());
  if (!a || !b) return atSite(codeA, dx, dy);
  return ptFromGraphic((a.graphicX + b.graphicX) / 2 + dx, (a.graphicY + b.graphicY) / 2 + dy);
}

function haversineMeters(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const R = 6371000;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const lat1 = (a.lat * Math.PI) / 180;
  const lat2 = (b.lat * Math.PI) / 180;
  const s =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return 2 * R * Math.atan2(Math.sqrt(s), Math.sqrt(1 - s));
}

export function computePlumbingPathMeters(
  points: Array<{ lat: number; lng: number }>
): number {
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    total += haversineMeters(points[i - 1], points[i]);
  }
  return Math.round(total);
}

function computePathMeters(points: PlumbingGeoPoint[]): number {
  return computePlumbingPathMeters(points);
}

function buildPipe(
  spec: Omit<PlumbingPipeLine, 'lengthMeters'>
): PlumbingPipeLine {
  return {
    ...spec,
    lengthMeters: computePathMeters(spec.points),
  };
}

function buildValve(
  spec: Omit<PlumbingValveNode, 'graphicX' | 'graphicY' | 'lat' | 'lng' | 'dms'> & {
    point: PlumbingGeoPoint;
  }
): PlumbingValveNode {
  const { point, ...rest } = spec;
  return {
    ...rest,
    graphicX: point.graphicX,
    graphicY: point.graphicY,
    lat: point.lat,
    lng: point.lng,
    dms: formatLatLngDms(point.lat, point.lng),
  };
}

/**
 * Computes a padded convex hull polygon in graphic (%) coordinates around a list of
 * referenced sites/anchor points so each shutoff isolation zone scales cleanly on both
 * Google Maps Satellite and Map5d_daddb236.png.
 */
function buildZonePolygonFromSites(
  siteCodes: string[],
  extraPoints: PlumbingGeoPoint[] = [],
  padX = 0.75,
  padY = 1.45
): { polygon: PlumbingGeoPoint[]; centroid: PlumbingGeoPoint } {
  const rawPts: Array<{ x: number; y: number }> = [];
  for (const code of siteCodes) {
    const f = FEATURE_BY_CODE.get(code.toUpperCase());
    if (f) {
      rawPts.push({ x: f.graphicX, y: f.graphicY });
    }
  }
  for (const p of extraPoints) {
    rawPts.push({ x: p.graphicX, y: p.graphicY });
  }

  if (rawPts.length === 0) {
    const fallback = ptFromGraphic(50, 50);
    return { polygon: [fallback], centroid: fallback };
  }

  const cx = rawPts.reduce((s, p) => s + p.x, 0) / rawPts.length;
  const cy = rawPts.reduce((s, p) => s + p.y, 0) / rawPts.length;

  // If fewer than 3 distinct points, build a clean bounding box around them
  if (rawPts.length < 3) {
    const minX = Math.min(...rawPts.map((p) => p.x)) - padX;
    const maxX = Math.max(...rawPts.map((p) => p.x)) + padX;
    const minY = Math.min(...rawPts.map((p) => p.y)) - padY;
    const maxY = Math.max(...rawPts.map((p) => p.y)) + padY;
    return {
      polygon: [
        ptFromGraphic(minX, minY),
        ptFromGraphic(maxX, minY),
        ptFromGraphic(maxX, maxY),
        ptFromGraphic(minX, maxY),
      ],
      centroid: ptFromGraphic(cx, cy),
    };
  }

  // Monotone chain 2D convex hull
  const sorted = [...rawPts].sort((a, b) => (a.x === b.x ? a.y - b.y : a.x - b.x));
  const cross = (
    o: { x: number; y: number },
    a: { x: number; y: number },
    b: { x: number; y: number }
  ) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);

  const lower: Array<{ x: number; y: number }> = [];
  for (const p of sorted) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) {
      lower.pop();
    }
    lower.push(p);
  }
  const upper: Array<{ x: number; y: number }> = [];
  for (let i = sorted.length - 1; i >= 0; i--) {
    const p = sorted[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) {
      upper.pop();
    }
    upper.push(p);
  }
  const hull = [...lower.slice(0, -1), ...upper.slice(0, -1)];

  // Expand each hull vertex gently outward from centroid for crisp visual clearance
  const expanded = hull.map((p) => {
    const vx = p.x - cx;
    const vy = p.y - cy;
    const len = Math.hypot(vx, vy) || 1;
    return ptFromGraphic(p.x + (vx / len) * padX, p.y + (vy / len) * padY);
  });

  return {
    polygon: expanded,
    centroid: ptFromGraphic(cx, cy),
  };
}

// ============================================================================
// 1. COLLATED WATER MAINS & RETICULATION BRANCHES (Pages 1–4 & 5–12)
// ============================================================================
export const BRIDPORT_PLUMBING_PIPES: PlumbingPipeLine[] = [
  // --- 100mm WATER MAIN — SECTION 1: Entrance 6 (89 Bentley St) -> Site 22 ---
  buildPipe({
    id: 'main-sec-1',
    code: 'MAIN-100-N1',
    label: '100mm Water Main — Old Pier North (Ent 6 / 89 Bentley St to Site 22)',
    kind: 'main-100mm',
    diameterLabel: '100mm Main',
    precinct: 'Entrance 6 & Entrance 5 Precincts (Sites 1–22)',
    color: '#F97316',
    sourceSheets: 'Sheets 4, 5 & 9 (Northern Precinct B / Old Pier)',
    isolationValveIds: ['sv-1', 'sv-2'],
    servedSites: [
      '1', '2', '3', '4', '5', '6', '7', '8', '9', '10',
      '11', '12', '13', '14', '15', '16', '17', '18', '19', '20', '21', '22',
      'AMN-E5',
    ],
    notes:
      'Enters park from SV-1 outside House 89 Bentley St (Charles St / Entrance 6 corner), climbs past Site 4 & Site 5 to FH-1, then runs along the foreshore side of Sites 6–10, Entrance 5, Amenities 7 (AMN-E5), and Sites 16–22 to SV-2 in front of Site 22. Closing SV-1 and SV-2 shuts off all water in this northern section.',
    points: [
      atSite('ENT 6', 0.9, 4.8), // SV-1 across Bentley St (89 Bentley St / Charles St)
      atSite('4', 0.4, 0.5),
      atSite('5', 0.3, -1.8), // FH-1 north of Site 5
      atSite('6', 0.0, -1.5),
      atSite('8', 0.0, -1.5),
      atSite('10', 0.1, -1.5),
      atSite('11', -0.1, -1.4),
      atSite('AMN-E5', 0.2, -1.4),
      atSite('14', 0.2, -1.3),
      atSite('16', 0.0, -1.2),
      atSite('17', 0.0, -1.2),
      atSite('18', 0.0, -1.2),
      atSite('19', 0.0, -1.2),
      atSite('20', 0.0, -1.2),
      atSite('21', 0.1, -1.1),
      atSite('22', 0.4, -0.7), // SV-2 front of Site 22
    ],
  }),

  // --- 100mm WATER MAIN — SECTION 2: Site 22 -> Dump Point ---
  buildPipe({
    id: 'main-sec-2',
    code: 'MAIN-100-N2',
    label: '100mm Water Main — Old Pier South (Site 22 to Dump Point)',
    kind: 'main-100mm',
    diameterLabel: '100mm Main',
    precinct: 'Entrance 5 Precinct (Sites 22–56 & Dump Point)',
    color: '#F97316',
    sourceSheets: 'Sheets 4, 3, 5, 6, 9 & 10',
    isolationValveIds: ['sv-2', 'sv-3'],
    servedSites: [
      '22', '25', '26', '29', '43', '44', '45', '46', '47', '48', '49', '50', '51', '52', '53',
      'AMN-26', 'AMN-52', 'DUMP',
    ],
    notes:
      'Runs continuously along the foreshore side of Sites 46–53 from SV-2 (Site 22) around to SV-3 at the foreshore side of the Dump Point (Entrance 4). Feeds Amenities 6 (AMN-26), Sites 23–45 loop, Amenities 5 (AMN-52) and Sites 37–56.',
    points: [
      atSite('22', 0.4, -0.7), // SV-2
      atSite('46', 0.0, -1.0),
      atSite('47', 0.0, -1.0),
      atSite('48', 0.0, -1.0),
      atSite('49', 0.0, -1.0),
      atSite('50', 0.0, -1.0),
      atSite('51', 0.0, -1.0),
      atSite('52', 0.0, -1.0),
      atSite('53', 0.2, -1.1),
      atSite('DUMP', -0.4, -1.3),
      atSite('DUMP', 0.1, -1.4), // SV-3 at Dump Point
    ],
  }),

  // --- 100mm WATER MAIN — SECTION 3: Dump Point -> Mattingley's Beach -> Site 176 ---
  buildPipe({
    id: 'main-sec-3',
    code: 'MAIN-100-C1',
    label: "100mm Water Main — Mattingley's Beach to Eastman's Beach (Dump Point to Site 176)",
    kind: 'main-100mm',
    diameterLabel: '100mm Main',
    precinct: 'Entrance 4, Entrance 3 & Entrance 2 Precincts (Sites 59–176)',
    color: '#F97316',
    sourceSheets: 'Sheets 3, 2, 6, 7, 10 & 11',
    isolationValveIds: ['sv-3', 'sv-4'],
    servedSites: [
      'DUMP', 'KITCH', 'CABIN', '27', '59', '60', '61', '62', '63', '71', '72', '73', '74', '75', '76', '77',
      '80', '81', '82', '83', '84', '85', '91', '92', '95', '103', '105', 'AMN-103',
      '106', '108', '111', '112', '113', '114', '115', '119', '120',
      '125', '126', '127', '128', '129', '130', '131', '132', '133', '134', '135',
      '136', '137', '138', '139', '140', '141', '142', '143', '144', '145', '146', '147', '148',
      '149', '150', '150B', '151', '152', '153', '154', '155', '156', '157', '158', '159', '160',
      '161', '162', '163', '164', '165', '166', '167', '168', '169', '170', '171', '172', '173', '175', '176',
      'AMN-E2', 'AMN-161',
    ],
    notes:
      'Curves behind Camp Kitchen (FC x2) and Cabin (FC), passes foreshore of Sites 59 & 77, runs along southern side of Sites 80–86, passes between Site 92 & Site 105 above Amenities 4, cuts past Site 108/109/115/119/121 toward Croquet Lawn, crosses through Sites 137/142/143 to Amenities 3 (AMN-E2), between Sites 130 & 155, north of Sites 131/132/134/135/170/171 to SV-4 at Site 176. Per Sheet 7: closing SV-3 (Dump Point) and SV-4 (Site 176) cuts off all water between the two stop valves.',
    points: [
      atSite('DUMP', 0.1, -1.4), // SV-3
      atSite('KITCH', 0.0, -2.0), // Behind Camp Kitchen (FC x2)
      atSite('CABIN', 0.1, -1.8), // Behind Cabin (FC)
      atSite('59', 0.4, -1.0),
      atSite('77', 0.5, -0.7),
      atSite('80', -0.2, 1.3),
      atSite('81', 0.0, 1.4),
      atSite('85', 0.4, 1.4),
      midSites('91', '92', 0.0, 0.2),
      atSite('105', 0.4, 0.5),
      atSite('108', 0.2, 1.8),
      atSite('115', 0.2, 1.8),
      atSite('119', 0.4, 2.0),
      atSite('120', 1.4, 3.6), // Past Site 121/122 toward Croquet Lawn
      atSite('137', -0.8, 1.6), // Croquet Lawn parking & FHR
      atSite('142', 0.2, 0.4),
      midSites('145', 'AMN-E2', 0.2, 0.2),
      midSites('129', 'AMN-E2', 0.2, 0.6), // Between Site 129 & Amenities 3
      midSites('130', '155', 0.0, 0.2),
      atSite('131', 0.1, -1.2),
      atSite('132', 0.1, -1.2),
      atSite('134', 0.1, -1.2),
      atSite('135', 0.2, -1.1),
      atSite('170', 0.3, -1.1),
      atSite('171', 0.4, -1.0),
      atSite('176', 0.2, -0.8), // SV-4 at Site 176
    ],
  }),

  // --- 100mm WATER MAIN — SECTION 4: Site 176 -> Gofton's Beach P (SV-5) ---
  buildPipe({
    id: 'main-sec-4',
    code: 'MAIN-100-S1',
    label: "100mm Water Main — Eastman's to Gofton's Beach Foreshore (Site 176 to SV-5)",
    kind: 'main-100mm',
    diameterLabel: '100mm Main',
    precinct: 'Entrance 2 & Entrance 1 Precincts (Sites 176–204)',
    color: '#F97316',
    sourceSheets: 'Sheets 2, 1, 7, 8, 11 & 12',
    isolationValveIds: ['sv-4', 'sv-5'],
    servedSites: ['176', '178', '179', '180', '181', '182', '183', '184', '185', '186', '187', '188', '189', '190', '191', '192', '193', '194', 'AMN-189'],
    notes:
      'Curves around the foreshore side of Eastman\'s Beach Parking P and Gofton\'s Beach Parking P above Amenities (AMN-189) to SV-5 (Foreshore Stop Valve near Gofton\'s Beach Parking P & Site 204).',
    points: [
      atSite('176', 0.2, -0.8), // SV-4
      atSite('178', 0.3, -1.4),
      atSite('AMN-189', -0.9, -2.5),
      atSite('AMN-189', 0.1, -3.4), // SV-5 near Gofton's Beach Parking P
    ],
  }),

  // --- 100mm WATER MAIN — SECTION 5: Gofton's Beach P (SV-5) -> Site 244 / CWA (SV-6) ---
  buildPipe({
    id: 'main-sec-5',
    code: 'MAIN-100-S2',
    label: "100mm Water Main — Gofton's Beach Foreshore to CWA / Site 244",
    kind: 'main-100mm',
    diameterLabel: '100mm Main',
    precinct: 'Entrance 1 & Reception Precinct (Sites 204–259)',
    color: '#F97316',
    sourceSheets: 'Sheets 2, 1, 8 & 12 (Southern Precinct / Gofton\'s Beach)',
    isolationValveIds: ['sv-5', 'sv-6', 'sv-4'],
    servedSites: [
      '195', '196', '197', '198', '199', '200', '201', '202', '203', '204', '205', '206', '207', '208', '209', '209B',
      '210', '211', '212', '213', '214', '215', '216', '217', '218', '219', '220', '220B', '221', '222', '222A',
      '223', '224', '225', '226', '227', '228', '229', '230', '231', '232', '233', '234', '235', '236', '237',
      '238', '239', '240', '241', '242', '243', '244', '245', '246', '247', '248', '249', '250', '252', '253',
      '254', '255', '256', '257', '258', '259', 'AMN-221', 'OFFICE',
    ],
    notes:
      'Runs along the foreshore side of Sites 204–207, past FHR, north of Sites 210–213 & 222A, between Amenities 1 (AMN-221) and Parking P / Site 223 (FH & FC x2), then south-east along the corridor past Sites 225–227 and between Sites 255–258 (foreshore) and Sites 234–242 (south) down to SV-6 at Site 244 / CWA on Bentley St. Per Sheet 8: closing SV-4 (Site 176) and SV-6 (CWA / Site 244) shuts off all water across Gofton\'s Beach.',
    points: [
      atSite('AMN-189', 0.1, -3.4), // SV-5
      atSite('204', 0.0, -1.6),
      atSite('205', 0.2, -1.4),
      atSite('206', 0.0, -1.3),
      atSite('207', 0.2, -1.2),
      atSite('210', 0.0, -1.3),
      atSite('212', 0.0, -1.3),
      atSite('213', 0.4, -1.2),
      atSite('222A', 0.3, -1.3),
      midSites('AMN-221', '223', 0.2, 0.0), // FH + FHR + FC x2 at Amenities 1 / P
      atSite('226', 0.4, 0.3),
      atSite('227', 0.5, 0.8),
      midSites('255', '234', 0.3, -0.5),
      atSite('257', 0.3, 1.3),
      atSite('258', 0.6, 1.4),
      atSite('245', 0.1, 1.2),
      atSite('244', 0.5, 1.2), // SV-6 at CWA / Site 244
    ],
  }),

  // --- 100mm / SUB-MAIN SPUR: SV-5 -> Entrance 1 Road -> Site 194 / Office ---
  buildPipe({
    id: 'main-ent1-spur',
    code: 'MAIN-ENT1',
    label: 'Entrance 1 / Office & Sites 190–194 Water Main Spur',
    kind: 'main-100mm',
    diameterLabel: 'Sub-Main (Orange)',
    precinct: 'Entrance 1 & Reception Precinct (Sites 190–194 & Office)',
    color: '#F59E0B',
    sourceSheets: 'Sheets 2 & 1 (Central & Southern Precincts)',
    isolationValveIds: ['sv-5', 'gv-194', 'fc-190'],
    servedSites: ['190', '191', '192', '193', '194', 'OFFICE'],
    notes:
      'Yellow/orange supply branch shown on Sheets 2 & 1 running south-east from SV-5 along the Entrance 1 access road past Sites 190–194 to GV-194, Fire Hydrant FH-7, and Reception Office.',
    points: [
      atSite('AMN-189', 0.1, -3.4), // SV-5
      atSite('190', 0.5, -0.6),
      atSite('191', 0.5, -0.4),
      atSite('192', 0.5, -0.4),
      atSite('193', 0.5, -0.4),
      atSite('194', 0.5, -0.2), // GV-194 + Fire Hydrant
      atSite('OFFICE', -0.4, 0.6),
    ],
  }),

  // =========================================================================
  // BRANCH & LOOP RETICULATION LINES (Digitized from Sheets 1–4)
  // =========================================================================
  buildPipe({
    id: 'br-sites-1-3',
    code: 'BR-01',
    label: 'Branch Line — Sites 1, 2 & 3 (Northern Tip)',
    kind: 'branch',
    diameterLabel: 'Reticulation Branch',
    precinct: 'Entrance 6 Precinct (Sites 1–10)',
    color: '#16A34A',
    sourceSheets: 'Sheets 4 & 5 (Green branch / Yellow tap zone)',
    isolationValveIds: ['tap-3', 'sv-1'],
    servedSites: ['1', '2', '3'],
    notes: 'Green branch line off the 100mm main near Site 4/5 feeding Sites 3, 2, and 1. Isolated at Tap 3 Turn Off Point.',
    points: [
      atSite('4', 0.4, 0.5),
      atSite('3', 0.0, 0.3),
      atSite('2', 0.0, 0.2),
      atSite('1', -0.1, 0.0),
    ],
  }),

  buildPipe({
    id: 'br-sites-6-10',
    code: 'BR-02',
    label: 'Branch Line — Sites 5–10 (Entrance 6 Precinct)',
    kind: 'branch',
    diameterLabel: 'Reticulation Branch',
    precinct: 'Entrance 6 Precinct (Sites 1–10)',
    color: '#DC2626',
    sourceSheets: 'Sheet 4 (Red/green branches)',
    isolationValveIds: ['sv-1', 'sv-2'],
    servedSites: ['5', '6', '7', '8', '9', '10'],
    notes: 'Reticulation branch off the 100mm main near Site 5/6 feeding Sites 6, 7, 8, 9 & 10.',
    points: [
      atSite('6', 0.0, -1.5),
      atSite('6', 0.0, 0.4),
      atSite('7', 0.0, 0.2),
      atSite('9', 0.2, 0.2),
      atSite('10', 0.0, 0.4),
    ],
  }),

  buildPipe({
    id: 'br-amn-7',
    code: 'BR-03',
    label: 'Branch Line — Amenities 7 (AMN-E5) & Sites 11–15',
    kind: 'branch',
    diameterLabel: 'Reticulation Branch',
    precinct: 'Entrance 5 Precinct (Sites 11–53)',
    color: '#9333EA',
    sourceSheets: 'Sheet 4 (Purple/green branches)',
    isolationValveIds: ['sv-1', 'sv-2'],
    servedSites: ['11', '12', '13', '14', '15', 'AMN-E5'],
    notes: 'Branch from 100mm main at Entrance 5 feeding Amenities 7 (AMN-E5) and Sites 11–15.',
    points: [
      atSite('AMN-E5', 0.2, -1.4),
      atSite('AMN-E5', 0.0, 0.2),
      atSite('13', 0.0, 0.2),
      atSite('15', 0.0, 0.2),
    ],
  }),

  buildPipe({
    id: 'br-loop-23-45',
    code: 'BR-04',
    label: 'Reticulation Loop — Amenities 6 (AMN-26) & Sites 23–36, 42–45',
    kind: 'loop',
    diameterLabel: 'Reticulation Loop',
    precinct: 'Entrance 5 Precinct (Sites 11–53)',
    color: '#0284C7',
    sourceSheets: 'Sheets 4 & 5 (Blue/green loops — Behind Site 22 shutoff)',
    isolationValveIds: ['gv-22b', 'sv-2'],
    servedSites: ['25', '26', '29', '43', '44', '45', 'AMN-26'],
    notes: 'Blue circular reticulation loop shown on Sheet 4 serving Amenities 6 (AMN-26), Sites 23–36, and Sites 42–45. Shut off via valve behind Site 22 near tap.',
    points: [
      atSite('22', 0.4, -0.7),
      atSite('AMN-26', 0.2, 0.0),
      atSite('26', 0.0, 0.6),
      atSite('29', 0.4, 1.4),
      atSite('43', 0.4, 1.0),
      atSite('45', 0.5, 0.0),
      atSite('44', 0.0, -0.5),
      atSite('22', 0.4, -0.7),
    ],
  }),

  buildPipe({
    id: 'br-amn-5',
    code: 'BR-05',
    label: 'Branch Line — Amenities 5 (AMN-52) & Sites 37–41, 51–56',
    kind: 'branch',
    diameterLabel: 'Reticulation Branch',
    precinct: 'Entrance 5 Precinct (Sites 11–53)',
    color: '#DB2777',
    sourceSheets: 'Sheets 4, 3, 5 & 6 (Magenta/purple branch)',
    isolationValveIds: ['gv-52', 'sv-2', 'sv-3'],
    servedSites: ['51', '52', '53', 'AMN-52'],
    notes: 'Branch running south from foreshore main near Site 51–53 to Amenities 5 (AMN-52), Laundry & Sites 37–41, 51–56.',
    points: [
      atSite('51', 0.0, -1.0),
      atSite('AMN-52', -1.2, -0.6),
      atSite('AMN-52', 0.0, 0.3),
      atSite('AMN-52', 0.8, 1.8),
    ],
  }),

  buildPipe({
    id: 'br-dump-61-73',
    code: 'BR-06',
    label: 'Branch Line — Dump Point & Sites 56–73',
    kind: 'branch',
    diameterLabel: 'Reticulation Branch',
    precinct: 'Entrance 4 Precinct (Sites 27, 59–95)',
    color: '#E11D48',
    sourceSheets: 'Sheets 3 & 6 (Red/pink zone)',
    isolationValveIds: ['gv-dump', 'gv-68', 'sv-3'],
    servedSites: ['DUMP', '60', '61', '62', '63', '71', '72', '73'],
    notes: 'Feeds Dump Point and southern loop through Sites 56–73. Isolated at Dump Point GV and Site Taps shutoff near Site 68.',
    points: [
      atSite('DUMP', 0.1, -1.4),
      atSite('61', 0.0, 0.0),
      atSite('62', 0.0, 0.3),
      atSite('63', 0.0, 0.8),
      atSite('71', 0.0, 0.6),
      atSite('72', 0.3, 0.4),
      atSite('73', 0.2, 0.0),
    ],
  }),

  buildPipe({
    id: 'br-kitch-cabin',
    code: 'BR-07',
    label: 'Branch Line — Camp Kitchen & Park Cabin',
    kind: 'branch',
    diameterLabel: 'Building Feed',
    precinct: 'Entrance 4 Precinct (Sites 27, 59–95)',
    color: '#15803D',
    sourceSheets: 'Sheets 3 & 6 (Green & Purple callouts)',
    isolationValveIds: ['fc-kitch', 'fc-cabin', 'sv-3'],
    servedSites: ['KITCH', 'CABIN', '27', '59'],
    notes: 'Direct feeds off 100mm main to Camp Kitchen (isolated by FC x2 behind Camp Kitchen) and Park Cabin (isolated by FC between Cabin & Site 59).',
    points: [
      atSite('KITCH', 0.0, -2.0),
      atSite('KITCH', 0.0, 0.2),
      atSite('CABIN', 0.0, 0.2),
      atSite('27', 0.0, 0.0),
    ],
  }),

  buildPipe({
    id: 'br-sites-74-90',
    code: 'BR-08',
    label: 'Reticulation Loop — Sites 74–90 (Mattingley\'s Beach)',
    kind: 'loop',
    diameterLabel: 'Reticulation Loop',
    precinct: 'Entrance 4 Precinct (Sites 27, 59–95)',
    color: '#2563EB',
    sourceSheets: 'Sheets 3 & 6 (Blue loop & blue site taps zone)',
    isolationValveIds: ['fc-87', 'sv-3', 'sv-4'],
    servedSites: ['74', '75', '76', '77', '80', '81', '82', '83', '84', '85'],
    notes: 'Blue reticulation loop serving Sites 74–90 across Mattingley\'s Beach precinct. Isolated by FC near Site 84/87.',
    points: [
      atSite('77', 0.5, -0.7),
      atSite('76', 0.0, 0.3),
      atSite('75', 0.0, 0.2),
      atSite('80', 0.0, 1.3),
      atSite('82', 0.0, 0.2),
      atSite('83', 0.0, 0.2),
      atSite('84', 0.4, 0.2),
      atSite('85', 0.4, 1.4),
    ],
  }),

  buildPipe({
    id: 'br-amn-4',
    code: 'BR-09',
    label: 'Branch Line — Amenities 4 (AMN-103) & Sites 91–105',
    kind: 'branch',
    diameterLabel: 'Reticulation Branch',
    precinct: 'Entrance 4 & Entrance 3 Precincts (Sites 91–105)',
    color: '#0D9488',
    sourceSheets: 'Sheet 3',
    isolationValveIds: ['gv-amn4', 'sv-3', 'sv-4'],
    servedSites: ['91', '92', '95', '103', '105', 'AMN-103'],
    notes: 'Feeds Amenities 4 (AMN-103) and Sites 91–105 off the 100mm main near Site 92/105.',
    points: [
      atSite('105', 0.4, 0.5),
      atSite('AMN-103', 0.0, 0.0),
      atSite('95', 0.0, 0.2),
      atSite('103', 0.0, 0.0),
    ],
  }),

  buildPipe({
    id: 'br-sites-106-113',
    code: 'BR-10',
    label: 'Branch Line — Sites 106–113 (Entrance 3 Foreshore)',
    kind: 'branch',
    diameterLabel: 'Reticulation Branch',
    precinct: 'Entrance 3 Precinct (Sites 103–120)',
    color: '#EA580C',
    sourceSheets: 'Sheets 3 & 6 (Orange site taps zone)',
    isolationValveIds: ['gv-109', 'sv-3', 'sv-4'],
    servedSites: ['106', '108', '111', '112', '113'],
    notes: 'Serves Sites 106–113 north of the 100mm main. Shut off at Site 109 orange valve.',
    points: [
      atSite('108', 0.2, 1.8),
      atSite('108', 0.0, 0.0),
      atSite('106', 0.0, 0.2),
      atSite('112', 0.0, 0.2),
      atSite('113', 0.0, 0.2),
      atSite('111', 0.0, 0.2),
    ],
  }),

  buildPipe({
    id: 'br-sites-114-124',
    code: 'BR-11',
    label: 'Branch Line — Sites 114–124 (Entrance 3 South / Alfred St)',
    kind: 'branch',
    diameterLabel: 'Reticulation Branch',
    precinct: 'Entrance 3 Precinct (Sites 103–120)',
    color: '#CA8A04',
    sourceSheets: 'Sheets 3 & 6 (Yellow site taps zone)',
    isolationValveIds: ['gv-117', 'sv-3', 'sv-4'],
    servedSites: ['114', '115', '119', '120'],
    notes: 'Serves Sites 114–124 around Entrance 3 / Alfred St. Shut off at yellow valve between Sites 115, 117 & 119.',
    points: [
      atSite('115', 0.2, 1.8),
      atSite('115', 0.0, 0.0),
      atSite('114', 0.0, 0.2),
      atSite('119', 0.0, 0.2),
      atSite('120', 0.0, 0.2),
    ],
  }),

  buildPipe({
    id: 'br-sites-125-148',
    code: 'BR-12',
    label: 'Branch Line — Croquet Lawn & Sites 125–148',
    kind: 'branch',
    diameterLabel: 'Reticulation Branch',
    precinct: 'Entrance 2 Precinct (Sites 125–184)',
    color: '#16A34A',
    sourceSheets: 'Sheets 2 & 7 (Green branches / Orange taps zone)',
    isolationValveIds: ['fc-128', 'sv-3', 'sv-4'],
    servedSites: [
      '125', '126', '127', '128', '136', '137', '138', '139', '140', '141',
      '142', '143', '144', '145', '146', '147', '148',
    ],
    notes: 'Green branch network off the 100mm main near Entrance 2 / Site 142–145 feeding Sites 125–128 and 136–148.',
    points: [
      atSite('142', 0.2, 0.4),
      atSite('145', 0.0, 0.0),
      atSite('128', 0.0, 0.0),
      atSite('126', 0.0, 0.0),
      atSite('125', 0.0, 0.0),
      atSite('147', 0.0, 0.0),
      atSite('140', 0.0, 0.0),
      atSite('139', 0.0, 0.0),
    ],
  }),

  buildPipe({
    id: 'br-sites-130-164',
    code: 'BR-13',
    label: 'Branch Line — Sites 130–131 & 149–164 (Central / Eastman\'s West)',
    kind: 'branch',
    diameterLabel: 'Reticulation Branch',
    precinct: 'Entrance 2 Precinct (Sites 125–184)',
    color: '#EC4899',
    sourceSheets: 'Sheets 2 & 7 (Pink/blue branches — Yellow taps zone)',
    isolationValveIds: ['gv-130', 'sv-3', 'sv-4'],
    servedSites: [
      '130', '131', '149', '150', '150B', '151', '152', '153', '154', '155',
      '156', '157', '158', '159', '160', '161', '162', '163', '164',
    ],
    notes: 'Pink & blue branches shown on Sheet 2 feeding Sites 149–164 and 130–131 from GV-130 (between Sites 130 & 155).',
    points: [
      atSite('149', 0.0, 0.0),
      atSite('150', 0.0, 0.0),
      atSite('156', 0.0, 0.0),
      midSites('130', '155', 0.0, 0.2),
      atSite('155', 0.0, 0.0),
      atSite('158', 0.0, 0.0),
      atSite('153', 0.0, 0.0),
      atSite('152', 0.0, 0.0),
    ],
  }),

  buildPipe({
    id: 'br-amn-2',
    code: 'BR-14',
    label: 'Branch Line — Amenities 2 Showers & Laundry (AMN-161)',
    kind: 'branch',
    diameterLabel: 'Building Feed',
    precinct: 'Entrance 2 Precinct (Sites 125–184)',
    color: '#059669',
    sourceSheets: 'Sheets 2 & 7 (Blue feed / Green showers shutoff)',
    isolationValveIds: ['gv-amn2', 'sv-3', 'sv-4'],
    servedSites: ['AMN-161', '161', '162', '163'],
    notes: 'Dedicated feed off the 100mm main up past Site 163 to Amenities 2 (Laundry & Showers). Isolated by GV-AMN2 ("Turns Showers off").',
    points: [
      atSite('131', 0.1, -1.2),
      atSite('163', 0.0, 0.0),
      atSite('162', 0.0, 0.0),
      atSite('AMN-161', 0.0, 0.2),
    ],
  }),

  buildPipe({
    id: 'br-sites-165-181',
    code: 'BR-15',
    label: "Branch Line — Eastman's Beach Sites 132–135 & 165–181 + Beach Shower",
    kind: 'branch',
    diameterLabel: 'Reticulation Branch',
    precinct: 'Entrance 2 Precinct (Sites 125–184)',
    color: '#BE185D',
    sourceSheets: 'Sheets 2 & 7 (Pink Beach Shower + Taps zone)',
    isolationValveIds: ['fc-176', 'sv-4'],
    servedSites: [
      '132', '133', '134', '135', '165', '166', '167', '168', '169', '170',
      '171', '172', '173', '175', '176', '178', '179', '180', '181',
    ],
    notes: 'Feeds Eastman\'s Beach shower and Sites 132–135, 165–181 from 2x FC at Site 176.',
    points: [
      atSite('176', 0.2, -0.8),
      atSite('175', 0.0, 0.2),
      atSite('172', 0.0, 0.0),
      atSite('168', 0.0, 0.0),
      atSite('165', 0.0, 0.0),
      atSite('133', 0.0, 0.0),
    ],
  }),

  buildPipe({
    id: 'br-sites-182-194',
    code: 'BR-16',
    label: 'Branch Line — Amenities (AMN-189) & Sites 182–194',
    kind: 'branch',
    diameterLabel: 'Reticulation Branch',
    precinct: 'Entrance 1 & Reception Precinct (Sites 185–259)',
    color: '#7E22CE',
    sourceSheets: 'Sheets 2 & 8 (Purple branch & purple zone)',
    isolationValveIds: ['fc-190', 'sv-4', 'sv-5'],
    servedSites: ['182', '183', '184', '185', '185A', '186', '187', '188', '189', 'AMN-189'],
    notes: 'Purple reticulation loop shown on Sheet 2 feeding Amenities (AMN-189) and Sites 182–189.',
    points: [
      atSite('AMN-189', 0.0, 0.0),
      atSite('189', 0.0, 0.0),
      atSite('188', 0.0, 0.0),
      atSite('187', 0.0, 0.0),
      atSite('186', 0.0, 0.0),
      atSite('185', 0.0, 0.0),
      atSite('184', 0.0, 0.0),
    ],
  }),

  buildPipe({
    id: 'br-sites-198-204',
    code: 'BR-17',
    label: 'Branch Line — Sites 198–204 & 195–197 (Reception West)',
    kind: 'branch',
    diameterLabel: 'Reticulation Branch',
    precinct: 'Entrance 1 & Reception Precinct (Sites 185–259)',
    color: '#EC4899',
    sourceSheets: 'Sheets 2, 1 & 8 (Green/teal branch — Pink taps zone)',
    isolationValveIds: ['gv-198', 'sv-5'],
    servedSites: ['195', '196', '197', '198', '199', '200', '201', '202', '203', '204'],
    notes: 'Feeds Sites 198–204 and Reception Office taps via GV x2 near Site 198.',
    points: [
      atSite('204', 0.0, -1.6),
      atSite('203', 0.0, 0.0),
      atSite('201', 0.0, 0.0),
      atSite('199', 0.0, 0.0),
      atSite('198', 0.2, 0.6), // GV x2 near Site 198 / Office
    ],
  }),

  buildPipe({
    id: 'br-sites-210-213',
    code: 'BR-18',
    label: 'Branch Line — Sites 210–213 (Gofton\'s Beach North)',
    kind: 'branch',
    diameterLabel: 'Reticulation Branch',
    precinct: 'Entrance 1 & Reception Precinct (Sites 185–259)',
    color: '#0284C7',
    sourceSheets: 'Sheets 1 & 8 (Blue branch / Yellow taps zone)',
    isolationValveIds: ['fc-211', 'sv-5', 'sv-6'],
    servedSites: ['210', '211', '212', '213'],
    notes: 'Blue branch line shown on Sheet 1 feeding Sites 210, 211, 212 & 213.',
    points: [
      atSite('210', 0.0, -1.3),
      atSite('211', 0.0, 0.2),
      atSite('212', 0.0, 0.2),
      atSite('213', 0.0, 0.2),
    ],
  }),

  buildPipe({
    id: 'br-amn1-south',
    code: 'BR-19',
    label: 'Branch Line — Amenities 1 (AMN-221) & Sites 219–243',
    kind: 'branch',
    diameterLabel: 'Reticulation Branch',
    precinct: 'Entrance 1 & Reception Precinct (Sites 185–259)',
    color: '#DC2626',
    sourceSheets: 'Sheets 1 & 8 (Red line & pink/magenta taps zone)',
    isolationValveIds: ['fc-amn1', 'gv-220', 'sv-5', 'sv-6'],
    servedSites: [
      'AMN-221', '218', '219', '220', '220B', '228', '229', '230', '231', '232', '233',
      '234', '235', '236', '237', '238', '239', '240', '241', '242', '243',
    ],
    notes: 'Red branch line shown on Sheet 1 running from Sites 215/220B past Amenities 1 (AMN-221), Sites 231, 230, 234, 235, 237–243.',
    points: [
      atSite('215', 0.0, 0.0),
      atSite('220B', 0.0, 0.0),
      atSite('AMN-221', 0.0, 0.6),
      atSite('231', 0.0, 0.0),
      atSite('230', 0.0, 0.0),
      atSite('234', 0.0, 0.0),
      atSite('239', 0.0, 0.0),
      atSite('242', 0.0, 0.0),
      atSite('243', 0.0, 0.0),
    ],
  }),

  buildPipe({
    id: 'br-sites-245-253',
    code: 'BR-20',
    label: 'Branch Line — Sites 245–253 (Southern Foreshore)',
    kind: 'branch',
    diameterLabel: 'Reticulation Branch',
    precinct: 'Entrance 1 & Reception Precinct (Sites 185–259)',
    color: '#EAB308',
    sourceSheets: 'Sheets 1 & 8 (Yellow taps zone)',
    isolationValveIds: ['gv-245', 'sv-6'],
    servedSites: ['245', '246', '247', '248', '249', '250', '252', '253'],
    notes: 'Feeds southern foreshore strip Sites 245–253 from near CWA / Site 244–245.',
    points: [
      atSite('244', 0.5, 1.2),
      atSite('245', 0.0, 0.0),
      atSite('247', 0.0, 0.0),
      atSite('249', 0.0, 0.0),
      atSite('250', 0.0, 0.0),
      atSite('252', 0.0, 0.0),
      atSite('253', 0.0, 0.0),
    ],
  }),
];

// ============================================================================
// 2. COLLATED MAIN STOP VALVES (SV), GATE VALVES (GV), FERRULE COCKS (FC),
//    TURN-OFF TAPS & FIRE HYDRANTS / HOSE REELS (All 12 Sheets)
// ============================================================================
export const BRIDPORT_PLUMBING_VALVES: PlumbingValveNode[] = [
  // ---------- 6 MAIN 100mm STOP VALVES (SV) — Confirmed on Sheets 1–4, 5–8 & 9–12 ----------
  buildValve({
    id: 'sv-1',
    code: 'SV-1',
    label: 'Main Stop Valve — Entrance 6 / Outside House 89 Bentley St',
    valveType: 'SV',
    precinct: 'Entrance 6 Precinct (Sites 1–10)',
    point: atSite('ENT 6', 0.9, 4.8),
    sourceSheets: 'Sheets 4, 5 & 9 (Main Turn Off Stop Tap)',
    zoneId: 'zone-main-1',
    zoneColor: '#0284C7',
    zoneName: '100mm Main Isolation: Ent 6 (89 Bentley) ↔ Site 22',
    isolatedSites: [
      '1', '2', '3', '4', '5', '6', '7', '8', '9', '10',
      '11', '12', '13', '14', '15', '16', '17', '18', '19', '20', '21', '22', 'AMN-E5',
    ],
    isolationProcedure:
      'Turn SV-1 (outside House 89 Bentley St) AND SV-2 (front of Site 22) to shut ALL water off between Entrance 6 and Site 22.',
    notes: 'Located across Bentley St near Charles St corner outside House 89 Bentley St (marked with blue dot on Sheets 5 & 9 and orange X on Sheet 4).',
  }),

  buildValve({
    id: 'sv-2',
    code: 'SV-2',
    label: 'Main Stop Valve — Front of Site 22 (Old Pier)',
    valveType: 'SV',
    precinct: 'Entrance 5 Precinct (Sites 11–53)',
    point: atSite('22', 0.4, -0.7),
    sourceSheets: 'Sheets 4, 3, 5 & 9 (Main Turn Off Stop Tap)',
    zoneId: 'zone-main-1',
    zoneColor: '#0284C7',
    zoneName: '100mm Main Isolation: Ent 6 ↔ Site 22 / Site 22 ↔ Dump Point',
    isolatedSites: [
      '1', '2', '3', '4', '5', '6', '7', '8', '9', '10',
      '11', '12', '13', '14', '15', '16', '17', '18', '19', '20', '21', '22',
      '25', '26', '29', '43', '44', '45', '46', '47', '48', '49', '50', '51', '52', '53',
      'AMN-E5', 'AMN-26', 'AMN-52',
    ],
    isolationProcedure:
      'Pair with SV-1 (89 Bentley St) to shut off Sites 1–22, OR pair with SV-3 (Dump Point) to isolate Sites 22–56 & Amenities 5/6.',
    notes: 'Located in front of Site 22 on the 100mm water main, directly adjacent to FC-22 and Fire Hydrant FH-2.',
  }),

  buildValve({
    id: 'sv-3',
    code: 'SV-3',
    label: 'Main Stop Valve — Dump Point (Mattingley\'s Beach / Entrance 4)',
    valveType: 'SV',
    precinct: 'Entrance 4 Precinct (Sites 27, 59–95)',
    point: atSite('DUMP', 0.1, -1.4),
    sourceSheets: 'Sheets 3, 6, 7 & 10 (Main Turn Off Stop Tap)',
    zoneId: 'zone-main-3',
    zoneColor: '#0284C7',
    zoneName: "100mm Main Isolation: Dump Point ↔ Site 176",
    isolatedSites: [
      'DUMP', 'KITCH', 'CABIN', '27', '59', '60', '61', '62', '63', '71', '72', '73', '74', '75', '76', '77',
      '80', '81', '82', '83', '84', '85', '91', '92', '95', '103', '105', 'AMN-103',
      '106', '108', '111', '112', '113', '114', '115', '119', '120',
      '125', '126', '127', '128', '129', '130', '131', '132', '133', '134', '135',
      '136', '137', '138', '139', '140', '141', '142', '143', '144', '145', '146', '147', '148',
      '149', '150', '150B', '151', '152', '153', '154', '155', '156', '157', '158', '159', '160',
      '161', '162', '163', '164', '165', '166', '167', '168', '169', '170', '171', '172', '173', '175', '176',
      'AMN-E2', 'AMN-161',
    ],
    isolationProcedure:
      'Turn off SV-3 (near Dump Point) AND SV-4 (on Site 176) to cut ALL water off between Dump Point and Site 176 (Mattingley\'s Beach through Eastman\'s Beach).',
    notes: 'Located on the foreshore side of the Dump Point alongside GV-DUMP and FH-3.',
  }),

  buildValve({
    id: 'sv-4',
    code: 'SV-4',
    label: "Main Stop Valve — Site 176 (Eastman's Beach Parking)",
    valveType: 'SV',
    precinct: 'Entrance 2 Precinct (Sites 125–184)',
    point: atSite('176', 0.2, -0.8),
    sourceSheets: 'Sheets 2, 7, 8 & 11 (Main Turn Off Stop Tap)',
    zoneId: 'zone-main-3',
    zoneColor: '#0284C7',
    zoneName: "100mm Main Isolation: Dump Point ↔ Site 176 ↔ CWA/244",
    isolatedSites: [
      '125', '126', '127', '128', '129', '130', '131', '132', '133', '134', '135',
      '165', '166', '167', '168', '169', '170', '171', '172', '173', '175', '176',
      '178', '179', '180', '181', '182', '183', '184',
    ],
    isolationProcedure:
      'Pair with SV-3 (Dump Point) to shut off Central/Mattingley\'s water, OR pair with SV-6 (CWA / Site 244) to shut off Gofton\'s Beach / Southern Precinct.',
    notes: 'Located right at Site 176 next to Eastman\'s Beach Parking P, FH-6, and 2x FC (Beach Shower + Taps).',
  }),

  buildValve({
    id: 'sv-5',
    code: 'SV-5',
    label: "Main Stop Valve — Gofton's Beach Foreshore / Parking P (AMN-189)",
    valveType: 'SV',
    precinct: 'Entrance 1 & Reception Precinct (Sites 185–259)',
    point: atSite('AMN-189', 0.1, -3.4),
    sourceSheets: 'Sheets 2, 1, 8 & 12 (SV for Foreshore / Main Stop Tap)',
    zoneId: 'zone-main-4',
    zoneColor: '#0284C7',
    zoneName: "100mm Main Isolation: Gofton's Beach Foreshore",
    isolatedSites: [
      '190', '191', '192', '193', '194', '195', '196', '197', '198', '199', '200',
      '201', '202', '203', '204', '205', '206', '207', '208', '209', '209B', 'OFFICE', 'AMN-189',
    ],
    isolationProcedure:
      'Controls the Gofton\'s Beach foreshore main section and Entrance 1 road spur (paired with SV-4 or SV-6).',
    notes: 'Marked as "SV for foreshore" (Sheet 8) and large blue Main Turn Off Stop Tap (Sheet 12) between Gofton\'s Beach Parking P, AMN-189, and Site 204.',
  }),

  buildValve({
    id: 'sv-6',
    code: 'SV-6',
    label: 'Main Stop Valve — Site 244 / CWA (Southern Park Boundary)',
    valveType: 'SV',
    precinct: 'Entrance 1 & Reception Precinct (Sites 185–259)',
    point: atSite('244', 0.5, 1.2),
    sourceSheets: 'Sheets 1, 8 & 12 (Main Turn Off Stop Tap)',
    zoneId: 'zone-main-4',
    zoneColor: '#0284C7',
    zoneName: "100mm Main Isolation: Site 176 ↔ CWA / Site 244",
    isolatedSites: [
      '195', '196', '197', '198', '199', '200', '201', '202', '203', '204', '205', '206', '207', '208', '209', '209B',
      '210', '211', '212', '213', '214', '215', '216', '217', '218', '219', '220', '220B', '221', '222', '222A',
      '223', '224', '225', '226', '227', '228', '229', '230', '231', '232', '233', '234', '235', '236', '237',
      '238', '239', '240', '241', '242', '243', '244', '245', '246', '247', '248', '249', '250', '252', '253',
      '254', '255', '256', '257', '258', '259', 'AMN-221', 'OFFICE',
    ],
    isolationProcedure:
      'Turn off SV-6 (near CWA / Site 244) AND SV-4 (Site 176) to cut off all water throughout Gofton\'s Beach / Southern Precinct.',
    notes: 'Located at the southern Bentley St boundary next to Site 244 / CWA alongside FC & GV ("To Foreshore" continuation on Sheet 1).',
  }),

  // ---------- GATE VALVES (GV), FERRULE COCKS (FC) & SUB-MAIN TURN-OFF TAPS ----------
  buildValve({
    id: 'tap-3',
    code: 'TAP-3',
    label: 'Turn-Off Point — On Tap 3 (Sites 1–3)',
    valveType: 'TAP',
    precinct: 'Entrance 6 Precinct (Sites 1–10)',
    point: atSite('3', -0.1, 0.7),
    sourceSheets: 'Sheets 4 & 5 (Yellow highlight)',
    zoneId: 'zone-1-3',
    zoneColor: '#EAB308',
    zoneName: 'Old Pier Tip (Sites 1–3)',
    isolatedSites: ['1', '2', '3'],
    isolationProcedure: 'Close turn-off point on Tap 3 to isolate water taps on Sites 1, 2 & 3 without shutting off the 100mm main.',
    notes: 'Handwritten note on Sheet 5: "On Tap 3 Turn off Point" (Yellow zone: Sites 1, 2, 3).',
  }),

  buildValve({
    id: 'fc-22',
    code: 'FC-22',
    label: 'Ferrule Cock — Front of Site 22',
    valveType: 'FC',
    precinct: 'Entrance 5 Precinct (Sites 11–53)',
    point: atSite('22', 0.0, -0.4),
    sourceSheets: 'Sheets 4 & 3',
    zoneId: 'zone-23-45',
    zoneColor: '#4F46E5',
    zoneName: 'Site 22 / Amenities 6 Area',
    isolatedSites: ['22', '25', '26', '29', 'AMN-26'],
    isolationProcedure: 'Close FC immediately adjacent to SV-2 at Site 22.',
    notes: 'Labeled "FC" right next to SV-2 on Sheets 4 & 3.',
  }),

  buildValve({
    id: 'gv-22b',
    code: 'GV-22B',
    label: 'Sub-Main Turn-Off — Behind Site 22 near Tap (Sites 23–45 & AMN-26)',
    valveType: 'GV',
    precinct: 'Entrance 5 Precinct (Sites 11–53)',
    point: atSite('22', -0.4, 1.5),
    sourceSheets: 'Sheets 4 & 5 (Dark Purple zone)',
    zoneId: 'zone-23-45',
    zoneColor: '#4F46E5',
    zoneName: 'Amenities 6 & Sites 23–36, 42–45 Loop',
    isolatedSites: ['25', '26', '29', '43', '44', '45', 'AMN-26'],
    isolationProcedure: 'Close valve located behind Site 22 near tap to isolate the Amenities 6 & Sites 23–45 circular loop.',
    notes: 'Handwritten note on Sheet 5: "behind Site 22 near Tap" controlling the purple-shaded Sites 23–36 / 42–45 & Amenities 6 area.',
  }),

  buildValve({
    id: 'gv-52',
    code: 'GV-52',
    label: 'Sub-Main Valve — Amenities 5 / Sites 37–41 & 51–56',
    valveType: 'GV',
    precinct: 'Entrance 5 Precinct (Sites 11–53)',
    point: atSite('51', 0.2, 0.7),
    sourceSheets: 'Sheets 4, 3, 5 & 6 (Magenta/Pink zone)',
    zoneId: 'zone-37-56',
    zoneColor: '#DB2777',
    zoneName: 'Amenities 5 & Sites 37–41, 51–56',
    isolatedSites: ['51', '52', '53', 'AMN-52'],
    isolationProcedure: 'Isolates the magenta/pink tap zone covering Sites 37–41, 51–56 & Amenities 5.',
    notes: 'Feeds Amenities 5 (Laundry/Toilets/Showers) and Sites 37–41, 51–56.',
  }),

  buildValve({
    id: 'gv-dump',
    code: 'GV-DUMP',
    label: 'Gate Valve — Dump Point (Mattingley\'s West)',
    valveType: 'GV',
    precinct: 'Entrance 4 Precinct (Sites 27, 59–95)',
    point: atSite('DUMP', -0.1, 0.3),
    sourceSheets: 'Sheets 3 & 6 (Pink zone)',
    zoneId: 'zone-56-73',
    zoneColor: '#E11D48',
    zoneName: 'Dump Point & Sites 56–73 Taps',
    isolatedSites: ['DUMP', '60', '61', '62', '63', '71', '72', '73'],
    isolationProcedure: 'Close GV at Dump Point (paired with GV-68 for site taps) to isolate Dump Point & Sites 56–73.',
    notes: 'Labeled "GV" directly at Dump Point on Sheet 3, paired with pink "Site Taps" callout on Sheet 6.',
  }),

  buildValve({
    id: 'gv-68',
    code: 'GV-68',
    label: 'Turn-Off Tap — Sites 56–73 Site Taps (near Site 57/68)',
    valveType: 'GV',
    precinct: 'Entrance 4 Precinct (Sites 27, 59–95)',
    point: atSite('63', 0.2, 2.3),
    sourceSheets: 'Sheets 3 & 6 (Pink "Site Taps" callout)',
    zoneId: 'zone-56-73',
    zoneColor: '#E11D48',
    zoneName: 'Sites 56–73 Site Taps',
    isolatedSites: ['60', '61', '62', '63', '71', '72', '73'],
    isolationProcedure: 'Turns off site water taps across Sites 56–73 (Mattingley\'s Beach west).',
    notes: 'Marked "GV" on Sheet 3 near Site 57/58 and pink "Site Taps" callout on Sheet 6.',
  }),

  buildValve({
    id: 'fc-kitch',
    code: 'FC-KITCH',
    label: 'Ferrule Cocks (x2) — Camp Kitchen Foreshore',
    valveType: 'FC',
    precinct: 'Entrance 4 Precinct (Sites 27, 59–95)',
    point: atSite('KITCH', -0.1, -1.6),
    sourceSheets: 'Sheets 3 & 6 (Green "Camp Kitchen" callout)',
    zoneId: 'zone-kitch',
    zoneColor: '#16A34A',
    zoneName: 'Camp Kitchen Building',
    isolatedSites: ['KITCH'],
    isolationProcedure: 'Close both ferrule cocks (FC x2) on foreshore side behind Camp Kitchen to isolate Camp Kitchen water supply.',
    notes: 'Labeled "FC x2" on Sheet 3 and green "Camp Kitchen" callout on Sheet 6.',
  }),

  buildValve({
    id: 'fc-cabin',
    code: 'FC-CABIN',
    label: 'Ferrule Cock — Park Cabin & Site 59',
    valveType: 'FC',
    precinct: 'Entrance 4 Precinct (Sites 27, 59–95)',
    point: atSite('CABIN', 0.0, -1.4),
    sourceSheets: 'Sheets 3 & 6 (Purple "Cabin" callout)',
    zoneId: 'zone-cabin',
    zoneColor: '#7E22CE',
    zoneName: 'Park Cabin & Sites 27 / 59',
    isolatedSites: ['CABIN', '27', '59'],
    isolationProcedure: 'Close FC behind Park Cabin / Site 59 to isolate Park Cabin water supply.',
    notes: 'Labeled "FC" on Sheet 3 and purple "Cabin" callout on Sheet 6.',
  }),

  buildValve({
    id: 'fc-87',
    code: 'FC-87',
    label: 'Ferrule Cock — Site 84/87 (Sites 74–90 Site Taps)',
    valveType: 'FC',
    precinct: 'Entrance 4 Precinct (Sites 27, 59–95)',
    point: atSite('84', 0.3, -1.5),
    sourceSheets: 'Sheets 3 & 6 (Blue "Site Taps" zone)',
    zoneId: 'zone-74-90',
    zoneColor: '#2563EB',
    zoneName: "Mattingley's Central (Sites 74–90)",
    isolatedSites: ['74', '75', '76', '77', '80', '81', '82', '83', '84', '85'],
    isolationProcedure: 'Close FC near Site 84/87 to turn off site water taps for Sites 74–90.',
    notes: 'Marked "FC" on blue loop on Sheet 3 and blue "Site Taps" callout on Sheet 6.',
  }),

  buildValve({
    id: 'gv-109',
    code: 'GV-109',
    label: 'Turn-Off Valve — Site 109 (Sites 106–113 Site Taps)',
    valveType: 'GV',
    precinct: 'Entrance 3 Precinct (Sites 103–120)',
    point: atSite('108', 1.3, 1.4),
    sourceSheets: 'Sheets 3 & 6 (Orange "Site Taps" zone)',
    zoneId: 'zone-106-113',
    zoneColor: '#EA580C',
    zoneName: 'Entrance 3 Foreshore (Sites 106–113)',
    isolatedSites: ['106', '108', '111', '112', '113'],
    isolationProcedure: 'Close orange-zone valve near Site 109 to shut off site taps for Sites 106–113.',
    notes: 'Orange "Site Taps" callout pointing to Site 109 on Sheet 6.',
  }),

  buildValve({
    id: 'gv-117',
    code: 'GV-117',
    label: 'Turn-Off Valve — Sites 115 / 117 / 119 (Sites 114–124 Site Taps)',
    valveType: 'GV',
    precinct: 'Entrance 3 Precinct (Sites 103–120)',
    point: midSites('115', '119', 0.1, 0.9),
    sourceSheets: 'Sheets 3 & 6 (Yellow "Site Taps" zone)',
    zoneId: 'zone-114-124',
    zoneColor: '#CA8A04',
    zoneName: 'Entrance 3 South (Sites 114–124)',
    isolatedSites: ['114', '115', '119', '120'],
    isolationProcedure: 'Close yellow-highlighted turn-off tap between Sites 115, 117 & 119 to isolate Sites 114–124.',
    notes: 'Yellow highlighted valve on Sheet 3 & yellow "Site Taps" callout on Sheet 6.',
  }),

  buildValve({
    id: 'fc-128',
    code: 'FC-128',
    label: 'Ferrule Cocks (x2) — Entrance 2 / Site 128–145 (Sites 125–148 Taps)',
    valveType: 'FC',
    precinct: 'Entrance 2 Precinct (Sites 125–184)',
    point: midSites('145', 'AMN-E2', -0.2, 0.3),
    sourceSheets: 'Sheets 2 & 7 (Orange "Turns Taps Off" zone)',
    zoneId: 'zone-125-148',
    zoneColor: '#EA580C',
    zoneName: 'Croquet Lawn West (Sites 125–148)',
    isolatedSites: [
      '125', '126', '127', '128', '136', '137', '138', '139', '140', '141',
      '142', '143', '144', '145', '146', '147', '148',
    ],
    isolationProcedure: 'Close valve near Entrance 2 / Site 142–145 (FC x2 on Sheet 2) to turn off taps for Sites 125–128 and 136–148.',
    notes: 'Labeled "FC x2" near Amenities 3 on Sheet 2 and orange "Turns Taps Off" callout on Sheet 7.',
  }),

  buildValve({
    id: 'gv-129',
    code: 'GV-129',
    label: 'Turn-Off Valve — Amenities 3 Toilets & Site 129',
    valveType: 'GV',
    precinct: 'Entrance 2 Precinct (Sites 125–184)',
    point: midSites('129', 'AMN-E2', 0.2, 0.5),
    sourceSheets: 'Sheets 2 & 7 (Magenta "Turns off Toilets + Tap")',
    zoneId: 'zone-amn-e2',
    zoneColor: '#BE185D',
    zoneName: 'Amenities 3 (AMN-E2) & Site 129',
    isolatedSites: ['AMN-E2', '129'],
    isolationProcedure: 'Close valve near Amenities 3 / Site 129 to turn off Amenities 3 Toilets and Site 129 tap.',
    notes: 'Magenta callout on Sheet 7: "Turns off Toilets + Tap".',
  }),

  buildValve({
    id: 'gv-130',
    code: 'GV-130',
    label: 'Turn-Off Valve — Site 130 / 155 (Sites 130–131 & 149–164 Taps)',
    valveType: 'GV',
    precinct: 'Entrance 2 Precinct (Sites 125–184)',
    point: midSites('130', '155', 0.1, 0.2),
    sourceSheets: 'Sheets 2 & 7 (Yellow "Turns Taps Off" zone)',
    zoneId: 'zone-130-164',
    zoneColor: '#EAB308',
    zoneName: 'Central Precinct Taps (Sites 130–131, 149–164)',
    isolatedSites: [
      '130', '131', '149', '150', '150B', '151', '152', '153', '154', '155',
      '156', '157', '158', '159', '160', '161', '162', '163', '164',
    ],
    isolationProcedure: 'Close yellow-highlighted GV between Sites 130 & 155 to turn off water taps across Sites 130–131 and 149–164.',
    notes: 'Marked yellow GV on Sheet 2 & yellow "Turns Taps Off" callout on Sheet 7.',
  }),

  buildValve({
    id: 'gv-amn2',
    code: 'GV-AMN2',
    label: 'Gate Valve — Amenities 2 Showers & Laundry (AMN-161)',
    valveType: 'GV',
    precinct: 'Entrance 2 Precinct (Sites 125–184)',
    point: atSite('AMN-161', 0.0, 0.9),
    sourceSheets: 'Sheets 2 & 7 (Green "Turns Showers off")',
    zoneId: 'zone-amn-161',
    zoneColor: '#15803D',
    zoneName: 'Amenities 2 Showers & Laundry (AMN-161)',
    isolatedSites: ['AMN-161'],
    isolationProcedure: 'Close GV right at Amenities 2 (Laundry & Showers near Site 161) to turn showers/building water off.',
    notes: 'Labeled "GV" on Sheet 2 and green "Turns Showers off" callout on Sheet 7.',
  }),

  buildValve({
    id: 'fc-176',
    code: 'FC-176',
    label: "Ferrule Cocks (x2) — Site 176 (Eastman's Beach Shower + Sites 132–181)",
    valveType: 'FC',
    precinct: 'Entrance 2 Precinct (Sites 125–184)',
    point: atSite('176', -0.4, -0.5),
    sourceSheets: 'Sheets 2 & 7 (Pink "Beach Shower + Taps")',
    zoneId: 'zone-165-181',
    zoneColor: '#EC4899',
    zoneName: "Eastman's Beach Shower & Sites 132–135, 165–181",
    isolatedSites: [
      '132', '133', '134', '135', '165', '166', '167', '168', '169', '170',
      '171', '172', '173', '175', '176', '178', '179', '180', '181',
    ],
    isolationProcedure: 'Close 2x FC next to SV-4 at Site 176 to shut off Eastman\'s Beach Shower and taps for Sites 132–135 & 165–181.',
    notes: 'Labeled "2x FC" on Sheet 2 and pink "Beach Shower + Taps" callout on Sheet 7.',
  }),

  buildValve({
    id: 'fc-190',
    code: 'FC-190',
    label: 'Ferrule Cock — Site 190 / Amenities 189 (Sites 182–194)',
    valveType: 'FC',
    precinct: 'Entrance 1 & Reception Precinct (Sites 185–259)',
    point: atSite('190', 0.4, -1.2),
    sourceSheets: 'Sheets 2, 1 & 8 (Purple zone)',
    zoneId: 'zone-182-194',
    zoneColor: '#7E22CE',
    zoneName: 'Entrance 1 West (Sites 182–194 & AMN-189)',
    isolatedSites: ['182', '183', '184', '185', '185A', '186', '187', '188', '189', '190', '191', '192', '193', '194', 'AMN-189'],
    isolationProcedure: 'Close FC on the spur near Site 190 / AMN-189 to isolate purple zone Sites 182–194.',
    notes: 'Marked "FC" between SV-5 and Site 190 on Sheets 2 & 1.',
  }),

  buildValve({
    id: 'gv-194',
    code: 'GV-194',
    label: 'Gate Valve — Site 194 / Entrance 1 Hydrant',
    valveType: 'GV',
    precinct: 'Entrance 1 & Reception Precinct (Sites 185–259)',
    point: atSite('194', 0.5, -0.2),
    sourceSheets: 'Sheets 2, 1 & 8',
    zoneId: 'zone-182-194',
    zoneColor: '#7E22CE',
    zoneName: 'Entrance 1 / Site 194 Spur',
    isolatedSites: ['193', '194', 'OFFICE'],
    isolationProcedure: 'Close GV beside Site 194 / Entrance 1 Fire Hydrant.',
    notes: 'Labeled "GV" right beside Site 194 & FHR on Sheets 2 & 1, next to "Fire Hydrant" on Sheet 8.',
  }),

  buildValve({
    id: 'gv-198',
    code: 'GV-198',
    label: 'Gate Valves (x2) — Site 198 / Office (Sites 198–204 & 207–209B Taps)',
    valveType: 'GV',
    precinct: 'Entrance 1 & Reception Precinct (Sites 185–259)',
    point: atSite('198', 0.3, 0.9),
    sourceSheets: 'Sheets 2, 1 & 8 (Pink "Turns off Taps")',
    zoneId: 'zone-198-209',
    zoneColor: '#EC4899',
    zoneName: 'Reception Loop Taps (Sites 198–204, 207–209B)',
    isolatedSites: ['198', '199', '200', '201', '202', '203', '204', '207', '208', '209', '209B'],
    isolationProcedure: 'Close GV x2 between Site 198 and Reception Office to turn off site taps for Sites 198–204 (and adjacent 207–209B pink group).',
    notes: 'Labeled "GV x2" on Sheets 2 & 1 and pink "Turns off Taps" callout on Sheet 8.',
  }),

  buildValve({
    id: 'fc-211',
    code: 'FC-211',
    label: 'Ferrule Cock — Sites 210–213 (Yellow Taps Zone)',
    valveType: 'FC',
    precinct: 'Entrance 1 & Reception Precinct (Sites 185–259)',
    point: atSite('211', 0.2, -0.7),
    sourceSheets: 'Sheets 1 & 8 (Yellow "Turns off Taps")',
    zoneId: 'zone-210-213',
    zoneColor: '#EAB308',
    zoneName: "Gofton's North Taps (Sites 210–213)",
    isolatedSites: ['210', '211', '212', '213'],
    isolationProcedure: 'Close FC near Site 211–213 to turn off water taps for Sites 210, 211, 212 & 213.',
    notes: 'Yellow "Turns off Taps" callout on Sheet 8 & blue branch on Sheet 1.',
  }),

  buildValve({
    id: 'gv-214',
    code: 'GV-214',
    label: 'Turn-Off Valve — Sites 214–215 & 223 (Orange Taps Zone)',
    valveType: 'GV',
    precinct: 'Entrance 1 & Reception Precinct (Sites 185–259)',
    point: atSite('215', 0.2, 0.5),
    sourceSheets: 'Sheets 1 & 8 (Orange "Turns off Taps")',
    zoneId: 'zone-214-216',
    zoneColor: '#EA580C',
    zoneName: 'Sites 214–216 & 223 Taps',
    isolatedSites: ['214', '215', '216', '223'],
    isolationProcedure: 'Close orange-zone tap shutoff near Site 215/216 (and 223) to turn off site taps.',
    notes: 'Orange "Turns off Taps" callout on Sheet 8.',
  }),

  buildValve({
    id: 'gv-220',
    code: 'GV-220',
    label: 'Building Shutoff — Amenities 1 & Laundry (AMN-221) + Site 220 Tap',
    valveType: 'GV',
    precinct: 'Entrance 1 & Reception Precinct (Sites 185–259)',
    point: atSite('220', 0.5, -0.5),
    sourceSheets: 'Sheets 1 & 8 ("Turns off Building" & Green "Tap")',
    zoneId: 'zone-amn-221',
    zoneColor: '#16A34A',
    zoneName: 'Amenities 1 & Laundry Building (AMN-221)',
    isolatedSites: ['AMN-221', '219', '220', '220B'],
    isolationProcedure: 'Close valve near Site 220 / AMN-221 to turn off Amenities 1 & Laundry building water supply.',
    notes: 'Handwritten callouts on Sheet 8: "Turns off Building" and green "Tap" near Sites 220/220B.',
  }),

  buildValve({
    id: 'fc-amn1',
    code: 'FC-AMN1',
    label: 'Ferrule Cocks (x2) — Amenities 1 / Parking P (Sites 230–243 Taps)',
    valveType: 'FC',
    precinct: 'Entrance 1 & Reception Precinct (Sites 185–259)',
    point: midSites('AMN-221', '223', 0.3, 0.3),
    sourceSheets: 'Sheets 1 & 8 (FC x2 & Magenta "Turns off Taps")',
    zoneId: 'zone-230-243',
    zoneColor: '#BE185D',
    zoneName: 'Southern Loop Taps (Sites 220, 230–231, 234–243)',
    isolatedSites: ['220', '230', '231', '234', '235', '237', '238', '239', '240', '241', '242', '243'],
    isolationProcedure: 'Close FC x2 adjacent to FH-8 at Amenities 1 / Parking P (and southern tap valve near Site 242–244) to shut off taps for Sites 230–243.',
    notes: 'Labeled "FC x2" next to FH at Amenities 1 on Sheet 1 and magenta "Turns off Taps" callout on Sheet 8.',
  }),

  buildValve({
    id: 'gv-245',
    code: 'GV-245',
    label: 'Turn-Off Tap — Southern Foreshore Sites 245–253 (near CWA/244)',
    valveType: 'TAP',
    precinct: 'Entrance 1 & Reception Precinct (Sites 185–259)',
    point: atSite('245', 0.4, 1.4),
    sourceSheets: 'Sheets 1 & 8 (Yellow "Taps" near SV main)',
    zoneId: 'zone-245-253',
    zoneColor: '#EAB308',
    zoneName: 'Southern Foreshore Taps (Sites 245–253)',
    isolatedSites: ['245', '246', '247', '248', '249', '250', '252', '253'],
    isolationProcedure: 'Close yellow "Taps" shutoff near Site 244/245 (beside SV-6) to turn off water taps for Sites 245–253.',
    notes: 'Yellow "Taps" callout next to SV main on Sheet 8; "FC / GV To Foreshore" on Sheet 1.',
  }),

  // ---------- FIRE HYDRANTS (FH) FROM SHEETS 1–4 & 8 ----------
  buildValve({
    id: 'fh-1',
    code: 'FH-1',
    label: 'Fire Hydrant — Old Pier North (Site 3 / Site 5)',
    valveType: 'FH',
    precinct: 'Entrance 6 Precinct (Sites 1–10)',
    point: atSite('5', 0.3, -1.8),
    sourceSheets: 'Sheet 4',
    isolatedSites: [],
    isolationProcedure: 'Fed directly from 100mm Water Main Section 1 (SV-1 ↔ SV-2).',
    notes: 'Fire Hydrant plotted on 100mm main north of Site 5 / east of Site 3.',
  }),
  buildValve({
    id: 'fh-2',
    code: 'FH-2',
    label: 'Fire Hydrant — Amenities 6 / Site 22',
    valveType: 'FH',
    precinct: 'Entrance 5 Precinct (Sites 11–53)',
    point: atSite('AMN-26', 0.9, -1.2),
    sourceSheets: 'Sheet 4',
    isolatedSites: [],
    isolationProcedure: 'Fed directly from 100mm Water Main at Site 22 / Amenities 6.',
    notes: 'Fire Hydrant adjacent to Amenities 6, Site 22 & Site 44.',
  }),
  buildValve({
    id: 'fh-3',
    code: 'FH-3',
    label: 'Fire Hydrant — Dump Point (Entrance 4)',
    valveType: 'FH',
    precinct: 'Entrance 4 Precinct (Sites 27, 59–95)',
    point: atSite('DUMP', 0.4, 0.4),
    sourceSheets: 'Sheet 3',
    isolatedSites: [],
    isolationProcedure: 'Fed from 100mm Water Main at Dump Point (SV-3).',
    notes: 'Fire Hydrant located directly beside Dump Point.',
  }),
  buildValve({
    id: 'fh-4',
    code: 'FH-4',
    label: 'Fire Hydrant — Entrance 4 / Bentley St (Site 70)',
    valveType: 'FH',
    precinct: 'Entrance 4 Precinct (Sites 27, 59–95)',
    point: atSite('ENT 4', -0.9, -1.2),
    sourceSheets: 'Sheet 3',
    isolatedSites: [],
    isolationProcedure: 'Entrance 4 roadside Fire Hydrant near Site 70.',
    notes: 'Plotted at Entrance 4 intersection beside Site 70 on Sheet 3.',
  }),
  buildValve({
    id: 'fh-5',
    code: 'FH-5',
    label: 'Fire Hydrant — Site 109 (Entrance 3)',
    valveType: 'FH',
    precinct: 'Entrance 3 Precinct (Sites 103–120)',
    point: atSite('108', 1.7, 0.8),
    sourceSheets: 'Sheet 3',
    isolatedSites: [],
    isolationProcedure: 'Fed from 100mm Water Main Section 3 near Site 109.',
    notes: 'Fire Hydrant plotted adjacent to Site 109 on Sheet 3.',
  }),
  buildValve({
    id: 'fh-6',
    code: 'FH-6',
    label: "Fire Hydrant — Site 176 / Eastman's Beach Parking",
    valveType: 'FH',
    precinct: 'Entrance 2 Precinct (Sites 125–184)',
    point: atSite('176', 0.4, 0.1),
    sourceSheets: 'Sheets 2 & 1',
    isolatedSites: [],
    isolationProcedure: 'Fed from 100mm Water Main at SV-4 (Site 176).',
    notes: 'Fire Hydrant at Eastman\'s Beach Parking P & Site 176/178.',
  }),
  buildValve({
    id: 'fh-7',
    code: 'FH-7',
    label: 'Fire Hydrant — Entrance 1 / Site 194',
    valveType: 'FH',
    precinct: 'Entrance 1 & Reception Precinct (Sites 185–259)',
    point: atSite('194', 0.3, 1.4),
    sourceSheets: 'Sheet 8',
    isolatedSites: [],
    isolationProcedure: 'Fed from Entrance 1 / Bentley St water supply.',
    notes: 'Handwritten callout "Fire Hydrant" on Sheet 8 near Entrance 1 / Site 194.',
  }),
  buildValve({
    id: 'fh-8',
    code: 'FH-8',
    label: 'Fire Hydrant — Amenities 1 / Parking P (Site 223)',
    valveType: 'FH',
    precinct: 'Entrance 1 & Reception Precinct (Sites 185–259)',
    point: midSites('AMN-221', '223', -0.1, -0.3),
    sourceSheets: 'Sheet 1',
    isolatedSites: [],
    isolationProcedure: 'Fed directly from 100mm Water Main Section 5 at Amenities 1.',
    notes: 'Fire Hydrant adjacent to Amenities 1 (AMN-221), Parking P & FC x2.',
  }),

  // ---------- KEY FIRE HOSE REELS (FHR) FROM SHEETS 1–4 ----------
  buildValve({
    id: 'fhr-1',
    code: 'FHR-1',
    label: 'Fire Hose Reel — Amenities 7 (Site 14)',
    valveType: 'FHR',
    precinct: 'Entrance 5 Precinct (Sites 11–53)',
    point: atSite('AMN-E5', 0.2, 0.0),
    sourceSheets: 'Sheet 4',
    isolatedSites: [],
    isolationProcedure: 'Mounted at Amenities 7 (AMN-E5).',
    notes: 'Fire Hose Reel plotted at Amenities 7 on Sheet 4.',
  }),
  buildValve({
    id: 'fhr-2',
    code: 'FHR-2',
    label: 'Fire Hose Reel — Site 19 / 20',
    valveType: 'FHR',
    precinct: 'Entrance 5 Precinct (Sites 11–53)',
    point: midSites('19', '20', 0.0, -0.9),
    sourceSheets: 'Sheet 4',
    isolatedSites: [],
    isolationProcedure: 'Mounted on foreshore main between Sites 19 & 20.',
    notes: 'Fire Hose Reel plotted on Sheet 4 between Sites 19 & 20.',
  }),
  buildValve({
    id: 'fhr-3',
    code: 'FHR-3',
    label: 'Fire Hose Reel — Amenities 5 (Site 52)',
    valveType: 'FHR',
    precinct: 'Entrance 5 Precinct (Sites 11–53)',
    point: atSite('AMN-52', 0.6, 0.0),
    sourceSheets: 'Sheets 4 & 3',
    isolatedSites: [],
    isolationProcedure: 'Mounted at Amenities 5 (AMN-52).',
    notes: 'Fire Hose Reel at Amenities 5 & Laundry.',
  }),
  buildValve({
    id: 'fhr-4',
    code: 'FHR-4',
    label: 'Fire Hose Reel — Camp Kitchen',
    valveType: 'FHR',
    precinct: 'Entrance 4 Precinct (Sites 27, 59–95)',
    point: atSite('KITCH', -0.4, 0.3),
    sourceSheets: 'Sheet 3',
    isolatedSites: [],
    isolationProcedure: 'Mounted at Camp Kitchen.',
    notes: 'Fire Hose Reel plotted on Sheet 3 at Camp Kitchen.',
  }),
  buildValve({
    id: 'fhr-5',
    code: 'FHR-5',
    label: 'Fire Hose Reel — Amenities 4 (Site 104)',
    valveType: 'FHR',
    precinct: 'Entrance 4 Precinct (Sites 27, 59–95)',
    point: atSite('AMN-103', 0.3, -1.6),
    sourceSheets: 'Sheet 3',
    isolatedSites: [],
    isolationProcedure: 'Mounted at Amenities 4 (AMN-103).',
    notes: 'Fire Hose Reel plotted on Sheet 3 near Amenities 4 / Site 104.',
  }),
  buildValve({
    id: 'fhr-6',
    code: 'FHR-6',
    label: 'Fire Hose Reel — Amenities 3 (Site 128)',
    valveType: 'FHR',
    precinct: 'Entrance 2 Precinct (Sites 125–184)',
    point: atSite('AMN-E2', -0.4, -0.5),
    sourceSheets: 'Sheet 2',
    isolatedSites: [],
    isolationProcedure: 'Mounted at Amenities 3 (AMN-E2).',
    notes: 'Fire Hose Reel plotted on Sheet 2 beside Amenities 3.',
  }),
  buildValve({
    id: 'fhr-7',
    code: 'FHR-7',
    label: 'Fire Hose Reel — Site 130 / 131',
    valveType: 'FHR',
    precinct: 'Entrance 2 Precinct (Sites 125–184)',
    point: midSites('130', '131', 0.0, -0.4),
    sourceSheets: 'Sheet 2',
    isolatedSites: [],
    isolationProcedure: 'Mounted along central main near Sites 130 & 131.',
    notes: 'Fire Hose Reel plotted on Sheet 2 between Sites 130 & 131.',
  }),
  buildValve({
    id: 'fhr-8',
    code: 'FHR-8',
    label: 'Fire Hose Reel — Reception Office / Site 195',
    valveType: 'FHR',
    precinct: 'Entrance 1 & Reception Precinct (Sites 185–259)',
    point: midSites('OFFICE', '195', 0.0, 0.2),
    sourceSheets: 'Sheets 2 & 1',
    isolatedSites: [],
    isolationProcedure: 'Mounted north of Reception Office near Site 195.',
    notes: 'Fire Hose Reel plotted on Sheets 2 & 1 near Office / Site 195.',
  }),
  buildValve({
    id: 'fhr-9',
    code: 'FHR-9',
    label: 'Fire Hose Reel — Site 207 / 210',
    valveType: 'FHR',
    precinct: 'Entrance 1 & Reception Precinct (Sites 185–259)',
    point: midSites('207', '210', 0.0, -0.8),
    sourceSheets: 'Sheets 2 & 1',
    isolatedSites: [],
    isolationProcedure: 'Mounted on foreshore main between Sites 207 & 210.',
    notes: 'Fire Hose Reel plotted on Sheets 2 & 1 along foreshore main.',
  }),
  buildValve({
    id: 'fhr-10',
    code: 'FHR-10',
    label: 'Fire Hose Reel — Amenities 1 (AMN-221)',
    valveType: 'FHR',
    precinct: 'Entrance 1 & Reception Precinct (Sites 185–259)',
    point: atSite('AMN-221', 0.3, -0.4),
    sourceSheets: 'Sheet 1',
    isolatedSites: [],
    isolationProcedure: 'Mounted at Amenities 1 (AMN-221).',
    notes: 'Fire Hose Reel plotted beside Amenities 1 & FH-8.',
  }),
  buildValve({
    id: 'fhr-11',
    code: 'FHR-11',
    label: 'Fire Hose Reel — Site 246 / 258 (Southern Foreshore)',
    valveType: 'FHR',
    precinct: 'Entrance 1 & Reception Precinct (Sites 185–259)',
    point: midSites('258', '246', 0.0, 0.0),
    sourceSheets: 'Sheet 1',
    isolatedSites: [],
    isolationProcedure: 'Mounted between Site 258 and Site 246.',
    notes: 'Fire Hose Reel plotted on Sheet 1 near Sites 246 & 258.',
  }),
];

// ============================================================================
// 3. COLOR-CODED SHUTOFF ISOLATION ZONES (Collated from Pages 5–8)
// ============================================================================
interface RawZoneSpec {
  id: string;
  name: string;
  precinct: string;
  color: string;
  valveIds: string[];
  mainSvPair: [string, string];
  siteCodes: string[];
  isolationProcedure: string;
  sourceSheets: string;
}

const RAW_SHUTOFF_ZONES: RawZoneSpec[] = [
  {
    id: 'zone-1-3',
    name: 'Old Pier Tip — Sites 1–3',
    precinct: 'Entrance 6 Precinct (Sites 1–10)',
    color: '#EAB308',
    valveIds: ['tap-3'],
    mainSvPair: ['sv-1', 'sv-2'],
    siteCodes: ['1', '2', '3'],
    isolationProcedure: 'Turn off "On Tap 3 Turn off Point" (TAP-3). Full main isolation: SV-1 + SV-2.',
    sourceSheets: 'Sheet 5 (Yellow highlight)',
  },
  {
    id: 'zone-23-45',
    name: 'Amenities 6 & Sites 23–36, 42–45',
    precinct: 'Entrance 5 Precinct (Sites 11–53)',
    color: '#4F46E5',
    valveIds: ['gv-22b', 'fc-22'],
    mainSvPair: ['sv-2', 'sv-3'],
    siteCodes: ['22', '25', '26', '29', '43', '44', '45', 'AMN-26'],
    isolationProcedure: 'Turn off valve behind Site 22 near Tap (GV-22B). Full main isolation: SV-2 + SV-3.',
    sourceSheets: 'Sheet 5 (Dark Purple highlight)',
  },
  {
    id: 'zone-37-56',
    name: 'Amenities 5 & Sites 37–41, 51–56',
    precinct: 'Entrance 5 Precinct (Sites 11–53)',
    color: '#DB2777',
    valveIds: ['gv-52'],
    mainSvPair: ['sv-2', 'sv-3'],
    siteCodes: ['51', '52', '53', 'AMN-52'],
    isolationProcedure: 'Turn off sub-main valve GV-52 near Site 51/Amenities 5. Full main isolation: SV-2 + SV-3.',
    sourceSheets: 'Sheets 5 & 6 (Magenta highlight)',
  },
  {
    id: 'zone-56-73',
    name: 'Dump Point & Sites 56–73',
    precinct: 'Entrance 4 Precinct (Sites 27, 59–95)',
    color: '#E11D48',
    valveIds: ['gv-dump', 'gv-68'],
    mainSvPair: ['sv-3', 'sv-4'],
    siteCodes: ['DUMP', '60', '61', '62', '63', '71', '72', '73'],
    isolationProcedure: 'Close GV-DUMP (at Dump Point) / GV-68 (Site Taps). Full main isolation: SV-3 + SV-4.',
    sourceSheets: 'Sheet 6 (Pink highlight)',
  },
  {
    id: 'zone-kitch',
    name: 'Camp Kitchen Building',
    precinct: 'Entrance 4 Precinct (Sites 27, 59–95)',
    color: '#16A34A',
    valveIds: ['fc-kitch'],
    mainSvPair: ['sv-3', 'sv-4'],
    siteCodes: ['KITCH'],
    isolationProcedure: 'Close FC x2 behind Camp Kitchen (FC-KITCH). Full main isolation: SV-3 + SV-4.',
    sourceSheets: 'Sheets 3 & 6 (Green highlight)',
  },
  {
    id: 'zone-cabin',
    name: 'Park Cabin & Sites 27 / 59',
    precinct: 'Entrance 4 Precinct (Sites 27, 59–95)',
    color: '#7E22CE',
    valveIds: ['fc-cabin'],
    mainSvPair: ['sv-3', 'sv-4'],
    siteCodes: ['CABIN', '27', '59'],
    isolationProcedure: 'Close FC behind Park Cabin (FC-CABIN). Full main isolation: SV-3 + SV-4.',
    sourceSheets: 'Sheets 3 & 6 (Purple highlight)',
  },
  {
    id: 'zone-74-90',
    name: "Mattingley's Central — Sites 74–90",
    precinct: 'Entrance 4 Precinct (Sites 27, 59–95)',
    color: '#2563EB',
    valveIds: ['fc-87'],
    mainSvPair: ['sv-3', 'sv-4'],
    siteCodes: ['74', '75', '76', '77', '80', '81', '82', '83', '84', '85'],
    isolationProcedure: 'Close FC-87 near Site 84/87 to turn off Site Taps. Full main isolation: SV-3 + SV-4.',
    sourceSheets: 'Sheet 6 (Blue highlight)',
  },
  {
    id: 'zone-106-113',
    name: 'Entrance 3 Foreshore — Sites 106–113',
    precinct: 'Entrance 3 Precinct (Sites 103–120)',
    color: '#EA580C',
    valveIds: ['gv-109'],
    mainSvPair: ['sv-3', 'sv-4'],
    siteCodes: ['106', '108', '111', '112', '113'],
    isolationProcedure: 'Close GV-109 near Site 109 for Site Taps. Full main isolation: SV-3 + SV-4.',
    sourceSheets: 'Sheet 6 (Orange highlight)',
  },
  {
    id: 'zone-114-124',
    name: 'Entrance 3 South — Sites 114–124',
    precinct: 'Entrance 3 Precinct (Sites 103–120)',
    color: '#CA8A04',
    valveIds: ['gv-117'],
    mainSvPair: ['sv-3', 'sv-4'],
    siteCodes: ['114', '115', '119', '120'],
    isolationProcedure: 'Close GV-117 between Sites 115, 117 & 119. Full main isolation: SV-3 + SV-4.',
    sourceSheets: 'Sheet 6 (Yellow highlight)',
  },
  {
    id: 'zone-125-148',
    name: 'Croquet Lawn West — Sites 125–148',
    precinct: 'Entrance 2 Precinct (Sites 125–184)',
    color: '#EA580C',
    valveIds: ['fc-128'],
    mainSvPair: ['sv-3', 'sv-4'],
    siteCodes: [
      '125', '126', '127', '128', '136', '137', '138', '139', '140', '141',
      '142', '143', '144', '145', '146', '147', '148',
    ],
    isolationProcedure: 'Close FC-128 near Entrance 2 / Site 142–145 ("Turns Taps Off"). Full main isolation: SV-3 + SV-4.',
    sourceSheets: 'Sheet 7 (Orange highlight)',
  },
  {
    id: 'zone-amn-e2',
    name: 'Amenities 3 Toilets & Site 129',
    precinct: 'Entrance 2 Precinct (Sites 125–184)',
    color: '#BE185D',
    valveIds: ['gv-129'],
    mainSvPair: ['sv-3', 'sv-4'],
    siteCodes: ['AMN-E2', '129'],
    isolationProcedure: 'Close GV-129 near Site 129 / Amenities 3 ("Turns off Toilets + Tap").',
    sourceSheets: 'Sheet 7 (Magenta highlight)',
  },
  {
    id: 'zone-130-164',
    name: 'Central Taps — Sites 130–131 & 149–164',
    precinct: 'Entrance 2 Precinct (Sites 125–184)',
    color: '#EAB308',
    valveIds: ['gv-130'],
    mainSvPair: ['sv-3', 'sv-4'],
    siteCodes: [
      '130', '131', '149', '150', '150B', '151', '152', '153', '154', '155',
      '156', '157', '158', '159', '160', '161', '162', '163', '164',
    ],
    isolationProcedure: 'Close GV-130 between Sites 130 & 155 ("Turns Taps Off"). Full main isolation: SV-3 + SV-4.',
    sourceSheets: 'Sheet 7 (Yellow highlight)',
  },
  {
    id: 'zone-amn-161',
    name: 'Amenities 2 Showers & Laundry (AMN-161)',
    precinct: 'Entrance 2 Precinct (Sites 125–184)',
    color: '#15803D',
    valveIds: ['gv-amn2'],
    mainSvPair: ['sv-3', 'sv-4'],
    siteCodes: ['AMN-161'],
    isolationProcedure: 'Close GV-AMN2 at Amenities 2 ("Turns Showers off").',
    sourceSheets: 'Sheet 7 (Green highlight)',
  },
  {
    id: 'zone-165-181',
    name: "Eastman's Beach Shower & Sites 132–135, 165–181",
    precinct: 'Entrance 2 Precinct (Sites 125–184)',
    color: '#EC4899',
    valveIds: ['fc-176'],
    mainSvPair: ['sv-3', 'sv-4'],
    siteCodes: [
      '132', '133', '134', '135', '165', '166', '167', '168', '169', '170',
      '171', '172', '173', '175', '176', '178', '179', '180', '181',
    ],
    isolationProcedure: 'Close 2x FC at Site 176 (FC-176) for Beach Shower + Taps. Full main isolation: SV-3 + SV-4.',
    sourceSheets: 'Sheet 7 (Pink highlight)',
  },
  {
    id: 'zone-182-194',
    name: 'Entrance 1 West — Sites 182–194 & AMN-189',
    precinct: 'Entrance 1 & Reception Precinct (Sites 185–259)',
    color: '#7E22CE',
    valveIds: ['fc-190', 'gv-194'],
    mainSvPair: ['sv-4', 'sv-5'],
    siteCodes: ['182', '183', '184', '185', '185A', '186', '187', '188', '189', '190', '191', '192', '193', '194', 'AMN-189'],
    isolationProcedure: 'Close FC-190 near Site 190 / AMN-189 (and GV-194 near Entrance 1). Full main isolation: SV-4 + SV-6.',
    sourceSheets: 'Sheet 8 (Dark Purple highlight)',
  },
  {
    id: 'zone-198-209',
    name: 'Reception Loop Taps — Sites 198–204 & 207–209B',
    precinct: 'Entrance 1 & Reception Precinct (Sites 185–259)',
    color: '#EC4899',
    valveIds: ['gv-198'],
    mainSvPair: ['sv-4', 'sv-6'],
    siteCodes: ['198', '199', '200', '201', '202', '203', '204', '207', '208', '209', '209B'],
    isolationProcedure: 'Close GV x2 near Site 198 / Office (GV-198) ("Turns off Taps"). Full main isolation: SV-4 + SV-6.',
    sourceSheets: 'Sheet 8 (Pink highlight)',
  },
  {
    id: 'zone-210-213',
    name: "Gofton's North Taps — Sites 210–213",
    precinct: 'Entrance 1 & Reception Precinct (Sites 185–259)',
    color: '#EAB308',
    valveIds: ['fc-211'],
    mainSvPair: ['sv-5', 'sv-6'],
    siteCodes: ['210', '211', '212', '213'],
    isolationProcedure: 'Close FC-211 near Site 211 ("Turns off Taps"). Full main isolation: SV-4 + SV-6.',
    sourceSheets: 'Sheet 8 (Yellow highlight)',
  },
  {
    id: 'zone-214-216',
    name: 'Sites 214–216 & 223 Taps',
    precinct: 'Entrance 1 & Reception Precinct (Sites 185–259)',
    color: '#EA580C',
    valveIds: ['gv-214'],
    mainSvPair: ['sv-5', 'sv-6'],
    siteCodes: ['214', '215', '216', '223'],
    isolationProcedure: 'Close GV-214 ("Turns off Taps"). Full main isolation: SV-4 + SV-6.',
    sourceSheets: 'Sheet 8 (Orange highlight)',
  },
  {
    id: 'zone-amn-221',
    name: 'Amenities 1 & Laundry Building (AMN-221)',
    precinct: 'Entrance 1 & Reception Precinct (Sites 185–259)',
    color: '#16A34A',
    valveIds: ['gv-220'],
    mainSvPair: ['sv-5', 'sv-6'],
    siteCodes: ['AMN-221', '219', '220', '220B'],
    isolationProcedure: 'Close GV-220 near Site 220 ("Turns off Building").',
    sourceSheets: 'Sheet 8 ("Turns off Building" & Green Tap)',
  },
  {
    id: 'zone-230-243',
    name: 'Southern Loop Taps — Sites 230–243',
    precinct: 'Entrance 1 & Reception Precinct (Sites 185–259)',
    color: '#BE185D',
    valveIds: ['fc-amn1'],
    mainSvPair: ['sv-5', 'sv-6'],
    siteCodes: ['230', '231', '234', '235', '237', '238', '239', '240', '241', '242', '243'],
    isolationProcedure: 'Close FC-AMN1 / southern tap valve ("Turns off Taps"). Full main isolation: SV-4 + SV-6.',
    sourceSheets: 'Sheet 8 (Magenta highlight)',
  },
  {
    id: 'zone-245-253',
    name: 'Southern Foreshore Taps — Sites 245–253',
    precinct: 'Entrance 1 & Reception Precinct (Sites 185–259)',
    color: '#EAB308',
    valveIds: ['gv-245'],
    mainSvPair: ['sv-5', 'sv-6'],
    siteCodes: ['245', '246', '247', '248', '249', '250', '252', '253'],
    isolationProcedure: 'Close GV-245 ("Taps" beside SV-6 at CWA/244). Full main isolation: SV-4 + SV-6.',
    sourceSheets: 'Sheet 8 (Yellow highlight)',
  },
];

export const BRIDPORT_SHUTOFF_ZONES: PlumbingShutoffZone[] = RAW_SHUTOFF_ZONES.map((spec) => {
  const { polygon, centroid } = buildZonePolygonFromSites(spec.siteCodes);
  return {
    ...spec,
    polygon,
    centroid,
  };
});

export const PLUMBING_VALVE_BY_ID = new Map(
  BRIDPORT_PLUMBING_VALVES.map((v) => [v.id, v])
);

export const PLUMBING_PIPE_BY_ID = new Map(
  BRIDPORT_PLUMBING_PIPES.map((p) => [p.id, p])
);

export const PLUMBING_ZONE_BY_ID = new Map(
  BRIDPORT_SHUTOFF_ZONES.map((z) => [z.id, z])
);

export interface SitePlumbingIsolationInfo {
  siteCode: string;
  subValves: PlumbingValveNode[];
  shutoffZone: PlumbingShutoffZone | null;
  mainStopValves: PlumbingValveNode[];
  mainPipe: PlumbingPipeLine | null;
}

export interface PlumbingNetworkData {
  pipes: PlumbingPipeLine[];
  valves: PlumbingValveNode[];
  zones: PlumbingShutoffZone[];
}

export interface PlumbingNetworkStats {
  totalMainMeters: number;
  totalBranchMeters: number;
  svCount: number;
  subValveCount: number;
  fireCount: number;
  zoneCount: number;
  pipeCount: number;
  valveCount: number;
}

export function computePlumbingNetworkStats(
  network: PlumbingNetworkData
): PlumbingNetworkStats {
  const mainPipes = network.pipes.filter((p) => p.kind === 'main-100mm');
  const branchPipes = network.pipes.filter((p) => p.kind !== 'main-100mm');
  const totalMainMeters = mainPipes.reduce((sum, p) => sum + p.lengthMeters, 0);
  const totalBranchMeters = branchPipes.reduce((sum, p) => sum + p.lengthMeters, 0);
  const svCount = network.valves.filter((v) => v.valveType === 'SV').length;
  const subValveCount = network.valves.filter(
    (v) => v.valveType === 'GV' || v.valveType === 'FC' || v.valveType === 'TAP'
  ).length;
  const fireCount = network.valves.filter(
    (v) => v.valveType === 'FH' || v.valveType === 'FHR'
  ).length;

  return {
    totalMainMeters,
    totalBranchMeters,
    svCount,
    subValveCount,
    fireCount,
    zoneCount: network.zones.length,
    pipeCount: network.pipes.length,
    valveCount: network.valves.length,
  };
}

/**
 * Given any Bridport site or facility code (e.g. "149", "KITCH", "22") and the live merged
 * plumbing network, returns the local turn-off valve(s), shutoff zone, and enclosing Main SVs.
 */
export function findPlumbingIsolationInNetwork(
  siteCode: string,
  network: PlumbingNetworkData
): SitePlumbingIsolationInfo | null {
  const norm = siteCode.trim().toUpperCase();
  if (!norm) return null;

  const valveById = new Map(network.valves.map((v) => [v.id, v]));

  const shutoffZone =
    network.zones.find((z) => z.siteCodes.some((s) => s.toUpperCase() === norm)) ?? null;

  const mainPipe =
    network.pipes.find(
      (p) =>
        p.kind === 'main-100mm' && p.servedSites.some((s) => s.toUpperCase() === norm)
    ) ?? null;

  // Include both zone-linked valves AND any valve explicitly listing this site in isolatedSites
  const directSubValves = network.valves.filter(
    (v) =>
      v.valveType !== 'SV' &&
      v.valveType !== 'FH' &&
      v.valveType !== 'FHR' &&
      v.isolatedSites.some((s) => s.toUpperCase() === norm)
  );
  const zoneSubValves = shutoffZone
    ? shutoffZone.valveIds
        .map((id) => valveById.get(id))
        .filter((v): v is PlumbingValveNode => Boolean(v))
    : [];

  const subValvesMap = new Map<string, PlumbingValveNode>();
  for (const v of [...zoneSubValves, ...directSubValves]) {
    subValvesMap.set(v.id, v);
  }
  const subValves = Array.from(subValvesMap.values());

  const mainSvIds: string[] = [
    ...(shutoffZone ? shutoffZone.mainSvPair : []),
    ...(mainPipe ? mainPipe.isolationValveIds.filter((id) => id.startsWith('sv-')) : []),
    ...network.valves
      .filter(
        (v) =>
          v.valveType === 'SV' && v.isolatedSites.some((s) => s.toUpperCase() === norm)
      )
      .map((v) => v.id),
  ];

  const mainStopValves = Array.from(new Set(mainSvIds))
    .map((id) => valveById.get(id))
    .filter((v): v is PlumbingValveNode => Boolean(v));

  if (!shutoffZone && !mainPipe && subValves.length === 0 && mainStopValves.length === 0) {
    return null;
  }

  return {
    siteCode: norm,
    subValves,
    shutoffZone,
    mainStopValves,
    mainPipe,
  };
}

export function findPlumbingIsolationForSite(
  siteCode: string
): SitePlumbingIsolationInfo | null {
  return findPlumbingIsolationInNetwork(siteCode, {
    pipes: BRIDPORT_PLUMBING_PIPES,
    valves: BRIDPORT_PLUMBING_VALVES,
    zones: BRIDPORT_SHUTOFF_ZONES,
  });
}

export const PLUMBING_NETWORK_STATS = computePlumbingNetworkStats({
  pipes: BRIDPORT_PLUMBING_PIPES,
  valves: BRIDPORT_PLUMBING_VALVES,
  zones: BRIDPORT_SHUTOFF_ZONES,
});

/**
 * Compact structured summary of the live park plumbing mains & shutoff valves
 * for grounding the AI Works Planner during trenching, plumbing, or shutoff planning.
 */
export function buildPlumbingAiSummaryFromNetwork(
  network: PlumbingNetworkData
): string {
  const stats = computePlumbingNetworkStats(network);
  const svLines = network.valves
    .filter((v) => v.valveType === 'SV')
    .map(
      (v) =>
        `- ${v.code} (${v.label}) @ ${v.lat.toFixed(6)}, ${v.lng.toFixed(6)}: ${v.isolationProcedure}`
    );
  const customOrEditedValves = network.valves
    .filter((v) => (v.isCustom || v.isModified) && v.valveType !== 'SV')
    .map(
      (v) =>
        `- ${v.code} [${v.valveType}] (${v.label}) @ ${v.lat.toFixed(6)}, ${v.lng.toFixed(6)}: ${v.isolationProcedure || v.notes}`
    );
  const customOrEditedPipes = network.pipes
    .filter((p) => p.isCustom || p.isModified)
    .map(
      (p) =>
        `- ${p.code} (${p.diameterLabel}, ~${p.lengthMeters}m): ${p.label} — ${p.notes}`
    );
  const zoneLines = network.zones.map(
    (z) =>
      `- ${z.name} [${z.valveIds.map((id) => id.toUpperCase()).join(', ')}]: ${z.isolationProcedure}`
  );
  return [
    `100mm Water Main (${stats.totalMainMeters}m total across ${network.pipes.filter((p) => p.kind === 'main-100mm').length} sections, ${stats.svCount} Main Stop Valves, ${stats.subValveCount} sub-valves):`,
    'Main Stop Valves (SV):',
    ...svLines,
    ...(customOrEditedValves.length > 0
      ? ['Field-Updated / Custom Plumbing Valves:', ...customOrEditedValves]
      : []),
    ...(customOrEditedPipes.length > 0
      ? ['Field-Updated / Custom Plumbing Pipes:', ...customOrEditedPipes]
      : []),
    'Sub-Valve Shutoff Zones (GV/FC/Tap):',
    ...zoneLines,
  ].join('\n');
}

export function buildPlumbingAiSummary(): string {
  return buildPlumbingAiSummaryFromNetwork({
    pipes: BRIDPORT_PLUMBING_PIPES,
    valves: BRIDPORT_PLUMBING_VALVES,
    zones: BRIDPORT_SHUTOFF_ZONES,
  });
}
