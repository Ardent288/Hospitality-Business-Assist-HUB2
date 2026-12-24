import React, { useMemo, useState } from 'react';
import {
  ArrowRightLeft,
  Check,
  Crosshair,
  Download,
  Edit3,
  Home,
  MapPin,
  MapPinPlus,
  Plus,
  RotateCcw,
  Save,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import {
  BRIDPORT_ENTRANCE_GCPS,
  BRIDPORT_PARK_CENTER,
} from '../data/bridportParkGeoref';
import {
  PARK_BASE_FEATURE_STATUSES,
  PARK_WORKS_FEATURE_STATUSES,
  PARK_WORKS_PRIORITIES,
  type ParkBaseFeatureStatus,
  type ParkWorksFeatureStatus,
  type ParkWorksNote,
  type ParkWorksPriority,
} from '../services/parkPlanningService';
import type { FeatureInlinePatch, UnifiedParkFeature } from './ParkFeatureListPanel';
import { downloadAnnualSitesGeoJson } from '../utils/parkSitesGeoJsonExporter';

const NATURAL_COLLATOR = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

function findNearestPrecinct(lat: number, lng: number): string {
  let best = BRIDPORT_ENTRANCE_GCPS[0]?.precinct ?? 'Park-wide';
  let bestDistSq = Number.POSITIVE_INFINITY;
  for (const gcp of BRIDPORT_ENTRANCE_GCPS) {
    const dLat = lat - gcp.lat;
    const dLng = lng - gcp.lng;
    const dSq = dLat * dLat + dLng * dLng;
    if (dSq < bestDistSq) {
      bestDistSq = dSq;
      best = gcp.precinct;
    }
  }
  return best;
}

export interface ParkAnnualSitesTabProps {
  annualSites: UnifiedParkFeature[];
  convertibleParkSites: UnifiedParkFeature[];
  notesByFeatureId: Map<string, ParkWorksNote[]>;
  propertyName: string;
  canEdit: boolean;
  onCreateAnnualSite: (input: {
    code: string;
    label: string;
    status: ParkWorksFeatureStatus;
    priority: ParkWorksPriority;
    lat: number;
    lng: number;
    precinct: string;
    notes: string;
  }) => Promise<void>;
  onUpdateFeature: (feature: UnifiedParkFeature, patch: FeatureInlinePatch) => Promise<void>;
  onDeleteFeature: (feature: UnifiedParkFeature) => Promise<void>;
  onRestoreParkFeature: (baseFeatureId: string) => Promise<void>;
  onLocateOnMap: (feature: UnifiedParkFeature) => void;
  onStartPlaceAnnualSiteOnMap: () => void;
  onNotify: (tone: 'success' | 'info' | 'error', text: string) => void;
}

function escapeCsvCell(value: string): string {
  const s = String(value ?? '');
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function statusPillClasses(status: ParkBaseFeatureStatus): string {
  switch (status) {
    case 'Active':
      return 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800/70 text-emerald-700 dark:text-emerald-400';
    case 'In Progress':
      return 'bg-blue-50 dark:bg-blue-950/40 border-blue-200 dark:border-blue-800/70 text-blue-700 dark:text-blue-400';
    case 'On Hold':
      return 'bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-800/70 text-amber-700 dark:text-amber-400';
    case 'Completed':
      return 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800/70 text-emerald-800 dark:text-emerald-300';
    case 'Planned':
    default:
      return 'bg-studio-muted/60 border-studio-border-strong text-studio-ink-secondary';
  }
}

export const ParkAnnualSitesTab: React.FC<ParkAnnualSitesTabProps> = ({
  annualSites,
  convertibleParkSites,
  notesByFeatureId,
  propertyName,
  canEdit,
  onCreateAnnualSite,
  onUpdateFeature,
  onDeleteFeature,
  onRestoreParkFeature,
  onLocateOnMap,
  onStartPlaceAnnualSiteOnMap,
  onNotify,
}) => {
  const precinctOptions = useMemo(
    () => [...BRIDPORT_ENTRANCE_GCPS.map((g) => g.precinct), 'Park-wide'],
    []
  );

  // Filters & sorting
  const [search, setSearch] = useState('');
  const [precinctFilter, setPrecinctFilter] = useState<string>('All');
  const [statusFilter, setStatusFilter] = useState<string>('All');
  const [sortBy, setSortBy] = useState<'code' | 'label' | 'precinct' | 'status'>('code');

  // Add Annual Site form
  const [showAddForm, setShowAddForm] = useState<boolean>(false);
  const [newCode, setNewCode] = useState<string>('');
  const [newLabel, setNewLabel] = useState<string>('');
  const [newPrecinct, setNewPrecinct] = useState<string>(precinctOptions[0] ?? 'Park-wide');
  const [newStatus, setNewStatus] = useState<ParkWorksFeatureStatus>('Active');
  const [newPriority, setNewPriority] = useState<ParkWorksPriority>('Medium');
  const [newLat, setNewLat] = useState<string>(BRIDPORT_PARK_CENTER.lat.toFixed(6));
  const [newLng, setNewLng] = useState<string>(BRIDPORT_PARK_CENTER.lng.toFixed(6));
  const [newNotes, setNewNotes] = useState<string>('');
  const [savingNew, setSavingNew] = useState<boolean>(false);
  const [locatingGps, setLocatingGps] = useState<boolean>(false);

  // Convert existing Powered / Camp Site into an Annual Site
  const [showConvertPanel, setShowConvertPanel] = useState<boolean>(false);
  const [convertSiteId, setConvertSiteId] = useState<string>('');
  const [convertNoteAppend, setConvertNoteAppend] = useState<string>('');
  const [convertingSite, setConvertingSite] = useState<boolean>(false);

  // Inline editing & delete confirmation
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState<FeatureInlinePatch | null>(null);
  const [savingRowId, setSavingRowId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const nextSuggestedCode = useMemo(() => {
    const existingNums = annualSites
      .map((s) => {
        const match = s.code.match(/(\d+)/);
        return match ? Number.parseInt(match[1], 10) : 0;
      })
      .filter((n) => Number.isFinite(n) && n > 0);
    const nextNum = existingNums.length > 0 ? Math.max(...existingNums) + 1 : annualSites.length + 1;
    return `ANN-${String(nextNum).padStart(2, '0')}`;
  }, [annualSites]);

  const sortedConvertibleSites = useMemo(
    () =>
      [...convertibleParkSites].sort((a, b) => {
        if (a.categoryOrType !== b.categoryOrType) {
          return a.categoryOrType === 'Powered Site' ? -1 : 1;
        }
        return NATURAL_COLLATOR.compare(a.code, b.code);
      }),
    [convertibleParkSites]
  );

  const summary = useMemo(() => {
    let activeCount = 0;
    let plannedCount = 0;
    let convertedCount = 0;
    const precincts = new Set<string>();
    for (const site of annualSites) {
      if (site.status === 'Active') activeCount++;
      if (site.status === 'Planned' || site.status === 'In Progress') plannedCount++;
      if (site.kind === 'park') convertedCount++;
      if (site.precinct) precincts.add(site.precinct);
    }
    return {
      total: annualSites.length,
      activeCount,
      plannedCount,
      convertedCount,
      addedCount: annualSites.length - convertedCount,
      precinctCount: precincts.size,
    };
  }, [annualSites]);

  const filteredAnnualSites = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = annualSites.filter((site) => {
      if (precinctFilter !== 'All' && site.precinct !== precinctFilter) return false;
      if (statusFilter !== 'All' && site.status !== statusFilter) return false;
      if (!q) return true;
      const attached = (notesByFeatureId.get(site.id) ?? [])
        .map((n) => `${n.title} ${n.body}`)
        .join(' ');
      return `${site.code} ${site.label} ${site.precinct} ${site.status} ${site.notes} ${attached}`
        .toLowerCase()
        .includes(q);
    });

    return [...list].sort((a, b) => {
      if (sortBy === 'label') return NATURAL_COLLATOR.compare(a.label, b.label);
      if (sortBy === 'precinct') {
        const cmp = a.precinct.localeCompare(b.precinct);
        return cmp !== 0 ? cmp : NATURAL_COLLATOR.compare(a.code, b.code);
      }
      if (sortBy === 'status') {
        const cmp = a.status.localeCompare(b.status);
        return cmp !== 0 ? cmp : NATURAL_COLLATOR.compare(a.code, b.code);
      }
      return NATURAL_COLLATOR.compare(a.code, b.code);
    });
  }, [annualSites, search, precinctFilter, statusFilter, sortBy, notesByFeatureId]);

  const handleOpenAddForm = () => {
    setShowConvertPanel(false);
    if (!showAddForm) {
      setNewCode((prev) => prev || nextSuggestedCode);
      setNewLabel('');
      setNewStatus('Active');
      setNewPriority('Medium');
      setNewLat(BRIDPORT_PARK_CENTER.lat.toFixed(6));
      setNewLng(BRIDPORT_PARK_CENTER.lng.toFixed(6));
      setNewPrecinct(findNearestPrecinct(BRIDPORT_PARK_CENTER.lat, BRIDPORT_PARK_CENTER.lng));
      setNewNotes('');
    }
    setShowAddForm((v) => !v);
  };

  const handleCaptureGps = () => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      onNotify('error', 'GPS geolocation is not available in this browser.');
      return;
    }
    setLocatingGps(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const lat = pos.coords.latitude;
        const lng = pos.coords.longitude;
        setNewLat(lat.toFixed(6));
        setNewLng(lng.toFixed(6));
        setNewPrecinct(findNearestPrecinct(lat, lng));
        setLocatingGps(false);
        onNotify(
          'success',
          `Captured GPS coordinates (${lat.toFixed(6)}, ${lng.toFixed(6)}, ±${Math.round(
            pos.coords.accuracy
          )}m).`
        );
      },
      () => {
        setLocatingGps(false);
        onNotify('error', 'Unable to read GPS position. Check location permissions or place on map.');
      },
      { enableHighAccuracy: true, timeout: 12000 }
    );
  };

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit) {
      onNotify('error', 'Please sign in to add Annual Sites.');
      return;
    }
    const lat = Number.parseFloat(newLat);
    const lng = Number.parseFloat(newLng);
    if (!Number.isFinite(lat) || lat < -90 || lat > 90 || !Number.isFinite(lng) || lng < -180 || lng > 180) {
      onNotify('error', 'Please enter valid numeric latitude and longitude coordinates.');
      return;
    }
    const code = newCode.trim() || nextSuggestedCode;
    const label = newLabel.trim() || `Annual Site ${code}`;
    setSavingNew(true);
    try {
      await onCreateAnnualSite({
        code,
        label,
        status: newStatus,
        priority: newPriority,
        lat,
        lng,
        precinct: newPrecinct || findNearestPrecinct(lat, lng),
        notes: newNotes.trim(),
      });
      setNewCode('');
      setNewLabel('');
      setNewNotes('');
      setShowAddForm(false);
    } finally {
      setSavingNew(false);
    }
  };

  const handleConvertExistingSite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit) {
      onNotify('error', 'Please sign in to convert a site to an Annual Site.');
      return;
    }
    const target = convertibleParkSites.find((s) => s.id === convertSiteId);
    if (!target) {
      onNotify('error', 'Select a Powered Site or Camp Site to convert.');
      return;
    }
    setConvertingSite(true);
    try {
      const combinedNotes = [target.notes.trim(), convertNoteAppend.trim()]
        .filter(Boolean)
        .join('\n');
      await onUpdateFeature(target, {
        code: target.code,
        label: target.label.replace(/Powered Site|Camp Site/i, 'Annual Site'),
        categoryOrType: 'Annual Site',
        status: target.status,
        priority: target.priority,
        geometryType: target.geometryType,
        polygon: target.polygon,
        startDate: target.startDate,
        endDate: target.endDate,
        lat: target.lat,
        lng: target.lng,
        precinct: target.precinct,
        notes: combinedNotes,
      });
      setConvertSiteId('');
      setConvertNoteAppend('');
      setShowConvertPanel(false);
      onNotify('success', `Converted ${target.code} (${target.label}) to an Annual Site.`);
    } finally {
      setConvertingSite(false);
    }
  };

  const beginEditRow = (site: UnifiedParkFeature) => {
    setConfirmDeleteId(null);
    setEditingId(site.id);
    setEditDraft({
      code: site.code,
      label: site.label,
      categoryOrType: 'Annual Site',
      status: site.status,
      priority: site.priority,
      geometryType: site.geometryType,
      polygon: site.polygon,
      startDate: site.startDate,
      endDate: site.endDate,
      lat: site.lat,
      lng: site.lng,
      precinct: site.precinct,
      notes: site.notes,
    });
  };

  const saveEditRow = async (site: UnifiedParkFeature) => {
    if (!editDraft) return;
    if (!editDraft.code.trim() || !editDraft.label.trim()) {
      onNotify('error', 'Site code and name cannot be empty.');
      return;
    }
    setSavingRowId(site.id);
    try {
      await onUpdateFeature(site, editDraft);
      setEditingId(null);
      setEditDraft(null);
    } finally {
      setSavingRowId(null);
    }
  };

  const handleExportGeoJson = () => {
    const target = filteredAnnualSites.length > 0 ? filteredAnnualSites : annualSites;
    if (target.length === 0) {
      onNotify('info', 'Add at least one Annual Site before exporting GeoJSON.');
      return;
    }
    const result = downloadAnnualSitesGeoJson(target, propertyName);
    onNotify('success', `Downloaded ${result.fileName} (${result.totalCount} annual sites).`);
  };

  const handleExportCsv = () => {
    const target = filteredAnnualSites.length > 0 ? filteredAnnualSites : annualSites;
    if (target.length === 0) {
      onNotify('info', 'Add at least one Annual Site before exporting CSV.');
      return;
    }
    const headers = [
      'Site Code',
      'Site Name',
      'Category',
      'Origin',
      'Status',
      'Priority',
      'Precinct',
      'Latitude',
      'Longitude',
      'DMS',
      'Notes',
    ];
    const rows = target.map((s) =>
      [
        s.code,
        s.label,
        'Annual Site',
        s.kind === 'park' ? 'Converted Park Site' : 'Added Annual Site',
        s.status,
        s.priority,
        s.precinct,
        s.lat.toFixed(6),
        s.lng.toFixed(6),
        s.dms,
        s.notes,
      ]
        .map(escapeCsvCell)
        .join(',')
    );
    const csv = [headers.map(escapeCsvCell).join(','), ...rows].join('\r\n');
    const dateSlug = new Date().toISOString().slice(0, 10);
    const fileName = `bridport-annual-sites-${dateSlug}.csv`;
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    onNotify('success', `Downloaded ${fileName} (${target.length} annual sites).`);
  };

  return (
    <div className="lg:flex-1 lg:overflow-y-auto p-3 sm:p-5 bg-studio-canvas">
      <div className="max-w-7xl mx-auto space-y-4">
        {/* Top Header & Actions */}
        <div className="bg-studio-surface border border-studio-border rounded-md p-4 space-y-3">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <span className="w-7 h-7 rounded bg-amber-100 dark:bg-amber-950/60 border border-amber-200 dark:border-amber-800/70 text-amber-700 dark:text-amber-400 inline-flex items-center justify-center shrink-0">
                  <Home className="w-4 h-4" aria-hidden="true" />
                </span>
                <h2 className="text-base font-bold text-studio-ink">Annual Sites</h2>
                <span className="px-2 py-0.5 rounded bg-amber-100 dark:bg-amber-950/60 border border-amber-200 dark:border-amber-800/70 text-amber-800 dark:text-amber-300 font-mono text-xs font-bold tabular-nums">
                  {summary.total}
                </span>
              </div>
              <p className="text-xs text-studio-ink-muted">
                Manage long-term and annual caravan sites separately from short-stay Powered and Camp Sites. Annual Sites appear on the Park Planning Map with amber/gold markers and can be filtered or exported anytime.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={onStartPlaceAnnualSiteOnMap}
                disabled={!canEdit}
                className="h-8 px-3 rounded bg-[#B45309] hover:bg-[#92400E] disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors"
                title="Switch to the map and click where the Annual Site is located"
              >
                <MapPinPlus className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Place on Map</span>
              </button>
              <button
                type="button"
                onClick={handleOpenAddForm}
                disabled={!canEdit}
                className={`h-8 px-3 rounded border text-xs font-semibold inline-flex items-center gap-1.5 transition-colors disabled:opacity-50 ${
                  showAddForm
                    ? 'bg-studio-accent border-studio-accent text-white'
                    : 'bg-studio-surface border-studio-accent text-studio-accent-ink hover:bg-indigo-50 dark:hover:bg-indigo-950/50'
                }`}
              >
                <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{showAddForm ? 'Close Form' : 'Add Annual Site'}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowAddForm(false);
                  setShowConvertPanel((v) => !v);
                }}
                disabled={!canEdit || sortedConvertibleSites.length === 0}
                className={`h-8 px-3 rounded border text-xs font-semibold inline-flex items-center gap-1.5 transition-colors disabled:opacity-50 ${
                  showConvertPanel
                    ? 'bg-slate-900 dark:bg-slate-800 border-studio-border-strong text-white'
                    : 'bg-studio-surface border-studio-border-strong text-studio-ink hover:bg-studio-surface-hover'
                }`}
                title="Reclassify an existing Powered Site or Camp Site into an Annual Site"
              >
                <ArrowRightLeft className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Convert Existing Site</span>
              </button>
              <button
                type="button"
                onClick={handleExportGeoJson}
                disabled={annualSites.length === 0}
                className="h-8 px-2.5 rounded border border-studio-border-strong bg-studio-surface hover:bg-studio-surface-hover disabled:opacity-40 text-xs font-semibold text-studio-ink inline-flex items-center gap-1.5 transition-colors"
                title="Download Annual Sites as GeoJSON"
              >
                <Download className="w-3.5 h-3.5 text-amber-700 dark:text-amber-400" aria-hidden="true" />
                <span>GeoJSON</span>
              </button>
              <button
                type="button"
                onClick={handleExportCsv}
                disabled={annualSites.length === 0}
                className="h-8 px-2.5 rounded border border-studio-border-strong bg-studio-surface hover:bg-studio-surface-hover disabled:opacity-40 text-xs font-semibold text-studio-ink inline-flex items-center gap-1.5 transition-colors"
                title="Download Annual Sites as CSV"
              >
                <Download className="w-3.5 h-3.5 text-studio-accent-ink" aria-hidden="true" />
                <span>CSV</span>
              </button>
            </div>
          </div>

          {/* Summary Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 pt-2 border-t border-studio-border">
            <div className="rounded border border-amber-200 dark:border-amber-800/70 bg-amber-50 dark:bg-amber-950/40 px-3 py-2">
              <div className="text-[11px] font-medium text-amber-800 dark:text-amber-300">Total Annual Sites</div>
              <div className="text-lg font-bold font-mono tabular-nums text-amber-900 dark:text-amber-200">
                {summary.total}
              </div>
            </div>
            <div className="rounded border border-studio-border bg-studio-muted/40 px-3 py-2">
              <div className="text-[11px] font-medium text-studio-ink-muted">Active</div>
              <div className="text-lg font-bold font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                {summary.activeCount}
              </div>
            </div>
            <div className="rounded border border-studio-border bg-studio-muted/40 px-3 py-2">
              <div className="text-[11px] font-medium text-studio-ink-muted">Added / Converted</div>
              <div className="text-lg font-bold font-mono tabular-nums text-studio-ink">
                {summary.addedCount} / {summary.convertedCount}
              </div>
            </div>
            <div className="rounded border border-studio-border bg-studio-muted/40 px-3 py-2">
              <div className="text-[11px] font-medium text-studio-ink-muted">Precincts Represented</div>
              <div className="text-lg font-bold font-mono tabular-nums text-studio-accent-ink">
                {summary.precinctCount}
              </div>
            </div>
          </div>
        </div>

        {/* Inline Add Annual Site Form */}
        {showAddForm && (
          <form
            onSubmit={(e) => void handleCreateSubmit(e)}
            className="bg-studio-surface border-2 border-[#B45309] rounded-md p-4 space-y-3 text-xs shadow-xs"
          >
            <div className="flex items-center justify-between gap-2 border-b border-studio-border pb-2">
              <div className="flex items-center gap-2">
                <Home className="w-4 h-4 text-amber-700 dark:text-amber-400" aria-hidden="true" />
                <h3 className="text-sm font-bold text-studio-ink">Add New Annual Site</h3>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={onStartPlaceAnnualSiteOnMap}
                  className="h-7 px-2.5 rounded border border-amber-200 dark:border-amber-800/70 bg-amber-50 dark:bg-amber-950/40 hover:bg-amber-100 dark:hover:bg-amber-950/60 text-amber-800 dark:text-amber-300 font-semibold inline-flex items-center gap-1"
                >
                  <MapPinPlus className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Or Click Location on Map</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowAddForm(false)}
                  className="p-1 rounded hover:bg-studio-muted text-studio-ink-muted"
                  aria-label="Close form"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <label className="block space-y-1">
                <span className="font-semibold text-studio-ink">Site Number / Code *</span>
                <input
                  type="text"
                  required
                  maxLength={24}
                  value={newCode}
                  onChange={(e) => setNewCode(e.target.value)}
                  placeholder="e.g. ANN-01 or A1"
                  className="w-full h-8 px-2.5 rounded border border-studio-border font-mono text-studio-ink"
                />
              </label>

              <label className="block space-y-1 sm:col-span-2 lg:col-span-1">
                <span className="font-semibold text-studio-ink">Site Name / Label *</span>
                <input
                  type="text"
                  required
                  maxLength={140}
                  value={newLabel}
                  onChange={(e) => setNewLabel(e.target.value)}
                  placeholder="e.g. Annual Site 1 — North Foreshore"
                  className="w-full h-8 px-2.5 rounded border border-studio-border text-studio-ink"
                />
              </label>

              <label className="block space-y-1">
                <span className="font-semibold text-studio-ink">Precinct</span>
                <select
                  value={newPrecinct}
                  onChange={(e) => setNewPrecinct(e.target.value)}
                  className="w-full h-8 px-2 rounded border border-studio-border bg-studio-surface text-studio-ink"
                >
                  {precinctOptions.map((p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  ))}
                </select>
              </label>

              <div className="grid grid-cols-2 gap-2">
                <label className="block space-y-1">
                  <span className="font-semibold text-studio-ink">Status</span>
                  <select
                    value={newStatus}
                    onChange={(e) => setNewStatus(e.target.value as ParkWorksFeatureStatus)}
                    className="w-full h-8 px-2 rounded border border-studio-border bg-studio-surface text-studio-ink"
                  >
                    {PARK_WORKS_FEATURE_STATUSES.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="block space-y-1">
                  <span className="font-semibold text-studio-ink">Priority</span>
                  <select
                    value={newPriority}
                    onChange={(e) => setNewPriority(e.target.value as ParkWorksPriority)}
                    className="w-full h-8 px-2 rounded border border-studio-border bg-studio-surface text-studio-ink"
                  >
                    {PARK_WORKS_PRIORITIES.map((p) => (
                      <option key={p} value={p}>
                        {p}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
              <label className="block space-y-1">
                <span className="font-semibold text-studio-ink">Latitude (WGS84) *</span>
                <input
                  type="text"
                  required
                  value={newLat}
                  onChange={(e) => setNewLat(e.target.value)}
                  className="w-full h-8 px-2.5 rounded border border-studio-border font-mono text-studio-ink"
                />
              </label>
              <label className="block space-y-1">
                <span className="font-semibold text-studio-ink">Longitude (WGS84) *</span>
                <input
                  type="text"
                  required
                  value={newLng}
                  onChange={(e) => setNewLng(e.target.value)}
                  className="w-full h-8 px-2.5 rounded border border-studio-border font-mono text-studio-ink"
                />
              </label>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleCaptureGps}
                  disabled={locatingGps}
                  className="h-8 px-2.5 rounded border border-studio-border bg-studio-muted/40 hover:bg-studio-muted text-studio-ink font-semibold inline-flex items-center gap-1"
                >
                  <Crosshair className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" aria-hidden="true" />
                  <span>{locatingGps ? 'Locating…' : 'Use My GPS'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setNewLat(BRIDPORT_PARK_CENTER.lat.toFixed(6));
                    setNewLng(BRIDPORT_PARK_CENTER.lng.toFixed(6));
                    setNewPrecinct(
                      findNearestPrecinct(BRIDPORT_PARK_CENTER.lat, BRIDPORT_PARK_CENTER.lng)
                    );
                  }}
                  className="h-8 px-2.5 rounded border border-studio-border bg-studio-surface hover:bg-studio-surface-hover text-studio-ink-secondary font-medium"
                >
                  Park Centre
                </button>
              </div>
            </div>

            <label className="block space-y-1">
              <span className="font-semibold text-studio-ink">
                Annual Site Notes (Occupant, Van/Annex, Power/Water, Agreement Details)
              </span>
              <textarea
                rows={2}
                maxLength={4000}
                value={newNotes}
                onChange={(e) => setNewNotes(e.target.value)}
                placeholder="Optional site details, power meter, water connection, occupant notes or access details…"
                className="w-full px-2.5 py-1.5 rounded border border-studio-border text-studio-ink"
              />
            </label>

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setShowAddForm(false)}
                className="h-8 px-3 rounded border border-studio-border bg-studio-surface hover:bg-studio-muted text-studio-ink-secondary font-semibold"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingNew}
                className="h-8 px-4 rounded bg-[#B45309] hover:bg-[#92400E] disabled:opacity-50 text-white font-semibold inline-flex items-center gap-1.5"
              >
                <Save className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{savingNew ? 'Saving…' : 'Save Annual Site'}</span>
              </button>
            </div>
          </form>
        )}

        {/* Convert Existing Park Site to Annual Site Panel */}
        {showConvertPanel && (
          <form
            onSubmit={(e) => void handleConvertExistingSite(e)}
            className="bg-studio-surface border border-studio-accent rounded-md p-4 space-y-3 text-xs shadow-xs"
          >
            <div className="flex items-center justify-between gap-2 border-b border-studio-border pb-2">
              <div className="flex items-center gap-2">
                <ArrowRightLeft className="w-4 h-4 text-studio-accent-ink" aria-hidden="true" />
                <h3 className="text-sm font-bold text-studio-ink">
                  Convert Existing Powered / Camp Site to Annual Site
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowConvertPanel(false)}
                className="p-1 rounded hover:bg-studio-muted text-studio-ink-muted"
                aria-label="Close convert panel"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-studio-ink-muted">
              Keeps the site&apos;s exact georeferenced map coordinates and reclassifies it as an{' '}
              <strong className="text-amber-800 dark:text-amber-300">Annual Site</strong>. You can revert it back to its original site category at any time.
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="block space-y-1">
                <span className="font-semibold text-studio-ink">Select Existing Site *</span>
                <select
                  required
                  value={convertSiteId}
                  onChange={(e) => setConvertSiteId(e.target.value)}
                  className="w-full h-8 px-2 rounded border border-studio-border bg-studio-surface text-studio-ink"
                >
                  <option value="">Choose a Powered Site or Camp Site…</option>
                  {sortedConvertibleSites.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.code} — {s.label} ({s.categoryOrType} · {s.precinct})
                    </option>
                  ))}
                </select>
              </label>
              <label className="block space-y-1">
                <span className="font-semibold text-studio-ink">Optional Annual Site Note</span>
                <input
                  type="text"
                  value={convertNoteAppend}
                  onChange={(e) => setConvertNoteAppend(e.target.value)}
                  placeholder="e.g. Converted to Annual Site — meter / agreement note"
                  className="w-full h-8 px-2.5 rounded border border-studio-border text-studio-ink"
                />
              </label>
            </div>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowConvertPanel(false)}
                className="h-8 px-3 rounded border border-studio-border bg-studio-surface hover:bg-studio-muted text-studio-ink-secondary font-semibold"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={convertingSite || !convertSiteId}
                className="h-8 px-4 rounded bg-studio-accent hover:bg-slate-800 dark:hover:bg-slate-700 disabled:opacity-50 text-white font-semibold inline-flex items-center gap-1.5"
              >
                <Check className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{convertingSite ? 'Converting…' : 'Convert to Annual Site'}</span>
              </button>
            </div>
          </form>
        )}

        {/* Filter & Search Toolbar */}
        <div className="bg-studio-surface border border-studio-border rounded-md p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search
                className="w-3.5 h-3.5 text-studio-ink-muted absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search site number, name, precinct, notes…"
                className="h-8 w-64 pl-8 pr-2.5 rounded border border-studio-border text-studio-ink"
              />
            </div>
            <select
              aria-label="Filter Annual Sites by precinct"
              value={precinctFilter}
              onChange={(e) => setPrecinctFilter(e.target.value)}
              className="h-8 px-2 rounded border border-studio-border bg-studio-surface text-studio-ink"
            >
              <option value="All">All Precincts</option>
              {precinctOptions.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
            <select
              aria-label="Filter Annual Sites by status"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="h-8 px-2 rounded border border-studio-border bg-studio-surface text-studio-ink"
            >
              <option value="All">All Statuses</option>
              {PARK_BASE_FEATURE_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
            <select
              aria-label="Sort Annual Sites"
              value={sortBy}
              onChange={(e) =>
                setSortBy(e.target.value as 'code' | 'label' | 'precinct' | 'status')
              }
              className="h-8 px-2 rounded border border-studio-border bg-studio-surface text-studio-ink"
            >
              <option value="code">Sort: Site Number</option>
              <option value="label">Sort: Site Name</option>
              <option value="precinct">Sort: Precinct</option>
              <option value="status">Sort: Status</option>
            </select>
          </div>

          <span className="font-mono text-[11px] text-studio-ink-muted tabular-nums">
            Showing {filteredAnnualSites.length} of {annualSites.length} Annual Site
            {annualSites.length === 1 ? '' : 's'}
          </span>
        </div>

        {/* Annual Sites List / Empty State */}
        {annualSites.length === 0 ? (
          <div className="bg-studio-surface border border-dashed border-studio-border-strong rounded-md p-10 text-center space-y-3">
            <div className="w-11 h-11 rounded-md bg-amber-100 dark:bg-amber-950/60 border border-amber-200 dark:border-amber-800/70 text-amber-700 dark:text-amber-400 inline-flex items-center justify-center mx-auto">
              <Home className="w-5 h-5" aria-hidden="true" />
            </div>
            <div className="space-y-1 max-w-md mx-auto">
              <h3 className="text-sm font-bold text-studio-ink">No Annual Sites Added Yet</h3>
              <p className="text-xs text-studio-ink-muted">
                Add Annual Sites by clicking directly on the Park Planning Map, entering coordinates manually, or converting an existing Powered or Camp Site.
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
              <button
                type="button"
                onClick={onStartPlaceAnnualSiteOnMap}
                disabled={!canEdit}
                className="h-8 px-3.5 rounded bg-[#B45309] hover:bg-[#92400E] disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <MapPinPlus className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Place Annual Site on Map</span>
              </button>
              <button
                type="button"
                onClick={handleOpenAddForm}
                disabled={!canEdit}
                className="h-8 px-3.5 rounded border border-studio-accent bg-studio-surface hover:bg-indigo-50 dark:hover:bg-indigo-950/50 disabled:opacity-50 text-studio-accent-ink text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Add Annual Site Manually</span>
              </button>
            </div>
          </div>
        ) : filteredAnnualSites.length === 0 ? (
          <div className="bg-studio-surface border border-studio-border rounded-md p-8 text-center text-xs text-studio-ink-muted">
            No Annual Sites match your current search or filter criteria.
          </div>
        ) : (
          <div className="bg-studio-surface border border-studio-border rounded-md overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-studio-muted/40 border-b border-studio-border text-[11px] font-semibold text-studio-ink-muted uppercase tracking-wider">
                  <th className="py-2.5 px-3">Site</th>
                  <th className="py-2.5 px-3">Name &amp; Notes</th>
                  <th className="py-2.5 px-3">Precinct</th>
                  <th className="py-2.5 px-3">Status</th>
                  <th className="py-2.5 px-3">Coordinates</th>
                  <th className="py-2.5 px-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-studio-border">
                {filteredAnnualSites.map((site) => {
                  const isEditing = editingId === site.id && editDraft !== null;
                  const noteCount = notesByFeatureId.get(site.id)?.length ?? 0;

                  if (isEditing && editDraft) {
                    return (
                      <tr key={site.id} className="bg-amber-50/70 dark:bg-amber-950/35">
                        <td className="py-2.5 px-3 align-top">
                          <input
                            type="text"
                            value={editDraft.code}
                            onChange={(e) =>
                              setEditDraft({ ...editDraft, code: e.target.value })
                            }
                            className="w-24 h-7 px-2 rounded border border-studio-border bg-studio-surface font-mono text-xs text-studio-ink"
                            aria-label="Site code"
                          />
                        </td>
                        <td className="py-2.5 px-3 align-top space-y-1.5 min-w-[220px]">
                          <input
                            type="text"
                            value={editDraft.label}
                            onChange={(e) =>
                              setEditDraft({ ...editDraft, label: e.target.value })
                            }
                            className="w-full h-7 px-2 rounded border border-studio-border bg-studio-surface text-xs text-studio-ink"
                            aria-label="Site name"
                          />
                          <textarea
                            rows={2}
                            value={editDraft.notes}
                            onChange={(e) =>
                              setEditDraft({ ...editDraft, notes: e.target.value })
                            }
                            placeholder="Annual site notes…"
                            className="w-full px-2 py-1 rounded border border-studio-border bg-studio-surface text-xs text-studio-ink"
                            aria-label="Site notes"
                          />
                        </td>
                        <td className="py-2.5 px-3 align-top">
                          <select
                            value={editDraft.precinct}
                            onChange={(e) =>
                              setEditDraft({ ...editDraft, precinct: e.target.value })
                            }
                            className="h-7 px-2 rounded border border-studio-border bg-studio-surface text-xs text-studio-ink"
                            aria-label="Precinct"
                          >
                            {precinctOptions.map((p) => (
                              <option key={p} value={p}>
                                {p}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="py-2.5 px-3 align-top space-y-1">
                          <select
                            value={editDraft.status}
                            onChange={(e) =>
                              setEditDraft({
                                ...editDraft,
                                status: e.target.value as ParkBaseFeatureStatus,
                              })
                            }
                            className="w-full h-7 px-2 rounded border border-studio-border bg-studio-surface text-xs text-studio-ink"
                            aria-label="Status"
                          >
                            {PARK_BASE_FEATURE_STATUSES.map((s) => (
                              <option key={s} value={s}>
                                {s}
                              </option>
                            ))}
                          </select>
                          <select
                            value={editDraft.priority}
                            onChange={(e) =>
                              setEditDraft({
                                ...editDraft,
                                priority: e.target.value as ParkWorksPriority,
                              })
                            }
                            className="w-full h-7 px-2 rounded border border-studio-border bg-studio-surface text-xs text-studio-ink"
                            aria-label="Priority"
                          >
                            {PARK_WORKS_PRIORITIES.map((p) => (
                              <option key={p} value={p}>
                                {p}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="py-2.5 px-3 align-top space-y-1">
                          <input
                            type="number"
                            step="0.000001"
                            value={editDraft.lat}
                            onChange={(e) =>
                              setEditDraft({
                                ...editDraft,
                                lat: Number.parseFloat(e.target.value) || editDraft.lat,
                              })
                            }
                            className="w-28 h-7 px-2 rounded border border-studio-border bg-studio-surface font-mono text-[11px]"
                            aria-label="Latitude"
                          />
                          <input
                            type="number"
                            step="0.000001"
                            value={editDraft.lng}
                            onChange={(e) =>
                              setEditDraft({
                                ...editDraft,
                                lng: Number.parseFloat(e.target.value) || editDraft.lng,
                              })
                            }
                            className="w-28 h-7 px-2 rounded border border-studio-border bg-studio-surface font-mono text-[11px]"
                            aria-label="Longitude"
                          />
                        </td>
                        <td className="py-2.5 px-3 align-top text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              disabled={savingRowId === site.id}
                              onClick={() => void saveEditRow(site)}
                              className="h-7 px-2.5 rounded bg-[#B45309] hover:bg-[#92400E] disabled:opacity-50 text-white font-semibold inline-flex items-center gap-1"
                            >
                              <Save className="w-3 h-3" aria-hidden="true" />
                              <span>Save</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setEditingId(null);
                                setEditDraft(null);
                              }}
                              className="h-7 px-2 rounded border border-studio-border bg-studio-surface text-studio-ink-secondary"
                            >
                              Cancel
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  }

                  return (
                    <tr key={site.id} className="hover:bg-studio-surface-hover transition-colors">
                      <td className="py-2.5 px-3 align-top whitespace-nowrap">
                        <div className="flex items-center gap-2">
                          <span className="px-2 py-0.5 rounded bg-[#B45309] border border-amber-200 dark:border-amber-800/70 text-white font-mono font-bold text-[11px] shadow-xs">
                            {site.code}
                          </span>
                        </div>
                        <div className="text-[10px] text-studio-ink-muted mt-1">
                          {site.kind === 'park' ? 'Converted Site' : 'Added Site'}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 align-top">
                        <div className="font-semibold text-studio-ink">{site.label}</div>
                        {site.notes && (
                          <p className="text-[11px] text-studio-ink-secondary mt-0.5 whitespace-pre-line line-clamp-3">
                            {site.notes}
                          </p>
                        )}
                        {noteCount > 0 && (
                          <span className="inline-block mt-1 text-[10px] font-semibold text-amber-700 dark:text-amber-400">
                            {noteCount} attached works note{noteCount === 1 ? '' : 's'}
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 align-top text-studio-ink-secondary whitespace-nowrap">
                        {site.precinct}
                      </td>
                      <td className="py-2.5 px-3 align-top whitespace-nowrap">
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded border text-[11px] font-semibold ${statusPillClasses(
                            site.status
                          )}`}
                        >
                          {site.status}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 align-top font-mono text-[11px] text-studio-ink-secondary whitespace-nowrap">
                        <div>
                          {site.lat.toFixed(6)}, {site.lng.toFixed(6)}
                        </div>
                        <div className="text-[10px] text-studio-ink-muted">{site.dms}</div>
                      </td>
                      <td className="py-2.5 px-3 align-top text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => onLocateOnMap(site)}
                            className="h-7 px-2 rounded border border-studio-border bg-studio-surface hover:bg-indigo-50 dark:hover:bg-indigo-950/50 text-studio-accent-ink font-semibold inline-flex items-center gap-1"
                            title="Show this Annual Site on the Park Planning Map"
                          >
                            <MapPin className="w-3 h-3" aria-hidden="true" />
                            <span>Map</span>
                          </button>
                          {canEdit && (
                            <button
                              type="button"
                              onClick={() => beginEditRow(site)}
                              className="h-7 px-2 rounded border border-studio-border bg-studio-surface hover:bg-studio-muted text-studio-ink inline-flex items-center gap-1"
                              title="Edit Annual Site"
                            >
                              <Edit3 className="w-3 h-3" aria-hidden="true" />
                              <span>Edit</span>
                            </button>
                          )}
                          {canEdit && site.kind === 'park' && (
                            <button
                              type="button"
                              onClick={() => void onRestoreParkFeature(site.id)}
                              className="h-7 px-2 rounded border border-studio-border bg-studio-surface hover:bg-amber-50 dark:hover:bg-amber-950/50 text-amber-800 dark:text-amber-300 inline-flex items-center gap-1"
                              title="Revert this site back to its original Powered/Camp Site category"
                            >
                              <RotateCcw className="w-3 h-3" aria-hidden="true" />
                              <span>Revert</span>
                            </button>
                          )}
                          {canEdit && site.kind === 'custom' && (
                            confirmDeleteId === site.id ? (
                              <div className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setConfirmDeleteId(null);
                                    void onDeleteFeature(site);
                                  }}
                                  className="h-7 px-2 rounded bg-[#B91C1C] hover:bg-[#991B1B] text-white font-semibold"
                                >
                                  Confirm
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteId(null)}
                                  className="h-7 px-2 rounded border border-studio-border bg-studio-surface text-studio-ink-secondary"
                                >
                                  No
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(site.id)}
                                className="h-7 px-2 rounded border border-red-200 dark:border-red-800/70 bg-studio-surface hover:bg-red-50 dark:hover:bg-red-950/50 text-red-700 dark:text-red-400 inline-flex items-center"
                                title="Delete Annual Site"
                                aria-label={`Delete ${site.label}`}
                              >
                                <Trash2 className="w-3 h-3" aria-hidden="true" />
                              </button>
                            )
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
