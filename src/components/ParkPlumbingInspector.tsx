import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  Crosshair,
  Download,
  Droplets,
  Edit3,
  FileText,
  Flame,
  Loader2,
  MapPin,
  MapPinPlus,
  Move,
  RotateCcw,
  Route,
  Trash2,
  Undo2,
  Wrench,
  X,
} from 'lucide-react';
import {
  computePlumbingPathMeters,
  PLUMBING_SOURCE_PDF_URL,
  type PlumbingPipeKind,
  type PlumbingPipeLine,
  type PlumbingShutoffZone,
  type PlumbingValveNode,
  type PlumbingValveType,
} from '../data/bridportPlumbingMains';
import type { SelectedPlumbingItem } from './ParkPlumbingMapOverlay';
import type { SiteOperationalStatus } from '../utils/parkOccupancyMatcher';
import type { UnifiedParkFeature } from './ParkFeatureListPanel';
import type { LatLngPoint } from '../services/parkPlanningService';
import type {
  DeletedBuiltInPlumbingSummary,
  ParkPlumbingItemKind,
  ParkPlumbingSubType,
} from '../services/parkPlumbingService';

export interface PlumbingEditorDraft {
  mode: 'create' | 'edit';
  itemKind: ParkPlumbingItemKind;
  editingItemId: string | null; // custom doc ID or built-in ID
  isBuiltIn: boolean;
  code: string;
  label: string;
  subType: ParkPlumbingSubType;
  diameterLabel: string;
  color: string;
  precinct: string;
  lat: number;
  lng: number;
  points: LatLngPoint[];
  affectedSitesText: string;
  isolationProcedure: string;
  notes: string;
  sourceSheets: string;
}

export const PLUMBING_PIPE_COLOR_SWATCHES = [
  { hex: '#F97316', name: '100mm Main Orange' },
  { hex: '#0284C7', name: 'Loop Blue' },
  { hex: '#16A34A', name: 'Branch Green' },
  { hex: '#DC2626', name: 'Red Line' },
  { hex: '#9333EA', name: 'Purple Line' },
  { hex: '#DB2777', name: 'Magenta Line' },
  { hex: '#CA8A04', name: 'Yellow Line' },
  { hex: '#0D9488', name: 'Teal Line' },
];

export const PLUMBING_PRECINCT_OPTIONS = [
  'Entrance 6 Precinct (Sites 1–10)',
  'Entrance 5 Precinct (Sites 11–53)',
  'Entrance 4 Precinct (Sites 27, 59–95)',
  'Entrance 3 Precinct (Sites 103–120)',
  'Entrance 2 Precinct (Sites 125–184)',
  'Entrance 1 & Reception Precinct (Sites 185–259)',
  'Bridport Foreshore Park',
];

export interface ParkPlumbingInspectorProps {
  selectedItem: SelectedPlumbingItem;
  allValves: PlumbingValveNode[];
  allZones: PlumbingShutoffZone[];
  parkFeatures: UnifiedParkFeature[];
  occupancyByFeatureId: Map<string, SiteOperationalStatus>;
  canEdit: boolean;
  saving: boolean;
  onClose: () => void;
  onFocusCoords: (lat: number, lng: number, zoom?: number) => void;
  onSelectValve: (valve: PlumbingValveNode) => void;
  onSelectSiteByCode: (siteCode: string) => void;
  onCopyCoords: (id: string, label: string, lat: number, lng: number, dms: string) => void;
  copiedId: string | null;
  onLogPlumbingJob: (params: {
    code: string;
    label: string;
    lat: number;
    lng: number;
    precinct: string;
    notes: string;
  }) => void;
  onOpenSourcePdf: () => void;
  onStartEditValve: (valve: PlumbingValveNode) => void;
  onStartEditPipe: (pipe: PlumbingPipeLine) => void;
  onStartRepositionValve: (valve: PlumbingValveNode) => void;
  onRemoveValve: (valve: PlumbingValveNode) => Promise<void>;
  onRemovePipe: (pipe: PlumbingPipeLine) => Promise<void>;
  onRestoreBuiltIn: (baseItemId: string, label: string) => Promise<void>;
}

export const ParkPlumbingInspector: React.FC<ParkPlumbingInspectorProps> = ({
  selectedItem,
  allValves,
  allZones,
  parkFeatures,
  occupancyByFeatureId,
  canEdit,
  saving,
  onClose,
  onFocusCoords,
  onSelectValve,
  onSelectSiteByCode,
  onCopyCoords,
  copiedId,
  onLogPlumbingJob,
  onOpenSourcePdf,
  onStartEditValve,
  onStartEditPipe,
  onStartRepositionValve,
  onRemoveValve,
  onRemovePipe,
  onRestoreBuiltIn,
}) => {
  const [confirmRemove, setConfirmRemove] = useState(false);

  const valveById = useMemo(
    () => new Map(allValves.map((v) => [v.id, v])),
    [allValves]
  );

  const zoneById = useMemo(
    () => new Map(allZones.map((z) => [z.id, z])),
    [allZones]
  );

  const featureByCode = useMemo(() => {
    const m = new Map<string, UnifiedParkFeature>();
    for (const f of parkFeatures) {
      if (f.kind === 'park') m.set(f.code.toUpperCase(), f);
    }
    return m;
  }, [parkFeatures]);

  const affectedSiteCodes = useMemo(() => {
    if (selectedItem.kind === 'valve') {
      if (selectedItem.valve.isolatedSites.length > 0) return selectedItem.valve.isolatedSites;
      if (selectedItem.valve.zoneId) {
        return zoneById.get(selectedItem.valve.zoneId)?.siteCodes ?? [];
      }
      return [];
    }
    if (selectedItem.kind === 'pipe') {
      return selectedItem.pipe.servedSites;
    }
    return selectedItem.zone.siteCodes;
  }, [selectedItem, zoneById]);

  const liveGuestImpact = useMemo(() => {
    const occupied: string[] = [];
    const arriving: string[] = [];
    const departing: string[] = [];
    for (const code of affectedSiteCodes) {
      const feat = featureByCode.get(code.toUpperCase());
      if (!feat) continue;
      const occ = occupancyByFeatureId.get(feat.id);
      if (!occ) continue;
      if (occ.isShortStayOccupied) occupied.push(code);
      if (occ.hasPendingArrival || occ.hasCheckedInArrival) arriving.push(code);
      if (occ.hasDueDeparture || occ.hasCheckedOutDeparture) departing.push(code);
    }
    return {
      occupied,
      arriving,
      departing,
      totalImpacted: new Set([...occupied, ...arriving, ...departing]).size,
    };
  }, [affectedSiteCodes, featureByCode, occupancyByFeatureId]);

  const relatedValves = useMemo<PlumbingValveNode[]>(() => {
    if (selectedItem.kind === 'pipe') {
      return selectedItem.pipe.isolationValveIds
        .map((id) => valveById.get(id))
        .filter((v): v is PlumbingValveNode => Boolean(v));
    }
    if (selectedItem.kind === 'zone') {
      const ids = Array.from(
        new Set([...selectedItem.zone.valveIds, ...selectedItem.zone.mainSvPair])
      );
      return ids
        .map((id) => valveById.get(id))
        .filter((v): v is PlumbingValveNode => Boolean(v));
    }
    if (selectedItem.kind === 'valve' && selectedItem.valve.zoneId) {
      const zone = zoneById.get(selectedItem.valve.zoneId);
      if (!zone) return [];
      const ids = Array.from(new Set([...zone.valveIds, ...zone.mainSvPair])).filter(
        (id) => id !== selectedItem.valve.id
      );
      return ids
        .map((id) => valveById.get(id))
        .filter((v): v is PlumbingValveNode => Boolean(v));
    }
    return [];
  }, [selectedItem, valveById, zoneById]);

  const title =
    selectedItem.kind === 'valve'
      ? selectedItem.valve.label
      : selectedItem.kind === 'pipe'
      ? selectedItem.pipe.label
      : selectedItem.zone.name;

  const badgeText =
    selectedItem.kind === 'valve'
      ? selectedItem.valve.code
      : selectedItem.kind === 'pipe'
      ? selectedItem.pipe.diameterLabel
      : 'SHUTOFF ZONE';

  const isFire =
    selectedItem.kind === 'valve' &&
    (selectedItem.valve.valveType === 'FH' || selectedItem.valve.valveType === 'FHR');

  const isSv = selectedItem.kind === 'valve' && selectedItem.valve.valveType === 'SV';

  const isCustomItem =
    (selectedItem.kind === 'valve' && Boolean(selectedItem.valve.isCustom)) ||
    (selectedItem.kind === 'pipe' && Boolean(selectedItem.pipe.isCustom));

  const isModifiedBuiltIn =
    (selectedItem.kind === 'valve' && Boolean(selectedItem.valve.isModified)) ||
    (selectedItem.kind === 'pipe' && Boolean(selectedItem.pipe.isModified));

  const precinct =
    selectedItem.kind === 'valve'
      ? selectedItem.valve.precinct
      : selectedItem.kind === 'pipe'
      ? selectedItem.pipe.precinct
      : selectedItem.zone.precinct;

  const sourceSheets =
    selectedItem.kind === 'valve'
      ? selectedItem.valve.sourceSheets
      : selectedItem.kind === 'pipe'
      ? selectedItem.pipe.sourceSheets
      : selectedItem.zone.sourceSheets;

  const isolationProcedure =
    selectedItem.kind === 'valve'
      ? selectedItem.valve.isolationProcedure
      : selectedItem.kind === 'pipe'
      ? selectedItem.pipe.notes
      : selectedItem.zone.isolationProcedure;

  const extraNotes =
    selectedItem.kind === 'valve' ? selectedItem.valve.notes : null;

  const anchorCoords =
    selectedItem.kind === 'valve'
      ? { lat: selectedItem.valve.lat, lng: selectedItem.valve.lng, dms: selectedItem.valve.dms }
      : selectedItem.kind === 'pipe'
      ? {
          lat:
            selectedItem.pipe.points[Math.floor(selectedItem.pipe.points.length / 2)]?.lat ??
            -40.9963,
          lng:
            selectedItem.pipe.points[Math.floor(selectedItem.pipe.points.length / 2)]?.lng ??
            147.3912,
          dms: `${selectedItem.pipe.lengthMeters} m run`,
        }
      : {
          lat: selectedItem.zone.centroid.lat,
          lng: selectedItem.zone.centroid.lng,
          dms: `${selectedItem.zone.siteCodes.length} mapped sites`,
        };

  return (
    <div className="bg-studio-surface border-b border-studio-border p-3.5 space-y-3">
      {/* Header */}
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 space-y-1">
          <div className="flex items-center gap-1.5 flex-wrap">
            <span
              className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-bold uppercase tracking-wide ${
                isFire
                  ? 'bg-[#DC2626] text-white'
                  : isSv
                  ? 'bg-[#0369A1] text-white'
                  : selectedItem.kind === 'pipe' && selectedItem.pipe.kind === 'main-100mm'
                  ? 'bg-[#F97316] text-white'
                  : 'bg-amber-200 dark:bg-amber-900/60 text-studio-ink border border-[#CA8A04]'
              }`}
            >
              {isFire ? (
                <Flame className="w-3 h-3" aria-hidden="true" />
              ) : (
                <Droplets className="w-3 h-3" aria-hidden="true" />
              )}
              <span>{badgeText}</span>
            </span>
            {selectedItem.kind === 'pipe' && (
              <span className="text-[10px] font-mono font-semibold text-studio-ink-muted">
                ≈ {selectedItem.pipe.lengthMeters} m ({selectedItem.pipe.points.length} pts)
              </span>
            )}
            {isCustomItem && (
              <span className="px-1.5 py-0.5 rounded bg-sky-100 dark:bg-sky-950/60 text-sky-700 dark:text-sky-400 text-[9.5px] font-bold uppercase">
                Custom
              </span>
            )}
            {isModifiedBuiltIn && (
              <span className="px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 text-[9.5px] font-bold uppercase">
                Edited
              </span>
            )}
          </div>
          <h3 className="text-xs font-bold text-studio-ink leading-snug">{title}</h3>
          <p className="text-[11px] text-studio-ink-muted">
            {precinct} · {sourceSheets}
          </p>
        </div>

        <button
          type="button"
          onClick={onClose}
          aria-label="Close plumbing asset inspector"
          className="p-1 rounded text-studio-ink-muted hover:text-studio-ink hover:bg-studio-muted shrink-0"
        >
          <X className="w-4 h-4" aria-hidden="true" />
        </button>
      </div>

      {/* Isolation Procedure */}
      {(isolationProcedure || extraNotes) && (
        <div className="rounded border border-sky-200 dark:border-sky-800/70 bg-sky-50 dark:bg-sky-950/40 px-2.5 py-2 space-y-1">
          <div className="text-[10px] font-bold uppercase tracking-wider text-sky-700 dark:text-sky-400">
            Water Isolation &amp; Plumbing Reference
          </div>
          {isolationProcedure && (
            <p className="text-[11px] text-sky-900 dark:text-sky-300 leading-relaxed">{isolationProcedure}</p>
          )}
          {extraNotes && (
            <p className="text-[10.5px] text-sky-700/85 dark:text-sky-400/85 leading-snug pt-0.5">{extraNotes}</p>
          )}
        </div>
      )}

      {/* Live Guest Water-Shutoff Impact Alert */}
      {affectedSiteCodes.length > 0 && (
        <div
          className={`rounded border px-2.5 py-2 text-[11px] ${
            liveGuestImpact.totalImpacted > 0
              ? 'border-orange-200 dark:border-orange-800/70 bg-orange-50 dark:bg-orange-950/40 text-orange-800 dark:text-orange-300'
              : 'border-emerald-200 dark:border-emerald-800/70 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300'
          }`}
        >
          <div className="flex items-center gap-1.5 font-bold">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>
              {liveGuestImpact.totalImpacted > 0
                ? `Live Guest Impact: ${liveGuestImpact.totalImpacted} active short-stay site${
                    liveGuestImpact.totalImpacted === 1 ? '' : 's'
                  } in shutoff zone`
                : 'No live short-stay guests currently flagged in this shutoff zone'}
            </span>
          </div>
          {liveGuestImpact.totalImpacted > 0 && (
            <div className="mt-1 text-[10.5px] leading-snug">
              {liveGuestImpact.occupied.length > 0 && (
                <div>Occupied: Sites {liveGuestImpact.occupied.join(', ')}</div>
              )}
              {liveGuestImpact.arriving.length > 0 && (
                <div>Arriving today: Sites {liveGuestImpact.arriving.join(', ')}</div>
              )}
              {liveGuestImpact.departing.length > 0 && (
                <div>Departing today: Sites {liveGuestImpact.departing.join(', ')}</div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Paired / Enclosing Valves */}
      {relatedValves.length > 0 && (
        <div className="space-y-1">
          <div className="text-[10px] font-bold uppercase tracking-wider text-studio-ink-muted">
            Paired / Isolation Valves
          </div>
          <div className="flex flex-wrap gap-1">
            {relatedValves.map((rv) => (
              <button
                key={rv.id}
                type="button"
                onClick={() => {
                  onSelectValve(rv);
                  onFocusCoords(rv.lat, rv.lng, 19);
                }}
                className={`px-2 py-0.5 rounded text-[10.5px] font-semibold border transition-colors ${
                  rv.valveType === 'SV'
                    ? 'bg-sky-100 dark:bg-sky-950/60 border-sky-300 dark:border-sky-700 text-sky-700 dark:text-sky-400 hover:bg-sky-200 dark:hover:bg-sky-900/60'
                    : 'bg-yellow-50 dark:bg-amber-950/45 border-amber-300 dark:border-amber-700 text-amber-800 dark:text-amber-300 hover:bg-amber-200 dark:hover:bg-amber-900/60'
                }`}
              >
                {rv.code} · {rv.valveType === 'SV' ? 'Main SV' : rv.valveType}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Affected Sites & Facilities */}
      {affectedSiteCodes.length > 0 && (
        <div className="space-y-1">
          <div className="text-[10px] font-bold uppercase tracking-wider text-studio-ink-muted">
            Affected Sites &amp; Facilities ({affectedSiteCodes.length})
          </div>
          <div className="flex flex-wrap gap-1 max-h-24 overflow-y-auto pr-1">
            {affectedSiteCodes.map((code) => {
              const feat = featureByCode.get(code.toUpperCase());
              const occ = feat ? occupancyByFeatureId.get(feat.id) : undefined;
              return (
                <button
                  key={code}
                  type="button"
                  onClick={() => onSelectSiteByCode(code)}
                  title={
                    occ?.isShortStayOccupied
                      ? `Site ${code} — Live Short-Stay Occupied`
                      : `Focus Site ${code} on map`
                  }
                  className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-bold border transition-colors ${
                    occ?.isShortStayOccupied
                      ? 'bg-red-100 dark:bg-red-950/60 border-red-300 dark:border-red-700 text-red-700 dark:text-red-400 hover:bg-red-200 dark:hover:bg-red-900/60'
                      : occ && (occ.hasPendingArrival || occ.hasCheckedInArrival)
                      ? 'bg-orange-100 dark:bg-orange-950/60 border-orange-300 dark:border-orange-700 text-orange-700 dark:text-orange-400 hover:bg-orange-200 dark:hover:bg-orange-900/60'
                      : 'bg-studio-muted/60 border-studio-border text-studio-ink hover:bg-indigo-50 dark:hover:bg-indigo-950/50'
                  }`}
                >
                  {code}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Edit / Move / Remove / Restore Controls for Valves & Pipes */}
      {canEdit && (selectedItem.kind === 'valve' || selectedItem.kind === 'pipe') && (
        <div className="pt-2 border-t border-studio-border space-y-2">
          {!confirmRemove ? (
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                disabled={saving}
                onClick={() => {
                  if (selectedItem.kind === 'valve') {
                    onStartEditValve(selectedItem.valve);
                  } else {
                    onStartEditPipe(selectedItem.pipe);
                  }
                }}
                className="h-7 px-2.5 rounded border border-[#0369A1] bg-sky-50 dark:bg-sky-950/40 hover:bg-sky-100 dark:hover:bg-sky-950/60 text-[11px] font-semibold text-sky-700 dark:text-sky-400 inline-flex items-center gap-1 disabled:opacity-50"
              >
                <Edit3 className="w-3 h-3" aria-hidden="true" />
                <span>{selectedItem.kind === 'pipe' ? 'Edit Pipe & Route' : 'Edit Valve'}</span>
              </button>

              {selectedItem.kind === 'valve' && (
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => onStartRepositionValve(selectedItem.valve)}
                  className="h-7 px-2 rounded border border-studio-border-strong bg-studio-surface hover:bg-studio-muted text-[11px] font-semibold text-studio-ink inline-flex items-center gap-1 disabled:opacity-50"
                >
                  <Move className="w-3 h-3" aria-hidden="true" />
                  <span>Move on Map</span>
                </button>
              )}

              {isModifiedBuiltIn && (
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => {
                    const baseId =
                      selectedItem.kind === 'valve'
                        ? selectedItem.valve.id
                        : selectedItem.pipe.id;
                    void onRestoreBuiltIn(baseId, title);
                  }}
                  title="Revert this built-in plumbing asset back to the original 12-sheet PDF data"
                  className="h-7 px-2 rounded border border-[#F59E0B] bg-amber-50 dark:bg-amber-950/40 hover:bg-amber-100 dark:hover:bg-amber-950/60 text-[11px] font-semibold text-amber-800 dark:text-amber-300 inline-flex items-center gap-1 disabled:opacity-50"
                >
                  <RotateCcw className="w-3 h-3" aria-hidden="true" />
                  <span>Restore Default</span>
                </button>
              )}

              <button
                type="button"
                disabled={saving}
                onClick={() => setConfirmRemove(true)}
                className="h-7 px-2 rounded border border-red-300 dark:border-red-700 bg-red-50 dark:bg-red-950/40 hover:bg-red-100 dark:hover:bg-red-950/60 text-[11px] font-semibold text-red-700 dark:text-red-400 inline-flex items-center gap-1 ml-auto disabled:opacity-50"
              >
                <Trash2 className="w-3 h-3" aria-hidden="true" />
                <span>{isCustomItem ? 'Delete' : 'Remove'}</span>
              </button>
            </div>
          ) : (
            <div className="rounded border border-red-200 dark:border-red-800/70 bg-red-50 dark:bg-red-950/40 p-2 space-y-1.5">
              <div className="text-[11px] font-semibold text-red-800 dark:text-red-300">
                {isCustomItem
                  ? `Permanently delete custom ${selectedItem.kind} "${badgeText}"?`
                  : `Remove "${badgeText}" from the plumbing layer? (You can restore it anytime from Removed Items.)`}
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => {
                    const run =
                      selectedItem.kind === 'valve'
                        ? onRemoveValve(selectedItem.valve)
                        : onRemovePipe(selectedItem.pipe);
                    void run.finally(() => setConfirmRemove(false));
                  }}
                  className="h-7 px-2.5 rounded bg-[#DC2626] hover:bg-[#B91C1C] text-white text-[11px] font-semibold inline-flex items-center gap-1 disabled:opacity-50"
                >
                  {saving ? (
                    <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />
                  ) : (
                    <Trash2 className="w-3 h-3" aria-hidden="true" />
                  )}
                  <span>Confirm {isCustomItem ? 'Delete' : 'Remove'}</span>
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => setConfirmRemove(false)}
                  className="h-7 px-2 rounded border border-studio-border-strong bg-studio-surface hover:bg-studio-muted text-[11px] font-semibold text-studio-ink"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Coordinates & Quick Actions */}
      <div className="pt-2 border-t border-studio-border flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          onClick={() => onFocusCoords(anchorCoords.lat, anchorCoords.lng, 19)}
          className="h-7 px-2 rounded border border-studio-border-strong bg-studio-surface hover:bg-studio-muted text-[11px] font-semibold text-studio-ink inline-flex items-center gap-1"
        >
          <Crosshair className="w-3 h-3" aria-hidden="true" />
          <span>Zoom</span>
        </button>

        {selectedItem.kind === 'valve' && (
          <button
            type="button"
            onClick={() =>
              onCopyCoords(
                selectedItem.valve.id,
                `${selectedItem.valve.code} (${selectedItem.valve.label})`,
                selectedItem.valve.lat,
                selectedItem.valve.lng,
                selectedItem.valve.dms
              )
            }
            className="h-7 px-2 rounded border border-studio-border-strong bg-studio-surface hover:bg-studio-muted text-[11px] font-semibold text-studio-ink inline-flex items-center gap-1"
          >
            <Copy className="w-3 h-3" aria-hidden="true" />
            <span>{copiedId === selectedItem.valve.id ? 'Copied' : 'Copy GPS'}</span>
          </button>
        )}

        <button
          type="button"
          onClick={() =>
            onLogPlumbingJob({
              code:
                selectedItem.kind === 'valve'
                  ? `PLM-${selectedItem.valve.code}`
                  : selectedItem.kind === 'pipe'
                  ? `PLM-${selectedItem.pipe.code.slice(-4)}`
                  : 'PLM-ZONE',
              label: `Plumbing Works — ${title.slice(0, 65)}`,
              lat: anchorCoords.lat,
              lng: anchorCoords.lng,
              precinct,
              notes: `Plumbing Reference: ${title}\nIsolation: ${isolationProcedure}`,
            })
          }
          className="h-7 px-2.5 rounded bg-[#0369A1] hover:bg-[#075985] text-white text-[11px] font-semibold inline-flex items-center gap-1"
        >
          <MapPinPlus className="w-3 h-3" aria-hidden="true" />
          <span>Log Plumbing Job</span>
        </button>

        <button
          type="button"
          onClick={onOpenSourcePdf}
          className="h-7 px-2 rounded border border-studio-border bg-studio-muted/60 hover:bg-indigo-50 dark:hover:bg-indigo-950/50 text-[11px] font-semibold text-studio-accent-ink inline-flex items-center gap-1 ml-auto"
          title="View original 12-page scanned park plumbing plans PDF"
        >
          <FileText className="w-3 h-3" aria-hidden="true" />
          <span>Scan PDF</span>
        </button>
      </div>
    </div>
  );
};

// ============================================================================
// INLINE PLUMBING EDITOR FORM (Add / Edit Valves, Hydrants & Pipe Runs)
// ============================================================================

export interface PlumbingItemEditorCardProps {
  draft: PlumbingEditorDraft;
  saving: boolean;
  onChange: (updater: (prev: PlumbingEditorDraft) => PlumbingEditorDraft) => void;
  onPickValveOnMap: () => void;
  onUndoLastPipePoint: () => void;
  onClearPipePoints: () => void;
  onSave: () => Promise<void>;
  onCancel: () => void;
}

export const PlumbingItemEditorCard: React.FC<PlumbingItemEditorCardProps> = ({
  draft,
  saving,
  onChange,
  onPickValveOnMap,
  onUndoLastPipePoint,
  onClearPipePoints,
  onSave,
  onCancel,
}) => {
  const isPipe = draft.itemKind === 'pipe';
  const lengthMeters = useMemo(
    () => (isPipe ? computePlumbingPathMeters(draft.points) : 0),
    [isPipe, draft.points]
  );

  const canSubmit =
    draft.code.trim().length > 0 &&
    draft.label.trim().length > 0 &&
    (!isPipe || draft.points.length >= 2);

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (!canSubmit || saving) return;
        void onSave();
      }}
      className="bg-studio-surface border-b-2 border-[#0284C7] p-3.5 space-y-2.5"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          {isPipe ? (
            <Route className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" aria-hidden="true" />
          ) : (
            <MapPin className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" aria-hidden="true" />
          )}
          <h3 className="text-xs font-bold text-studio-ink truncate">
            {draft.mode === 'create'
              ? isPipe
                ? 'Add Plumbing Pipe / Main'
                : 'Add Plumbing Valve / Fire Asset'
              : isPipe
              ? `Edit Pipe: ${draft.code}`
              : `Edit Valve: ${draft.code}`}
          </h3>
        </div>
        <button
          type="button"
          onClick={onCancel}
          aria-label="Cancel plumbing edit"
          className="p-1 rounded text-studio-ink-muted hover:text-studio-ink hover:bg-studio-muted"
        >
          <X className="w-4 h-4" aria-hidden="true" />
        </button>
      </div>

      {/* Pipe Vertex Guidance Banner */}
      {isPipe ? (
        <div className="rounded border border-sky-200 dark:border-sky-800/70 bg-sky-50 dark:bg-sky-950/40 px-2.5 py-2 space-y-1.5">
          <div className="flex items-center justify-between gap-2 text-[11px] font-semibold text-sky-700 dark:text-sky-400">
            <span>
              Pipe Route: {draft.points.length} point{draft.points.length === 1 ? '' : 's'} · ≈{' '}
              {lengthMeters} m
            </span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                disabled={draft.points.length === 0}
                onClick={onUndoLastPipePoint}
                className="h-6 px-1.5 rounded border border-sky-300 dark:border-sky-700 bg-studio-surface hover:bg-sky-100 dark:hover:bg-sky-950/60 text-[10px] font-semibold text-sky-700 dark:text-sky-400 inline-flex items-center gap-1 disabled:opacity-40"
              >
                <Undo2 className="w-3 h-3" aria-hidden="true" />
                <span>Undo</span>
              </button>
              <button
                type="button"
                disabled={draft.points.length === 0}
                onClick={onClearPipePoints}
                className="h-6 px-1.5 rounded border border-red-200 dark:border-red-800/70 bg-studio-surface hover:bg-red-100 dark:hover:bg-red-950/60 text-[10px] font-semibold text-red-700 dark:text-red-400 disabled:opacity-40"
              >
                Clear
              </button>
            </div>
          </div>
          <p className="text-[10.5px] text-sky-900 dark:text-sky-300 leading-snug">
            Click on the satellite map to append vertices, or drag the white vertex handles on the
            line to reshape the pipe route. Minimum 2 points required.
          </p>
        </div>
      ) : (
        <div className="rounded border border-sky-200 dark:border-sky-800/70 bg-sky-50 dark:bg-sky-950/40 px-2.5 py-2 space-y-1">
          <div className="flex items-center justify-between gap-2">
            <div className="text-[10.5px] text-sky-900 dark:text-sky-300 font-mono">
              GPS: {draft.lat.toFixed(6)}, {draft.lng.toFixed(6)}
            </div>
            <button
              type="button"
              onClick={onPickValveOnMap}
              className="h-6 px-2 rounded border border-[#0369A1] bg-studio-surface hover:bg-sky-100 dark:hover:bg-sky-950/60 text-[10px] font-semibold text-sky-700 dark:text-sky-400 inline-flex items-center gap-1 shrink-0"
            >
              <Crosshair className="w-3 h-3" aria-hidden="true" />
              <span>Click Map</span>
            </button>
          </div>
          <p className="text-[10.5px] text-sky-900 dark:text-sky-300 leading-snug">
            Drag the blue valve pin directly on the map, or click &ldquo;Click Map&rdquo; to place it.
          </p>
        </div>
      )}

      {/* Code & Type Row */}
      <div className="grid grid-cols-2 gap-2">
        <div className="space-y-0.5">
          <label className="block text-[10.5px] font-semibold text-studio-ink">
            Code *
          </label>
          <input
            type="text"
            required
            maxLength={24}
            value={draft.code}
            onChange={(e) =>
              onChange((prev) => ({ ...prev, code: e.target.value.toUpperCase() }))
            }
            placeholder={isPipe ? 'e.g. BR-21' : 'e.g. GV-149'}
            className="w-full h-7 px-2 rounded border border-studio-border-strong text-xs font-mono text-studio-ink focus:outline-none focus:border-[#0284C7]"
          />
        </div>

        <div className="space-y-0.5">
          <label className="block text-[10.5px] font-semibold text-studio-ink">
            {isPipe ? 'Pipe Type' : 'Valve / Asset Type'}
          </label>
          {isPipe ? (
            <select
              value={draft.subType}
              onChange={(e) => {
                const nextKind = e.target.value as PlumbingPipeKind;
                onChange((prev) => ({
                  ...prev,
                  subType: nextKind,
                  diameterLabel:
                    nextKind === 'main-100mm'
                      ? '100mm Main'
                      : nextKind === 'loop'
                      ? 'Reticulation Loop'
                      : 'Reticulation Branch',
                  color:
                    nextKind === 'main-100mm'
                      ? '#F97316'
                      : nextKind === 'loop'
                      ? '#0284C7'
                      : prev.color === '#F97316'
                      ? '#16A34A'
                      : prev.color,
                }));
              }}
              className="w-full h-7 px-1.5 rounded border border-studio-border-strong text-xs text-studio-ink bg-studio-surface"
            >
              <option value="main-100mm">100mm Water Main</option>
              <option value="branch">Reticulation Branch</option>
              <option value="loop">Reticulation Loop</option>
            </select>
          ) : (
            <select
              value={draft.subType}
              onChange={(e) => {
                const nextType = e.target.value as PlumbingValveType;
                onChange((prev) => ({ ...prev, subType: nextType }));
              }}
              className="w-full h-7 px-1.5 rounded border border-studio-border-strong text-xs text-studio-ink bg-studio-surface"
            >
              <option value="SV">SV — Main Stop Valve</option>
              <option value="GV">GV — Gate Valve</option>
              <option value="FC">FC — Ferrule Cock</option>
              <option value="TAP">TAP — Turn-Off Tap</option>
              <option value="FH">FH — Fire Hydrant</option>
              <option value="FHR">FHR — Fire Hose Reel</option>
            </select>
          )}
        </div>
      </div>

      {/* Label */}
      <div className="space-y-0.5">
        <label className="block text-[10.5px] font-semibold text-studio-ink">
          Description / Location Label *
        </label>
        <input
          type="text"
          required
          maxLength={160}
          value={draft.label}
          onChange={(e) => onChange((prev) => ({ ...prev, label: e.target.value }))}
          placeholder={
            isPipe
              ? 'e.g. 50mm Poly Branch — Sites 149–155'
              : 'e.g. Gate Valve — Behind Site 149 Tap Post'
          }
          className="w-full h-7 px-2 rounded border border-studio-border-strong text-xs text-studio-ink focus:outline-none focus:border-[#0284C7]"
        />
      </div>

      {/* Pipe Diameter & Color Swatches */}
      {isPipe && (
        <div className="grid grid-cols-2 gap-2">
          <div className="space-y-0.5">
            <label className="block text-[10.5px] font-semibold text-studio-ink">
              Diameter / Spec
            </label>
            <input
              type="text"
              maxLength={40}
              value={draft.diameterLabel}
              onChange={(e) =>
                onChange((prev) => ({ ...prev, diameterLabel: e.target.value }))
              }
              placeholder="e.g. 100mm Main, 50mm Poly"
              className="w-full h-7 px-2 rounded border border-studio-border-strong text-xs text-studio-ink"
            />
          </div>
          <div className="space-y-0.5">
            <label className="block text-[10.5px] font-semibold text-studio-ink">
              Line Colour
            </label>
            <div className="flex items-center gap-1 pt-1 flex-wrap">
              {PLUMBING_PIPE_COLOR_SWATCHES.map((sw) => (
                <button
                  key={sw.hex}
                  type="button"
                  title={sw.name}
                  onClick={() => onChange((prev) => ({ ...prev, color: sw.hex }))}
                  className={`w-5 h-5 rounded-full border-2 transition-transform ${
                    draft.color.toLowerCase() === sw.hex.toLowerCase()
                      ? 'border-studio-border-strong scale-110'
                      : 'border-white shadow-xs'
                  }`}
                  style={{ backgroundColor: sw.hex }}
                />
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Precinct */}
      <div className="space-y-0.5">
        <label className="block text-[10.5px] font-semibold text-studio-ink">
          Precinct
        </label>
        <select
          value={
            PLUMBING_PRECINCT_OPTIONS.includes(draft.precinct)
              ? draft.precinct
              : PLUMBING_PRECINCT_OPTIONS[6]
          }
          onChange={(e) => onChange((prev) => ({ ...prev, precinct: e.target.value }))}
          className="w-full h-7 px-1.5 rounded border border-studio-border-strong text-xs text-studio-ink bg-studio-surface"
        >
          {PLUMBING_PRECINCT_OPTIONS.map((p) => (
            <option key={p} value={p}>
              {p}
            </option>
          ))}
        </select>
      </div>

      {/* Affected / Served Sites */}
      <div className="space-y-0.5">
        <label className="block text-[10.5px] font-semibold text-studio-ink">
          {isPipe ? 'Served Sites / Facilities' : 'Isolated / Affected Sites'} (comma-separated)
        </label>
        <input
          type="text"
          value={draft.affectedSitesText}
          onChange={(e) =>
            onChange((prev) => ({ ...prev, affectedSitesText: e.target.value }))
          }
          placeholder="e.g. 149, 150, 151, AMN-161, KITCH"
          className="w-full h-7 px-2 rounded border border-studio-border-strong text-xs font-mono text-studio-ink"
        />
      </div>

      {/* Isolation Procedure (Valves) */}
      {!isPipe && (
        <div className="space-y-0.5">
          <label className="block text-[10.5px] font-semibold text-studio-ink">
            Shutoff / Isolation Procedure
          </label>
          <textarea
            rows={2}
            maxLength={2000}
            value={draft.isolationProcedure}
            onChange={(e) =>
              onChange((prev) => ({ ...prev, isolationProcedure: e.target.value }))
            }
            placeholder="e.g. Turn valve clockwise 1/4 turn to shut off taps for Sites 149–152."
            className="w-full px-2 py-1.5 rounded border border-studio-border-strong text-xs text-studio-ink"
          />
        </div>
      )}

      {/* Field Notes */}
      <div className="space-y-0.5">
        <label className="block text-[10.5px] font-semibold text-studio-ink">
          Field Notes / Depth / Valve Box Details
        </label>
        <textarea
          rows={2}
          maxLength={4000}
          value={draft.notes}
          onChange={(e) => onChange((prev) => ({ ...prev, notes: e.target.value }))}
          placeholder="e.g. Green plastic valve box flush with grass 1.2m east of power pillar."
          className="w-full px-2 py-1.5 rounded border border-studio-border-strong text-xs text-studio-ink"
        />
      </div>

      {/* Save & Cancel */}
      <div className="pt-1 flex items-center justify-end gap-1.5">
        <button
          type="button"
          disabled={saving}
          onClick={onCancel}
          className="h-7 px-2.5 rounded border border-studio-border-strong bg-studio-surface hover:bg-studio-muted text-[11px] font-semibold text-studio-ink"
        >
          Cancel
        </button>
        <button
          type="submit"
          disabled={!canSubmit || saving}
          className="h-7 px-3 rounded bg-[#0284C7] hover:bg-[#0369A1] disabled:opacity-50 text-white text-[11px] font-semibold inline-flex items-center gap-1"
        >
          {saving ? (
            <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />
          ) : (
            <Check className="w-3 h-3" aria-hidden="true" />
          )}
          <span>{saving ? 'Saving…' : draft.mode === 'create' ? 'Save to Plumbing Layer' : 'Save Changes'}</span>
        </button>
      </div>
    </form>
  );
};

// ============================================================================
// REMOVED BUILT-IN PLUMBING ITEMS RESTORE PANEL
// ============================================================================

export const PlumbingRemovedItemsCard: React.FC<{
  removedItems: DeletedBuiltInPlumbingSummary[];
  saving: boolean;
  onRestore: (baseItemId: string, label: string) => Promise<void>;
  onClose: () => void;
}> = ({ removedItems, saving, onRestore, onClose }) => {
  if (removedItems.length === 0) return null;

  return (
    <div className="bg-amber-50 dark:bg-amber-950/40 border-b border-amber-200 dark:border-amber-800/70 p-3 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <div className="text-[11px] font-bold text-amber-800 dark:text-amber-300 flex items-center gap-1.5">
          <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Removed Built-In Plumbing Assets ({removedItems.length})</span>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close removed plumbing items list"
          className="p-0.5 rounded text-amber-800 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-950/60"
        >
          <X className="w-3.5 h-3.5" aria-hidden="true" />
        </button>
      </div>
      <div className="space-y-1 max-h-40 overflow-y-auto pr-1">
        {removedItems.map((item) => (
          <div
            key={item.baseItemId}
            className="flex items-center justify-between gap-2 bg-studio-surface border border-amber-200 dark:border-amber-800/70 rounded px-2 py-1 text-[11px]"
          >
            <div className="min-w-0">
              <span className="font-mono font-bold text-studio-ink mr-1.5">{item.code}</span>
              <span className="text-studio-ink-secondary truncate">{item.label}</span>
            </div>
            <button
              type="button"
              disabled={saving}
              onClick={() => void onRestore(item.baseItemId, item.code)}
              className="h-6 px-2 rounded bg-[#0369A1] hover:bg-[#075985] text-white text-[10px] font-semibold shrink-0 disabled:opacity-50"
            >
              Restore
            </button>
          </div>
        ))}
      </div>
    </div>
  );
};

export const PlumbingSourcePdfModal: React.FC<{
  open: boolean;
  onClose: () => void;
}> = ({ open, onClose }) => {
  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Original Park Plumbing Mains Scanned Plans"
      className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-[1px] flex items-center justify-center p-2 sm:p-4"
    >
      <div className="bg-studio-surface border border-studio-border-strong rounded-lg shadow-xl w-full max-w-5xl h-[88vh] flex flex-col overflow-hidden">
        <div className="px-4 py-2.5 bg-slate-900 dark:bg-slate-800 text-white flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <Wrench className="w-4 h-4 text-[#7DD3FC] shrink-0" aria-hidden="true" />
            <div className="min-w-0">
              <h2 className="text-xs sm:text-sm font-bold truncate">
                Bridport Park Plumbing Mains — Collated Source Plans (12 Sheets)
              </h2>
              <p className="text-[10.5px] text-studio-ink-muted truncate">
                Sheets 1–4: 100mm Water Main &amp; Branches · Sheets 5–8: Shutoff Tap Zones · Sheets 9–12: Main Stop Taps (SV)
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <a
              href={PLUMBING_SOURCE_PDF_URL}
              download="Bridport-Park-Plumbing-Mains-Plans.pdf"
              className="h-7 px-2.5 rounded bg-[#0369A1] hover:bg-[#0284C7] text-white text-[11px] font-semibold inline-flex items-center gap-1"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Download PDF</span>
            </a>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close source plumbing plans viewer"
              className="p-1.5 rounded text-studio-ink-muted hover:text-white hover:bg-white/10"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
        </div>

        <div className="flex-1 bg-[#1E293B] relative">
          <iframe
            src={PLUMBING_SOURCE_PDF_URL}
            title="Bridport Park Plumbing Mains Scanned Plans PDF"
            className="w-full h-full border-0"
          />
        </div>
      </div>
    </div>
  );
};
