import React, { useMemo, useState } from 'react';
import ExcelJS from 'exceljs';
import {
  Calendar,
  CheckCircle2,
  Circle,
  Download,
  Edit3,
  FileSpreadsheet,
  Flag,
  MapPin,
  Pentagon,
  Plus,
  RotateCcw,
  Route,
  Save,
  Trash2,
  X,
} from 'lucide-react';
import {
  BRIDPORT_ENTRANCE_GCPS,
  BRIDPORT_PARK_CENTER,
  formatLatLngDms,
  type BridportFeatureCategory,
} from '../data/bridportParkGeoref';
import {
  PARK_BASE_FEATURE_STATUSES,
  PARK_FEATURE_CATEGORIES,
  PARK_WORKS_FEATURE_STATUSES,
  PARK_WORKS_FEATURE_TYPES,
  PARK_WORKS_PRIORITIES,
  computePolygonAreaSqM,
  computePolylineLengthMeters,
  formatFeatureScheduleLabel,
  getFeatureScheduleState,
  type LatLngPoint,
  type ParkBaseFeatureStatus,
  type ParkFeatureGeometryType,
  type ParkWorksFeatureStatus,
  type ParkWorksFeatureType,
  type ParkWorksNote,
  type ParkWorksPriority,
} from '../services/parkPlanningService';
import {
  buildShortStayNoteEntries,
  formatArrivalDepartureLabel,
  getOperationalStatusSummaryLabel,
  type SiteOperationalStatus,
} from '../utils/parkOccupancyMatcher';

export interface UnifiedParkFeature {
  id: string;
  kind: 'park' | 'custom';
  code: string;
  label: string;
  categoryOrType: string;
  status: ParkBaseFeatureStatus;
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
  isControlPoint?: boolean;
  isModifiedOverride?: boolean;
  updatedByName?: string;
  updatedAt?: string;
}

export interface FeatureInlinePatch {
  code: string;
  label: string;
  categoryOrType: string;
  status: ParkBaseFeatureStatus;
  priority: ParkWorksPriority;
  geometryType?: ParkFeatureGeometryType;
  polygon?: LatLngPoint[];
  startDate: string;
  endDate: string;
  lat: number;
  lng: number;
  precinct: string;
  notes: string;
}

interface ParkFeatureListPanelProps {
  features: UnifiedParkFeature[];
  deletedParkFeatures: UnifiedParkFeature[];
  notesByFeatureId: Map<string, ParkWorksNote[]>;
  occupancyByFeatureId: Map<string, SiteOperationalStatus>;
  briefingDate: string;
  mapViewDate: string;
  onToggleDone: (feature: UnifiedParkFeature) => Promise<void>;
  onTogglePriority: (feature: UnifiedParkFeature) => Promise<void>;
  onUpdateFeature: (feature: UnifiedParkFeature, patch: FeatureInlinePatch) => Promise<void>;
  onDeleteFeature: (feature: UnifiedParkFeature) => Promise<void>;
  onRestoreParkFeature: (baseFeatureId: string) => Promise<void>;
  onCreateFeatureDirect: (input: {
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
    precinct: string;
    notes: string;
  }) => Promise<void>;
  onBulkUpdate: (
    targets: UnifiedParkFeature[],
    patch: { status?: ParkBaseFeatureStatus; priority?: ParkWorksPriority }
  ) => Promise<void>;
  onBulkDelete: (targets: UnifiedParkFeature[]) => Promise<void>;
  onLocateOnMap: (feature: UnifiedParkFeature) => void;
  onStartPlaceOnMap: () => void;
  onStartDrawAreaOnMap: () => void;
  onStartDrawLineOnMap?: () => void;
  onNotify: (tone: 'success' | 'info' | 'error', text: string) => void;
}

const NATURAL_COLLATOR = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });
const PRIORITY_RANK: Record<ParkWorksPriority, number> = {
  Urgent: 0,
  High: 1,
  Medium: 2,
  Low: 3,
};

function escapeCsvCell(value: string): string {
  const cleaned = value.replace(/\r?\n/g, ' ').trim();
  const safe = /^[=+\-@\t\r]/.test(cleaned) ? `'${cleaned}` : cleaned;
  return `"${safe.replace(/"/g, '""')}"`;
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function triggerBlobDownload(fileName: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
}

function isHighPriority(priority: ParkWorksPriority): boolean {
  return priority === 'High' || priority === 'Urgent';
}

function statusColorClass(status: string): string {
  switch (status) {
    case 'Completed':
      return 'text-emerald-700 dark:text-emerald-400';
    case 'In Progress':
      return 'text-blue-700 dark:text-blue-400';
    case 'On Hold':
      return 'text-amber-700 dark:text-amber-400';
    case 'Planned':
      return 'text-studio-accent-ink';
    default:
      return 'text-studio-ink-secondary';
  }
}

function priorityColorClass(priority: ParkWorksPriority): string {
  switch (priority) {
    case 'Urgent':
      return 'text-red-700 dark:text-red-400 font-bold';
    case 'High':
      return 'text-orange-700 dark:text-orange-400 font-semibold';
    case 'Medium':
      return 'text-studio-accent-ink font-medium';
    default:
      return 'text-studio-ink-muted';
  }
}

function occupancyBadgeClasses(status: SiteOperationalStatus): string {
  switch (status.primaryStatus) {
    case 'turnover':
      return 'bg-purple-100 dark:bg-purple-950/60 border-purple-300 dark:border-purple-700 text-purple-700 dark:text-purple-400';
    case 'arriving-pending':
      return 'bg-orange-50 dark:bg-orange-950/40 border-orange-200 dark:border-orange-800/70 text-orange-700 dark:text-orange-400';
    case 'arriving-checked-in':
      return 'bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-800/70 text-red-700 dark:text-red-400';
    case 'departing-due':
    case 'departing-checked-out':
      return 'bg-studio-muted border-studio-border-strong text-studio-ink-secondary';
    case 'occupied':
    default:
      return 'bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-800/70 text-red-700 dark:text-red-400';
  }
}

export const ParkFeatureListPanel: React.FC<ParkFeatureListPanelProps> = ({
  features,
  deletedParkFeatures,
  notesByFeatureId,
  occupancyByFeatureId,
  briefingDate,
  mapViewDate,
  onToggleDone,
  onTogglePriority,
  onUpdateFeature,
  onDeleteFeature,
  onRestoreParkFeature,
  onCreateFeatureDirect,
  onBulkUpdate,
  onBulkDelete,
  onLocateOnMap,
  onStartPlaceOnMap,
  onStartDrawAreaOnMap,
  onStartDrawLineOnMap,
  onNotify,
}) => {
  const [search, setSearch] = useState('');
  const [scopeFilter, setScopeFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<string>('All');
  const [priorityFilter, setPriorityFilter] = useState<string>('All');
  const [sortBy, setSortBy] = useState<'priority' | 'code' | 'label' | 'status' | 'type'>('priority');

  // Row selection for bulk actions & selective downloads
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());

  // Inline edit state
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState<FeatureInlinePatch | null>(null);
  const [savingRowId, setSavingRowId] = useState<string | null>(null);

  // Inline 2-step delete confirmation
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [confirmBulkDelete, setConfirmBulkDelete] = useState<boolean>(false);
  const [busyBulk, setBusyBulk] = useState<boolean>(false);

  // Quick-add new feature inline form
  const [showAddForm, setShowAddForm] = useState<boolean>(false);
  const [newCode, setNewCode] = useState<string>('');
  const [newLabel, setNewLabel] = useState<string>('');
  const [newType, setNewType] = useState<ParkWorksFeatureType>('Works Zone');
  const [newStatus, setNewStatus] = useState<ParkWorksFeatureStatus>('Planned');
  const [newPriority, setNewPriority] = useState<ParkWorksPriority>('Medium');
  const [newNoDates, setNewNoDates] = useState<boolean>(true);
  const [newStartDate, setNewStartDate] = useState<string>('');
  const [newEndDate, setNewEndDate] = useState<string>('');
  const [newPrecinct, setNewPrecinct] = useState<string>('Park-wide');
  const [newLat, setNewLat] = useState<string>(BRIDPORT_PARK_CENTER.lat.toFixed(6));
  const [newLng, setNewLng] = useState<string>(BRIDPORT_PARK_CENTER.lng.toFixed(6));
  const [newNotes, setNewNotes] = useState<string>('');
  const [creatingFeature, setCreatingFeature] = useState<boolean>(false);

  // Deleted features restore panel toggle
  const [showDeletedDrawer, setShowDeletedDrawer] = useState<boolean>(false);
  const [exportingXlsx, setExportingXlsx] = useState<boolean>(false);

  const precinctOptions = useMemo(() => BRIDPORT_ENTRANCE_GCPS.map((g) => g.precinct), []);

  const summary = useMemo(() => {
    let customCount = 0;
    let areaCount = 0;
    let lineCount = 0;
    let scheduledCount = 0;
    let priorityCount = 0;
    let doneCount = 0;
    let editedParkCount = 0;
    let occupiedCount = 0;
    let arrivingCount = 0;
    let departingCount = 0;
    let poweredCount = 0;
    let campCount = 0;
    let annualCount = 0;
    for (const f of features) {
      if (f.kind === 'custom') customCount++;
      if (f.geometryType === 'area') areaCount++;
      if (f.geometryType === 'line') lineCount++;
      if (f.startDate || f.endDate) scheduledCount++;
      if (f.kind === 'park' && f.isModifiedOverride) editedParkCount++;
      if (f.categoryOrType === 'Powered Site') poweredCount++;
      if (f.categoryOrType === 'Camp Site') campCount++;
      if (f.categoryOrType === 'Annual Site') annualCount++;
      if (f.status === 'Completed') {
        doneCount++;
      } else if (isHighPriority(f.priority)) {
        priorityCount++;
      }
      const occ = occupancyByFeatureId.get(f.id);
      if (occ) {
        if (occ.isShortStayOccupied) occupiedCount++;
        if (occ.arrivals.length > 0) arrivingCount++;
        if (occ.departures.length > 0) departingCount++;
      }
    }
    return {
      total: features.length,
      customCount,
      areaCount,
      lineCount,
      scheduledCount,
      editedParkCount,
      priorityCount,
      doneCount,
      occupiedCount,
      arrivingCount,
      departingCount,
      poweredCount,
      campCount,
      annualCount,
    };
  }, [features, occupancyByFeatureId]);

  const filteredFeatures = useMemo(() => {
    if (scopeFilter === 'none') return [];
    const q = search.trim().toLowerCase();
    const list = features.filter((f) => {
      const occ = occupancyByFeatureId.get(f.id);
      if (scopeFilter === 'custom' && f.kind !== 'custom') return false;
      if (scopeFilter === 'areas' && f.geometryType !== 'area') return false;
      if (scopeFilter === 'lines' && f.geometryType !== 'line') return false;
      if (scopeFilter === 'points' && f.geometryType !== 'point') return false;
      if (scopeFilter === 'scheduled' && !f.startDate && !f.endDate) return false;
      if (scopeFilter === 'occupied' && !occ?.isShortStayOccupied) return false;
      if (scopeFilter === 'arriving' && !(occ && occ.arrivals.length > 0)) return false;
      if (scopeFilter === 'departing' && !(occ && occ.departures.length > 0)) return false;
      if (scopeFilter === 'priority' && !isHighPriority(f.priority)) return false;
      if (scopeFilter === 'done' && f.status !== 'Completed') return false;
      if (scopeFilter === 'open' && f.status === 'Completed') return false;
      if (scopeFilter === 'modified' && !(f.kind === 'custom' || f.isModifiedOverride)) return false;
      if (scopeFilter === 'Entrance' && f.categoryOrType !== 'Entrance') return false;
      if (
        scopeFilter === 'all-sites' &&
        f.categoryOrType !== 'Powered Site' &&
        f.categoryOrType !== 'Camp Site' &&
        f.categoryOrType !== 'Annual Site'
      ) {
        return false;
      }
      if (scopeFilter === 'Powered Site' && f.categoryOrType !== 'Powered Site') return false;
      if (scopeFilter === 'Camp Site' && f.categoryOrType !== 'Camp Site') return false;
      if (scopeFilter === 'Annual Site' && f.categoryOrType !== 'Annual Site') return false;
      if (
        scopeFilter === 'Facilities & Cabin' &&
        f.categoryOrType !== 'Facility' &&
        f.categoryOrType !== 'Cabin'
      ) {
        return false;
      }

      if (statusFilter !== 'All' && f.status !== statusFilter) return false;
      if (priorityFilter !== 'All' && f.priority !== priorityFilter) return false;

      if (!q) return true;
      const attached = (notesByFeatureId.get(f.id) ?? [])
        .map((n) => `${n.title} ${n.body}`)
        .join(' ');
      const occText = occ
        ? [
            getOperationalStatusSummaryLabel(occ),
            ...buildShortStayNoteEntries(occ, briefingDate).map((e) => e.formattedSummary),
            ...occ.shortStayGuests.map((g) => `${g.name} ${g.stayDates} ${g.note}`),
            ...occ.arrivals.map((a) => `${a.guestName} ${a.note}`),
            ...occ.departures.map((d) => d.guestName),
          ].join(' ')
        : '';
      return `${f.code} ${f.label} ${f.categoryOrType} ${f.geometryType} ${f.status} ${f.priority} ${f.startDate} ${f.endDate} ${f.precinct} ${f.notes} ${attached} ${occText}`
        .toLowerCase()
        .includes(q);
    });

    return [...list].sort((a, b) => {
      if (sortBy === 'priority') {
        const aDone = a.status === 'Completed' ? 1 : 0;
        const bDone = b.status === 'Completed' ? 1 : 0;
        if (aDone !== bDone) return aDone - bDone;
        const pr = PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority];
        if (pr !== 0) return pr;
        if (a.kind !== b.kind) return a.kind === 'custom' ? -1 : 1;
        return NATURAL_COLLATOR.compare(a.code, b.code);
      }
      if (sortBy === 'label') {
        return NATURAL_COLLATOR.compare(a.label, b.label);
      }
      if (sortBy === 'status') {
        const cmp = a.status.localeCompare(b.status);
        if (cmp !== 0) return cmp;
        return NATURAL_COLLATOR.compare(a.code, b.code);
      }
      if (sortBy === 'type') {
        const cmp = a.categoryOrType.localeCompare(b.categoryOrType);
        if (cmp !== 0) return cmp;
        return NATURAL_COLLATOR.compare(a.code, b.code);
      }
      return NATURAL_COLLATOR.compare(a.code, b.code);
    });
  }, [
    features,
    search,
    scopeFilter,
    statusFilter,
    priorityFilter,
    sortBy,
    notesByFeatureId,
    occupancyByFeatureId,
    briefingDate,
  ]);

  const selectedFeatures = useMemo(
    () => filteredFeatures.filter((f) => selectedIds.has(f.id)),
    [filteredFeatures, selectedIds]
  );

  const exportTargetFeatures = selectedFeatures.length > 0 ? selectedFeatures : filteredFeatures;

  const allVisibleSelected =
    filteredFeatures.length > 0 && filteredFeatures.every((f) => selectedIds.has(f.id));

  const toggleSelectAllVisible = () => {
    if (allVisibleSelected) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(filteredFeatures.map((f) => f.id)));
    }
  };

  const toggleSelectOne = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  const beginInlineEdit = (feature: UnifiedParkFeature) => {
    setConfirmDeleteId(null);
    setEditingId(feature.id);
    setEditDraft({
      code: feature.code,
      label: feature.label,
      categoryOrType: feature.categoryOrType,
      status: feature.status,
      priority: feature.priority,
      geometryType: feature.geometryType,
      polygon: feature.polygon,
      startDate: feature.startDate,
      endDate: feature.endDate,
      lat: feature.lat,
      lng: feature.lng,
      precinct: feature.precinct,
      notes: feature.notes,
    });
  };

  const saveInlineEdit = async (feature: UnifiedParkFeature) => {
    if (!editDraft) return;
    if (!editDraft.label.trim()) {
      onNotify('error', 'Feature name cannot be empty.');
      return;
    }
    setSavingRowId(feature.id);
    try {
      await onUpdateFeature(feature, editDraft);
      setEditingId(null);
      setEditDraft(null);
    } finally {
      setSavingRowId(null);
    }
  };

  const handleQuickCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const lat = Number.parseFloat(newLat);
    const lng = Number.parseFloat(newLng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      onNotify('error', 'Please enter valid numeric latitude and longitude.');
      return;
    }
    if (!newLabel.trim()) {
      onNotify('error', 'Please enter a name for the new feature.');
      return;
    }
    setCreatingFeature(true);
    try {
      await onCreateFeatureDirect({
        code: newCode.trim() || `WK-${String(summary.customCount + 1).padStart(2, '0')}`,
        label: newLabel.trim(),
        featureType: newType,
        status: newStatus,
        priority: newPriority,
        geometryType: 'point',
        polygon: [],
        startDate: newNoDates ? '' : newStartDate,
        endDate: newNoDates ? '' : newEndDate,
        lat,
        lng,
        precinct: newPrecinct,
        notes: newNotes.trim(),
      });
      setNewCode('');
      setNewLabel('');
      setNewNotes('');
      setNewNoDates(true);
      setNewStartDate('');
      setNewEndDate('');
      setShowAddForm(false);
    } finally {
      setCreatingFeature(false);
    }
  };

  const handleDownloadCsv = () => {
    if (exportTargetFeatures.length === 0) {
      onNotify('info', 'No features in the current list to download.');
      return;
    }
    const headers = [
      'Code',
      'Label',
      'Shape',
      'Area (m2)',
      'Source',
      'Category / Type',
      'Status',
      'Done',
      'Priority',
      'Start Date',
      'Finish Date',
      'Visibility',
      'Live Stay / Today Status',
      'Short Stay Arrival / Departure & Notes',
      'Precinct',
      'Latitude',
      'Longitude',
      'DMS',
      'Notes',
      'Attached Notes Count',
      'Last Updated By',
    ];
    const rows = exportTargetFeatures.map((f) => {
      const noteCount = notesByFeatureId.get(f.id)?.length ?? 0;
      const areaSqM = f.geometryType === 'area' ? Math.round(computePolygonAreaSqM(f.polygon)) : 0;
      const occ = occupancyByFeatureId.get(f.id);
      const staySummary = occ
        ? buildShortStayNoteEntries(occ, briefingDate)
            .map((e) => e.formattedSummary)
            .join(' | ')
        : '';
      return [
        f.code,
        f.label,
        f.geometryType === 'area'
          ? `Area (${f.polygon.length} pts)`
          : f.geometryType === 'line'
          ? `Line (${f.polygon.length} pts)`
          : 'Point',
        areaSqM > 0 ? String(areaSqM) : '',
        f.kind === 'custom'
          ? 'Custom Works Feature'
          : f.isModifiedOverride
          ? 'Park Feature (Edited)'
          : 'Park Feature',
        f.categoryOrType,
        f.status,
        f.status === 'Completed' ? 'Yes' : 'No',
        f.priority,
        f.startDate,
        f.endDate,
        formatFeatureScheduleLabel(f.startDate, f.endDate),
        occ ? getOperationalStatusSummaryLabel(occ) : '',
        staySummary,
        f.precinct,
        f.lat.toFixed(6),
        f.lng.toFixed(6),
        f.dms,
        f.notes,
        String(noteCount),
        f.updatedByName ?? '',
      ]
        .map(escapeCsvCell)
        .join(',');
    });
    const csv = [headers.map(escapeCsvCell).join(','), ...rows].join('\r\n');
    const dateSlug = new Date().toISOString().slice(0, 10);
    const filename = `bridport-park-features-${dateSlug}.csv`;
    triggerBlobDownload(filename, new Blob([csv], { type: 'text/csv;charset=utf-8;' }));
    onNotify('success', `Downloaded ${filename} (${exportTargetFeatures.length} features).`);
  };

  const handleDownloadExcel = async () => {
    if (exportTargetFeatures.length === 0) {
      onNotify('info', 'No features in the current list to download.');
      return;
    }
    setExportingXlsx(true);
    try {
      const workbook = new ExcelJS.Workbook();
      workbook.creator = 'HBA Admin Hub — Park Planning Map';
      workbook.created = new Date();

      const sheet = workbook.addWorksheet('Park Features');
      sheet.columns = [
        { header: 'Code', key: 'code', width: 12 },
        { header: 'Feature Name', key: 'label', width: 30 },
        { header: 'Shape', key: 'shape', width: 14 },
        { header: 'Area (m²)', key: 'areaSqM', width: 12 },
        { header: 'Source', key: 'source', width: 20 },
        { header: 'Category / Type', key: 'type', width: 20 },
        { header: 'Status', key: 'status', width: 14 },
        { header: 'Done', key: 'done', width: 8 },
        { header: 'Priority', key: 'priority', width: 12 },
        { header: 'Start Date', key: 'startDate', width: 13 },
        { header: 'Finish Date', key: 'endDate', width: 13 },
        { header: 'Visibility', key: 'visibility', width: 24 },
        { header: 'Live Stay / Today', key: 'liveStay', width: 24 },
        { header: 'Short Stay Dates & Notes', key: 'shortStayNotes', width: 42 },
        { header: 'Precinct', key: 'precinct', width: 28 },
        { header: 'Latitude', key: 'lat', width: 14 },
        { header: 'Longitude', key: 'lng', width: 14 },
        { header: 'DMS Coordinates', key: 'dms', width: 28 },
        { header: 'Notes', key: 'notes', width: 42 },
        { header: 'Attached Notes', key: 'noteCount', width: 14 },
      ];

      sheet.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
      sheet.getRow(1).fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: 'FF2F3B69' },
      };

      for (const f of exportTargetFeatures) {
        const noteCount = notesByFeatureId.get(f.id)?.length ?? 0;
        const areaSqM = f.geometryType === 'area' ? Math.round(computePolygonAreaSqM(f.polygon)) : null;
        const occ = occupancyByFeatureId.get(f.id);
        const shortStayNotes = occ
          ? buildShortStayNoteEntries(occ, briefingDate)
              .map((e) => e.formattedSummary)
              .join(' | ')
          : '';
        const row = sheet.addRow({
          code: f.code,
          label: f.label,
          shape:
            f.geometryType === 'area'
              ? `Area (${f.polygon.length} pts)`
              : f.geometryType === 'line'
              ? `Line (${f.polygon.length} pts)`
              : 'Point',
          areaSqM: areaSqM ?? '',
          source:
            f.kind === 'custom'
              ? 'Custom Works Feature'
              : f.isModifiedOverride
              ? 'Park Feature (Edited)'
              : 'Park Feature',
          type: f.categoryOrType,
          status: f.status,
          done: f.status === 'Completed' ? 'Yes' : 'No',
          priority: f.priority,
          startDate: f.startDate || '',
          endDate: f.endDate || '',
          visibility: formatFeatureScheduleLabel(f.startDate, f.endDate),
          liveStay: occ ? getOperationalStatusSummaryLabel(occ) : '',
          shortStayNotes,
          precinct: f.precinct,
          lat: Number(f.lat.toFixed(6)),
          lng: Number(f.lng.toFixed(6)),
          dms: f.dms,
          notes: f.notes,
          noteCount,
        });
        if (f.status === 'Completed') {
          row.getCell('status').font = { color: { argb: 'FF15803D' }, bold: true };
        }
        if (f.priority === 'Urgent') {
          row.getCell('priority').font = { color: { argb: 'FFB91C1C' }, bold: true };
        } else if (f.priority === 'High') {
          row.getCell('priority').font = { color: { argb: 'FFC2410C' }, bold: true };
        }
      }

      const exportedIds = new Set(exportTargetFeatures.map((f) => f.id));
      const relatedNotes: ParkWorksNote[] = [];
      for (const id of exportedIds) {
        const list = notesByFeatureId.get(id);
        if (list) relatedNotes.push(...list);
      }

      if (relatedNotes.length > 0) {
        const notesSheet = workbook.addWorksheet('Attached Works Notes');
        notesSheet.columns = [
          { header: 'Feature Code', key: 'featureCode', width: 14 },
          { header: 'Feature Name', key: 'featureLabel', width: 26 },
          { header: 'Note Title', key: 'title', width: 28 },
          { header: 'Work Type', key: 'workType', width: 20 },
          { header: 'Status', key: 'status', width: 14 },
          { header: 'Priority', key: 'priority', width: 12 },
          { header: 'Target Date', key: 'targetDate', width: 14 },
          { header: 'Details', key: 'body', width: 48 },
          { header: 'Author', key: 'author', width: 20 },
        ];
        notesSheet.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
        notesSheet.getRow(1).fill = {
          type: 'pattern',
          pattern: 'solid',
          fgColor: { argb: 'FF2F3B69' },
        };
        for (const n of relatedNotes) {
          notesSheet.addRow({
            featureCode: n.featureCode,
            featureLabel: n.featureLabel,
            title: n.title,
            workType: n.workType,
            status: n.status,
            priority: n.priority,
            targetDate: n.targetDate || '',
            body: n.body,
            author: n.createdByName,
          });
        }
      }

      const buffer = await workbook.xlsx.writeBuffer();
      const dateSlug = new Date().toISOString().slice(0, 10);
      const filename = `bridport-park-features-${dateSlug}.xlsx`;
      triggerBlobDownload(
        filename,
        new Blob([buffer], {
          type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        })
      );
      onNotify(
        'success',
        `Downloaded Excel workbook ${filename} (${exportTargetFeatures.length} features).`
      );
    } catch {
      onNotify('error', 'Unable to generate Excel file. Try CSV download instead.');
    } finally {
      setExportingXlsx(false);
    }
  };

  const handleDownloadKml = () => {
    if (exportTargetFeatures.length === 0) {
      onNotify('info', 'No features in the current list to download.');
      return;
    }
    const placemarks = exportTargetFeatures
      .map((f) => {
        const attached = notesByFeatureId.get(f.id) ?? [];
        const occ = occupancyByFeatureId.get(f.id);
        const areaSqM = f.geometryType === 'area' ? Math.round(computePolygonAreaSqM(f.polygon)) : 0;
        const lineMeters = f.geometryType === 'line' ? Math.round(computePolylineLengthMeters(f.polygon)) : 0;
        const stayLines = occ
          ? buildShortStayNoteEntries(occ, briefingDate).map(
              (e) => `[Short Stay] ${e.formattedSummary}`
            )
          : [];
        const desc = [
          `Type: ${f.categoryOrType} (${
            f.geometryType === 'area'
              ? `Area · ${areaSqM} m²`
              : f.geometryType === 'line'
              ? `Line · ${lineMeters} m`
              : 'Point'
          })`,
          `Status: ${f.status} | Priority: ${f.priority}`,
          `Schedule: ${formatFeatureScheduleLabel(f.startDate, f.endDate)}`,
          occ ? `Live Stay: ${getOperationalStatusSummaryLabel(occ)}` : '',
          ...stayLines,
          `Precinct: ${f.precinct}`,
          `DMS: ${f.dms}`,
          f.notes ? `Notes: ${f.notes}` : '',
          ...attached.map((n) => `[${n.status} · ${n.priority}] ${n.title}: ${n.body}`),
        ]
          .filter(Boolean)
          .join('\n');

        let geometryXml = `      <Point>
        <altitudeMode>clampToGround</altitudeMode>
        <coordinates>${f.lng.toFixed(6)},${f.lat.toFixed(6)},0</coordinates>
      </Point>`;

        if (f.geometryType === 'area' && f.polygon.length >= 3) {
          const ring = [...f.polygon, f.polygon[0]]
            .map((pt) => `${pt.lng.toFixed(6)},${pt.lat.toFixed(6)},0`)
            .join(' ');
          geometryXml = `      <Polygon>
        <altitudeMode>clampToGround</altitudeMode>
        <outerBoundaryIs>
          <LinearRing>
            <coordinates>${ring}</coordinates>
          </LinearRing>
        </outerBoundaryIs>
      </Polygon>`;
        } else if (f.geometryType === 'line' && f.polygon.length >= 2) {
          const coords = f.polygon
            .map((pt) => `${pt.lng.toFixed(6)},${pt.lat.toFixed(6)},0`)
            .join(' ');
          geometryXml = `      <LineString>
        <tessellate>1</tessellate>
        <altitudeMode>clampToGround</altitudeMode>
        <coordinates>${coords}</coordinates>
      </LineString>`;
        }

        return `    <Placemark>
      <name>${escapeXml(`${f.code} — ${f.label}`)}</name>
      <description>${escapeXml(desc)}</description>
      <ExtendedData>
        <Data name="code"><value>${escapeXml(f.code)}</value></Data>
        <Data name="geometryType"><value>${escapeXml(f.geometryType)}</value></Data>
        <Data name="type"><value>${escapeXml(f.categoryOrType)}</value></Data>
        <Data name="status"><value>${escapeXml(f.status)}</value></Data>
        <Data name="priority"><value>${escapeXml(f.priority)}</value></Data>
        <Data name="startDate"><value>${escapeXml(f.startDate)}</value></Data>
        <Data name="endDate"><value>${escapeXml(f.endDate)}</value></Data>
        <Data name="precinct"><value>${escapeXml(f.precinct)}</value></Data>
      </ExtendedData>
${geometryXml}
    </Placemark>`;
      })
      .join('\n');

    const kml = `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
  <Document>
    <name>Bridport Park Planning — Feature List (${exportTargetFeatures.length})</name>
${placemarks}
  </Document>
</kml>`;

    const dateSlug = new Date().toISOString().slice(0, 10);
    const filename = `bridport-park-features-${dateSlug}.kml`;
    triggerBlobDownload(
      filename,
      new Blob([kml], { type: 'application/vnd.google-earth.kml+xml' })
    );
    onNotify('success', `Downloaded ${filename} (${exportTargetFeatures.length} features).`);
  };

  const handleDownloadJson = () => {
    if (exportTargetFeatures.length === 0) {
      onNotify('info', 'No features in the current list to download.');
      return;
    }
    const payload = {
      exportedAt: new Date().toISOString(),
      park: 'Bridport Seaside Caravan Park, Tasmania',
      featureCount: exportTargetFeatures.length,
      features: exportTargetFeatures.map((f) => ({
        ...f,
        areaSqM: f.geometryType === 'area' ? Math.round(computePolygonAreaSqM(f.polygon)) : 0,
        attachedNotes: notesByFeatureId.get(f.id) ?? [],
        liveOperationalStatus: occupancyByFeatureId.get(f.id)
          ? getOperationalStatusSummaryLabel(occupancyByFeatureId.get(f.id)!)
          : null,
        shortStayNotes: occupancyByFeatureId.get(f.id)
          ? buildShortStayNoteEntries(occupancyByFeatureId.get(f.id)!, briefingDate)
          : [],
      })),
    };
    const dateSlug = new Date().toISOString().slice(0, 10);
    const filename = `bridport-park-features-${dateSlug}.json`;
    triggerBlobDownload(
      filename,
      new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' })
    );
    onNotify('success', `Downloaded ${filename} (${exportTargetFeatures.length} features).`);
  };

  return (
    <div className="lg:flex-1 lg:overflow-y-auto p-3 sm:p-5 bg-studio-canvas">
      <div className="max-w-7xl mx-auto space-y-4">
        {/* KPI Summary Strip */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <button
            type="button"
            onClick={() => setScopeFilter('all')}
            className={`text-left bg-studio-surface border rounded-md p-3.5 transition-colors ${
              scopeFilter === 'all' ? 'border-studio-accent' : 'border-studio-border hover:bg-studio-surface-hover'
            }`}
          >
            <div className="text-[11px] font-semibold text-studio-ink-muted">Total Mapped Features</div>
            <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-studio-ink">
              {summary.total}
            </div>
            <div className="mt-0.5 text-[11px] text-studio-ink-muted">
              {summary.customCount} custom ({summary.areaCount} areas) · {summary.scheduledCount}{' '}
              dated
            </div>
          </button>

          <button
            type="button"
            onClick={() => setScopeFilter(scopeFilter === 'priority' ? 'all' : 'priority')}
            className={`text-left bg-studio-surface border rounded-md p-3.5 transition-colors ${
              scopeFilter === 'priority' ? 'border-[#C2410C]' : 'border-studio-border hover:bg-studio-surface-hover'
            }`}
          >
            <div className="text-[11px] font-semibold text-studio-ink-muted">Open Priority Features</div>
            <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-orange-700 dark:text-orange-400">
              {summary.priorityCount}
            </div>
            <div className="mt-0.5 text-[11px] text-studio-ink-muted">
              {summary.doneCount} marked done
            </div>
          </button>

          <button
            type="button"
            onClick={() => setScopeFilter(scopeFilter === 'occupied' ? 'all' : 'occupied')}
            className={`text-left bg-studio-surface border rounded-md p-3.5 transition-colors ${
              scopeFilter === 'occupied' ? 'border-red-600 dark:border-red-500' : 'border-studio-border hover:bg-studio-surface-hover'
            }`}
          >
            <div className="text-[11px] font-semibold text-studio-ink-muted">Live Guest &amp; Today Sites</div>
            <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-red-600 dark:text-red-400">
              {summary.occupiedCount}
            </div>
            <div className="mt-0.5 text-[11px] text-studio-ink-muted">
              <span className="text-orange-600 dark:text-orange-400 font-semibold">{summary.arrivingCount} arriving</span> ·{' '}
              <span className="text-studio-ink-secondary font-semibold">{summary.departingCount} departing</span>{' '}
              today
            </div>
          </button>

          <div className="bg-studio-surface border border-studio-border rounded-md p-3.5 flex flex-col justify-between gap-2">
            <div className="text-[11px] font-semibold text-studio-ink-muted">Add Point, Line or Area</div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={onStartPlaceOnMap}
                className="flex-1 h-8 px-2 rounded bg-studio-accent hover:bg-studio-accent-hover text-white text-[11px] font-semibold inline-flex items-center justify-center gap-1 whitespace-nowrap"
              >
                <MapPin className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Point</span>
              </button>
              {onStartDrawLineOnMap && (
                <button
                  type="button"
                  onClick={onStartDrawLineOnMap}
                  className="flex-1 h-8 px-2 rounded bg-[#0284C7] hover:bg-[#0369A1] text-white text-[11px] font-semibold inline-flex items-center justify-center gap-1 whitespace-nowrap"
                >
                  <Route className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Line</span>
                </button>
              )}
              <button
                type="button"
                onClick={onStartDrawAreaOnMap}
                className="flex-1 h-8 px-2 rounded bg-[#0F766E] hover:bg-[#0D625B] text-white text-[11px] font-semibold inline-flex items-center justify-center gap-1 whitespace-nowrap"
              >
                <Pentagon className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Area</span>
              </button>
              <button
                type="button"
                onClick={() => setShowAddForm((v) => !v)}
                className="h-8 px-2 rounded border border-studio-border-strong bg-studio-muted/60 hover:bg-studio-muted text-studio-accent-ink text-[11px] font-semibold inline-flex items-center justify-center gap-1 whitespace-nowrap"
                title="Add point feature directly in list"
              >
                <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Form</span>
              </button>
            </div>
          </div>
        </div>

        {/* Inline Create Feature Form */}
        {showAddForm && (
          <form
            onSubmit={(e) => void handleQuickCreateSubmit(e)}
            className="bg-studio-surface border border-studio-accent rounded-md p-4 space-y-3 text-xs"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-studio-ink">Add New Point Feature to List &amp; Map</h2>
              <button
                type="button"
                onClick={() => setShowAddForm(false)}
                className="text-studio-ink-muted hover:text-studio-ink"
                aria-label="Close add feature form"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5">
              <label className="space-y-1">
                <span className="font-semibold text-studio-ink-secondary">Code</span>
                <input
                  type="text"
                  maxLength={24}
                  value={newCode}
                  onChange={(e) => setNewCode(e.target.value)}
                  placeholder={`WK-${String(summary.customCount + 1).padStart(2, '0')}`}
                  className="w-full h-8 px-2 rounded border border-studio-border font-mono text-studio-ink"
                />
              </label>
              <label className="lg:col-span-2 space-y-1">
                <span className="font-semibold text-studio-ink-secondary">Feature Name</span>
                <input
                  type="text"
                  required
                  maxLength={140}
                  value={newLabel}
                  onChange={(e) => setNewLabel(e.target.value)}
                  placeholder="e.g. Replace water tap stand — Entrance 3"
                  className="w-full h-8 px-2 rounded border border-studio-border text-studio-ink"
                />
              </label>
              <label className="space-y-1">
                <span className="font-semibold text-studio-ink-secondary">Type</span>
                <select
                  value={newType}
                  onChange={(e) => setNewType(e.target.value as ParkWorksFeatureType)}
                  className="w-full h-8 px-2 rounded border border-studio-border bg-studio-surface text-studio-ink"
                >
                  {PARK_WORKS_FEATURE_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
              </label>
              <label className="space-y-1">
                <span className="font-semibold text-studio-ink-secondary">Status</span>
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
              <label className="space-y-1">
                <span className="font-semibold text-studio-ink-secondary">Priority</span>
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

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5">
              <label className="lg:col-span-2 space-y-1">
                <span className="font-semibold text-studio-ink-secondary">Precinct</span>
                <select
                  value={newPrecinct}
                  onChange={(e) => setNewPrecinct(e.target.value)}
                  className="w-full h-8 px-2 rounded border border-studio-border bg-studio-surface text-studio-ink"
                >
                  <option value="Park-wide">Park-wide</option>
                  {precinctOptions.map((p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  ))}
                </select>
              </label>
              <label className="space-y-1">
                <span className="font-semibold text-studio-ink-secondary">Latitude</span>
                <input
                  type="number"
                  step="0.000001"
                  required
                  value={newLat}
                  onChange={(e) => setNewLat(e.target.value)}
                  className="w-full h-8 px-2 rounded border border-studio-border font-mono tabular-nums text-studio-ink"
                />
              </label>
              <label className="space-y-1">
                <span className="font-semibold text-studio-ink-secondary">Longitude</span>
                <input
                  type="number"
                  step="0.000001"
                  required
                  value={newLng}
                  onChange={(e) => setNewLng(e.target.value)}
                  className="w-full h-8 px-2 rounded border border-studio-border font-mono tabular-nums text-studio-ink"
                />
              </label>
              <label className="lg:col-span-2 space-y-1">
                <span className="font-semibold text-studio-ink-secondary">Notes</span>
                <input
                  type="text"
                  maxLength={4000}
                  value={newNotes}
                  onChange={(e) => setNewNotes(e.target.value)}
                  placeholder="Scope, materials, or contractor notes…"
                  className="w-full h-8 px-2 rounded border border-studio-border text-studio-ink"
                />
              </label>
            </div>

            {/* Schedule Visibility Dates */}
            <div className="bg-studio-muted/60 border border-studio-border rounded p-3 flex flex-wrap items-center justify-between gap-3">
              <label className="inline-flex items-center gap-2 font-semibold text-studio-ink cursor-pointer">
                <input
                  type="checkbox"
                  checked={newNoDates}
                  onChange={(e) => {
                    const checked = e.target.checked;
                    setNewNoDates(checked);
                    if (checked) {
                      setNewStartDate('');
                      setNewEndDate('');
                    }
                  }}
                  className="accent-[#2F3B69]"
                />
                <span>No dates assigned — keep visible until removed</span>
              </label>
              <div className="flex flex-wrap items-center gap-2">
                <label className="inline-flex items-center gap-1.5">
                  <span className="text-[11px] font-semibold text-studio-ink-secondary">Start Date</span>
                  <input
                    type="date"
                    disabled={newNoDates}
                    value={newStartDate}
                    onChange={(e) => {
                      setNewStartDate(e.target.value);
                      if (e.target.value) setNewNoDates(false);
                    }}
                    className="h-7 px-2 rounded border border-studio-border bg-studio-surface text-studio-ink disabled:bg-studio-muted disabled:text-studio-ink-muted font-mono text-[11px]"
                  />
                </label>
                <label className="inline-flex items-center gap-1.5">
                  <span className="text-[11px] font-semibold text-studio-ink-secondary">Finish Date</span>
                  <input
                    type="date"
                    disabled={newNoDates}
                    value={newEndDate}
                    onChange={(e) => {
                      setNewEndDate(e.target.value);
                      if (e.target.value) setNewNoDates(false);
                    }}
                    className="h-7 px-2 rounded border border-studio-border bg-studio-surface text-studio-ink disabled:bg-studio-muted disabled:text-studio-ink-muted font-mono text-[11px]"
                  />
                </label>
              </div>
            </div>

            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => {
                  setShowAddForm(false);
                  onStartDrawAreaOnMap();
                }}
                className="text-[11px] font-semibold text-teal-700 dark:text-teal-400 hover:underline inline-flex items-center gap-1"
              >
                <Pentagon className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Need to outline a zone instead? Draw an Area on the Map →</span>
              </button>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowAddForm(false)}
                  className="h-8 px-3 rounded border border-studio-border bg-studio-surface text-studio-ink-secondary font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={creatingFeature}
                  className="h-8 px-4 rounded bg-studio-accent hover:bg-studio-accent-hover disabled:opacity-50 text-white font-semibold"
                >
                  {creatingFeature ? 'Adding…' : 'Add Feature'}
                </button>
              </div>
            </div>
          </form>
        )}

        {/* Filter & Download Toolbar */}
        <div className="bg-studio-surface border border-studio-border rounded-md p-3.5 space-y-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search code, feature name, guest, dates, notes…"
                className="h-8 w-60 px-2.5 rounded border border-studio-border text-studio-ink"
              />
              <select
                aria-label="Filter feature scope"
                value={scopeFilter}
                onChange={(e) => setScopeFilter(e.target.value)}
                className="h-8 px-2 rounded border border-studio-border bg-studio-surface text-studio-ink"
              >
                <option value="all">All Features ({features.length})</option>
                <option value="none">No Features (Layers Only)</option>
                <option value="custom">Custom Works Features ({summary.customCount})</option>
                <option value="areas">Area Polygons ({summary.areaCount})</option>
                <option value="lines">Lines / Paths ({summary.lineCount})</option>
                <option value="points">
                  Point Features ({features.length - summary.areaCount - summary.lineCount})
                </option>
                <option value="scheduled">Scheduled (With Dates) ({summary.scheduledCount})</option>
                <option value="occupied">Short Stay Occupied ({summary.occupiedCount})</option>
                <option value="arriving">Arriving Today ({summary.arrivingCount})</option>
                <option value="departing">Departing Today ({summary.departingCount})</option>
                <option value="modified">
                  Custom &amp; Edited Park Features ({summary.customCount + summary.editedParkCount})
                </option>
                <option value="priority">Priority Features (High / Urgent)</option>
                <option value="open">Open / Not Done</option>
                <option value="done">Marked Done ({summary.doneCount})</option>
                <option value="Entrance">Entrances 1–6</option>
                <option value="all-sites">
                  All Sites — Powered, Camp &amp; Annual (
                  {summary.poweredCount + summary.campCount + summary.annualCount})
                </option>
                <option value="Powered Site">Powered Sites ({summary.poweredCount})</option>
                <option value="Camp Site">Camp Sites ({summary.campCount})</option>
                <option value="Annual Site">Annual Sites ({summary.annualCount})</option>
                <option value="Facilities & Cabin">Facilities &amp; Cabin</option>
              </select>
              <select
                aria-label="Filter status"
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
                aria-label="Filter priority"
                value={priorityFilter}
                onChange={(e) => setPriorityFilter(e.target.value)}
                className="h-8 px-2 rounded border border-studio-border bg-studio-surface text-studio-ink"
              >
                <option value="All">All Priorities</option>
                {PARK_WORKS_PRIORITIES.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </select>
              <select
                aria-label="Sort feature list"
                value={sortBy}
                onChange={(e) =>
                  setSortBy(e.target.value as 'priority' | 'code' | 'label' | 'status' | 'type')
                }
                className="h-8 px-2 rounded border border-studio-border bg-studio-surface text-studio-ink"
              >
                <option value="priority">Sort: Priority &amp; Active First</option>
                <option value="code">Sort: Code (A–Z / 1–9)</option>
                <option value="label">Sort: Name (A–Z)</option>
                <option value="status">Sort: Status</option>
                <option value="type">Sort: Category / Type</option>
              </select>
            </div>

            {/* Download Controls */}
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] text-studio-ink-muted font-medium mr-1 whitespace-nowrap">
                Download{' '}
                {selectedFeatures.length > 0
                  ? `${selectedFeatures.length} selected`
                  : `${filteredFeatures.length} listed`}
                :
              </span>
              <button
                type="button"
                disabled={exportingXlsx || exportTargetFeatures.length === 0}
                onClick={() => void handleDownloadExcel()}
                className="h-8 px-2.5 rounded bg-studio-accent hover:bg-studio-accent-hover disabled:opacity-40 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{exportingXlsx ? 'Building…' : 'Excel (.xlsx)'}</span>
              </button>
              <button
                type="button"
                disabled={exportTargetFeatures.length === 0}
                onClick={handleDownloadCsv}
                className="h-8 px-2.5 rounded border border-studio-border-strong bg-studio-surface hover:bg-studio-surface-hover disabled:opacity-40 text-studio-ink text-xs font-semibold inline-flex items-center gap-1 whitespace-nowrap shrink-0"
              >
                <Download className="w-3.5 h-3.5 text-studio-accent-ink" aria-hidden="true" />
                <span>CSV</span>
              </button>
              <button
                type="button"
                disabled={exportTargetFeatures.length === 0}
                onClick={handleDownloadKml}
                className="h-8 px-2.5 rounded border border-studio-border-strong bg-studio-surface hover:bg-studio-surface-hover disabled:opacity-40 text-studio-ink text-xs font-semibold inline-flex items-center gap-1 whitespace-nowrap shrink-0"
              >
                <Download className="w-3.5 h-3.5 text-studio-accent-ink" aria-hidden="true" />
                <span>KML</span>
              </button>
              <button
                type="button"
                disabled={exportTargetFeatures.length === 0}
                onClick={handleDownloadJson}
                className="h-8 px-2.5 rounded border border-studio-border-strong bg-studio-surface hover:bg-studio-surface-hover disabled:opacity-40 text-studio-ink text-xs font-semibold inline-flex items-center gap-1 whitespace-nowrap shrink-0"
              >
                <Download className="w-3.5 h-3.5 text-studio-accent-ink" aria-hidden="true" />
                <span>JSON</span>
              </button>
            </div>
          </div>

          {/* Bulk Selection Action Bar */}
          {selectedFeatures.length > 0 && (
            <div className="pt-2.5 border-t border-studio-border flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold text-studio-accent-ink font-mono tabular-nums">
                  {selectedFeatures.length} selected
                </span>
                <button
                  type="button"
                  disabled={busyBulk}
                  onClick={async () => {
                    setBusyBulk(true);
                    try {
                      await onBulkUpdate(selectedFeatures, { status: 'Completed' });
                    } finally {
                      setBusyBulk(false);
                    }
                  }}
                  className="h-7 px-2.5 rounded border border-emerald-200 dark:border-emerald-800/70 bg-emerald-50 dark:bg-emerald-950/40 hover:bg-emerald-100 dark:hover:bg-emerald-950/60 text-emerald-700 dark:text-emerald-400 font-semibold inline-flex items-center gap-1 whitespace-nowrap"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Mark Done</span>
                </button>
                <button
                  type="button"
                  disabled={busyBulk}
                  onClick={async () => {
                    setBusyBulk(true);
                    try {
                      await onBulkUpdate(selectedFeatures, { status: 'Planned' });
                    } finally {
                      setBusyBulk(false);
                    }
                  }}
                  className="h-7 px-2.5 rounded border border-studio-border bg-studio-surface hover:bg-studio-surface-hover text-studio-ink font-semibold whitespace-nowrap"
                >
                  Reopen
                </button>
                <button
                  type="button"
                  disabled={busyBulk}
                  onClick={async () => {
                    setBusyBulk(true);
                    try {
                      await onBulkUpdate(selectedFeatures, { priority: 'High' });
                    } finally {
                      setBusyBulk(false);
                    }
                  }}
                  className="h-7 px-2.5 rounded border border-orange-200 dark:border-orange-800/70 bg-orange-50 dark:bg-orange-950/40 hover:bg-orange-100 dark:hover:bg-orange-950/60 text-orange-700 dark:text-orange-400 font-semibold inline-flex items-center gap-1 whitespace-nowrap"
                >
                  <Flag className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Mark Priority</span>
                </button>
                <button
                  type="button"
                  disabled={busyBulk}
                  onClick={async () => {
                    setBusyBulk(true);
                    try {
                      await onBulkUpdate(selectedFeatures, { priority: 'Medium' });
                    } finally {
                      setBusyBulk(false);
                    }
                  }}
                  className="h-7 px-2.5 rounded border border-studio-border bg-studio-surface hover:bg-studio-surface-hover text-studio-ink-secondary font-semibold whitespace-nowrap"
                >
                  Clear Priority
                </button>
                {confirmBulkDelete ? (
                  <div className="inline-flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={busyBulk}
                      onClick={async () => {
                        setBusyBulk(true);
                        try {
                          await onBulkDelete(selectedFeatures);
                          setSelectedIds(new Set());
                          setConfirmBulkDelete(false);
                        } finally {
                          setBusyBulk(false);
                        }
                      }}
                      className="h-7 px-2.5 rounded bg-[#B91C1C] text-white font-semibold whitespace-nowrap"
                    >
                      Confirm Delete ({selectedFeatures.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmBulkDelete(false)}
                      className="h-7 px-2 rounded border border-studio-border bg-studio-surface text-studio-ink-secondary font-semibold"
                    >
                      Cancel
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled={busyBulk}
                    onClick={() => setConfirmBulkDelete(true)}
                    className="h-7 px-2.5 rounded border border-red-200 dark:border-red-800/70 bg-red-50 dark:bg-red-950/40 hover:bg-red-100 dark:hover:bg-red-950/60 text-red-700 dark:text-red-400 font-semibold inline-flex items-center gap-1 whitespace-nowrap"
                  >
                    <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Delete Selected</span>
                  </button>
                )}
              </div>
              <button
                type="button"
                onClick={() => {
                  setSelectedIds(new Set());
                  setConfirmBulkDelete(false);
                }}
                className="text-[11px] font-semibold text-studio-ink-muted hover:text-studio-ink"
              >
                Clear selection
              </button>
            </div>
          )}
        </div>

        {/* Editable Feature List Table */}
        <div className="bg-studio-surface border border-studio-border rounded-md overflow-hidden">
          <div className="px-4 py-2.5 bg-studio-muted/60 border-b border-studio-border flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-bold text-studio-ink">
              Editable Park Feature List ({filteredFeatures.length} shown · Map Date {mapViewDate})
            </span>
            {deletedParkFeatures.length > 0 && (
              <button
                type="button"
                onClick={() => setShowDeletedDrawer((v) => !v)}
                className="text-[11px] font-semibold text-studio-accent-ink hover:underline inline-flex items-center gap-1"
              >
                <RotateCcw className="w-3 h-3" aria-hidden="true" />
                <span>
                  {showDeletedDrawer ? 'Hide' : 'Restore'} Deleted Park Features (
                  {deletedParkFeatures.length})
                </span>
              </button>
            )}
          </div>

          {showDeletedDrawer && deletedParkFeatures.length > 0 && (
            <div className="px-4 py-3 bg-amber-50 dark:bg-amber-950/40 border-b border-amber-200 dark:border-amber-800/70 space-y-2 text-xs">
              <div className="font-semibold text-amber-800 dark:text-amber-300">
                Deleted Built-In Park Features (click Restore to bring back to the map &amp; list)
              </div>
              <div className="flex flex-wrap gap-2">
                {deletedParkFeatures.map((df) => (
                  <button
                    key={df.id}
                    type="button"
                    onClick={() => void onRestoreParkFeature(df.id)}
                    className="h-7 px-2.5 rounded border border-[#F59E0B] bg-studio-surface hover:bg-amber-100 dark:hover:bg-amber-950/60 text-amber-800 dark:text-amber-300 text-[11px] font-semibold inline-flex items-center gap-1.5"
                  >
                    <RotateCcw className="w-3 h-3" aria-hidden="true" />
                    <span>
                      {df.code} — {df.label}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {filteredFeatures.length === 0 ? (
            <div className="p-8 text-center text-xs text-studio-ink-muted">
              No features match your current filters. Clear filters or add a new feature above.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="bg-studio-muted/60 border-b border-studio-border text-[11px] text-studio-ink-muted">
                    <th className="py-2.5 pl-4 pr-2 w-8">
                      <input
                        type="checkbox"
                        aria-label="Select all visible features"
                        checked={allVisibleSelected}
                        onChange={toggleSelectAllVisible}
                        className="accent-[#2F3B69]"
                      />
                    </th>
                    <th className="py-2.5 px-2 font-semibold whitespace-nowrap">Done</th>
                    <th className="py-2.5 px-2 font-semibold whitespace-nowrap">Priority</th>
                    <th className="py-2.5 px-3 font-semibold whitespace-nowrap">Feature</th>
                    <th className="py-2.5 px-3 font-semibold whitespace-nowrap">Type / Shape</th>
                    <th className="py-2.5 px-3 font-semibold whitespace-nowrap">Assigned Dates</th>
                    <th className="py-2.5 px-3 font-semibold whitespace-nowrap">Status</th>
                    <th className="py-2.5 px-3 font-semibold whitespace-nowrap">Precinct &amp; GPS</th>
                    <th className="py-2.5 px-3 font-semibold">Notes</th>
                    <th className="py-2.5 pl-3 pr-4 font-semibold text-right whitespace-nowrap">
                      Actions
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-studio-border">
                  {filteredFeatures.map((feature) => {
                    const isEditing = editingId === feature.id && editDraft !== null;
                    const isDone = feature.status === 'Completed';
                    const isPriority = isHighPriority(feature.priority);
                    const noteCount = notesByFeatureId.get(feature.id)?.length ?? 0;
                    const isSaving = savingRowId === feature.id;
                    const scheduleState = getFeatureScheduleState(
                      feature.startDate,
                      feature.endDate,
                      mapViewDate
                    );
                    const occ = occupancyByFeatureId.get(feature.id);
                    const areaSqM =
                      feature.geometryType === 'area'
                        ? Math.round(computePolygonAreaSqM(feature.polygon))
                        : 0;
                    const lineMeters =
                      feature.geometryType === 'line'
                        ? Math.round(computePolylineLengthMeters(feature.polygon))
                        : 0;

                    if (isEditing && editDraft) {
                      const editNoDates = !editDraft.startDate && !editDraft.endDate;
                      return (
                        <tr key={feature.id} className="bg-studio-accent-tint/50 align-top">
                          <td className="py-3 pl-4 pr-2" />
                          <td colSpan={8} className="py-3 px-3 space-y-2">
                            <div className="grid grid-cols-1 md:grid-cols-6 gap-2">
                              <input
                                type="text"
                                maxLength={24}
                                value={editDraft.code}
                                onChange={(e) =>
                                  setEditDraft({ ...editDraft, code: e.target.value })
                                }
                                placeholder="Code"
                                className="h-8 px-2 rounded border border-studio-accent bg-studio-surface font-mono text-xs"
                              />
                              <input
                                type="text"
                                maxLength={140}
                                value={editDraft.label}
                                onChange={(e) =>
                                  setEditDraft({ ...editDraft, label: e.target.value })
                                }
                                placeholder="Feature label"
                                className="md:col-span-2 h-8 px-2 rounded border border-studio-accent bg-studio-surface text-xs font-semibold"
                              />
                              <select
                                value={editDraft.categoryOrType}
                                onChange={(e) =>
                                  setEditDraft({ ...editDraft, categoryOrType: e.target.value })
                                }
                                className="h-8 px-2 rounded border border-studio-border bg-studio-surface text-xs"
                              >
                                {(feature.kind === 'custom'
                                  ? PARK_WORKS_FEATURE_TYPES
                                  : PARK_FEATURE_CATEGORIES
                                ).map((opt) => (
                                  <option key={opt} value={opt}>
                                    {opt}
                                  </option>
                                ))}
                              </select>
                              <select
                                value={editDraft.status}
                                onChange={(e) =>
                                  setEditDraft({
                                    ...editDraft,
                                    status: e.target.value as ParkBaseFeatureStatus,
                                  })
                                }
                                className="h-8 px-2 rounded border border-studio-border bg-studio-surface text-xs"
                              >
                                {(feature.kind === 'custom'
                                  ? PARK_WORKS_FEATURE_STATUSES
                                  : PARK_BASE_FEATURE_STATUSES
                                ).map((s) => (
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
                                className="h-8 px-2 rounded border border-studio-border bg-studio-surface text-xs"
                              >
                                {PARK_WORKS_PRIORITIES.map((p) => (
                                  <option key={p} value={p}>
                                    {p}
                                  </option>
                                ))}
                              </select>
                            </div>

                            <div className="grid grid-cols-1 md:grid-cols-6 gap-2">
                              <select
                                value={editDraft.precinct}
                                onChange={(e) =>
                                  setEditDraft({ ...editDraft, precinct: e.target.value })
                                }
                                className="md:col-span-2 h-8 px-2 rounded border border-studio-border bg-studio-surface text-xs"
                              >
                                <option value="Park-wide">Park-wide</option>
                                {precinctOptions.map((p) => (
                                  <option key={p} value={p}>
                                    {p}
                                  </option>
                                ))}
                              </select>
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
                                className="h-8 px-2 rounded border border-studio-border bg-studio-surface font-mono text-[11px] tabular-nums"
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
                                className="h-8 px-2 rounded border border-studio-border bg-studio-surface font-mono text-[11px] tabular-nums"
                                aria-label="Longitude"
                              />
                              <input
                                type="text"
                                maxLength={4000}
                                value={editDraft.notes}
                                onChange={(e) =>
                                  setEditDraft({ ...editDraft, notes: e.target.value })
                                }
                                placeholder="Feature notes…"
                                className="md:col-span-2 h-8 px-2 rounded border border-studio-border bg-studio-surface text-xs"
                              />
                            </div>

                            <div className="flex flex-wrap items-center justify-between gap-2 bg-studio-surface border border-studio-border rounded px-2.5 py-1.5">
                              <label className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-studio-ink cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={editNoDates}
                                  onChange={(e) => {
                                    if (e.target.checked) {
                                      setEditDraft({
                                        ...editDraft,
                                        startDate: '',
                                        endDate: '',
                                      });
                                    } else {
                                      setEditDraft({
                                        ...editDraft,
                                        startDate: mapViewDate,
                                        endDate: mapViewDate,
                                      });
                                    }
                                  }}
                                  className="accent-[#2F3B69]"
                                />
                                <span>No dates (visible until removed)</span>
                              </label>
                              <div className="flex flex-wrap items-center gap-2">
                                <label className="inline-flex items-center gap-1 text-[11px] text-studio-ink-secondary">
                                  <span>Start</span>
                                  <input
                                    type="date"
                                    value={editDraft.startDate}
                                    onChange={(e) =>
                                      setEditDraft({ ...editDraft, startDate: e.target.value })
                                    }
                                    className="h-7 px-1.5 rounded border border-studio-border bg-studio-surface font-mono text-[11px]"
                                  />
                                </label>
                                <label className="inline-flex items-center gap-1 text-[11px] text-studio-ink-secondary">
                                  <span>Finish</span>
                                  <input
                                    type="date"
                                    value={editDraft.endDate}
                                    onChange={(e) =>
                                      setEditDraft({ ...editDraft, endDate: e.target.value })
                                    }
                                    className="h-7 px-1.5 rounded border border-studio-border bg-studio-surface font-mono text-[11px]"
                                  />
                                </label>
                              </div>
                            </div>
                          </td>
                          <td className="py-3 pl-3 pr-4 text-right whitespace-nowrap">
                            <div className="inline-flex flex-col gap-1.5">
                              <button
                                type="button"
                                disabled={isSaving}
                                onClick={() => void saveInlineEdit(feature)}
                                className="h-7 px-2.5 rounded bg-studio-accent hover:bg-studio-accent-hover disabled:opacity-50 text-white text-[11px] font-semibold inline-flex items-center justify-center gap-1"
                              >
                                <Save className="w-3 h-3" aria-hidden="true" />
                                <span>{isSaving ? 'Saving…' : 'Save'}</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingId(null);
                                  setEditDraft(null);
                                }}
                                className="h-7 px-2.5 rounded border border-studio-border bg-studio-surface text-studio-ink-secondary text-[11px] font-semibold"
                              >
                                Cancel
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    }

                    return (
                      <tr
                        key={feature.id}
                        className={`align-top transition-colors ${
                          isDone
                            ? 'bg-emerald-50/60 dark:bg-emerald-950/25 text-studio-ink-muted'
                            : isPriority
                            ? 'bg-amber-50/60 dark:bg-amber-950/25 hover:bg-amber-50 dark:hover:bg-amber-950/50'
                            : 'hover:bg-studio-surface-hover'
                        }`}
                      >
                        <td className="py-2.5 pl-4 pr-2">
                          <input
                            type="checkbox"
                            aria-label={`Select ${feature.label}`}
                            checked={selectedIds.has(feature.id)}
                            onChange={() => toggleSelectOne(feature.id)}
                            className="accent-[#2F3B69] mt-0.5"
                          />
                        </td>

                        {/* 1-Click Mark Done Toggle */}
                        <td className="py-2.5 px-2 whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => void onToggleDone(feature)}
                            title={isDone ? 'Mark as Not Done / Reopen' : 'Mark Feature as Done'}
                            className={`h-7 px-2 rounded border text-[11px] font-semibold inline-flex items-center gap-1 transition-colors ${
                              isDone
                                ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800/70 text-emerald-700 dark:text-emerald-400'
                                : 'bg-studio-surface border-studio-border text-studio-ink-secondary hover:border-emerald-600 dark:hover:border-emerald-500 hover:text-emerald-700 dark:hover:text-emerald-400'
                            }`}
                          >
                            {isDone ? (
                              <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                            ) : (
                              <Circle className="w-3.5 h-3.5" aria-hidden="true" />
                            )}
                            <span>{isDone ? 'Done' : 'Mark Done'}</span>
                          </button>
                        </td>

                        {/* 1-Click Priority Toggle + Level Selector */}
                        <td className="py-2.5 px-2 whitespace-nowrap">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => void onTogglePriority(feature)}
                              title={
                                isPriority
                                  ? 'Clear Priority Flag (reset to Medium)'
                                  : 'Mark as High Priority'
                              }
                              className={`w-7 h-7 rounded border inline-flex items-center justify-center transition-colors ${
                                feature.priority === 'Urgent'
                                  ? 'bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-800/70 text-red-700 dark:text-red-400'
                                  : feature.priority === 'High'
                                  ? 'bg-orange-50 dark:bg-orange-950/40 border-orange-200 dark:border-orange-800/70 text-orange-700 dark:text-orange-400'
                                  : 'bg-studio-surface border-studio-border text-studio-ink-muted hover:text-orange-700 dark:hover:text-orange-400 hover:border-orange-300 dark:hover:border-orange-700'
                              }`}
                            >
                              <Flag className="w-3.5 h-3.5" aria-hidden="true" />
                            </button>
                            <select
                              aria-label={`Priority for ${feature.label}`}
                              value={feature.priority}
                              onChange={(e) =>
                                void onUpdateFeature(feature, {
                                  code: feature.code,
                                  label: feature.label,
                                  categoryOrType: feature.categoryOrType,
                                  status: feature.status,
                                  priority: e.target.value as ParkWorksPriority,
                                  geometryType: feature.geometryType,
                                  polygon: feature.polygon,
                                  startDate: feature.startDate,
                                  endDate: feature.endDate,
                                  lat: feature.lat,
                                  lng: feature.lng,
                                  precinct: feature.precinct,
                                  notes: feature.notes,
                                })
                              }
                              className={`h-7 px-1.5 rounded border border-studio-border bg-studio-surface text-[11px] ${priorityColorClass(
                                feature.priority
                              )}`}
                            >
                              {PARK_WORKS_PRIORITIES.map((p) => (
                                <option key={p} value={p}>
                                  {p}
                                </option>
                              ))}
                            </select>
                          </div>
                        </td>

                        {/* Feature Code, Name & Live Guest Badge */}
                        <td className="py-2.5 px-3">
                          <div
                            className={`font-semibold leading-snug ${
                              isDone ? 'line-through text-studio-ink-muted' : 'text-studio-ink'
                            }`}
                          >
                            <span
                              className={`font-mono mr-1.5 ${
                                feature.kind === 'custom' ? 'text-amber-600 dark:text-amber-400' : 'text-studio-accent-ink'
                              }`}
                            >
                              {feature.code}
                            </span>
                            {feature.label}
                          </div>
                          <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[10px] text-studio-ink-muted">
                            <span>
                              {feature.kind === 'custom'
                                ? 'Custom Works'
                                : feature.isModifiedOverride
                                ? 'Park Feature · Edited'
                                : 'Park Feature'}
                            </span>
                            {noteCount > 0 && (
                              <span className="text-studio-accent-ink font-semibold">
                                · {noteCount} note{noteCount === 1 ? '' : 's'}
                              </span>
                            )}
                            {occ && (
                              <span
                                className={`px-1.5 py-0.2 rounded border text-[10px] font-semibold ${occupancyBadgeClasses(
                                  occ
                                )}`}
                              >
                                {getOperationalStatusSummaryLabel(occ)}
                              </span>
                            )}
                          </div>
                        </td>

                        {/* Type / Shape */}
                        <td className="py-2.5 px-3 text-studio-ink-secondary whitespace-nowrap">
                          <div>{feature.categoryOrType}</div>
                          <div className="text-[10px] text-studio-ink-muted inline-flex items-center gap-1 mt-0.5">
                            {feature.geometryType === 'area' ? (
                              <>
                                <Pentagon className="w-2.5 h-2.5 text-teal-700 dark:text-teal-400" aria-hidden="true" />
                                <span className="text-teal-700 dark:text-teal-400 font-semibold">
                                  Area{areaSqM > 0 ? ` · ${areaSqM.toLocaleString()} m²` : ''}
                                </span>
                              </>
                            ) : feature.geometryType === 'line' ? (
                              <>
                                <Route className="w-2.5 h-2.5 text-sky-600 dark:text-sky-400" aria-hidden="true" />
                                <span className="text-sky-600 dark:text-sky-400 font-semibold">
                                  Line{lineMeters > 0 ? ` · ${lineMeters.toLocaleString()} m` : ''}
                                </span>
                              </>
                            ) : (
                              <>
                                <MapPin className="w-2.5 h-2.5 text-studio-ink-muted" aria-hidden="true" />
                                <span>Point</span>
                              </>
                            )}
                          </div>
                        </td>

                        {/* Assigned Dates / Auto-Visibility */}
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          {scheduleState === 'always' ? (
                            <span className="text-[11px] text-studio-ink-muted">Always visible</span>
                          ) : (
                            <div className="space-y-0.5">
                              <div className="font-mono text-[11px] text-studio-ink inline-flex items-center gap-1">
                                <Calendar className="w-3 h-3 text-studio-accent-ink" aria-hidden="true" />
                                <span>
                                  {formatFeatureScheduleLabel(feature.startDate, feature.endDate)}
                                </span>
                              </div>
                              <div>
                                <span
                                  className={`text-[10px] font-semibold ${
                                    scheduleState === 'active'
                                      ? 'text-emerald-700 dark:text-emerald-400'
                                      : scheduleState === 'upcoming'
                                      ? 'text-blue-700 dark:text-blue-400'
                                      : 'text-amber-800 dark:text-amber-300'
                                  }`}
                                >
                                  {scheduleState === 'active'
                                    ? 'Visible on map'
                                    : scheduleState === 'upcoming'
                                    ? 'Upcoming (hidden on map)'
                                    : 'Finished (hidden on map)'}
                                </span>
                              </div>
                            </div>
                          )}
                        </td>

                        {/* Direct Inline Status Dropdown */}
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <select
                            aria-label={`Status for ${feature.label}`}
                            value={feature.status}
                            onChange={(e) =>
                              void onUpdateFeature(feature, {
                                code: feature.code,
                                label: feature.label,
                                categoryOrType: feature.categoryOrType,
                                status: e.target.value as ParkBaseFeatureStatus,
                                priority: feature.priority,
                                geometryType: feature.geometryType,
                                polygon: feature.polygon,
                                startDate: feature.startDate,
                                endDate: feature.endDate,
                                lat: feature.lat,
                                lng: feature.lng,
                                precinct: feature.precinct,
                                notes: feature.notes,
                              })
                            }
                            className={`h-7 px-1.5 rounded border border-studio-border bg-studio-surface text-[11px] font-semibold ${statusColorClass(
                              feature.status
                            )}`}
                          >
                            {(feature.kind === 'custom'
                              ? PARK_WORKS_FEATURE_STATUSES
                              : PARK_BASE_FEATURE_STATUSES
                            ).map((s) => (
                              <option key={s} value={s}>
                                {s}
                              </option>
                            ))}
                          </select>
                        </td>

                        {/* Precinct & GPS */}
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <div className="text-[11px] text-studio-ink max-w-[180px] truncate">
                            {feature.precinct}
                          </div>
                          <div className="text-[10px] font-mono tabular-nums text-studio-ink-muted">
                            {feature.lat.toFixed(5)}, {feature.lng.toFixed(5)}
                          </div>
                        </td>

                        {/* Notes (Feature notes + Short Stay Arrival/Departure dates & notes) */}
                        <td className="py-2.5 px-3 max-w-[280px] space-y-1">
                          {feature.notes && (
                            <p className="text-[11px] text-studio-ink-secondary line-clamp-2 whitespace-pre-wrap">
                              {feature.notes}
                            </p>
                          )}
                          {occ && (() => {
                            const stayEntries = buildShortStayNoteEntries(occ, briefingDate);
                            if (stayEntries.length === 0) return null;
                            return (
                              <div className="space-y-1">
                                {stayEntries.map((entry) => {
                                  const dateLine = formatArrivalDepartureLabel({
                                    arrivalDate: entry.arrivalDate,
                                    departureDate: entry.departureDate,
                                  });
                                  const boxCls =
                                    entry.role === 'arriving'
                                      ? 'bg-orange-50 dark:bg-orange-950/40 border-orange-200 dark:border-orange-800/70 text-orange-800 dark:text-orange-300'
                                      : entry.role === 'departing'
                                      ? 'bg-studio-muted/60 border-studio-border-strong text-studio-ink-secondary'
                                      : 'bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-800/70 text-red-800 dark:text-red-300';
                                  return (
                                    <div
                                      key={entry.id}
                                      className={`rounded border px-1.5 py-0.5 text-[10px] leading-snug ${boxCls}`}
                                    >
                                      <div className="font-semibold truncate">{entry.guestName}</div>
                                      {dateLine && (
                                        <div className="font-mono text-[9.5px]">{dateLine}</div>
                                      )}
                                      {entry.note && (
                                        <div className="text-studio-ink-secondary line-clamp-2">
                                          {entry.note}
                                        </div>
                                      )}
                                    </div>
                                  );
                                })}
                              </div>
                            );
                          })()}
                          {!feature.notes && !occ && (
                            <span className="text-[11px] text-studio-ink-muted">—</span>
                          )}
                        </td>

                        {/* Row Actions: Edit, Map, Delete */}
                        <td className="py-2.5 pl-3 pr-4 text-right whitespace-nowrap">
                          {confirmDeleteId === feature.id ? (
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={async () => {
                                  await onDeleteFeature(feature);
                                  setConfirmDeleteId(null);
                                }}
                                className="h-7 px-2 rounded bg-[#B91C1C] text-white text-[11px] font-semibold"
                              >
                                Confirm
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(null)}
                                className="h-7 px-2 rounded border border-studio-border bg-studio-surface text-studio-ink-secondary text-[11px] font-semibold"
                              >
                                Cancel
                              </button>
                            </div>
                          ) : (
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => beginInlineEdit(feature)}
                                className="h-7 px-2 rounded border border-studio-border bg-studio-surface hover:bg-studio-muted text-studio-ink text-[11px] font-semibold inline-flex items-center gap-1"
                              >
                                <Edit3 className="w-3 h-3" aria-hidden="true" />
                                <span>Edit</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => onLocateOnMap(feature)}
                                className="h-7 px-2 rounded border border-studio-border bg-studio-surface hover:bg-studio-muted text-studio-accent-ink text-[11px] font-semibold inline-flex items-center gap-1"
                                title="View on Google Map"
                              >
                                <MapPin className="w-3 h-3" aria-hidden="true" />
                                <span>Map</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(feature.id)}
                                className="h-7 w-7 rounded border border-studio-border bg-studio-surface hover:border-red-300 dark:hover:border-red-700 hover:bg-red-50 dark:hover:bg-red-950/50 text-studio-ink-muted hover:text-red-700 dark:hover:text-red-400 inline-flex items-center justify-center"
                                title={`Delete ${feature.label}`}
                                aria-label={`Delete ${feature.label}`}
                              >
                                <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                              </button>
                            </div>
                          )}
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
    </div>
  );
};

export { formatLatLngDms, type BridportFeatureCategory };
