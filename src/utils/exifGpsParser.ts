/**
 * Lightweight, zero-dependency binary JPEG EXIF GPS reader and MGA Zone 55 helper.
 * Strictly reads real EXIF GPS tags from uploaded photographs — never invents missing coordinates.
 */

export interface ExifGpsResult {
  found: boolean;
  lat?: number;
  lng?: number;
  altitude?: number;
  dateTimeOriginal?: string;
  message: string;
}

function readAscii(view: DataView, offset: number, length: number): string {
  let out = '';
  const end = Math.min(view.byteLength, offset + length);
  for (let i = offset; i < end; i++) {
    const code = view.getUint8(i);
    if (code === 0) break;
    out += String.fromCharCode(code);
  }
  return out.trim();
}

function readRational(view: DataView, offset: number, littleEndian: boolean): number | null {
  if (offset < 0 || offset + 8 > view.byteLength) return null;
  const num = view.getUint32(offset, littleEndian);
  const den = view.getUint32(offset + 4, littleEndian);
  if (den === 0) return null;
  return num / den;
}

function readDmsTriplet(view: DataView, offset: number, littleEndian: boolean): number | null {
  const deg = readRational(view, offset, littleEndian);
  const min = readRational(view, offset + 8, littleEndian);
  const sec = readRational(view, offset + 16, littleEndian);
  if (deg === null || min === null || sec === null) return null;
  return deg + min / 60 + sec / 3600;
}

export async function extractExifGpsFromFile(file: File): Promise<ExifGpsResult> {
  try {
    // Only JPEG/TIFF-EXIF images carry standard APP1 EXIF GPS headers
    const slice = file.slice(0, Math.min(file.size, 262144));
    const buffer = await slice.arrayBuffer();
    const view = new DataView(buffer);

    if (view.byteLength < 12 || view.getUint16(0, false) !== 0xffd8) {
      return {
        found: false,
        message: 'No EXIF GPS metadata found (file is not a standard EXIF JPEG). Enter coordinates manually, use GPS, or pick on map.',
      };
    }

    let offset = 2;
    let tiffStart = -1;

    while (offset + 4 <= view.byteLength) {
      const marker = view.getUint16(offset, false);
      offset += 2;

      if (marker === 0xffe1) {
        // APP1 segment
        const segmentLength = view.getUint16(offset, false);
        const exifHeader = readAscii(view, offset + 2, 6);
        if (exifHeader === 'Exif') {
          tiffStart = offset + 8;
          break;
        }
        offset += segmentLength;
      } else if ((marker & 0xff00) !== 0xff00) {
        break;
      } else if (marker === 0xffda || marker === 0xffd9) {
        // Start of Scan / End of Image
        break;
      } else {
        const len = view.getUint16(offset, false);
        if (len < 2) break;
        offset += len;
      }
    }

    if (tiffStart < 0 || tiffStart + 8 > view.byteLength) {
      return {
        found: false,
        message: 'No EXIF metadata header found in this photograph. Enter coordinates manually, use GPS, or pick on map.',
      };
    }

    const endianMark = view.getUint16(tiffStart, false);
    const littleEndian = endianMark === 0x4949;
    if (!littleEndian && endianMark !== 0x4d4d) {
      return {
        found: false,
        message: 'Unrecognized EXIF byte order. No GPS coordinates extracted.',
      };
    }

    const firstIfdOffset = view.getUint32(tiffStart + 4, littleEndian);
    const ifd0Start = tiffStart + firstIfdOffset;
    if (ifd0Start + 2 > view.byteLength) {
      return {
        found: false,
        message: 'No GPS tags found in photograph EXIF.',
      };
    }

    const ifd0Entries = view.getUint16(ifd0Start, littleEndian);
    let gpsIfdOffset = -1;
    let exifIfdOffset = -1;

    for (let i = 0; i < ifd0Entries; i++) {
      const entryOffset = ifd0Start + 2 + i * 12;
      if (entryOffset + 12 > view.byteLength) break;
      const tag = view.getUint16(entryOffset, littleEndian);
      if (tag === 0x8825) {
        gpsIfdOffset = tiffStart + view.getUint32(entryOffset + 8, littleEndian);
      } else if (tag === 0x8769) {
        exifIfdOffset = tiffStart + view.getUint32(entryOffset + 8, littleEndian);
      }
    }

    let dateTimeOriginal: string | undefined;
    if (exifIfdOffset > 0 && exifIfdOffset + 2 <= view.byteLength) {
      const exifEntries = view.getUint16(exifIfdOffset, littleEndian);
      for (let i = 0; i < exifEntries; i++) {
        const entryOffset = exifIfdOffset + 2 + i * 12;
        if (entryOffset + 12 > view.byteLength) break;
        const tag = view.getUint16(entryOffset, littleEndian);
        if (tag === 0x9003) {
          const count = view.getUint32(entryOffset + 4, littleEndian);
          const valueOffset = tiffStart + view.getUint32(entryOffset + 8, littleEndian);
          if (valueOffset + count <= view.byteLength) {
            const rawDt = readAscii(view, valueOffset, count);
            if (/^\d{4}:\d{2}:\d{2}/.test(rawDt)) {
              dateTimeOriginal = rawDt.slice(0, 10).replace(/:/g, '-');
            }
          }
        }
      }
    }

    if (gpsIfdOffset < 0 || gpsIfdOffset + 2 > view.byteLength) {
      return {
        found: false,
        dateTimeOriginal,
        message: 'Photograph has EXIF data but no embedded GPS coordinates. Enter coordinates manually, use GPS, or pick on map.',
      };
    }

    const gpsEntries = view.getUint16(gpsIfdOffset, littleEndian);
    let latRef = '';
    let lngRef = '';
    let latVal: number | null = null;
    let lngVal: number | null = null;
    let altRef = 0;
    let altVal: number | null = null;

    for (let i = 0; i < gpsEntries; i++) {
      const entryOffset = gpsIfdOffset + 2 + i * 12;
      if (entryOffset + 12 > view.byteLength) break;
      const tag = view.getUint16(entryOffset, littleEndian);
      const valueOrOffset = view.getUint32(entryOffset + 8, littleEndian);

      if (tag === 0x0001) {
        latRef = String.fromCharCode(view.getUint8(entryOffset + 8)).toUpperCase();
      } else if (tag === 0x0002) {
        latVal = readDmsTriplet(view, tiffStart + valueOrOffset, littleEndian);
      } else if (tag === 0x0003) {
        lngRef = String.fromCharCode(view.getUint8(entryOffset + 8)).toUpperCase();
      } else if (tag === 0x0004) {
        lngVal = readDmsTriplet(view, tiffStart + valueOrOffset, littleEndian);
      } else if (tag === 0x0005) {
        altRef = view.getUint8(entryOffset + 8);
      } else if (tag === 0x0006) {
        altVal = readRational(view, tiffStart + valueOrOffset, littleEndian);
      }
    }

    if (
      latVal === null ||
      lngVal === null ||
      !Number.isFinite(latVal) ||
      !Number.isFinite(lngVal)
    ) {
      return {
        found: false,
        dateTimeOriginal,
        message: 'No valid GPS latitude/longitude found in photograph EXIF. Enter coordinates manually, use GPS, or pick on map.',
      };
    }

    const signedLat = latRef === 'S' ? -Math.abs(latVal) : Math.abs(latVal);
    const signedLng = lngRef === 'W' ? -Math.abs(lngVal) : Math.abs(lngVal);

    if (Math.abs(signedLat) > 90 || Math.abs(signedLng) > 180 || (signedLat === 0 && signedLng === 0)) {
      return {
        found: false,
        dateTimeOriginal,
        message: 'Photo EXIF GPS coordinates appear empty or invalid. Enter coordinates manually, use GPS, or pick on map.',
      };
    }

    const signedAlt =
      altVal !== null && Number.isFinite(altVal)
        ? altRef === 1
          ? -Math.abs(altVal)
          : altVal
        : undefined;

    return {
      found: true,
      lat: Number(signedLat.toFixed(7)),
      lng: Number(signedLng.toFixed(7)),
      altitude: signedAlt !== undefined ? Number(signedAlt.toFixed(2)) : undefined,
      dateTimeOriginal,
      message: `Extracted GPS EXIF coordinates (${signedLat.toFixed(6)}, ${signedLng.toFixed(6)})${
        signedAlt !== undefined ? ` · Alt ${signedAlt.toFixed(1)}m` : ''
      }.`,
    };
  } catch {
    return {
      found: false,
      message: 'Could not read EXIF metadata from this image. Enter coordinates manually, use GPS, or pick on map.',
    };
  }
}

/**
 * Explicit Transverse Mercator (UTM / MGA Southern Hemisphere) conversion from
 * Easting/Northing (GRS80 ellipsoid — GDA2020/GDA94) to geographic Lat/Lng for map display.
 * Always called explicitly by user action; original surveyed Easting/Northing and CRS are preserved untouched.
 */
export function mgaSouthToLatLng(
  easting: number,
  northing: number,
  zone: number
): { lat: number; lng: number } | null {
  if (
    !Number.isFinite(easting) ||
    !Number.isFinite(northing) ||
    !Number.isFinite(zone) ||
    zone < 1 ||
    zone > 60
  ) {
    return null;
  }

  // GRS80 parameters (used by GDA2020 / GDA94 / MGA)
  const a = 6378137.0;
  const f = 1 / 298.257222101;
  const e2 = 2 * f - f * f;
  const ePrime2 = e2 / (1 - e2);
  const k0 = 0.9996;

  const x = easting - 500000.0;
  const y = northing - 10000000.0; // Southern hemisphere false northing

  const M = y / k0;
  const mu =
    M /
    (a * (1 - e2 / 4 - (3 * e2 * e2) / 64 - (5 * e2 * e2 * e2) / 256));

  const e1 = (1 - Math.sqrt(1 - e2)) / (1 + Math.sqrt(1 - e2));
  const phi1 =
    mu +
    ((3 * e1) / 2 - (27 * Math.pow(e1, 3)) / 32) * Math.sin(2 * mu) +
    ((21 * e1 * e1) / 16 - (55 * Math.pow(e1, 4)) / 32) * Math.sin(4 * mu) +
    ((151 * Math.pow(e1, 3)) / 96) * Math.sin(6 * mu) +
    ((1097 * Math.pow(e1, 4)) / 512) * Math.sin(8 * mu);

  const sinPhi1 = Math.sin(phi1);
  const cosPhi1 = Math.cos(phi1);
  const tanPhi1 = Math.tan(phi1);

  const N1 = a / Math.sqrt(1 - e2 * sinPhi1 * sinPhi1);
  const T1 = tanPhi1 * tanPhi1;
  const C1 = ePrime2 * cosPhi1 * cosPhi1;
  const R1 = (a * (1 - e2)) / Math.pow(1 - e2 * sinPhi1 * sinPhi1, 1.5);
  const D = x / (N1 * k0);

  const latRad =
    phi1 -
    ((N1 * tanPhi1) / R1) *
      ((D * D) / 2 -
        ((5 + 3 * T1 + 10 * C1 - 4 * C1 * C1 - 9 * ePrime2) * Math.pow(D, 4)) / 24 +
        ((61 + 90 * T1 + 298 * C1 + 45 * T1 * T1 - 252 * ePrime2 - 3 * C1 * C1) *
          Math.pow(D, 6)) /
          720);

  const lonOrigin = (zone - 1) * 6 - 180 + 3;
  const lngRad =
    (D -
      ((1 + 2 * T1 + C1) * Math.pow(D, 3)) / 6 +
      ((5 - 2 * C1 + 28 * T1 - 3 * C1 * C1 + 8 * ePrime2 + 24 * T1 * T1) *
        Math.pow(D, 5)) /
        120) /
    cosPhi1;

  const lat = (latRad * 180) / Math.PI;
  const lng = lonOrigin + (lngRad * 180) / Math.PI;

  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
    return null;
  }

  return {
    lat: Number(lat.toFixed(7)),
    lng: Number(lng.toFixed(7)),
  };
}
