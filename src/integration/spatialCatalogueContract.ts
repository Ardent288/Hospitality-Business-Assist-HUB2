/**
 * Versioned, Read-Only Park Planning Map Spatial Catalogue Contract (Phase D).
 *
 * Exposes authoritative Park Planning Map features as a strictly read-only,
 * versioned WGS84 (EPSG:4326) spatial catalogue for future Maintenance Studio
 * integration.
 *
 * NON-NEGOTIABLE INVARIANTS:
 * - Never alters `src/data/bridportParkGeoref.ts` or `src/data/bridportPlumbingMains.ts`.
 * - Never alters the Thin-Plate Spline georeferencing system or raster overlay.
 * - Never invents site boundary polygons (built-in sites remain Point features).
 * - Maintenance zones remain separately managed by Maintenance Studio.
 */

import { BRIDPORT_PARK_FEATURES, type BridportParkFeature } from '../data/bridportParkGeoref';
import {
  BRIDPORT_PLUMBING_PIPES,
  BRIDPORT_PLUMBING_VALVES,
} from '../data/bridportPlumbingMains';
import type {
  LatLngPoint,
  ParkFeatureOverride,
  ParkWorksFeature,
} from '../services/parkPlanningService';
import type { ParkPlumbingRecord } from '../services/parkPlumbingService';
import {
  DEFAULT_HBA_CLIENT,
  getPropertyIdentifierRecord,
  resolveCanonicalPropertyId,
} from './propertyIdentifierRegistry';

export const SPATIAL_CATALOGUE_SCHEMA_VERSION = '1.0.0' as const;
export const BRIDPORT_MAP_SOURCE_VERSION = 'bridport-georef-2026.1' as const;
export const BRIDPORT_PLUMBING_SOURCE_VERSION = 'bridport-plumbing-2026.1' as const;

export interface Wgs84CoordinateReference {
  crs: 'EPSG:4326';
  datum: 'WGS84';
  units: 'decimal_degrees';
  /** Direct fields use latitude/longitude; GeoJSON geometry strictly uses RFC 7946 [longitude, latitude]. */
  geoJsonAxisOrder: 'longitude_latitude';
}

export const WGS84_COORDINATE_REFERENCE: Readonly<Wgs84CoordinateReference> = Object.freeze({
  crs: 'EPSG:4326',
  datum: 'WGS84',
  units: 'decimal_degrees',
  geoJsonAxisOrder: 'longitude_latitude',
});

export type SpatialPointGeometry = {
  type: 'Point';
  coordinates: [number, number]; // [lng, lat]
};

export type SpatialLineStringGeometry = {
  type: 'LineString';
  coordinates: [number, number][]; // [[lng, lat], ...]
};

export type SpatialPolygonGeometry = {
  type: 'Polygon';
  coordinates: [number, number][][]; // closed outer ring [[[lng, lat], ...]]
};

export type SpatialCatalogueGeometry =
  | SpatialPointGeometry
  | SpatialLineStringGeometry
  | SpatialPolygonGeometry;

export type SpatialFeatureSourceLayer =
  | 'built_in_park_feature'
  | 'custom_works_feature'
  | 'plumbing_valve'
  | 'plumbing_pipe';

export type SpatialFeatureStatus =
  | 'Active'
  | 'Planned'
  | 'In Progress'
  | 'On Hold'
  | 'Completed'
  | 'Deleted';

export interface SpatialCatalogueFeature {
  propertyId: string;
  clientId: string;
  featureId: string;
  featureCategory: string;
  siteCode: string;
  label: string;
  precinct: string;
  latitude: number;
  longitude: number;
  coordinateReference: Readonly<Wgs84CoordinateReference>;
  geometry: SpatialCatalogueGeometry;
  /** True ONLY when an explicit authored polygon exists; built-in sites are always false. */
  hasBoundaryPolygon: boolean;
  sourceLayer: SpatialFeatureSourceLayer;
  sourceDataVersion: string;
  featureStatus: SpatialFeatureStatus;
  isOverridden: boolean;
  isDeleted: boolean;
  isControlPoint: boolean;
  /** Maintenance zones are owned and managed separately by Maintenance Studio. */
  maintenanceZoneAuthority: 'HBA_MAINTENANCE_STUDIO_SEPARATE';
  updatedAt: string | null;
}

export interface SpatialGeoJsonFeature {
  type: 'Feature';
  id: string;
  geometry: SpatialCatalogueGeometry;
  properties: Omit<SpatialCatalogueFeature, 'geometry'>;
}

export interface SpatialGeoJsonFeatureCollection {
  type: 'FeatureCollection';
  features: SpatialGeoJsonFeature[];
}

export interface SpatialCatalogueSnapshot {
  schemaVersion: typeof SPATIAL_CATALOGUE_SCHEMA_VERSION;
  readOnly: true;
  propertyId: string;
  clientId: string;
  hasAuthoritativeBaseCatalog: boolean;
  sourceDataVersion: string;
  coordinateReference: Readonly<Wgs84CoordinateReference>;
  maintenanceZonePolicy: 'SEPARATELY_MANAGED_BY_MAINTENANCE_STUDIO';
  generatedAt: string;
  featureCount: number;
  categoryCounts: Record<string, number>;
  features: readonly SpatialCatalogueFeature[];
  geoJson: SpatialGeoJsonFeatureCollection;
}

export interface BuildSpatialCatalogueOptions {
  propertyId: string;
  overrides?: readonly ParkFeatureOverride[];
  customFeatures?: readonly ParkWorksFeature[];
  plumbingOverrides?: readonly ParkPlumbingRecord[];
  includePlumbing?: boolean;
  includeDeleted?: boolean;
  generatedAt?: string;
}

function roundCoord(val: number): number {
  return Number(val.toFixed(6));
}

function toPointGeometry(lat: number, lng: number): SpatialPointGeometry {
  return {
    type: 'Point',
    coordinates: [roundCoord(lng), roundCoord(lat)],
  };
}

function toClosedPolygonGeometry(points: readonly LatLngPoint[]): SpatialPolygonGeometry | null {
  if (points.length < 3) return null;
  const ring: [number, number][] = points.map((pt) => [roundCoord(pt.lng), roundCoord(pt.lat)]);
  const first = ring[0];
  const last = ring[ring.length - 1];
  if (first[0] !== last[0] || first[1] !== last[1]) {
    ring.push([first[0], first[1]]);
  }
  return {
    type: 'Polygon',
    coordinates: [ring],
  };
}

function toLineStringGeometry(points: readonly LatLngPoint[]): SpatialLineStringGeometry | null {
  if (points.length < 2) return null;
  return {
    type: 'LineString',
    coordinates: points.map((pt) => [roundCoord(pt.lng), roundCoord(pt.lat)]),
  };
}

function buildFeatureFromBuiltIn(
  base: BridportParkFeature,
  propertyId: string,
  clientId: string,
  override?: ParkFeatureOverride
): SpatialCatalogueFeature {
  const lat = override ? override.lat : base.lat;
  const lng = override ? override.lng : base.lng;
  const isDeleted = Boolean(override?.deleted);
  const status: SpatialFeatureStatus = isDeleted
    ? 'Deleted'
    : (override?.status ?? 'Active');

  return {
    propertyId,
    clientId,
    featureId: base.id,
    featureCategory: override ? override.category : base.category,
    siteCode: override ? override.code : base.code,
    label: override ? override.label : base.label,
    precinct: override ? override.precinct : base.precinct,
    latitude: roundCoord(lat),
    longitude: roundCoord(lng),
    coordinateReference: WGS84_COORDINATE_REFERENCE,
    // Strictly Point geometry — never invent site boundary polygons
    geometry: toPointGeometry(lat, lng),
    hasBoundaryPolygon: false,
    sourceLayer: 'built_in_park_feature',
    sourceDataVersion: BRIDPORT_MAP_SOURCE_VERSION,
    featureStatus: status,
    isOverridden: Boolean(override),
    isDeleted,
    isControlPoint: Boolean(base.isControlPoint),
    maintenanceZoneAuthority: 'HBA_MAINTENANCE_STUDIO_SEPARATE',
    updatedAt: override?.updatedAt ?? null,
  };
}

function buildFeatureFromCustomWorks(
  custom: ParkWorksFeature,
  propertyId: string,
  clientId: string
): SpatialCatalogueFeature {
  const pts = Array.isArray(custom.polygon) ? custom.polygon : [];
  let geometry: SpatialCatalogueGeometry = toPointGeometry(custom.lat, custom.lng);
  let hasBoundaryPolygon = false;

  if (custom.geometryType === 'area') {
    const poly = toClosedPolygonGeometry(pts);
    if (poly) {
      geometry = poly;
      hasBoundaryPolygon = true;
    }
  } else if (custom.geometryType === 'line') {
    const line = toLineStringGeometry(pts);
    if (line) {
      geometry = line;
    }
  }

  return {
    propertyId,
    clientId,
    featureId: custom.id,
    featureCategory: custom.featureType,
    siteCode: custom.code,
    label: custom.label,
    precinct: custom.precinct,
    latitude: roundCoord(custom.lat),
    longitude: roundCoord(custom.lng),
    coordinateReference: WGS84_COORDINATE_REFERENCE,
    geometry,
    hasBoundaryPolygon,
    sourceLayer: 'custom_works_feature',
    sourceDataVersion: `${BRIDPORT_MAP_SOURCE_VERSION}+firestore-custom`,
    featureStatus: custom.status,
    isOverridden: false,
    isDeleted: false,
    isControlPoint: false,
    maintenanceZoneAuthority: 'HBA_MAINTENANCE_STUDIO_SEPARATE',
    updatedAt: custom.updatedAt ?? null,
  };
}

/**
 * Builds a deterministic, read-only spatial catalogue snapshot for a single property.
 *
 * - Strictly isolates by canonical propertyId (never leaks Bridport features into DEMO-RMS).
 * - Preserves authoritative built-in WGS84 coordinates without mutating source data.
 * - Does not invent site boundary polygons.
 */
export function buildReadOnlySpatialCatalogue(
  options: BuildSpatialCatalogueOptions
): SpatialCatalogueSnapshot {
  const canonicalPropertyId = resolveCanonicalPropertyId(options.propertyId);
  if (!canonicalPropertyId) {
    throw new Error(`Unknown property identifier for spatial catalogue: "${options.propertyId}".`);
  }

  const propRecord = getPropertyIdentifierRecord(canonicalPropertyId);
  const clientId = propRecord?.clientId ?? DEFAULT_HBA_CLIENT.clientId;
  const hasBaseCatalog = Boolean(propRecord?.hasAuthoritativeMapCatalog);
  const includeDeleted = Boolean(options.includeDeleted);
  const includePlumbing = Boolean(options.includePlumbing);

  const overridesByBaseId = new Map<string, ParkFeatureOverride>();
  for (const ovr of options.overrides ?? []) {
    if (resolveCanonicalPropertyId(ovr.propertyId) === canonicalPropertyId) {
      overridesByBaseId.set(ovr.baseFeatureId, ovr);
    }
  }

  const features: SpatialCatalogueFeature[] = [];

  // 1. Built-in authoritative Park Planning Map features (BSCP only)
  if (hasBaseCatalog && canonicalPropertyId === 'BSCP') {
    for (const base of BRIDPORT_PARK_FEATURES) {
      const ovr = overridesByBaseId.get(base.id);
      const item = buildFeatureFromBuiltIn(base, canonicalPropertyId, clientId, ovr);
      if (includeDeleted || !item.isDeleted) {
        features.push(item);
      }
    }
  }

  // 2. Property-scoped custom features (including user-added Annual Sites & Works Zones)
  for (const custom of options.customFeatures ?? []) {
    if (resolveCanonicalPropertyId(custom.propertyId) !== canonicalPropertyId) continue;
    features.push(buildFeatureFromCustomWorks(custom, canonicalPropertyId, clientId));
  }

  // 3. Optional read-only plumbing network layer (valves & pipes)
  if (includePlumbing && hasBaseCatalog && canonicalPropertyId === 'BSCP') {
    const plumbingOverrideByBase = new Map<string, ParkPlumbingRecord>();
    const customPlumbing: ParkPlumbingRecord[] = [];

    for (const rec of options.plumbingOverrides ?? []) {
      if (resolveCanonicalPropertyId(rec.propertyId) !== canonicalPropertyId) continue;
      if (rec.baseItemId) {
        plumbingOverrideByBase.set(rec.baseItemId, rec);
      } else {
        customPlumbing.push(rec);
      }
    }

    for (const valve of BRIDPORT_PLUMBING_VALVES) {
      const ovr = plumbingOverrideByBase.get(valve.id);
      const isDeleted = Boolean(ovr?.deleted);
      if (!includeDeleted && isDeleted) continue;
      const lat = ovr ? ovr.lat : valve.lat;
      const lng = ovr ? ovr.lng : valve.lng;
      features.push({
        propertyId: canonicalPropertyId,
        clientId,
        featureId: valve.id,
        featureCategory: `Plumbing Valve (${ovr ? ovr.subType : valve.valveType})`,
        siteCode: ovr ? ovr.code : valve.code,
        label: ovr ? ovr.label : valve.label,
        precinct: ovr ? ovr.precinct : valve.precinct,
        latitude: roundCoord(lat),
        longitude: roundCoord(lng),
        coordinateReference: WGS84_COORDINATE_REFERENCE,
        geometry: toPointGeometry(lat, lng),
        hasBoundaryPolygon: false,
        sourceLayer: 'plumbing_valve',
        sourceDataVersion: BRIDPORT_PLUMBING_SOURCE_VERSION,
        featureStatus: isDeleted ? 'Deleted' : 'Active',
        isOverridden: Boolean(ovr),
        isDeleted,
        isControlPoint: false,
        maintenanceZoneAuthority: 'HBA_MAINTENANCE_STUDIO_SEPARATE',
        updatedAt: ovr?.updatedAt ?? null,
      });
    }

    for (const pipe of BRIDPORT_PLUMBING_PIPES) {
      const ovr = plumbingOverrideByBase.get(pipe.id);
      const isDeleted = Boolean(ovr?.deleted);
      if (!includeDeleted && isDeleted) continue;
      const pts: LatLngPoint[] =
        ovr && ovr.points.length >= 2
          ? ovr.points
          : pipe.points.map((pt) => ({ lat: pt.lat, lng: pt.lng }));
      const anchor = pts[0] ?? { lat: ovr?.lat ?? 0, lng: ovr?.lng ?? 0 };
      const geom: SpatialCatalogueGeometry =
        toLineStringGeometry(pts) ?? toPointGeometry(anchor.lat, anchor.lng);
      features.push({
        propertyId: canonicalPropertyId,
        clientId,
        featureId: pipe.id,
        featureCategory: `Plumbing Pipe (${ovr ? ovr.subType : pipe.kind})`,
        siteCode: ovr ? ovr.code : pipe.code,
        label: ovr ? ovr.label : pipe.label,
        precinct: ovr ? ovr.precinct : pipe.precinct,
        latitude: roundCoord(anchor.lat),
        longitude: roundCoord(anchor.lng),
        coordinateReference: WGS84_COORDINATE_REFERENCE,
        geometry: geom,
        hasBoundaryPolygon: false,
        sourceLayer: 'plumbing_pipe',
        sourceDataVersion: BRIDPORT_PLUMBING_SOURCE_VERSION,
        featureStatus: isDeleted ? 'Deleted' : 'Active',
        isOverridden: Boolean(ovr),
        isDeleted,
        isControlPoint: false,
        maintenanceZoneAuthority: 'HBA_MAINTENANCE_STUDIO_SEPARATE',
        updatedAt: ovr?.updatedAt ?? null,
      });
    }

    for (const rec of customPlumbing) {
      if (!includeDeleted && rec.deleted) continue;
      const geom: SpatialCatalogueGeometry =
        rec.itemKind === 'pipe' && rec.points.length >= 2
          ? toLineStringGeometry(rec.points) ?? toPointGeometry(rec.lat, rec.lng)
          : toPointGeometry(rec.lat, rec.lng);
      features.push({
        propertyId: canonicalPropertyId,
        clientId,
        featureId: rec.id,
        featureCategory: `Plumbing ${rec.itemKind === 'pipe' ? 'Pipe' : 'Valve'} (${rec.subType})`,
        siteCode: rec.code,
        label: rec.label,
        precinct: rec.precinct,
        latitude: roundCoord(rec.lat),
        longitude: roundCoord(rec.lng),
        coordinateReference: WGS84_COORDINATE_REFERENCE,
        geometry: geom,
        hasBoundaryPolygon: false,
        sourceLayer: rec.itemKind === 'pipe' ? 'plumbing_pipe' : 'plumbing_valve',
        sourceDataVersion: `${BRIDPORT_PLUMBING_SOURCE_VERSION}+firestore-custom`,
        featureStatus: rec.deleted ? 'Deleted' : 'Active',
        isOverridden: false,
        isDeleted: rec.deleted,
        isControlPoint: false,
        maintenanceZoneAuthority: 'HBA_MAINTENANCE_STUDIO_SEPARATE',
        updatedAt: rec.updatedAt ?? null,
      });
    }
  }

  const categoryCounts: Record<string, number> = {};
  for (const feat of features) {
    categoryCounts[feat.featureCategory] = (categoryCounts[feat.featureCategory] ?? 0) + 1;
  }

  const geoJson: SpatialGeoJsonFeatureCollection = {
    type: 'FeatureCollection',
    features: features.map((feat) => {
      const { geometry, ...properties } = feat;
      return {
        type: 'Feature',
        id: feat.featureId,
        geometry,
        properties,
      };
    }),
  };

  return {
    schemaVersion: SPATIAL_CATALOGUE_SCHEMA_VERSION,
    readOnly: true,
    propertyId: canonicalPropertyId,
    clientId,
    hasAuthoritativeBaseCatalog: hasBaseCatalog,
    sourceDataVersion: hasBaseCatalog
      ? includePlumbing
        ? `${BRIDPORT_MAP_SOURCE_VERSION}+${BRIDPORT_PLUMBING_SOURCE_VERSION}`
        : BRIDPORT_MAP_SOURCE_VERSION
      : 'no-base-catalog',
    coordinateReference: WGS84_COORDINATE_REFERENCE,
    maintenanceZonePolicy: 'SEPARATELY_MANAGED_BY_MAINTENANCE_STUDIO',
    generatedAt: options.generatedAt ?? new Date().toISOString(),
    featureCount: features.length,
    categoryCounts,
    features: Object.freeze(features),
    geoJson,
  };
}
