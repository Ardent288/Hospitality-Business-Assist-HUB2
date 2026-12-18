import type { User } from 'firebase/auth';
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
  type Unsubscribe,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import {
  formatLatLngDms,
  type BridportFeatureCategory,
} from '../data/bridportParkGeoref';

export const PARK_WORKS_FEATURE_TYPES = [
  'Works Zone',
  'Infrastructure',
  'Utility / Service',
  'Hazard / Tree',
  'Upgrade Plan',
  'Signage / Access',
  'Custom Marker',
  'Annual Site',
] as const;

export type ParkWorksFeatureType = (typeof PARK_WORKS_FEATURE_TYPES)[number];

export const PARK_WORKS_FEATURE_STATUSES = [
  'Active',
  'Planned',
  'In Progress',
  'On Hold',
  'Completed',
] as const;

export type ParkWorksFeatureStatus = (typeof PARK_WORKS_FEATURE_STATUSES)[number];

export const PARK_BASE_FEATURE_STATUSES = [
  'Active',
  'Planned',
  'In Progress',
  'On Hold',
  'Completed',
] as const;

export type ParkBaseFeatureStatus = (typeof PARK_BASE_FEATURE_STATUSES)[number];

export const PARK_FEATURE_CATEGORIES: readonly BridportFeatureCategory[] = [
  'Entrance',
  'Powered Site',
  'Camp Site',
  'Annual Site',
  'Cabin',
  'Facility',
] as const;

export const PARK_WORKS_PRIORITIES = ['Low', 'Medium', 'High', 'Urgent'] as const;
export type ParkWorksPriority = (typeof PARK_WORKS_PRIORITIES)[number];

export const PARK_WORKS_NOTE_TYPES = [
  'Maintenance',
  'Civil / Earthworks',
  'Electrical / Power',
  'Plumbing / Water',
  'Landscaping / Trees',
  'Planning / Upgrade',
  'Inspection',
  'General Note',
] as const;

export type ParkWorksNoteType = (typeof PARK_WORKS_NOTE_TYPES)[number];

export const PARK_WORKS_NOTE_STATUSES = [
  'Open',
  'Planned',
  'In Progress',
  'On Hold',
  'Completed',
] as const;

export type ParkWorksNoteStatus = (typeof PARK_WORKS_NOTE_STATUSES)[number];

export type ParkFeatureGeometryType = 'point' | 'area' | 'line';

export interface LatLngPoint {
  lat: number;
  lng: number;
}

export type FeatureScheduleState = 'always' | 'active' | 'upcoming' | 'expired';

export interface ParkWorksFeature {
  id: string;
  propertyId: 'BSCP' | 'DEMO-RMS';
  code: string;
  label: string;
  featureType: ParkWorksFeatureType;
  status: ParkWorksFeatureStatus;
  priority: ParkWorksPriority;
  geometryType: ParkFeatureGeometryType;
  polygon: LatLngPoint[];
  startDate: string;
  endDate: string;
  lat: number;
  lng: number;
  dms: string;
  precinct: string;
  notes: string;
  createdByUid: string;
  createdByName: string;
  updatedByUid: string;
  createdAt: string;
  updatedAt: string;
}

export interface ParkFeatureOverride {
  id: string;
  propertyId: 'BSCP' | 'DEMO-RMS';
  baseFeatureId: string;
  code: string;
  label: string;
  category: BridportFeatureCategory;
  status: ParkBaseFeatureStatus;
  priority: ParkWorksPriority;
  startDate: string;
  endDate: string;
  lat: number;
  lng: number;
  dms: string;
  precinct: string;
  notes: string;
  deleted: boolean;
  updatedByUid: string;
  updatedByName: string;
  createdAt: string;
  updatedAt: string;
}

export interface ParkWorksNote {
  id: string;
  propertyId: 'BSCP' | 'DEMO-RMS';
  featureId: string;
  featureCode: string;
  featureLabel: string;
  title: string;
  body: string;
  workType: ParkWorksNoteType;
  status: ParkWorksNoteStatus;
  priority: ParkWorksPriority;
  targetDate: string;
  createdByUid: string;
  createdByName: string;
  updatedByUid: string;
  createdAt: string;
  updatedAt: string;
}

const FEATURES_CACHE_PREFIX = 'hba.parkPlanning.features.v1.';
const NOTES_CACHE_PREFIX = 'hba.parkPlanning.notes.v1.';
const OVERRIDES_CACHE_PREFIX = 'hba.parkPlanning.overrides.v1.';
const SAFE_ID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;
const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
export const MAX_POLYGON_VERTICES = 40;

export function getHobartTodayIso(): string {
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Australia/Hobart',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(new Date());
    const y = parts.find((p) => p.type === 'year')?.value;
    const m = parts.find((p) => p.type === 'month')?.value;
    const d = parts.find((p) => p.type === 'day')?.value;
    if (y && m && d) {
      return `${y}-${m}-${d}`;
    }
  } catch {
    // Fallback below
  }
  return new Date().toISOString().slice(0, 10);
}

export function sanitizeIsoDate(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim().slice(0, 10);
  return ISO_DATE_REGEX.test(trimmed) ? trimmed : '';
}

export function normalizeDateRange(
  startRaw: unknown,
  endRaw: unknown
): { startDate: string; endDate: string } {
  const s = sanitizeIsoDate(startRaw);
  const e = sanitizeIsoDate(endRaw);
  if (s && e && s > e) {
    return { startDate: e, endDate: s };
  }
  return { startDate: s, endDate: e };
}

export function getFeatureScheduleState(
  startDate: string,
  endDate: string,
  viewDateIso: string
): FeatureScheduleState {
  const s = sanitizeIsoDate(startDate);
  const e = sanitizeIsoDate(endDate);
  if (!s && !e) return 'always';
  const target = sanitizeIsoDate(viewDateIso) || getHobartTodayIso();
  if (s && target < s) return 'upcoming';
  if (e && target > e) return 'expired';
  return 'active';
}

export function isFeatureVisibleOnDate(
  startDate: string,
  endDate: string,
  viewDateIso: string
): boolean {
  const state = getFeatureScheduleState(startDate, endDate, viewDateIso);
  return state === 'always' || state === 'active';
}

export function formatFeatureScheduleLabel(startDate: string, endDate: string): string {
  const s = sanitizeIsoDate(startDate);
  const e = sanitizeIsoDate(endDate);
  if (!s && !e) return 'Always visible';
  if (s && e) return s === e ? s : `${s} → ${e}`;
  if (s) return `From ${s}`;
  return `Until ${e}`;
}

function clampLat(lat: number): number {
  if (!Number.isFinite(lat)) return -40.9965;
  return Math.max(-90, Math.min(90, lat));
}

function clampLng(lng: number): number {
  if (!Number.isFinite(lng)) return 147.3915;
  return Math.max(-180, Math.min(180, lng));
}

export function sanitizePolygon(raw: unknown): LatLngPoint[] {
  if (!Array.isArray(raw)) return [];
  const points: LatLngPoint[] = [];
  for (const item of raw) {
    if (points.length >= MAX_POLYGON_VERTICES) break;
    if (
      item &&
      typeof item === 'object' &&
      typeof (item as LatLngPoint).lat === 'number' &&
      typeof (item as LatLngPoint).lng === 'number' &&
      Number.isFinite((item as LatLngPoint).lat) &&
      Number.isFinite((item as LatLngPoint).lng)
    ) {
      points.push({
        lat: Number(clampLat((item as LatLngPoint).lat).toFixed(6)),
        lng: Number(clampLng((item as LatLngPoint).lng).toFixed(6)),
      });
    }
  }
  return points;
}

export function computePolygonCentroid(points: LatLngPoint[]): LatLngPoint | null {
  if (points.length === 0) return null;
  if (points.length < 3) {
    const sumLat = points.reduce((acc, p) => acc + p.lat, 0);
    const sumLng = points.reduce((acc, p) => acc + p.lng, 0);
    return {
      lat: Number((sumLat / points.length).toFixed(6)),
      lng: Number((sumLng / points.length).toFixed(6)),
    };
  }

  // Planar shoelace centroid in local coordinates (accurate at park scale)
  let signedArea = 0;
  let cx = 0;
  let cy = 0;
  const n = points.length;
  for (let i = 0; i < n; i++) {
    const x0 = points[i].lng;
    const y0 = points[i].lat;
    const x1 = points[(i + 1) % n].lng;
    const y1 = points[(i + 1) % n].lat;
    const cross = x0 * y1 - x1 * y0;
    signedArea += cross;
    cx += (x0 + x1) * cross;
    cy += (y0 + y1) * cross;
  }

  if (Math.abs(signedArea) < 1e-12) {
    const sumLat = points.reduce((acc, p) => acc + p.lat, 0);
    const sumLng = points.reduce((acc, p) => acc + p.lng, 0);
    return {
      lat: Number((sumLat / n).toFixed(6)),
      lng: Number((sumLng / n).toFixed(6)),
    };
  }

  return {
    lat: Number(clampLat(cy / (3 * signedArea)).toFixed(6)),
    lng: Number(clampLng(cx / (3 * signedArea)).toFixed(6)),
  };
}

export function computePolygonAreaSqM(points: LatLngPoint[]): number {
  if (points.length < 3) return 0;
  const refLat = points.reduce((acc, p) => acc + p.lat, 0) / points.length;
  const metersPerDegLat = 111132.92;
  const metersPerDegLng = 111319.49 * Math.cos((refLat * Math.PI) / 180);

  let area2 = 0;
  for (let i = 0; i < points.length; i++) {
    const p0 = points[i];
    const p1 = points[(i + 1) % points.length];
    const x0 = p0.lng * metersPerDegLng;
    const y0 = p0.lat * metersPerDegLat;
    const x1 = p1.lng * metersPerDegLng;
    const y1 = p1.lat * metersPerDegLat;
    area2 += x0 * y1 - x1 * y0;
  }
  return Math.abs(area2) / 2;
}

export function computePolylineLengthMeters(points: LatLngPoint[]): number {
  if (points.length < 2) return 0;
  const refLat = points.reduce((acc, p) => acc + p.lat, 0) / points.length;
  const metersPerDegLat = 111132.92;
  const metersPerDegLng = 111319.49 * Math.cos((refLat * Math.PI) / 180);

  let total = 0;
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[i];
    const p1 = points[i + 1];
    const dx = (p1.lng - p0.lng) * metersPerDegLng;
    const dy = (p1.lat - p0.lat) * metersPerDegLat;
    total += Math.sqrt(dx * dx + dy * dy);
  }
  return total;
}

function normalizePropertyId(raw: string): 'BSCP' | 'DEMO-RMS' {
  return raw === 'DEMO-RMS' ? 'DEMO-RMS' : 'BSCP';
}

function makeSafeId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  const candidate = `${prefix}-${Date.now()}-${rand}`;
  return SAFE_ID_REGEX.test(candidate) ? candidate : `${prefix}-${Date.now()}`;
}

function sanitizeId(raw: string, fallbackPrefix: string): string {
  const cleaned = raw.trim().replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 128);
  return cleaned && SAFE_ID_REGEX.test(cleaned) ? cleaned : makeSafeId(fallbackPrefix);
}

function toIsoString(val: unknown): string {
  if (val instanceof Timestamp) {
    return val.toDate().toISOString();
  }
  if (typeof val === 'string' && val.trim()) return val;
  return new Date().toISOString();
}

function loadLocalCache<T>(key: string): T[] {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

function saveLocalCache<T>(key: string, items: T[]): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(items));
  } catch {
    // Ignore storage quota errors
  }
}

export const parkPlanningService = {
  loadCachedFeatures(propertyId: string): ParkWorksFeature[] {
    return loadLocalCache<ParkWorksFeature>(
      `${FEATURES_CACHE_PREFIX}${normalizePropertyId(propertyId)}`
    ).map((f) => {
      const polygon = sanitizePolygon(f.polygon);
      const geometryType: ParkFeatureGeometryType =
        f.geometryType === 'area' && polygon.length >= 3
          ? 'area'
          : f.geometryType === 'line' && polygon.length >= 2
          ? 'line'
          : polygon.length >= 3
          ? 'area'
          : polygon.length >= 2
          ? 'line'
          : 'point';
      return {
        ...f,
        geometryType,
        polygon: geometryType === 'point' ? [] : polygon,
        startDate: sanitizeIsoDate(f.startDate),
        endDate: sanitizeIsoDate(f.endDate),
      };
    });
  },

  loadCachedNotes(propertyId: string): ParkWorksNote[] {
    return loadLocalCache<ParkWorksNote>(
      `${NOTES_CACHE_PREFIX}${normalizePropertyId(propertyId)}`
    );
  },

  subscribeFeatures(
    propertyId: string,
    onData: (features: ParkWorksFeature[]) => void,
    onError?: (err: Error) => void
  ): Unsubscribe {
    const propId = normalizePropertyId(propertyId);
    const cacheKey = `${FEATURES_CACHE_PREFIX}${propId}`;
    const q = query(collection(db, 'parkWorksFeatures'), where('propertyId', '==', propId));

    return onSnapshot(
      q,
      (snap) => {
        const list: ParkWorksFeature[] = snap.docs
          .map((d) => {
            const data = d.data();
            const polygon = sanitizePolygon(data.polygon);
            const geometryType: ParkFeatureGeometryType =
              data.geometryType === 'area' && polygon.length >= 3
                ? 'area'
                : data.geometryType === 'line' && polygon.length >= 2
                ? 'line'
                : polygon.length >= 3
                ? 'area'
                : polygon.length >= 2
                ? 'line'
                : 'point';
            const centroid =
              geometryType === 'area'
                ? computePolygonCentroid(polygon)
                : geometryType === 'line'
                ? polygon[Math.floor(polygon.length / 2)] || polygon[0] || null
                : null;
            const lat =
              typeof data.lat === 'number'
                ? data.lat
                : centroid?.lat ?? -40.9965;
            const lng =
              typeof data.lng === 'number'
                ? data.lng
                : centroid?.lng ?? 147.3915;
            const { startDate, endDate } = normalizeDateRange(data.startDate, data.endDate);

            return {
              id: typeof data.id === 'string' ? data.id : d.id,
              propertyId: normalizePropertyId(String(data.propertyId ?? propId)),
              code: String(data.code ?? 'WK'),
              label: String(data.label ?? 'Untitled Works Feature'),
              featureType: (PARK_WORKS_FEATURE_TYPES.includes(data.featureType)
                ? data.featureType
                : 'Works Zone') as ParkWorksFeatureType,
              status: (PARK_WORKS_FEATURE_STATUSES.includes(data.status)
                ? data.status
                : 'Planned') as ParkWorksFeatureStatus,
              priority: (PARK_WORKS_PRIORITIES.includes(data.priority)
                ? data.priority
                : 'Medium') as ParkWorksPriority,
              geometryType,
              polygon: geometryType === 'point' ? [] : polygon,
              startDate,
              endDate,
              lat,
              lng,
              dms: typeof data.dms === 'string' && data.dms ? data.dms : formatLatLngDms(lat, lng),
              precinct: String(data.precinct ?? 'Park-wide'),
              notes: String(data.notes ?? ''),
              createdByUid: String(data.createdByUid ?? ''),
              createdByName: String(data.createdByName ?? 'Staff'),
              updatedByUid: String(data.updatedByUid ?? ''),
              createdAt: toIsoString(data.createdAt),
              updatedAt: toIsoString(data.updatedAt),
            };
          })
          .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
        saveLocalCache(cacheKey, list);
        onData(list);
      },
      (err) => {
        console.warn('Firestore parkWorksFeatures listener error:', err);
        onError?.(err);
      }
    );
  },

  subscribeNotes(
    propertyId: string,
    onData: (notes: ParkWorksNote[]) => void,
    onError?: (err: Error) => void
  ): Unsubscribe {
    const propId = normalizePropertyId(propertyId);
    const cacheKey = `${NOTES_CACHE_PREFIX}${propId}`;
    const q = query(collection(db, 'parkWorksNotes'), where('propertyId', '==', propId));

    return onSnapshot(
      q,
      (snap) => {
        const list: ParkWorksNote[] = snap.docs
          .map((d) => {
            const data = d.data();
            return {
              id: typeof data.id === 'string' ? data.id : d.id,
              propertyId: normalizePropertyId(String(data.propertyId ?? propId)),
              featureId: String(data.featureId ?? ''),
              featureCode: String(data.featureCode ?? ''),
              featureLabel: String(data.featureLabel ?? ''),
              title: String(data.title ?? 'Untitled Note'),
              body: String(data.body ?? ''),
              workType: (PARK_WORKS_NOTE_TYPES.includes(data.workType)
                ? data.workType
                : 'General Note') as ParkWorksNoteType,
              status: (PARK_WORKS_NOTE_STATUSES.includes(data.status)
                ? data.status
                : 'Open') as ParkWorksNoteStatus,
              priority: (PARK_WORKS_PRIORITIES.includes(data.priority)
                ? data.priority
                : 'Medium') as ParkWorksPriority,
              targetDate: String(data.targetDate ?? ''),
              createdByUid: String(data.createdByUid ?? ''),
              createdByName: String(data.createdByName ?? 'Staff'),
              updatedByUid: String(data.updatedByUid ?? ''),
              createdAt: toIsoString(data.createdAt),
              updatedAt: toIsoString(data.updatedAt),
            };
          })
          .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
        saveLocalCache(cacheKey, list);
        onData(list);
      },
      (err) => {
        console.warn('Firestore parkWorksNotes listener error:', err);
        onError?.(err);
      }
    );
  },

  async createFeature(
    input: {
      propertyId: string;
      code: string;
      label: string;
      featureType: ParkWorksFeatureType;
      status: ParkWorksFeatureStatus;
      priority: ParkWorksPriority;
      geometryType?: ParkFeatureGeometryType;
      polygon?: LatLngPoint[];
      startDate?: string;
      endDate?: string;
      lat: number;
      lng: number;
      precinct: string;
      notes: string;
    },
    user: User,
    authorName: string
  ): Promise<ParkWorksFeature> {
    const id = makeSafeId('pwf');
    const propertyId = normalizePropertyId(input.propertyId);
    const cleanedPolygon = sanitizePolygon(input.polygon);
    const geometryType: ParkFeatureGeometryType =
      input.geometryType === 'area' && cleanedPolygon.length >= 3
        ? 'area'
        : input.geometryType === 'line' && cleanedPolygon.length >= 2
        ? 'line'
        : cleanedPolygon.length >= 3
        ? 'area'
        : cleanedPolygon.length >= 2
        ? 'line'
        : 'point';
    const polygon = geometryType === 'point' ? [] : cleanedPolygon;
    const centroid =
      geometryType === 'area'
        ? computePolygonCentroid(polygon)
        : geometryType === 'line'
        ? polygon[Math.floor(polygon.length / 2)] || polygon[0] || null
        : null;
    const lat = clampLat(centroid ? centroid.lat : input.lat);
    const lng = clampLng(centroid ? centroid.lng : input.lng);
    const dms = formatLatLngDms(lat, lng).slice(0, 60);
    const code = (
      input.code.trim() ||
      (geometryType === 'area' ? 'AREA' : geometryType === 'line' ? 'LINE' : 'WK')
    ).slice(0, 24);
    const label = (input.label.trim() || 'Untitled Works Feature').slice(0, 140);
    const precinct = (input.precinct.trim() || 'Park-wide').slice(0, 120);
    const notes = input.notes.trim().slice(0, 4000);
    const { startDate, endDate } = normalizeDateRange(input.startDate, input.endDate);
    const createdByName = (authorName.trim() || user.displayName || user.email || 'Staff').slice(
      0,
      120
    );

    const docPath = `parkWorksFeatures/${id}`;
    try {
      await setDoc(doc(db, 'parkWorksFeatures', id), {
        id,
        propertyId,
        code,
        label,
        featureType: input.featureType,
        status: input.status,
        priority: input.priority,
        geometryType,
        polygon,
        startDate,
        endDate,
        lat,
        lng,
        dms,
        precinct,
        notes,
        createdByUid: user.uid,
        createdByName,
        updatedByUid: user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, docPath);
    }

    const now = new Date().toISOString();
    return {
      id,
      propertyId,
      code,
      label,
      featureType: input.featureType,
      status: input.status,
      priority: input.priority,
      geometryType,
      polygon,
      startDate,
      endDate,
      lat,
      lng,
      dms,
      precinct,
      notes,
      createdByUid: user.uid,
      createdByName,
      updatedByUid: user.uid,
      createdAt: now,
      updatedAt: now,
    };
  },

  async updateFeature(
    featureId: string,
    patch: {
      code: string;
      label: string;
      featureType: ParkWorksFeatureType;
      status: ParkWorksFeatureStatus;
      priority: ParkWorksPriority;
      geometryType?: ParkFeatureGeometryType;
      polygon?: LatLngPoint[];
      startDate?: string;
      endDate?: string;
      lat: number;
      lng: number;
      precinct: string;
      notes: string;
    },
    user: User
  ): Promise<void> {
    const safeId = sanitizeId(featureId, 'pwf');
    const docPath = `parkWorksFeatures/${safeId}`;
    const cleanedPolygon = sanitizePolygon(patch.polygon);
    const geometryType: ParkFeatureGeometryType =
      patch.geometryType === 'area' && cleanedPolygon.length >= 3
        ? 'area'
        : patch.geometryType === 'line' && cleanedPolygon.length >= 2
        ? 'line'
        : cleanedPolygon.length >= 3
        ? 'area'
        : cleanedPolygon.length >= 2
        ? 'line'
        : 'point';
    const polygon = geometryType === 'point' ? [] : cleanedPolygon;
    const centroid =
      geometryType === 'area'
        ? computePolygonCentroid(polygon)
        : geometryType === 'line'
        ? polygon[Math.floor(polygon.length / 2)] || polygon[0] || null
        : null;
    const lat = clampLat(centroid ? centroid.lat : patch.lat);
    const lng = clampLng(centroid ? centroid.lng : patch.lng);
    const dms = formatLatLngDms(lat, lng).slice(0, 60);
    const { startDate, endDate } = normalizeDateRange(patch.startDate, patch.endDate);

    try {
      await updateDoc(doc(db, 'parkWorksFeatures', safeId), {
        code: (patch.code.trim() || 'WK').slice(0, 24),
        label: (patch.label.trim() || 'Untitled Works Feature').slice(0, 140),
        featureType: patch.featureType,
        status: patch.status,
        priority: patch.priority,
        geometryType,
        polygon,
        startDate,
        endDate,
        lat,
        lng,
        dms,
        precinct: (patch.precinct.trim() || 'Park-wide').slice(0, 120),
        notes: patch.notes.trim().slice(0, 4000),
        updatedByUid: user.uid,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, docPath);
    }
  },

  async deleteFeature(featureId: string): Promise<void> {
    const safeId = sanitizeId(featureId, 'pwf');
    const docPath = `parkWorksFeatures/${safeId}`;
    try {
      await deleteDoc(doc(db, 'parkWorksFeatures', safeId));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, docPath);
    }
  },

  async createNote(
    input: {
      propertyId: string;
      featureId: string;
      featureCode: string;
      featureLabel: string;
      title: string;
      body: string;
      workType: ParkWorksNoteType;
      status: ParkWorksNoteStatus;
      priority: ParkWorksPriority;
      targetDate: string;
    },
    user: User,
    authorName: string
  ): Promise<ParkWorksNote> {
    const id = makeSafeId('pwn');
    const propertyId = normalizePropertyId(input.propertyId);
    const featureId = sanitizeId(input.featureId, 'feat');
    const featureCode = (input.featureCode.trim() || 'SITE').slice(0, 32);
    const featureLabel = (input.featureLabel.trim() || featureCode).slice(0, 140);
    const title = (input.title.trim() || 'Planning Note').slice(0, 160);
    const body = (input.body.trim() || title).slice(0, 6000);
    const targetDate = input.targetDate.trim().slice(0, 20);
    const createdByName = (authorName.trim() || user.displayName || user.email || 'Staff').slice(
      0,
      120
    );

    const docPath = `parkWorksNotes/${id}`;
    try {
      await setDoc(doc(db, 'parkWorksNotes', id), {
        id,
        propertyId,
        featureId,
        featureCode,
        featureLabel,
        title,
        body,
        workType: input.workType,
        status: input.status,
        priority: input.priority,
        targetDate,
        createdByUid: user.uid,
        createdByName,
        updatedByUid: user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, docPath);
    }

    const now = new Date().toISOString();
    return {
      id,
      propertyId,
      featureId,
      featureCode,
      featureLabel,
      title,
      body,
      workType: input.workType,
      status: input.status,
      priority: input.priority,
      targetDate,
      createdByUid: user.uid,
      createdByName,
      updatedByUid: user.uid,
      createdAt: now,
      updatedAt: now,
    };
  },

  async updateNote(
    noteId: string,
    patch: {
      title: string;
      body: string;
      workType: ParkWorksNoteType;
      status: ParkWorksNoteStatus;
      priority: ParkWorksPriority;
      targetDate: string;
    },
    user: User
  ): Promise<void> {
    const safeId = sanitizeId(noteId, 'pwn');
    const docPath = `parkWorksNotes/${safeId}`;
    try {
      await updateDoc(doc(db, 'parkWorksNotes', safeId), {
        title: (patch.title.trim() || 'Planning Note').slice(0, 160),
        body: (patch.body.trim() || patch.title.trim() || 'Planning Note').slice(0, 6000),
        workType: patch.workType,
        status: patch.status,
        priority: patch.priority,
        targetDate: patch.targetDate.trim().slice(0, 20),
        updatedByUid: user.uid,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, docPath);
    }
  },

  async deleteNote(noteId: string): Promise<void> {
    const safeId = sanitizeId(noteId, 'pwn');
    const docPath = `parkWorksNotes/${safeId}`;
    try {
      await deleteDoc(doc(db, 'parkWorksNotes', safeId));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, docPath);
    }
  },

  loadCachedOverrides(propertyId: string): ParkFeatureOverride[] {
    return loadLocalCache<ParkFeatureOverride>(
      `${OVERRIDES_CACHE_PREFIX}${normalizePropertyId(propertyId)}`
    ).map((ov) => ({
      ...ov,
      startDate: sanitizeIsoDate(ov.startDate),
      endDate: sanitizeIsoDate(ov.endDate),
    }));
  },

  subscribeOverrides(
    propertyId: string,
    onData: (overrides: ParkFeatureOverride[]) => void,
    onError?: (err: Error) => void
  ): Unsubscribe {
    const propId = normalizePropertyId(propertyId);
    const cacheKey = `${OVERRIDES_CACHE_PREFIX}${propId}`;
    const q = query(collection(db, 'parkFeatureOverrides'), where('propertyId', '==', propId));

    return onSnapshot(
      q,
      (snap) => {
        const list: ParkFeatureOverride[] = snap.docs
          .map((d) => {
            const data = d.data();
            const lat = typeof data.lat === 'number' ? data.lat : -40.9965;
            const lng = typeof data.lng === 'number' ? data.lng : 147.3915;
            const { startDate, endDate } = normalizeDateRange(data.startDate, data.endDate);
            return {
              id: typeof data.id === 'string' ? data.id : d.id,
              propertyId: normalizePropertyId(String(data.propertyId ?? propId)),
              baseFeatureId: String(data.baseFeatureId ?? ''),
              code: String(data.code ?? 'SITE'),
              label: String(data.label ?? 'Park Feature'),
              category: (PARK_FEATURE_CATEGORIES.includes(data.category)
                ? data.category
                : 'Powered Site') as BridportFeatureCategory,
              status: (PARK_BASE_FEATURE_STATUSES.includes(data.status)
                ? data.status
                : 'Active') as ParkBaseFeatureStatus,
              priority: (PARK_WORKS_PRIORITIES.includes(data.priority)
                ? data.priority
                : 'Medium') as ParkWorksPriority,
              startDate,
              endDate,
              lat,
              lng,
              dms: typeof data.dms === 'string' && data.dms ? data.dms : formatLatLngDms(lat, lng),
              precinct: String(data.precinct ?? 'Park-wide'),
              notes: String(data.notes ?? ''),
              deleted: Boolean(data.deleted),
              updatedByUid: String(data.updatedByUid ?? ''),
              updatedByName: String(data.updatedByName ?? 'Staff'),
              createdAt: toIsoString(data.createdAt),
              updatedAt: toIsoString(data.updatedAt),
            };
          })
          .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
        saveLocalCache(cacheKey, list);
        onData(list);
      },
      (err) => {
        console.warn('Firestore parkFeatureOverrides listener error:', err);
        onError?.(err);
      }
    );
  },

  async upsertFeatureOverride(
    input: {
      propertyId: string;
      baseFeatureId: string;
      code: string;
      label: string;
      category: BridportFeatureCategory;
      status: ParkBaseFeatureStatus;
      priority: ParkWorksPriority;
      startDate?: string;
      endDate?: string;
      lat: number;
      lng: number;
      precinct: string;
      notes: string;
      deleted: boolean;
    },
    user: User,
    authorName: string
  ): Promise<ParkFeatureOverride> {
    const propertyId = normalizePropertyId(input.propertyId);
    const baseFeatureId = sanitizeId(input.baseFeatureId, 'site');
    const id = sanitizeId(`${propertyId}_${baseFeatureId}`, 'pfo');
    const docPath = `parkFeatureOverrides/${id}`;
    const docRef = doc(db, 'parkFeatureOverrides', id);

    const lat = clampLat(input.lat);
    const lng = clampLng(input.lng);
    const dms = formatLatLngDms(lat, lng).slice(0, 60);
    const code = (input.code.trim() || 'SITE').slice(0, 24);
    const label = (input.label.trim() || code).slice(0, 140);
    const precinct = (input.precinct.trim() || 'Park-wide').slice(0, 120);
    const notes = input.notes.trim().slice(0, 4000);
    const { startDate, endDate } = normalizeDateRange(input.startDate, input.endDate);
    const updatedByName = (authorName.trim() || user.displayName || user.email || 'Staff').slice(
      0,
      120
    );

    try {
      const snap = await getDoc(docRef);
      if (snap.exists()) {
        await updateDoc(docRef, {
          code,
          label,
          category: input.category,
          status: input.status,
          priority: input.priority,
          startDate,
          endDate,
          lat,
          lng,
          dms,
          precinct,
          notes,
          deleted: Boolean(input.deleted),
          updatedByUid: user.uid,
          updatedByName,
          updatedAt: serverTimestamp(),
        });
      } else {
        await setDoc(docRef, {
          id,
          propertyId,
          baseFeatureId,
          code,
          label,
          category: input.category,
          status: input.status,
          priority: input.priority,
          startDate,
          endDate,
          lat,
          lng,
          dms,
          precinct,
          notes,
          deleted: Boolean(input.deleted),
          updatedByUid: user.uid,
          updatedByName,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, docPath);
    }

    const now = new Date().toISOString();
    return {
      id,
      propertyId,
      baseFeatureId,
      code,
      label,
      category: input.category,
      status: input.status,
      priority: input.priority,
      startDate,
      endDate,
      lat,
      lng,
      dms,
      precinct,
      notes,
      deleted: Boolean(input.deleted),
      updatedByUid: user.uid,
      updatedByName,
      createdAt: now,
      updatedAt: now,
    };
  },

  async resetFeatureOverride(propertyId: string, baseFeatureId: string): Promise<void> {
    const propId = normalizePropertyId(propertyId);
    const safeBase = sanitizeId(baseFeatureId, 'site');
    const id = sanitizeId(`${propId}_${safeBase}`, 'pfo');
    const docPath = `parkFeatureOverrides/${id}`;
    try {
      await deleteDoc(doc(db, 'parkFeatureOverrides', id));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, docPath);
    }
  },
};
