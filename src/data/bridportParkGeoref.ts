export type BridportFeatureCategory =
  | 'Entrance'
  | 'Powered Site'
  | 'Camp Site'
  | 'Annual Site'
  | 'Cabin'
  | 'Facility';

export interface BridportParkFeature {
  id: string;
  code: string;
  label: string;
  category: BridportFeatureCategory;
  precinct: string;
  /** Position on Map5d_daddb236.png (0–100 percentage of full image width/height) */
  graphicX: number;
  graphicY: number;
  /** Georeferenced WGS84 latitude & longitude */
  lat: number;
  lng: number;
  dms: string;
  /** True for user-supplied survey-grade Entrance GCPs */
  isControlPoint?: boolean;
  notes?: string;
}

export interface EntranceControlPoint {
  id: string;
  code: string;
  label: string;
  precinct: string;
  graphicX: number;
  graphicY: number;
  lat: number;
  lng: number;
  dms: string;
  notes: string;
}

const IMAGE_WIDTH = 8539;
const IMAGE_HEIGHT = 3210;

function dmsToDecimal(deg: number, min: number, sec: number, southOrWest: boolean): number {
  const value = deg + min / 60 + sec / 3600;
  return southOrWest ? -value : value;
}

export function formatLatLngDms(lat: number, lng: number): string {
  const fmt = (val: number, posHem: string, negHem: string) => {
    const hem = val >= 0 ? posHem : negHem;
    const abs = Math.abs(val);
    const d = Math.floor(abs);
    const minFloat = (abs - d) * 60;
    const m = Math.floor(minFloat);
    const s = (minFloat - m) * 60;
    return `${d}°${String(m).padStart(2, '0')}'${s.toFixed(2).padStart(5, '0')}"${hem}`;
  };
  return `${fmt(lat, 'N', 'S')} ${fmt(lng, 'E', 'W')}`;
}

export interface SiteControlPoint {
  id: string;
  code: string;
  label: string;
  graphicX: number;
  graphicY: number;
  lat: number;
  lng: number;
  dms: string;
}

/**
 * Six verified Entrance Ground Control Points (ordered North-to-South along Map5d left-to-right).
 * Coordinates supplied directly by park management for Bridport Seaside Caravan Park, Tasmania.
 */
export const BRIDPORT_ENTRANCE_GCPS: EntranceControlPoint[] = [
  {
    id: 'ent-6',
    code: 'ENT 6',
    label: 'Entrance 6',
    precinct: 'Entrance 6 Precinct (Sites 1–10)',
    graphicX: 2.4,
    graphicY: 43.0,
    lat: dmsToDecimal(40, 59, 27.7, true),
    lng: dmsToDecimal(147, 23, 21.95, false),
    dms: `40°59'27.70"S 147°23'21.95"E`,
    notes: 'Northern access gate (Sites 1–10)',
  },
  {
    id: 'ent-5',
    code: 'ENT 5',
    label: 'Entrance 5',
    precinct: 'Entrance 5 Precinct (Sites 11–53)',
    graphicX: 9.7,
    graphicY: 52.3,
    lat: dmsToDecimal(40, 59, 31.05, true),
    lng: dmsToDecimal(147, 23, 21.15, false),
    dms: `40°59'31.05"S 147°23'21.15"E`,
    notes: 'Access gate between Sites 9–10 and 11–13',
  },
  {
    id: 'ent-4',
    code: 'ENT 4',
    label: 'Entrance 4',
    precinct: 'Entrance 4 Precinct (Sites 27, 59–95)',
    graphicX: 34.0,
    graphicY: 62.0,
    lat: dmsToDecimal(40, 59, 41.26, true),
    lng: dmsToDecimal(147, 23, 22.38, false),
    dms: `40°59'41.26"S 147°23'22.38"E`,
    notes: 'Access to Dump Point, Camp Kitchen, Cabin & Sites 59–85',
  },
  {
    id: 'ent-3',
    code: 'ENT 3',
    label: 'Entrance 3',
    precinct: 'Entrance 3 Precinct (Sites 103–120)',
    graphicX: 46.9,
    graphicY: 67.3,
    lat: dmsToDecimal(40, 59, 46.65, true),
    lng: dmsToDecimal(147, 23, 23.1, false),
    dms: `40°59'46.65"S 147°23'23.10"E`,
    notes: 'Access gate to Sites 105–120',
  },
  {
    id: 'ent-2',
    code: 'ENT 2',
    label: 'Entrance 2',
    precinct: 'Entrance 2 Precinct (Sites 125–184)',
    graphicX: 58.1,
    graphicY: 62.0,
    lat: dmsToDecimal(40, 59, 51.15, true),
    lng: dmsToDecimal(147, 23, 26.06, false),
    dms: `40°59'51.15"S 147°23'26.06"E`,
    notes: 'Access gate to Sites 125–184 & amenities',
  },
  {
    id: 'ent-1',
    code: 'ENT 1',
    label: 'Entrance 1 & Reception',
    precinct: 'Entrance 1 & Reception Precinct (Sites 185–259)',
    graphicX: 81.2,
    graphicY: 52.3,
    lat: dmsToDecimal(41, 0, 0.28, true),
    lng: dmsToDecimal(147, 23, 30.99, false),
    dms: `41°00'00.28"S 147°23'30.99"E`,
    notes: 'Main Park Entrance & Reception Office',
  },
];

/**
 * Sixty-one verified site, cabin & facility Ground Control Points supplied by park management.
 * Together with Entrances 1–6 (67 GCPs total), these provide dense full-park 2D georeferencing
 * control from Site 1 in the far North through the mid-park and across to Sites 244–250 in the South.
 */
export const BRIDPORT_SITE_GCPS: SiteControlPoint[] = [
  {
    id: 'site-1',
    code: '1',
    label: 'Site 1',
    graphicX: 2.8,
    graphicY: 38.8,
    lat: dmsToDecimal(40, 59, 27.75, true),
    lng: dmsToDecimal(147, 23, 23.06, false),
    dms: `40°59'27.75"S 147°23'23.06"E`,
  },
  {
    id: 'site-4',
    code: '4',
    label: 'Site 4',
    graphicX: 3.4,
    graphicY: 44.4,
    lat: dmsToDecimal(40, 59, 27.97, true),
    lng: dmsToDecimal(147, 23, 22.02, false),
    dms: `40°59'27.97"S 147°23'22.02"E`,
  },
  {
    id: 'site-7',
    code: '7',
    label: 'Site 7',
    graphicX: 7.6,
    graphicY: 48.0,
    lat: dmsToDecimal(40, 59, 29.86, true),
    lng: dmsToDecimal(147, 23, 21.52, false),
    dms: `40°59'29.86"S 147°23'21.52"E`,
  },
  {
    id: 'site-8',
    code: '8',
    label: 'Site 8',
    graphicX: 8.4,
    graphicY: 46.4,
    lat: dmsToDecimal(40, 59, 29.73, true),
    lng: dmsToDecimal(147, 23, 22.18, false),
    dms: `40°59'29.73"S 147°23'22.18"E`,
  },
  {
    id: 'site-9',
    code: '9',
    label: 'Site 9',
    graphicX: 8.6,
    graphicY: 48.9,
    lat: dmsToDecimal(40, 59, 29.96, true),
    lng: dmsToDecimal(147, 23, 21.57, false),
    dms: `40°59'29.96"S 147°23'21.57"E`,
  },
  {
    id: 'site-10',
    code: '10',
    label: 'Site 10',
    graphicX: 9.2,
    graphicY: 46.5,
    lat: dmsToDecimal(40, 59, 30.33, true),
    lng: dmsToDecimal(147, 23, 22.2, false),
    dms: `40°59'30.33"S 147°23'22.20"E`,
  },
  {
    id: 'site-12',
    code: '12',
    label: 'Site 12',
    graphicX: 10.6,
    graphicY: 50.3,
    lat: dmsToDecimal(40, 59, 30.96, true),
    lng: dmsToDecimal(147, 23, 21.39, false),
    dms: `40°59'30.96"S 147°23'21.39"E`,
  },
  {
    id: 'site-14',
    code: '14',
    label: 'Site 14',
    graphicX: 12.1,
    graphicY: 47.3,
    lat: dmsToDecimal(40, 59, 31.35, true),
    lng: dmsToDecimal(147, 23, 22.59, false),
    dms: `40°59'31.35"S 147°23'22.59"E`,
  },
  {
    id: 'site-15',
    code: '15',
    label: 'Site 15',
    graphicX: 12.8,
    graphicY: 50.6,
    lat: dmsToDecimal(40, 59, 32.08, true),
    lng: dmsToDecimal(147, 23, 21.88, false),
    dms: `40°59'32.08"S 147°23'21.88"E`,
  },
  {
    id: 'site-25',
    code: '25',
    label: 'Site 25',
    graphicX: 16.3,
    graphicY: 54.8,
    lat: dmsToDecimal(40, 59, 33.66, true),
    lng: dmsToDecimal(147, 23, 21.44, false),
    dms: `40°59'33.66"S 147°23'21.44"E`,
  },
  {
    id: 'site-20',
    code: '20',
    label: 'Site 20',
    graphicX: 17.7,
    graphicY: 49.4,
    lat: dmsToDecimal(40, 59, 33.55, true),
    lng: dmsToDecimal(147, 23, 22.82, false),
    dms: `40°59'33.55"S 147°23'22.82"E`,
  },
  {
    id: 'site-26',
    code: '26',
    label: 'Site 26',
    graphicX: 18.0,
    graphicY: 54.2,
    lat: dmsToDecimal(40, 59, 34.1, true),
    lng: dmsToDecimal(147, 23, 21.78, false),
    dms: `40°59'34.10"S 147°23'21.78"E`,
  },
  {
    id: 'site-22',
    code: '22',
    label: 'Site 22',
    graphicX: 19.7,
    graphicY: 50.0,
    lat: dmsToDecimal(40, 59, 34.22, true),
    lng: dmsToDecimal(147, 23, 22.56, false),
    dms: `40°59'34.22"S 147°23'22.56"E`,
  },
  {
    id: 'site-48',
    code: '48',
    label: 'Site 48',
    graphicX: 22.4,
    graphicY: 50.5,
    lat: dmsToDecimal(40, 59, 35.41, true),
    lng: dmsToDecimal(147, 23, 23.27, false),
    dms: `40°59'35.41"S 147°23'23.27"E`,
  },
  {
    id: 'site-51',
    code: '51',
    label: 'Site 51',
    graphicX: 24.8,
    graphicY: 50.5,
    lat: dmsToDecimal(40, 59, 36.78, true),
    lng: dmsToDecimal(147, 23, 23.63, false),
    dms: `40°59'36.78"S 147°23'23.63"E`,
  },
  {
    id: 'site-53',
    code: '53',
    label: 'Site 53',
    graphicX: 26.4,
    graphicY: 50.0,
    lat: dmsToDecimal(40, 59, 37.7, true),
    lng: dmsToDecimal(147, 23, 24.06, false),
    dms: `40°59'37.70"S 147°23'24.06"E`,
  },
  {
    id: 'site-60',
    code: '60',
    label: 'Site 60',
    graphicX: 27.0,
    graphicY: 56.2,
    lat: dmsToDecimal(40, 59, 38.05, true),
    lng: dmsToDecimal(147, 23, 22.66, false),
    dms: `40°59'38.05"S 147°23'22.66"E`,
  },
  {
    id: 'site-61',
    code: '61',
    label: 'Site 61',
    graphicX: 28.0,
    graphicY: 53.0,
    lat: dmsToDecimal(40, 59, 38.04, true),
    lng: dmsToDecimal(147, 23, 23.35, false),
    dms: `40°59'38.04"S 147°23'23.35"E`,
  },
  {
    id: 'site-dump',
    code: 'DUMP',
    label: 'Dump Point',
    graphicX: 28.3,
    graphicY: 49.6,
    lat: dmsToDecimal(40, 59, 38.24, true),
    lng: dmsToDecimal(147, 23, 24.01, false),
    dms: `40°59'38.24"S 147°23'24.01"E`,
  },
  {
    id: 'site-kitch',
    code: 'KITCH',
    label: 'Camp Kitchen',
    graphicX: 29.9,
    graphicY: 49.3,
    lat: dmsToDecimal(40, 59, 39.02, true),
    lng: dmsToDecimal(147, 23, 24.68, false),
    dms: `40°59'39.02"S 147°23'24.68"E`,
  },
  {
    id: 'site-73',
    code: '73',
    label: 'Site 73',
    graphicX: 30.8,
    graphicY: 54.7,
    lat: dmsToDecimal(40, 59, 39.5, true),
    lng: dmsToDecimal(147, 23, 23.49, false),
    dms: `40°59'39.50"S 147°23'23.49"E`,
  },
  {
    id: 'site-cabin',
    code: 'CABIN',
    label: 'Park Cabin',
    graphicX: 31.4,
    graphicY: 50.6,
    lat: dmsToDecimal(40, 59, 39.48, true),
    lng: dmsToDecimal(147, 23, 24.53, false),
    dms: `40°59'39.48"S 147°23'24.53"E`,
  },
  {
    id: 'site-77',
    code: '77',
    label: 'Site 77',
    graphicX: 33.4,
    graphicY: 53.4,
    lat: dmsToDecimal(40, 59, 40.67, true),
    lng: dmsToDecimal(147, 23, 24.3, false),
    dms: `40°59'40.67"S 147°23'24.30"E`,
  },
  {
    id: 'site-91',
    code: '91',
    label: 'Site 91',
    graphicX: 39.7,
    graphicY: 54.4,
    lat: dmsToDecimal(40, 59, 42.95, true),
    lng: dmsToDecimal(147, 23, 24.96, false),
    dms: `40°59'42.95"S 147°23'24.96"E`,
  },
  {
    id: 'site-95',
    code: '95',
    label: 'Site 95',
    graphicX: 40.8,
    graphicY: 62.5,
    lat: dmsToDecimal(40, 59, 43.8, true),
    lng: dmsToDecimal(147, 23, 23.39, false),
    dms: `40°59'43.80"S 147°23'23.39"E`,
  },
  {
    id: 'site-103',
    code: '103',
    label: 'Site 103',
    graphicX: 41.8,
    graphicY: 59.6,
    lat: dmsToDecimal(40, 59, 44.18, true),
    lng: dmsToDecimal(147, 23, 24.08, false),
    dms: `40°59'44.18"S 147°23'24.08"E`,
  },
  {
    id: 'site-113',
    code: '113',
    label: 'Site 113',
    graphicX: 44.9,
    graphicY: 51.4,
    lat: dmsToDecimal(40, 59, 45.29, true),
    lng: dmsToDecimal(147, 23, 26.3, false),
    dms: `40°59'45.29"S 147°23'26.30"E`,
  },
  {
    id: 'site-115',
    code: '115',
    label: 'Site 115',
    graphicX: 46.0,
    graphicY: 57.0,
    lat: dmsToDecimal(40, 59, 45.7, true),
    lng: dmsToDecimal(147, 23, 25.03, false),
    dms: `40°59'45.70"S 147°23'25.03"E`,
  },
  {
    id: 'site-119',
    code: '119',
    label: 'Site 119',
    graphicX: 47.8,
    graphicY: 58.0,
    lat: dmsToDecimal(40, 59, 46.66, true),
    lng: dmsToDecimal(147, 23, 25.23, false),
    dms: `40°59'46.66"S 147°23'25.23"E`,
  },
  {
    id: 'site-120',
    code: '120',
    label: 'Site 120',
    graphicX: 48.7,
    graphicY: 57.8,
    lat: dmsToDecimal(40, 59, 46.98, true),
    lng: dmsToDecimal(147, 23, 25.46, false),
    dms: `40°59'46.98"S 147°23'25.46"E`,
  },
  {
    id: 'site-125',
    code: '125',
    label: 'Site 125',
    graphicX: 56.2,
    graphicY: 47.9,
    lat: dmsToDecimal(40, 59, 49.41, true),
    lng: dmsToDecimal(147, 23, 28.74, false),
    dms: `40°59'49.41"S 147°23'28.74"E`,
  },
  {
    id: 'site-149',
    code: '149',
    label: 'Site 149',
    graphicX: 59.5,
    graphicY: 59.5,
    lat: dmsToDecimal(40, 59, 51.58, true),
    lng: dmsToDecimal(147, 23, 26.54, false),
    dms: `40°59'51.58"S 147°23'26.54"E`,
  },
  {
    id: 'site-152',
    code: '152',
    label: 'Site 152',
    graphicX: 59.0,
    graphicY: 46.2,
    lat: dmsToDecimal(40, 59, 50.0, true),
    lng: dmsToDecimal(147, 23, 29.43, false),
    dms: `40°59'50.00"S 147°23'29.43"E`,
  },
  {
    id: 'site-130',
    code: '130',
    label: 'Site 130',
    graphicX: 62.3,
    graphicY: 55.2,
    lat: dmsToDecimal(40, 59, 52.57, true),
    lng: dmsToDecimal(147, 23, 28.03, false),
    dms: `40°59'52.57"S 147°23'28.03"E`,
  },
  {
    id: 'site-131',
    code: '131',
    label: 'Site 131',
    graphicX: 63.8,
    graphicY: 55.6,
    lat: dmsToDecimal(40, 59, 52.93, true),
    lng: dmsToDecimal(147, 23, 28.23, false),
    dms: `40°59'52.93"S 147°23'28.23"E`,
  },
  {
    id: 'site-amn-161',
    code: 'AMN-161',
    label: 'Laundry & Showers (Site 161)',
    graphicX: 64.4,
    graphicY: 46.6,
    lat: dmsToDecimal(40, 59, 52.65, true),
    lng: dmsToDecimal(147, 23, 30.33, false),
    dms: `40°59'52.65"S 147°23'30.33"E`,
  },
  {
    id: 'site-163',
    code: '163',
    label: 'Site 163',
    graphicX: 64.7,
    graphicY: 51.4,
    lat: dmsToDecimal(40, 59, 53.05, true),
    lng: dmsToDecimal(147, 23, 29.4, false),
    dms: `40°59'53.05"S 147°23'29.40"E`,
  },
  {
    id: 'site-134',
    code: '134',
    label: 'Site 134',
    graphicX: 66.2,
    graphicY: 52.7,
    lat: dmsToDecimal(40, 59, 53.97, true),
    lng: dmsToDecimal(147, 23, 29.04, false),
    dms: `40°59'53.97"S 147°23'29.04"E`,
  },
  {
    id: 'site-170',
    code: '170',
    label: 'Site 170',
    graphicX: 67.5,
    graphicY: 52.8,
    lat: dmsToDecimal(40, 59, 54.53, true),
    lng: dmsToDecimal(147, 23, 29.09, false),
    dms: `40°59'54.53"S 147°23'29.09"E`,
  },
  {
    id: 'site-178',
    code: '178',
    label: 'Site 178',
    graphicX: 70.8,
    graphicY: 53.7,
    lat: dmsToDecimal(40, 59, 55.84, true),
    lng: dmsToDecimal(147, 23, 29.43, false),
    dms: `40°59'55.84"S 147°23'29.43"E`,
  },
  {
    id: 'site-181',
    code: '181',
    label: 'Site 181',
    graphicX: 71.4,
    graphicY: 59.0,
    lat: dmsToDecimal(40, 59, 56.46, true),
    lng: dmsToDecimal(147, 23, 28.26, false),
    dms: `40°59'56.46"S 147°23'28.26"E`,
  },
  {
    id: 'site-184',
    code: '184',
    label: 'Site 184',
    graphicX: 72.1,
    graphicY: 55.3,
    lat: dmsToDecimal(40, 59, 56.63, true),
    lng: dmsToDecimal(147, 23, 29.15, false),
    dms: `40°59'56.63"S 147°23'29.15"E`,
  },
  {
    id: 'site-182',
    code: '182',
    label: 'Site 182',
    graphicX: 73.0,
    graphicY: 57.6,
    lat: dmsToDecimal(40, 59, 57.23, true),
    lng: dmsToDecimal(147, 23, 28.72, false),
    dms: `40°59'57.23"S 147°23'28.72"E`,
  },
  {
    id: 'site-204',
    code: '204',
    label: 'Site 204',
    graphicX: 74.2,
    graphicY: 44.7,
    lat: dmsToDecimal(40, 59, 56.85, true),
    lng: dmsToDecimal(147, 23, 31.81, false),
    dms: `40°59'56.85"S 147°23'31.81"E`,
  },
  {
    id: 'site-194',
    code: '194',
    label: 'Site 194',
    graphicX: 76.2,
    graphicY: 54.4,
    lat: dmsToDecimal(40, 59, 58.38, true),
    lng: dmsToDecimal(147, 23, 30.06, false),
    dms: `40°59'58.38"S 147°23'30.06"E`,
  },
  {
    id: 'site-198',
    code: '198',
    label: 'Site 198',
    graphicX: 77.6,
    graphicY: 48.1,
    lat: dmsToDecimal(40, 59, 58.49, true),
    lng: dmsToDecimal(147, 23, 31.42, false),
    dms: `40°59'58.49"S 147°23'31.42"E`,
  },
  {
    id: 'site-197',
    code: '197',
    label: 'Site 197',
    graphicX: 77.6,
    graphicY: 43.4,
    lat: dmsToDecimal(40, 59, 58.17, true),
    lng: dmsToDecimal(147, 23, 32.51, false),
    dms: `40°59'58.17"S 147°23'32.51"E`,
  },
  {
    id: 'site-196',
    code: '196',
    label: 'Site 196',
    graphicX: 78.6,
    graphicY: 43.8,
    lat: dmsToDecimal(40, 59, 58.66, true),
    lng: dmsToDecimal(147, 23, 32.76, false),
    dms: `40°59'58.66"S 147°23'32.76"E`,
  },
  {
    id: 'site-206',
    code: '206',
    label: 'Site 206',
    graphicX: 78.7,
    graphicY: 39.4,
    lat: dmsToDecimal(40, 59, 58.22, true),
    lng: dmsToDecimal(147, 23, 33.55, false),
    dms: `40°59'58.22"S 147°23'33.55"E`,
  },
  {
    id: 'site-office',
    code: 'OFFICE',
    label: 'Main Office & Reception',
    graphicX: 79.3,
    graphicY: 50.0,
    lat: dmsToDecimal(40, 59, 59.1, true),
    lng: dmsToDecimal(147, 23, 31.29, false),
    dms: `40°59'59.10"S 147°23'31.29"E`,
  },
  {
    id: 'site-259',
    code: '259',
    label: 'Site 259',
    graphicX: 81.1,
    graphicY: 48.0,
    lat: dmsToDecimal(41, 0, 0.12, true),
    lng: dmsToDecimal(147, 23, 32.04, false),
    dms: `41°00'00.12"S 147°23'32.04"E`,
  },
  {
    id: 'site-210',
    code: '210',
    label: 'Site 210',
    graphicX: 81.4,
    graphicY: 39.2,
    lat: dmsToDecimal(40, 59, 59.39, true),
    lng: dmsToDecimal(147, 23, 34.05, false),
    dms: `40°59'59.39"S 147°23'34.05"E`,
  },
  {
    id: 'site-213',
    code: '213',
    label: 'Site 213',
    graphicX: 83.8,
    graphicY: 38.8,
    lat: dmsToDecimal(41, 0, 0.49, true),
    lng: dmsToDecimal(147, 23, 34.63, false),
    dms: `41°00'00.49"S 147°23'34.63"E`,
  },
  {
    id: 'site-222a',
    code: '222A',
    label: 'Site 222A',
    graphicX: 85.5,
    graphicY: 35.3,
    lat: dmsToDecimal(41, 0, 1.14, true),
    lng: dmsToDecimal(147, 23, 35.35, false),
    dms: `41°00'01.14"S 147°23'35.35"E`,
  },
  {
    id: 'site-233',
    code: '233',
    label: 'Site 233',
    graphicX: 87.9,
    graphicY: 45.3,
    lat: dmsToDecimal(41, 0, 2.35, true),
    lng: dmsToDecimal(147, 23, 33.55, false),
    dms: `41°00'02.35"S 147°23'33.55"E`,
  },
  {
    id: 'site-236',
    code: '236',
    label: 'Site 236',
    graphicX: 89.4,
    graphicY: 45.7,
    lat: dmsToDecimal(41, 0, 3.12, true),
    lng: dmsToDecimal(147, 23, 33.68, false),
    dms: `41°00'03.12"S 147°23'33.68"E`,
  },
  {
    id: 'site-254',
    code: '254',
    label: 'Site 254',
    graphicX: 90.7,
    graphicY: 33.1,
    lat: dmsToDecimal(41, 0, 3.26, true),
    lng: dmsToDecimal(147, 23, 36.75, false),
    dms: `41°00'03.26"S 147°23'36.75"E`,
  },
  {
    id: 'site-252',
    code: '252',
    label: 'Site 252',
    graphicX: 93.9,
    graphicY: 30.2,
    lat: dmsToDecimal(41, 0, 4.13, true),
    lng: dmsToDecimal(147, 23, 37.75, false),
    dms: `41°00'04.13"S 147°23'37.75"E`,
  },
  {
    id: 'site-258',
    code: '258',
    label: 'Site 258',
    graphicX: 93.9,
    graphicY: 35.6,
    lat: dmsToDecimal(41, 0, 4.6, true),
    lng: dmsToDecimal(147, 23, 36.51, false),
    dms: `41°00'04.60"S 147°23'36.51"E`,
  },
  {
    id: 'site-244',
    code: '244',
    label: 'Site 244',
    graphicX: 96.4,
    graphicY: 40.7,
    lat: dmsToDecimal(41, 0, 5.52, true),
    lng: dmsToDecimal(147, 23, 35.95, false),
    dms: `41°00'05.52"S 147°23'35.95"E`,
  },
  {
    id: 'site-250',
    code: '250',
    label: 'Site 250',
    graphicX: 95.5,
    graphicY: 28.5,
    lat: dmsToDecimal(41, 0, 4.65, true),
    lng: dmsToDecimal(147, 23, 38.13, false),
    dms: `41°00'04.65"S 147°23'38.13"E`,
  },
];

export const BRIDPORT_ALL_GCPS: SiteControlPoint[] = [
  ...BRIDPORT_ENTRANCE_GCPS.map((g) => ({
    id: g.id,
    code: g.code,
    label: g.label,
    graphicX: g.graphicX,
    graphicY: g.graphicY,
    lat: g.lat,
    lng: g.lng,
    dms: g.dms,
  })),
  ...BRIDPORT_SITE_GCPS,
];

const SITE_GCP_BY_CODE = new Map<string, SiteControlPoint>(
  BRIDPORT_SITE_GCPS.map((gcp) => [gcp.code, gcp]),
);

// Local tangent-plane projection anchored near park midpoint
const ORIGIN_LAT = -40.996;
const ORIGIN_LNG = 147.390;
const METERS_PER_LAT = 111132.0;
const METERS_PER_LNG = 111320.0 * Math.cos((ORIGIN_LAT * Math.PI) / 180);

// Solve linear system A * x = b using Gaussian elimination with partial pivoting
function solveLinearSystem(matrix: number[][], rhs: number[]): number[] {
  const n = rhs.length;
  const aug = matrix.map((row, i) => [...row, rhs[i]]);

  for (let col = 0; col < n; col++) {
    let pivotRow = col;
    let maxAbs = Math.abs(aug[col][col]);
    for (let r = col + 1; r < n; r++) {
      const val = Math.abs(aug[r][col]);
      if (val > maxAbs) {
        maxAbs = val;
        pivotRow = r;
      }
    }
    if (pivotRow !== col) {
      const tmp = aug[col];
      aug[col] = aug[pivotRow];
      aug[pivotRow] = tmp;
    }
    const pivot = aug[col][col];
    for (let r = col + 1; r < n; r++) {
      const factor = aug[r][col] / pivot;
      for (let c = col; c <= n; c++) {
        aug[r][c] -= factor * aug[col][c];
      }
    }
  }

  const sol = new Array<number>(n).fill(0);
  for (let r = n - 1; r >= 0; r--) {
    let sum = aug[r][n];
    for (let c = r + 1; c < n; c++) {
      sum -= aug[r][c] * sol[c];
    }
    sol[r] = sum / aug[r][r];
  }
  return sol;
}

function tpsRadialBasis(r2: number): number {
  return r2 <= 1e-12 ? 0 : 0.5 * r2 * Math.log(r2);
}

// Precompute 13-point 2D Thin-Plate Spline (TPS) weights in normalized pixel coordinates (1 unit = 1000 px)
const TPS_SCALE = 1000.0;
const TPS_MODEL = (() => {
  const m = BRIDPORT_ALL_GCPS.length;
  const size = m + 3;
  const ctrlX = BRIDPORT_ALL_GCPS.map((g) => ((g.graphicX / 100) * IMAGE_WIDTH) / TPS_SCALE);
  const ctrlY = BRIDPORT_ALL_GCPS.map((g) => ((g.graphicY / 100) * IMAGE_HEIGHT) / TPS_SCALE);
  const ctrlE = BRIDPORT_ALL_GCPS.map((g) => (g.lng - ORIGIN_LNG) * METERS_PER_LNG);
  const ctrlN = BRIDPORT_ALL_GCPS.map((g) => (g.lat - ORIGIN_LAT) * METERS_PER_LAT);

  const A: number[][] = Array.from({ length: size }, () => new Array<number>(size).fill(0));
  const rhsE = new Array<number>(size).fill(0);
  const rhsN = new Array<number>(size).fill(0);

  for (let i = 0; i < m; i++) {
    for (let j = 0; j < m; j++) {
      const dx = ctrlX[i] - ctrlX[j];
      const dy = ctrlY[i] - ctrlY[j];
      A[i][j] = tpsRadialBasis(dx * dx + dy * dy);
    }
    A[i][m] = 1;
    A[i][m + 1] = ctrlX[i];
    A[i][m + 2] = ctrlY[i];
    A[m][i] = 1;
    A[m + 1][i] = ctrlX[i];
    A[m + 2][i] = ctrlY[i];
    rhsE[i] = ctrlE[i];
    rhsN[i] = ctrlN[i];
  }

  return {
    m,
    ctrlX,
    ctrlY,
    weightsE: solveLinearSystem(A, rhsE),
    weightsN: solveLinearSystem(A, rhsN),
  };
})();

/**
 * 2D Thin-Plate Spline (TPS) georeferencing transform anchored to all 13 verified
 * Ground Control Points (Entrances 1–6, Main Office, Sites 149, 152, 194, 244, 250, 259).
 * Hits every control point with 0.00 m residual while smoothly adapting to non-uniform
 * cartographic curvature and beach-to-road depth across Map5d_daddb236.png.
 */
export function mapGraphicPercentToLatLng(xPct: number, yPct: number): { lat: number; lng: number } {
  const x = ((xPct / 100) * IMAGE_WIDTH) / TPS_SCALE;
  const y = ((yPct / 100) * IMAGE_HEIGHT) / TPS_SCALE;
  const { m, ctrlX, ctrlY, weightsE, weightsN } = TPS_MODEL;

  let e = weightsE[m] + weightsE[m + 1] * x + weightsE[m + 2] * y;
  let n = weightsN[m] + weightsN[m + 1] * x + weightsN[m + 2] * y;

  for (let i = 0; i < m; i++) {
    const dx = x - ctrlX[i];
    const dy = y - ctrlY[i];
    const u = tpsRadialBasis(dx * dx + dy * dy);
    e += weightsE[i] * u;
    n += weightsN[i] * u;
  }

  return {
    lat: ORIGIN_LAT + n / METERS_PER_LAT,
    lng: ORIGIN_LNG + e / METERS_PER_LNG,
  };
}

/**
 * Global best-fit rigid similarity parameters for overlaying Map5d_daddb236.png
 * onto Google Maps Satellite view (computed from all 13 verified GCPs via least squares).
 */
export interface GlobalOverlayFit {
  /** Geographic anchor corresponding to full-image center (50%, 50%) */
  centerLat: number;
  centerLng: number;
  /** Meters per pixel of the 8539 x 3210 image */
  metersPerPixel: number;
  /** Clockwise CSS rotation in degrees needed so image aligns to North-up Google Maps */
  cssRotationDeg: number;
  imageWidthPx: number;
  imageHeightPx: number;
  /** RMS residual across all 13 GCPs for global rigid overlay (meters) */
  globalRmsMeters: number;
}

export const MAP_GRAPHIC_GLOBAL_FIT: GlobalOverlayFit = (() => {
  const n = BRIDPORT_ALL_GCPS.length;
  const pts = BRIDPORT_ALL_GCPS.map((g) => ({
    // Standard math coords where +x is right, +y is up (-pixelY)
    x: (g.graphicX / 100 - 0.5) * IMAGE_WIDTH,
    y: -(g.graphicY / 100 - 0.5) * IMAGE_HEIGHT,
    e: (g.lng - ORIGIN_LNG) * METERS_PER_LNG,
    n: (g.lat - ORIGIN_LAT) * METERS_PER_LAT,
  }));

  const meanX = pts.reduce((s, p) => s + p.x, 0) / n;
  const meanY = pts.reduce((s, p) => s + p.y, 0) / n;
  const meanE = pts.reduce((s, p) => s + p.e, 0) / n;
  const meanN = pts.reduce((s, p) => s + p.n, 0) / n;

  // 2D similarity: [e - meanE] = [a -b][x - meanX], [n - meanN] = [b a][y - meanY]
  let denom = 0;
  let numA = 0;
  let numB = 0;
  for (const p of pts) {
    const dx = p.x - meanX;
    const dy = p.y - meanY;
    const de = p.e - meanE;
    const dn = p.n - meanN;
    denom += dx * dx + dy * dy;
    numA += dx * de + dy * dn;
    numB += dx * dn - dy * de;
  }
  const a = numA / denom;
  const b = numB / denom;
  const scale = Math.hypot(a, b);
  const thetaRad = Math.atan2(b, a); // CCW rotation from image +x to geo East

  // Center of image (x=0, y=0) in geo (E, N)
  const centerE = meanE - (a * meanX - b * meanY);
  const centerN = meanN - (b * meanX + a * meanY);

  let sqErr = 0;
  for (const p of pts) {
    const predE = centerE + (a * p.x - b * p.y);
    const predN = centerN + (b * p.x + a * p.y);
    sqErr += (predE - p.e) ** 2 + (predN - p.n) ** 2;
  }

  return {
    centerLat: ORIGIN_LAT + centerN / METERS_PER_LAT,
    centerLng: ORIGIN_LNG + centerE / METERS_PER_LNG,
    metersPerPixel: scale,
    // CSS rotate() is clockwise; math thetaRad is CCW -> cssRotationDeg = -thetaDeg
    cssRotationDeg: (-thetaRad * 180) / Math.PI,
    imageWidthPx: IMAGE_WIDTH,
    imageHeightPx: IMAGE_HEIGHT,
    globalRmsMeters: Math.sqrt(sqErr / n),
  };
})();

/**
 * Inverse 2D Thin-Plate Spline projection: converts any WGS84 (lat, lng) coordinate
 * back into (xPct, yPct) percentages (0–100) on Map5d_daddb236.png with sub-meter precision.
 */
export function latLngToMapGraphicPercent(
  lat: number,
  lng: number
): { xPct: number; yPct: number } {
  // Initial guess from global rigid similarity fit
  const thetaRad = (-MAP_GRAPHIC_GLOBAL_FIT.cssRotationDeg * Math.PI) / 180;
  const scale = MAP_GRAPHIC_GLOBAL_FIT.metersPerPixel;
  const cosT = Math.cos(thetaRad);
  const sinT = Math.sin(thetaRad);
  const dE = (lng - MAP_GRAPHIC_GLOBAL_FIT.centerLng) * METERS_PER_LNG;
  const dN = (lat - MAP_GRAPHIC_GLOBAL_FIT.centerLat) * METERS_PER_LAT;
  const px = (cosT * dE + sinT * dN) / scale;
  const py = (-sinT * dE + cosT * dN) / scale;

  let xPct = (px / IMAGE_WIDTH + 0.5) * 100;
  let yPct = (-py / IMAGE_HEIGHT + 0.5) * 100;

  // Refine with 6 damped Newton-Raphson iterations against the exact TPS model
  const eps = 0.01;
  for (let iter = 0; iter < 6; iter++) {
    const cur = mapGraphicPercentToLatLng(xPct, yPct);
    const rLat = lat - cur.lat;
    const rLng = lng - cur.lng;
    if (Math.abs(rLat) < 1e-8 && Math.abs(rLng) < 1e-8) break;

    const dxP = mapGraphicPercentToLatLng(xPct + eps, yPct);
    const dyP = mapGraphicPercentToLatLng(xPct, yPct + eps);
    const j11 = (dxP.lat - cur.lat) / eps;
    const j12 = (dyP.lat - cur.lat) / eps;
    const j21 = (dxP.lng - cur.lng) / eps;
    const j22 = (dyP.lng - cur.lng) / eps;
    const det = j11 * j22 - j12 * j21;
    if (Math.abs(det) < 1e-18) break;

    const stepX = (j22 * rLat - j12 * rLng) / det;
    const stepY = (-j21 * rLat + j11 * rLng) / det;
    xPct += Math.max(-15, Math.min(15, stepX));
    yPct += Math.max(-15, Math.min(15, stepY));
  }

  return { xPct, yPct };
}

interface RawGraphicFeature {
  code: string;
  label?: string;
  category: BridportFeatureCategory;
  x: number;
  y: number;
  notes?: string;
}

function precinctForGraphicX(x: number): string {
  if (x < 9.5) return 'Entrance 6 Precinct (Sites 1–10)';
  if (x < 26.8) return 'Entrance 5 Precinct (Sites 11–53)';
  if (x < 41.5) return 'Entrance 4 Precinct (Sites 27, 59–95)';
  if (x < 52.0) return 'Entrance 3 Precinct (Sites 103–120)';
  if (x < 71.8) return 'Entrance 2 Precinct (Sites 125–184)';
  return 'Entrance 1 & Reception Precinct (Sites 185–259)';
}

/**
 * Complete site and facility catalog digitized directly from Map5d_daddb236.png
 * (Bridport Seaside Caravan Park, North East Tasmania).
 */
const RAW_PARK_FEATURES: RawGraphicFeature[] = [
  // --- Entrance 6 Precinct (Sites 1–10, Powered) ---
  { code: '1', category: 'Powered Site', x: 2.8, y: 38.4 },
  { code: '2', category: 'Powered Site', x: 3.7, y: 39.2 },
  { code: '3', category: 'Powered Site', x: 4.7, y: 40.9 },
  { code: '4', category: 'Powered Site', x: 3.4, y: 43.9 },
  { code: '5', category: 'Powered Site', x: 4.8, y: 44.7 },
  { code: '6', category: 'Powered Site', x: 6.4, y: 45.7 },
  { code: '7', category: 'Powered Site', x: 7.6, y: 47.4 },
  { code: '8', category: 'Powered Site', x: 8.4, y: 45.8 },
  { code: '9', category: 'Powered Site', x: 8.6, y: 48.2 },
  { code: '10', category: 'Powered Site', x: 9.2, y: 46.1 },

  // --- Entrance 5 Precinct (Sites 11–53, Powered + Amenities) ---
  { code: '11', category: 'Powered Site', x: 10.6, y: 46.2 },
  { code: '12', category: 'Powered Site', x: 10.6, y: 49.5 },
  { code: '13', category: 'Powered Site', x: 11.3, y: 49.4 },
  { code: '14', category: 'Powered Site', x: 12.1, y: 46.7 },
  { code: '15', category: 'Powered Site', x: 12.7, y: 49.8 },
  { code: '16', category: 'Powered Site', x: 13.8, y: 46.5 },
  { code: '17', category: 'Powered Site', x: 14.8, y: 46.9 },
  { code: '18', category: 'Powered Site', x: 15.6, y: 47.4 },
  { code: '19', category: 'Powered Site', x: 16.6, y: 48.1 },
  { code: '20', category: 'Powered Site', x: 17.7, y: 48.9 },
  { code: '21', category: 'Powered Site', x: 18.6, y: 49.2 },
  { code: '22', category: 'Powered Site', x: 19.7, y: 49.3 },
  { code: '25', category: 'Powered Site', x: 16.3, y: 54.0, notes: 'Special / large powered site' },
  { code: '26', category: 'Powered Site', x: 18.0, y: 53.6 },
  { code: '29', category: 'Powered Site', x: 18.5, y: 53.6 },
  { code: '43', category: 'Powered Site', x: 21.0, y: 53.6 },
  { code: '44', category: 'Powered Site', x: 20.1, y: 51.6 },
  { code: '45', category: 'Powered Site', x: 20.6, y: 52.3 },
  { code: '46', category: 'Powered Site', x: 20.7, y: 49.5 },
  { code: '47', category: 'Powered Site', x: 21.5, y: 49.6 },
  { code: '48', category: 'Powered Site', x: 22.3, y: 49.9 },
  { code: '49', category: 'Powered Site', x: 23.1, y: 50.0 },
  { code: '50', category: 'Powered Site', x: 24.0, y: 50.1 },
  { code: '51', category: 'Powered Site', x: 24.8, y: 50.0 },
  { code: '52', category: 'Powered Site', x: 25.6, y: 49.9 },
  { code: '53', category: 'Powered Site', x: 26.4, y: 49.7 },
  { code: 'AMN-E5', label: 'Amenities (Entrance 5)', category: 'Facility', x: 11.1, y: 46.5, notes: 'Toilet block between Sites 11 & 14' },
  { code: 'AMN-26', label: 'Amenities (Site 26)', category: 'Facility', x: 18.2, y: 52.2, notes: 'Toilet block near Sites 26 & 29' },
  { code: 'AMN-52', label: 'Amenities & Laundry (Site 52)', category: 'Facility', x: 25.4, y: 53.4, notes: 'Toilets, laundry & showers near Sites 50–60' },

  // --- Entrance 4 Precinct (Dump Point, Camp Kitchen, Cabin, Sites 27, 59–95) ---
  { code: 'DUMP', label: 'Dump Point', category: 'Facility', x: 28.3, y: 49.2, notes: 'Designated RV cassette & grey-water dump point (Entrance 4)' },
  { code: 'KITCH', label: 'Camp Kitchen', category: 'Facility', x: 30.2, y: 49.2, notes: 'Foreshore Camp Kitchen near Entrance 4' },
  { code: 'CABIN', label: 'Park Cabin', category: 'Cabin', x: 31.4, y: 50.7, notes: 'Foreshore Cabin adjacent to Camp Kitchen' },
  { code: '27', category: 'Powered Site', x: 32.1, y: 52.5 },
  { code: '59', category: 'Powered Site', x: 32.2, y: 50.4 },
  { code: '60', category: 'Powered Site', x: 27.0, y: 55.3 },
  { code: '61', category: 'Powered Site', x: 28.0, y: 52.3 },
  { code: '62', category: 'Powered Site', x: 28.9, y: 52.6 },
  { code: '63', category: 'Powered Site', x: 29.0, y: 54.4 },
  { code: '71', category: 'Powered Site', x: 30.2, y: 54.7 },
  { code: '72', category: 'Powered Site', x: 30.9, y: 56.0 },
  { code: '73', category: 'Powered Site', x: 30.8, y: 54.0 },
  { code: '74', category: 'Powered Site', x: 32.9, y: 53.9 },
  { code: '75', category: 'Powered Site', x: 33.5, y: 55.2 },
  { code: '76', category: 'Powered Site', x: 34.0, y: 54.1 },
  { code: '77', category: 'Powered Site', x: 33.4, y: 52.7 },
  { code: '80', category: 'Powered Site', x: 35.5, y: 54.6 },
  { code: '81', category: 'Powered Site', x: 36.4, y: 54.6 },
  { code: '82', category: 'Powered Site', x: 36.5, y: 58.3 },
  { code: '83', category: 'Powered Site', x: 36.3, y: 60.8 },
  { code: '84', category: 'Powered Site', x: 36.9, y: 60.9 },
  { code: '85', category: 'Powered Site', x: 37.1, y: 54.5 },
  { code: '91', category: 'Powered Site', x: 39.7, y: 53.6 },
  { code: '92', category: 'Powered Site', x: 39.8, y: 55.0 },
  { code: '95', category: 'Powered Site', x: 40.8, y: 61.6, notes: 'Special / large powered site' },
  { code: '105', category: 'Powered Site', x: 40.9, y: 53.4 },
  { code: 'AMN-103', label: 'Amenities (Site 103)', category: 'Facility', x: 40.3, y: 58.8, notes: 'Toilet block near Sites 95 & 103' },

  // --- Entrance 3 Precinct (Sites 103–120) ---
  { code: '103', category: 'Powered Site', x: 41.8, y: 58.7, notes: 'Special / large powered site' },
  { code: '106', category: 'Powered Site', x: 42.6, y: 51.3 },
  { code: '108', category: 'Powered Site', x: 43.3, y: 54.7 },
  { code: '111', category: 'Powered Site', x: 44.2, y: 53.9 },
  { code: '112', category: 'Powered Site', x: 43.9, y: 50.5 },
  { code: '113', category: 'Powered Site', x: 45.0, y: 50.5 },
  { code: '114', category: 'Powered Site', x: 47.0, y: 54.5 },
  { code: '115', category: 'Powered Site', x: 46.0, y: 56.1 },
  { code: '119', category: 'Powered Site', x: 47.8, y: 57.4 },
  { code: '120', category: 'Powered Site', x: 48.8, y: 57.0 },

  // --- Entrance 2 Precinct (Sites 125–184) ---
  { code: '125', category: 'Powered Site', x: 56.2, y: 46.7 },
  { code: '126', category: 'Powered Site', x: 57.6, y: 48.3 },
  { code: '127', category: 'Powered Site', x: 59.1, y: 49.9 },
  { code: '128', category: 'Powered Site', x: 57.5, y: 51.4 },
  { code: '129', category: 'Powered Site', x: 60.3, y: 51.0 },
  { code: '130', category: 'Powered Site', x: 62.3, y: 54.1 },
  { code: '131', category: 'Powered Site', x: 63.8, y: 54.4 },
  { code: '132', category: 'Powered Site', x: 65.6, y: 53.1 },
  { code: '133', category: 'Powered Site', x: 66.3, y: 55.4 },
  { code: '134', category: 'Powered Site', x: 66.2, y: 51.8 },
  { code: '135', category: 'Powered Site', x: 66.8, y: 51.8 },
  { code: 'AMN-E2', label: 'Amenities (Entrance 2)', category: 'Facility', x: 59.1, y: 53.0, notes: 'Toilet block near Sites 128–129' },
  { code: 'AMN-161', label: 'Laundry & Showers (Site 161)', category: 'Facility', x: 64.4, y: 46.2, notes: 'Laundry & shower block near Sites 160–161' },
  { code: '136', category: 'Camp Site', x: 55.1, y: 60.5 },
  { code: '137', category: 'Camp Site', x: 55.0, y: 58.0 },
  { code: '138', category: 'Camp Site', x: 56.6, y: 61.1 },
  { code: '139', category: 'Camp Site', x: 53.7, y: 53.6 },
  { code: '140', category: 'Camp Site', x: 54.0, y: 51.5 },
  { code: '141', category: 'Camp Site', x: 54.4, y: 50.4 },
  { code: '142', category: 'Camp Site', x: 56.3, y: 55.8 },
  { code: '143', category: 'Camp Site', x: 57.5, y: 57.0 },
  { code: '144', category: 'Camp Site', x: 57.9, y: 58.1 },
  { code: '145', category: 'Camp Site', x: 57.6, y: 54.0 },
  { code: '146', category: 'Camp Site', x: 55.6, y: 51.5 },
  { code: '147', category: 'Camp Site', x: 55.2, y: 48.6 },
  { code: '148', category: 'Camp Site', x: 56.3, y: 49.2 },
  { code: '149', category: 'Camp Site', x: 59.5, y: 58.8 },
  { code: '150', category: 'Camp Site', x: 60.7, y: 57.7 },
  { code: '150B', category: 'Camp Site', x: 61.7, y: 58.9 },
  { code: '151', category: 'Camp Site', x: 60.7, y: 56.1 },
  { code: '152', category: 'Camp Site', x: 59.0, y: 45.2 },
  { code: '153', category: 'Camp Site', x: 60.8, y: 45.9 },
  { code: '154', category: 'Camp Site', x: 59.9, y: 46.1 },
  { code: '155', category: 'Camp Site', x: 61.9, y: 51.5 },
  { code: '156', category: 'Camp Site', x: 62.3, y: 55.7 },
  { code: '157', category: 'Camp Site', x: 62.6, y: 57.6 },
  { code: '158', category: 'Camp Site', x: 62.6, y: 49.5 },
  { code: '159', category: 'Camp Site', x: 63.2, y: 51.4 },
  { code: '160', category: 'Camp Site', x: 61.9, y: 46.5 },
  { code: '161', category: 'Camp Site', x: 64.6, y: 47.6 },
  { code: '162', category: 'Camp Site', x: 64.7, y: 48.9 },
  { code: '163', category: 'Camp Site', x: 64.7, y: 50.2 },
  { code: '164', category: 'Camp Site', x: 63.9, y: 58.1 },
  { code: '165', category: 'Camp Site', x: 66.0, y: 58.3 },
  { code: '166', category: 'Camp Site', x: 66.7, y: 58.4 },
  { code: '167', category: 'Camp Site', x: 67.4, y: 57.1 },
  { code: '168', category: 'Camp Site', x: 67.5, y: 55.5 },
  { code: '169', category: 'Camp Site', x: 67.5, y: 53.7 },
  { code: '170', category: 'Camp Site', x: 67.5, y: 52.0 },
  { code: '171', category: 'Camp Site', x: 68.6, y: 53.1 },
  { code: '172', category: 'Camp Site', x: 68.6, y: 56.1 },
  { code: '173', category: 'Camp Site', x: 68.6, y: 58.1 },
  { code: '175', category: 'Camp Site', x: 70.0, y: 55.0 },
  { code: '176', category: 'Camp Site', x: 70.0, y: 53.0 },
  { code: '178', category: 'Camp Site', x: 70.9, y: 53.0 },
  { code: '179', category: 'Camp Site', x: 70.9, y: 54.9 },
  { code: '180', category: 'Camp Site', x: 71.1, y: 56.6 },
  { code: '181', category: 'Camp Site', x: 71.4, y: 58.3 },

  // --- Entrance 1 & Reception Precinct (Sites 182–259, Main Office, Amenities) ---
  { code: 'OFFICE', label: 'Main Office & Reception', category: 'Facility', x: 79.0, y: 49.8, notes: 'Bridport Seaside Caravan Park Reception (Entrance 1)' },
  { code: 'AMN-189', label: 'Amenities (Site 189)', category: 'Facility', x: 73.4, y: 49.5, notes: 'Toilets & showers near Sites 189–190' },
  { code: 'AMN-221', label: 'Amenities & Laundry (Site 221)', category: 'Facility', x: 86.9, y: 36.9, notes: 'Toilets, laundry & showers near Sites 221–228' },
  { code: '182', category: 'Camp Site', x: 73.0, y: 56.9 },
  { code: '183', category: 'Camp Site', x: 72.5, y: 55.9 },
  { code: '184', category: 'Camp Site', x: 72.1, y: 54.6 },
  { code: '185', category: 'Powered Site', x: 75.0, y: 56.0 },
  { code: '185A', category: 'Camp Site', x: 75.7, y: 56.5 },
  { code: '186', category: 'Powered Site', x: 74.3, y: 55.0 },
  { code: '187', category: 'Powered Site', x: 73.7, y: 53.9 },
  { code: '188', category: 'Powered Site', x: 73.2, y: 52.6 },
  { code: '189', category: 'Powered Site', x: 72.7, y: 51.2 },
  { code: '190', category: 'Camp Site', x: 74.0, y: 49.7 },
  { code: '191', category: 'Camp Site', x: 74.6, y: 50.7 },
  { code: '192', category: 'Camp Site', x: 75.2, y: 51.7 },
  { code: '193', category: 'Camp Site', x: 75.7, y: 52.7 },
  { code: '194', category: 'Camp Site', x: 76.3, y: 53.7 },
  { code: '195', category: 'Camp Site', x: 78.6, y: 44.3 },
  { code: '196', category: 'Camp Site', x: 78.6, y: 43.1 },
  { code: '197', category: 'Camp Site', x: 77.6, y: 42.7 },
  { code: '198', category: 'Powered Site', x: 77.6, y: 47.4 },
  { code: '199', category: 'Powered Site', x: 77.0, y: 47.2 },
  { code: '200', category: 'Powered Site', x: 76.4, y: 46.8 },
  { code: '201', category: 'Powered Site', x: 75.8, y: 46.2 },
  { code: '202', category: 'Powered Site', x: 75.3, y: 45.5 },
  { code: '203', category: 'Powered Site', x: 74.7, y: 44.7 },
  { code: '204', category: 'Powered Site', x: 74.2, y: 43.9 },
  { code: '205', category: 'Powered Site', x: 75.2, y: 41.2 },
  { code: '206', category: 'Camp Site', x: 78.7, y: 38.8 },
  { code: '207', category: 'Camp Site', x: 79.9, y: 38.4 },
  { code: '208', category: 'Camp Site', x: 79.9, y: 40.3 },
  { code: '209', category: 'Camp Site', x: 81.2, y: 41.0 },
  { code: '209B', category: 'Camp Site', x: 80.9, y: 43.2 },
  { code: '210', category: 'Camp Site', x: 81.4, y: 38.7 },
  { code: '211', category: 'Camp Site', x: 82.0, y: 38.7 },
  { code: '212', category: 'Camp Site', x: 83.2, y: 38.4 },
  { code: '213', category: 'Camp Site', x: 83.8, y: 38.4 },
  { code: '214', category: 'Camp Site', x: 83.5, y: 40.5 },
  { code: '215', category: 'Camp Site', x: 83.6, y: 41.7 },
  { code: '216', category: 'Camp Site', x: 83.4, y: 43.2 },
  { code: '217', category: 'Camp Site', x: 83.5, y: 44.6 },
  { code: '218', category: 'Camp Site', x: 85.3, y: 45.0 },
  { code: '219', category: 'Camp Site', x: 85.4, y: 43.4 },
  { code: '220', category: 'Camp Site', x: 85.3, y: 41.8 },
  { code: '220B', category: 'Camp Site', x: 85.2, y: 40.3 },
  { code: '221', category: 'Camp Site', x: 85.5, y: 37.5 },
  { code: '222', category: 'Camp Site', x: 85.5, y: 36.1 },
  { code: '222A', category: 'Camp Site', x: 85.4, y: 34.5 },
  { code: '223', category: 'Camp Site', x: 87.4, y: 32.0 },
  { code: '224', category: 'Camp Site', x: 88.1, y: 31.4 },
  { code: '225', category: 'Camp Site', x: 88.7, y: 32.1 },
  { code: '226', category: 'Camp Site', x: 88.2, y: 34.2 },
  { code: '227', category: 'Camp Site', x: 89.4, y: 34.8 },
  { code: '228', category: 'Camp Site', x: 89.0, y: 37.3 },
  { code: '229', category: 'Camp Site', x: 88.8, y: 38.9 },
  { code: '230', category: 'Camp Site', x: 88.5, y: 40.3 },
  { code: '231', category: 'Camp Site', x: 88.4, y: 41.6 },
  { code: '232', category: 'Camp Site', x: 88.2, y: 42.9 },
  { code: '233', category: 'Camp Site', x: 87.9, y: 44.4 },
  { code: '234', category: 'Camp Site', x: 90.5, y: 40.0 },
  { code: '235', category: 'Camp Site', x: 90.4, y: 41.8 },
  { code: '236', category: 'Camp Site', x: 89.4, y: 44.5 },
  { code: '237', category: 'Camp Site', x: 91.2, y: 43.2 },
  { code: '238', category: 'Camp Site', x: 92.7, y: 41.2 },
  { code: '239', category: 'Camp Site', x: 92.3, y: 39.6 },
  { code: '240', category: 'Camp Site', x: 92.1, y: 38.1 },
  { code: '241', category: 'Camp Site', x: 93.1, y: 37.4 },
  { code: '242', category: 'Camp Site', x: 93.6, y: 38.8 },
  { code: '243', category: 'Camp Site', x: 93.9, y: 40.6 },
  { code: '244', category: 'Camp Site', x: 96.4, y: 39.6 },
  { code: '245', category: 'Camp Site', x: 96.3, y: 35.8 },
  { code: '246', category: 'Camp Site', x: 96.2, y: 34.3 },
  { code: '247', category: 'Camp Site', x: 96.0, y: 32.6 },
  { code: '248', category: 'Camp Site', x: 95.9, y: 30.8 },
  { code: '249', category: 'Camp Site', x: 95.7, y: 29.2 },
  { code: '250', category: 'Camp Site', x: 95.6, y: 27.6 },
  { code: '252', category: 'Camp Site', x: 93.9, y: 29.4 },
  { code: '253', category: 'Camp Site', x: 92.8, y: 30.2 },
  { code: '254', category: 'Camp Site', x: 90.7, y: 32.3 },
  { code: '255', category: 'Camp Site', x: 91.0, y: 34.2 },
  { code: '256', category: 'Camp Site', x: 92.0, y: 34.3 },
  { code: '257', category: 'Camp Site', x: 92.9, y: 34.4 },
  { code: '258', category: 'Camp Site', x: 93.9, y: 34.6 },
  { code: '259', category: 'Camp Site', x: 81.2, y: 47.4 },
];

// Verified vertical box-center calibration (+0.9% on Map5d_daddb236.png)
const GRAPHIC_Y_CENTER_OFFSET = 0.9;

export const BRIDPORT_PARK_FEATURES: BridportParkFeature[] = [
  ...BRIDPORT_ENTRANCE_GCPS.map((gcp) => ({
    id: gcp.id,
    code: gcp.code,
    label: gcp.label,
    category: 'Entrance' as const,
    precinct: gcp.precinct,
    graphicX: gcp.graphicX,
    graphicY: gcp.graphicY,
    lat: gcp.lat,
    lng: gcp.lng,
    dms: gcp.dms,
    isControlPoint: true,
    notes: gcp.notes,
  })),
  ...RAW_PARK_FEATURES.map((raw) => {
    const verifiedGcp = SITE_GCP_BY_CODE.get(raw.code);
    const gx = verifiedGcp ? verifiedGcp.graphicX : raw.x;
    const gy = verifiedGcp ? verifiedGcp.graphicY : Number((raw.y + GRAPHIC_Y_CENTER_OFFSET).toFixed(1));
    const coords = verifiedGcp
      ? { lat: verifiedGcp.lat, lng: verifiedGcp.lng }
      : mapGraphicPercentToLatLng(gx, gy);
    return {
      id: `site-${raw.code.toLowerCase()}`,
      code: raw.code,
      label: raw.label ?? `Site ${raw.code}`,
      category: raw.category,
      precinct: precinctForGraphicX(gx),
      graphicX: gx,
      graphicY: gy,
      lat: coords.lat,
      lng: coords.lng,
      dms: verifiedGcp ? verifiedGcp.dms : formatLatLngDms(coords.lat, coords.lng),
      isControlPoint: Boolean(verifiedGcp),
      notes: raw.notes,
    };
  }),
];

/** Center of Bridport Seaside Caravan Park spanning Entrance 6 to Site 250 */
export const BRIDPORT_PARK_CENTER = {
  lat: -40.9963,
  lng: 147.3912,
};

export interface DjiAircraftProfile {
  id: string;
  model: string;
  weightClass: string;
  cameraSpec: string;
  recommendedRole: string;
}

/** User's actual DJI drone fleet (no demo aircraft) */
export const USER_DJI_FLEET: DjiAircraftProfile[] = [
  {
    id: 'mini-4-pro',
    model: 'DJI Mini 4 Pro',
    weightClass: '< 249 g (Micro RPA)',
    cameraSpec: '1/1.3" CMOS · 48 MP · 4K/60 HDR · Omnidirectional sensing',
    recommendedRole: 'Primary orthomosaic mapping, waypoint grids & roof/foreshore audits',
  },
  {
    id: 'avata-360',
    model: 'DJI Avata 360',
    weightClass: 'FPV / 360 Cinewhoop',
    cameraSpec: 'Wide / 360 immersive capture · Prop guards',
    recommendedRole: '360° park tours, virtual site walkthroughs & coastal promo flythroughs',
  },
  {
    id: 'mini-2',
    model: 'DJI Mini 2',
    weightClass: '< 249 g (Micro RPA)',
    cameraSpec: '1/2.3" CMOS · 12 MP · 4K/30',
    recommendedRole: 'General site photography, boundary & foreshore checks',
  },
  {
    id: 'neo',
    model: 'DJI Neo',
    weightClass: '135 g (Ultra-light enclosed props)',
    cameraSpec: '1/2" sensor · 12 MP · 4K/30 · Full prop guards',
    recommendedRole: 'Close-proximity cabin/facility checks & tight tree-canopy inspections',
  },
  {
    id: 'mini-2-se',
    model: 'DJI Mini 2 SE',
    weightClass: '< 249 g (Micro RPA)',
    cameraSpec: '1/2.3" CMOS · 12 MP · 2.7K/30',
    recommendedRole: 'Backup patrol flights, quick storm/maintenance verification',
  },
];
