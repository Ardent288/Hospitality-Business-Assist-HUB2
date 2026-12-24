import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  STUDIO_DEFAULT_THEME,
  STUDIO_NAV_COLLAPSED_STORAGE_KEY,
  STUDIO_THEME_STORAGE_KEY,
  STUDIO_VIEW_METADATA,
  readStoredStudioTheme,
} from '../src/theme/studioTokens';
import {
  BRIDPORT_ALL_GCPS,
  BRIDPORT_ENTRANCE_GCPS,
  BRIDPORT_PARK_CENTER,
  BRIDPORT_PARK_FEATURES,
  latLngToMapGraphicPercent,
  mapGraphicPercentToLatLng,
} from '../src/data/bridportParkGeoref';
import {
  BRIDPORT_PLUMBING_PIPES,
  BRIDPORT_PLUMBING_VALVES,
  BRIDPORT_SHUTOFF_ZONES,
} from '../src/data/bridportPlumbingMains';
import type { ActiveWorkspaceView } from '../src/types/hba';

const ALL_EXPECTED_VIEWS: ActiveWorkspaceView[] = [
  'dashboard',
  'today',
  'history',
  'enquiries',
  'guests',
  'tasks',
  'park-map',
  'notes',
  'capture',
  'mapping',
  'communications',
  'maintenance',
  'bscp-navigator',
  'surveys',
  'assistant',
  'workspace',
  'knowledge',
  'reports',
  'budget-recommendations',
  'automations',
  'marketing',
  'status',
];

describe('HBA Studio Family Interface Alignment', () => {
  it('defaults to Dark Navy theme with stable localStorage keys', () => {
    expect(STUDIO_DEFAULT_THEME).toBe('dark');
    expect(STUDIO_THEME_STORAGE_KEY).toBe('hba_studio_theme_v1');
    expect(STUDIO_NAV_COLLAPSED_STORAGE_KEY).toBe('hba_studio_nav_collapsed_v1');
    expect(readStoredStudioTheme()).toBe('dark');
  });

  it('covers all 22 existing ActiveWorkspaceView destinations in STUDIO_VIEW_METADATA', () => {
    const metadataKeys = Object.keys(STUDIO_VIEW_METADATA).sort();
    const expectedSorted = [...ALL_EXPECTED_VIEWS].sort();
    expect(metadataKeys).toEqual(expectedSorted);

    for (const viewId of ALL_EXPECTED_VIEWS) {
      const meta = STUDIO_VIEW_METADATA[viewId];
      expect(meta.title.trim().length).toBeGreaterThan(0);
      expect(meta.group.trim().length).toBeGreaterThan(0);
      expect(meta.description.trim().length).toBeGreaterThan(0);
    }
  });

  it('preserves all 22 destinations in NavRail with zero dropped or duplicate IDs', () => {
    const navRailPath = path.resolve(process.cwd(), 'src/components/NavRail.tsx');
    const source = fs.readFileSync(navRailPath, 'utf8');

    const idMatches = [...source.matchAll(/id:\s*'([a-z-]+)'/g)].map((m) => m[1]);
    const uniqueIds = new Set(idMatches);
    expect(idMatches.length).toBe(uniqueIds.size);
    expect(uniqueIds.size).toBe(ALL_EXPECTED_VIEWS.length);

    for (const viewId of ALL_EXPECTED_VIEWS) {
      expect(uniqueIds.has(viewId)).toBe(true);
    }
  });

  it('configures Tailwind v4 class-based dark mode in src/index.css without !important hacks', () => {
    const cssPath = path.resolve(process.cwd(), 'src/index.css');
    const css = fs.readFileSync(cssPath, 'utf8');

    expect(css).toMatch(/@custom-variant\s+dark\s+\(&:where\(\.dark,\s*\.dark\s*\*\)\);/);
    expect(css).toMatch(/\.dark\s*\{[\s\S]*--studio-canvas:\s*#0B1220;/);
    expect(css).toMatch(/color-scheme:\s*dark;/);
    expect(css).toMatch(/color-scheme:\s*light;/);
    expect(css.includes('!important')).toBe(false);
  });

  it('exports all 10 reusable Studio component primitives from src/components/studio/index.ts', () => {
    const indexPath = path.resolve(process.cwd(), 'src/components/studio/index.ts');
    const indexSource = fs.readFileSync(indexPath, 'utf8');
    const requiredExports = [
      'StudioPageHeader',
      'StudioCard',
      'StudioButton',
      'StudioForm',
      'StudioDialog',
      'StudioTable',
      'StudioBadge',
      'StudioStates',
      'StudioNavItem',
      'StudioAiPanel',
    ];
    for (const mod of requiredExports) {
      expect(indexSource.includes(`./${mod}`)).toBe(true);
      expect(fs.existsSync(path.resolve(process.cwd(), `src/components/studio/${mod}.tsx`))).toBe(
        true
      );
    }
  });

  it('preserves authoritative Park Planning Map coordinates, GCPs, transforms, and plumbing data', () => {
    expect(BRIDPORT_ENTRANCE_GCPS.length).toBeGreaterThanOrEqual(4);
    expect(BRIDPORT_ALL_GCPS.length).toBeGreaterThan(50);
    expect(BRIDPORT_PARK_FEATURES.length).toBeGreaterThan(100);
    expect(BRIDPORT_PLUMBING_PIPES.length).toBeGreaterThan(0);
    expect(BRIDPORT_PLUMBING_VALVES.length).toBeGreaterThan(0);
    expect(BRIDPORT_SHUTOFF_ZONES.length).toBeGreaterThan(0);

    const pct = latLngToMapGraphicPercent(BRIDPORT_PARK_CENTER.lat, BRIDPORT_PARK_CENTER.lng);
    expect(Number.isFinite(pct.xPct)).toBe(true);
    expect(Number.isFinite(pct.yPct)).toBe(true);
    const roundTrip = mapGraphicPercentToLatLng(pct.xPct, pct.yPct);
    expect(Math.abs(roundTrip.lat - BRIDPORT_PARK_CENTER.lat)).toBeLessThan(0.002);
    expect(Math.abs(roundTrip.lng - BRIDPORT_PARK_CENTER.lng)).toBeLessThan(0.002);
  });
});
