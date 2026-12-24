import React, { useCallback, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  Compass,
  Download,
  ExternalLink,
  FileJson,
  FileSpreadsheet,
  Globe,
  MapPin,
  MapPinPlus,
  Navigation,
  Pencil,
  Plus,
  Search,
  Target,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  DEFAULT_POI_CATEGORIES,
  poiSystemService,
  type GcpVerificationStatus,
  type PointOfInterest,
} from '../services/poiSystemService';
import { formatLatLngDms } from '../data/bridportParkGeoref';
import { PoiInteractiveMap, getPoiCategoryStyle } from './PoiInteractiveMap';
import {
  PoiEditorModal,
  createBlankDraft,
  createDraftFromPoint,
  type PoiEditorDraft,
} from './PoiEditorModal';

function triggerDownload(fileName: string, content: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function verificationBadgeClasses(status: GcpVerificationStatus): string {
  switch (status) {
    case 'Verified':
      return 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800/70 text-emerald-700 dark:text-emerald-400';
    case 'Measured':
      return 'bg-blue-50 dark:bg-blue-950/40 border-blue-200 dark:border-blue-800/70 text-blue-700 dark:text-blue-400';
    case 'Retired':
      return 'bg-studio-muted border-studio-border-strong text-studio-ink-secondary';
    case 'Proposed':
    default:
      return 'bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-800/70 text-amber-700 dark:text-amber-400';
  }
}

interface PointsOfInterestPanelProps {
  mode: 'poi' | 'gcp';
  mapsApiKey: string;
  points: PointOfInterest[];
  customCategories: string[];
  activeOperatorName: string;
  onSavePoint: (point: PointOfInterest, newCustomCategory?: string) => void;
  onDeletePoint: (pointId: string) => void;
  onImportPoints: (imported: PointOfInterest[]) => void;
}

export const PointsOfInterestPanel: React.FC<PointsOfInterestPanelProps> = ({
  mode,
  mapsApiKey,
  points,
  customCategories,
  activeOperatorName,
  onSavePoint,
  onDeletePoint,
  onImportPoints,
}) => {
  const isGcpMode = mode === 'gcp';

  const [selectedCategoryFilter, setSelectedCategoryFilter] = useState<string>('All');
  const [statusFilter, setStatusFilter] = useState<string>('All');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [selectedPointId, setSelectedPointId] = useState<string | null>(null);
  const [focusTarget, setFocusTarget] = useState<{
    lat: number;
    lng: number;
    zoom?: number;
    seq: number;
  } | null>(null);
  const [hiddenCategories, setHiddenCategories] = useState<Set<string>>(() => new Set());

  // Editor & Map-Pick Workflow State
  const [editorDraft, setEditorDraft] = useState<PoiEditorDraft | null>(null);
  const [isEditorOpen, setIsEditorOpen] = useState<boolean>(false);
  const [mapPickMode, setMapPickMode] = useState<boolean>(false);

  // Delete confirmation & Export menu & Notice
  const [deleteConfirmPoint, setDeleteConfirmPoint] = useState<PointOfInterest | null>(null);
  const [notice, setNotice] = useState<{ tone: 'success' | 'info' | 'error'; text: string } | null>(
    null
  );
  const [showExportMenu, setShowExportMenu] = useState<boolean>(false);
  const importFileInputRef = useRef<HTMLInputElement | null>(null);

  // Shared underlying dataset — Ground Control strictly views category === 'Ground Control Point'
  const scopedPoints = useMemo(() => {
    if (isGcpMode) {
      return points.filter((p) => p.category === 'Ground Control Point');
    }
    return points;
  }, [points, isGcpMode]);

  const gcpCount = useMemo(
    () => points.filter((p) => p.category === 'Ground Control Point').length,
    [points]
  );

  const gcpStatusCounts = useMemo(() => {
    const gcps = points.filter((p) => p.category === 'Ground Control Point');
    return {
      total: gcps.length,
      verified: gcps.filter((p) => p.surveyControl?.verificationStatus === 'Verified').length,
      measured: gcps.filter((p) => p.surveyControl?.verificationStatus === 'Measured').length,
      proposed: gcps.filter(
        (p) => !p.surveyControl || p.surveyControl.verificationStatus === 'Proposed'
      ).length,
      retired: gcps.filter((p) => p.surveyControl?.verificationStatus === 'Retired').length,
    };
  }, [points]);

  const availableCategories = useMemo(() => {
    const fromData = points.map((p) => p.category).filter(Boolean);
    return Array.from(new Set([...DEFAULT_POI_CATEGORIES, ...customCategories, ...fromData]));
  }, [points, customCategories]);

  const filteredPoints = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return scopedPoints.filter((p) => {
      if (!isGcpMode && selectedCategoryFilter !== 'All' && p.category !== selectedCategoryFilter) {
        return false;
      }
      if (statusFilter !== 'All') {
        const st = p.surveyControl?.verificationStatus ?? 'Proposed';
        if (st !== statusFilter) return false;
      }
      if (!q) return true;
      const sc = p.surveyControl;
      return (
        p.name.toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q) ||
        p.referenceNumber.toLowerCase().includes(q) ||
        p.projectName.toLowerCase().includes(q) ||
        p.description.toLowerCase().includes(q) ||
        p.notes.toLowerCase().includes(q) ||
        p.crs.toLowerCase().includes(q) ||
        (sc?.gcpId ?? '').toLowerCase().includes(q) ||
        (sc?.horizontalCrs ?? '').toLowerCase().includes(q) ||
        (sc?.epsgCode ?? '').toLowerCase().includes(q) ||
        (sc?.surveyOperator ?? '').toLowerCase().includes(q) ||
        (sc?.controlDescription ?? '').toLowerCase().includes(q)
      );
    });
  }, [scopedPoints, isGcpMode, selectedCategoryFilter, statusFilter, searchQuery]);

  const handleToggleCategoryVisibility = useCallback((category: string) => {
    setHiddenCategories((prev) => {
      const next = new Set(prev);
      if (next.has(category)) {
        next.delete(category);
      } else {
        next.add(category);
      }
      return next;
    });
  }, []);

  const handleSelectAndCenter = useCallback((point: PointOfInterest | null) => {
    if (!point) {
      setSelectedPointId(null);
      return;
    }
    setSelectedPointId(point.id);
    setFocusTarget({
      lat: point.lat,
      lng: point.lng,
      zoom: 19,
      seq: Date.now(),
    });
  }, []);

  const handleOpenAdd = () => {
    setMapPickMode(false);
    setEditorDraft(createBlankDraft(mode, gcpCount));
    setIsEditorOpen(true);
  };

  const handleStartPickOnMapNew = () => {
    setEditorDraft(createBlankDraft(mode, gcpCount));
    setIsEditorOpen(false);
    setMapPickMode(true);
    setNotice({
      tone: 'info',
      text: `Click anywhere on the map to place your new ${
        isGcpMode ? 'Ground Control Point' : 'Point of Interest'
      }.`,
    });
  };

  const handleOpenEdit = useCallback(
    (point: PointOfInterest) => {
      setMapPickMode(false);
      setEditorDraft(createDraftFromPoint(point, customCategories));
      setIsEditorOpen(true);
    },
    [customCategories]
  );

  const handleRequestMapPickFromEditor = () => {
    setIsEditorOpen(false);
    setMapPickMode(true);
    setNotice({
      tone: 'info',
      text: 'Click anywhere on the map to capture coordinates and return to the editor.',
    });
  };

  const handleMapPicked = useCallback(
    (lat: number, lng: number) => {
      setMapPickMode(false);
      setEditorDraft((prev) => {
        const base = prev ?? createBlankDraft(mode, gcpCount);
        return {
          ...base,
          latStr: lat.toFixed(7),
          lngStr: lng.toFixed(7),
          coordinateSource: 'Map',
          crs: base.crs || 'WGS84',
          displayDerivedFromProjected: false,
        };
      });
      setIsEditorOpen(true);
      setNotice({
        tone: 'success',
        text: `Selected map coordinates (${lat.toFixed(6)}, ${lng.toFixed(6)}). Complete the details and save.`,
      });
    },
    [mode, gcpCount]
  );

  const handleEditorSave = (savedPoint: PointOfInterest, newCustomCategory?: string) => {
    onSavePoint(savedPoint, newCustomCategory);
    setIsEditorOpen(false);
    setEditorDraft(null);
    setSelectedPointId(savedPoint.id);
    setFocusTarget({
      lat: savedPoint.lat,
      lng: savedPoint.lng,
      zoom: 19,
      seq: Date.now(),
    });
    setNotice({
      tone: 'success',
      text: `${
        savedPoint.category === 'Ground Control Point'
          ? `Ground Control Point "${savedPoint.surveyControl?.gcpId || savedPoint.name}"`
          : `Point of Interest "${savedPoint.name}"`
      } saved to the shared POI register.`,
    });
  };

  const handleConfirmDelete = () => {
    if (!deleteConfirmPoint) return;
    onDeletePoint(deleteConfirmPoint.id);
    if (selectedPointId === deleteConfirmPoint.id) {
      setSelectedPointId(null);
    }
    setNotice({
      tone: 'info',
      text: `Deleted "${deleteConfirmPoint.name}" from the shared POI register.`,
    });
    setDeleteConfirmPoint(null);
  };

  const exportTargetPoints = filteredPoints.length > 0 ? filteredPoints : scopedPoints;
  const exportFilePrefix = isGcpMode ? 'bridport-ground-control-points' : 'bridport-points-of-interest';

  const handleExport = (format: 'csv' | 'geojson' | 'kml' | 'json') => {
    setShowExportMenu(false);
    if (exportTargetPoints.length === 0) {
      setNotice({ tone: 'info', text: 'There are no records to export.' });
      return;
    }

    if (format === 'csv') {
      const csv = poiSystemService.exportCsv(exportTargetPoints);
      triggerDownload(`${exportFilePrefix}.csv`, csv, 'text/csv;charset=utf-8;');
      setNotice({
        tone: 'success',
        text: `Exported ${exportTargetPoints.length} record(s) to ${exportFilePrefix}.csv.`,
      });
    } else if (format === 'geojson') {
      const geojson = poiSystemService.exportGeoJson(exportTargetPoints);
      triggerDownload(
        `${exportFilePrefix}.geojson`,
        geojson,
        'application/geo+json;charset=utf-8;'
      );
      setNotice({
        tone: 'success',
        text: `Exported ${exportTargetPoints.length} record(s) to ${exportFilePrefix}.geojson.`,
      });
    } else if (format === 'kml') {
      const kml = poiSystemService.exportKml(
        exportTargetPoints,
        isGcpMode ? 'Bridport Ground Control Points' : 'Bridport Points of Interest'
      );
      triggerDownload(
        `${exportFilePrefix}.kml`,
        kml,
        'application/vnd.google-earth.kml+xml;charset=utf-8;'
      );
      setNotice({
        tone: 'success',
        text: `Exported ${exportTargetPoints.length} record(s) to ${exportFilePrefix}.kml.`,
      });
    } else {
      const backup = poiSystemService.exportJsonBackup(scopedPoints);
      triggerDownload(
        `${exportFilePrefix}-backup.json`,
        backup,
        'application/json;charset=utf-8;'
      );
      setNotice({
        tone: 'success',
        text: `Exported full JSON backup (${scopedPoints.length} record(s)) to ${exportFilePrefix}-backup.json.`,
      });
    }
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    try {
      const text = await file.text();
      const lower = file.name.toLowerCase();
      const defaultCategory = isGcpMode ? 'Ground Control Point' : 'Other';

      const result =
        lower.endsWith('.csv')
          ? poiSystemService.importFromCsv(text, defaultCategory)
          : poiSystemService.importFromGeoJsonOrBackup(text, defaultCategory);

      if (result.imported.length === 0) {
        setNotice({
          tone: 'error',
          text:
            result.warnings[0] ||
            `No valid coordinate records could be imported from "${file.name}".`,
        });
        return;
      }

      onImportPoints(result.imported);
      const first = result.imported[0];
      setSelectedPointId(first.id);
      setFocusTarget({ lat: first.lat, lng: first.lng, zoom: 18, seq: Date.now() });
      setNotice({
        tone: 'success',
        text: `Imported ${result.imported.length} record(s) from "${file.name}"${
          result.skipped > 0 ? ` (${result.skipped} row(s) skipped)` : ''
        }.`,
      });
    } catch {
      setNotice({ tone: 'error', text: `Failed to read import file "${file.name}".` });
    }
  };

  return (
    <div className="flex-1 flex flex-col min-w-0 min-h-0 bg-studio-canvas overflow-y-auto">
      {/* Subtab Section Action Bar */}
      <div className="bg-studio-surface border-b border-studio-border px-3 sm:px-5 py-3 shrink-0">
        <div className="max-w-[1600px] mx-auto flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0 space-y-0.5">
            <div className="flex items-center gap-2">
              {isGcpMode ? (
                <div className="w-7 h-7 rounded bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800/70 text-red-700 dark:text-red-400 flex items-center justify-center shrink-0">
                  <Target className="w-4 h-4" aria-hidden="true" />
                </div>
              ) : (
                <div className="w-7 h-7 rounded bg-studio-accent-tint border border-studio-border text-studio-accent-ink flex items-center justify-center shrink-0">
                  <Compass className="w-4 h-4" aria-hidden="true" />
                </div>
              )}
              <h2 className="text-sm sm:text-base font-bold text-studio-ink tracking-tight">
                {isGcpMode
                  ? 'Ground Control Points (Survey Control Register)'
                  : 'Georeferenced Points of Interest'}
              </h2>
            </div>
            <p className="text-xs text-studio-ink-muted">
              {isGcpMode
                ? 'Specialised survey control workspace filtered to Ground Control Points from the shared POI register. Independent of drone flight waypoints.'
                : 'Record and map 360° photo locations, Street View points, drone/site photos, infrastructure, inspections, and Ground Control Points — independent of flight missions.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Hidden Import File Input */}
            <input
              ref={importFileInputRef}
              type="file"
              accept=".csv,.geojson,.json,text/csv,application/json,application/geo+json"
              onChange={handleImportFile}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => importFileInputRef.current?.click()}
              className="h-8 px-3 rounded border border-studio-border bg-studio-surface hover:bg-studio-surface-hover text-studio-ink text-xs font-semibold inline-flex items-center gap-1.5"
              title="Import CSV, GeoJSON, or JSON backup"
            >
              <Upload className="w-3.5 h-3.5 text-studio-accent-ink" aria-hidden="true" />
              <span>Import CSV / GeoJSON</span>
            </button>

            {/* Export Dropdown */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setShowExportMenu((v) => !v)}
                className="h-8 px-3 rounded border border-studio-border bg-studio-surface hover:bg-studio-surface-hover text-studio-ink text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <Download className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" aria-hidden="true" />
                <span>Export ({exportTargetPoints.length})</span>
              </button>
              {showExportMenu && (
                <div className="absolute right-0 mt-1 w-48 bg-studio-surface border border-studio-border rounded-md shadow-lg z-30 py-1 text-xs">
                  <button
                    type="button"
                    onClick={() => handleExport('csv')}
                    className="w-full px-3 py-2 text-left hover:bg-studio-surface-hover text-studio-ink font-medium flex items-center gap-2"
                  >
                    <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" aria-hidden="true" />
                    <span>Export CSV Spreadsheet</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleExport('geojson')}
                    className="w-full px-3 py-2 text-left hover:bg-studio-surface-hover text-studio-ink font-medium flex items-center gap-2"
                  >
                    <Globe className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" aria-hidden="true" />
                    <span>Export GeoJSON (GIS)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleExport('kml')}
                    className="w-full px-3 py-2 text-left hover:bg-studio-surface-hover text-studio-ink font-medium flex items-center gap-2"
                  >
                    <MapPin className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400" aria-hidden="true" />
                    <span>Export KML (Google Earth)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleExport('json')}
                    className="w-full px-3 py-2 text-left hover:bg-studio-surface-hover text-studio-ink font-medium flex items-center gap-2 border-t border-studio-border"
                  >
                    <FileJson className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" aria-hidden="true" />
                    <span>Export Full JSON Backup</span>
                  </button>
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={handleStartPickOnMapNew}
              className="h-8 px-3 rounded border border-[#EA580C] bg-orange-50 dark:bg-orange-950/40 hover:bg-orange-100 dark:hover:bg-orange-950/60 text-orange-700 dark:text-orange-400 text-xs font-semibold inline-flex items-center gap-1.5"
            >
              <MapPinPlus className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Pick on Map</span>
            </button>

            <button
              type="button"
              onClick={handleOpenAdd}
              className={`h-8 px-3.5 rounded text-white text-xs font-semibold inline-flex items-center gap-1.5 shadow-xs ${
                isGcpMode
                  ? 'bg-[#B91C1C] hover:bg-[#991B1B]'
                  : 'bg-studio-accent hover:bg-studio-accent-hover'
              }`}
            >
              <Plus className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{isGcpMode ? 'Add Ground Control Point' : 'Add Point of Interest'}</span>
            </button>
          </div>
        </div>
      </div>

      {/* Main Content Body */}
      <div className="p-3 sm:p-5 max-w-[1600px] mx-auto w-full space-y-4">
        {notice && (
          <div
            role="status"
            className={`px-4 py-2.5 rounded-md border text-xs flex items-center justify-between gap-3 ${
              notice.tone === 'error'
                ? 'bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-800/70 text-red-700 dark:text-red-400'
                : notice.tone === 'info'
                ? 'bg-blue-50 dark:bg-blue-950/40 border-blue-200 dark:border-blue-800/70 text-blue-700 dark:text-blue-400'
                : 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800/70 text-emerald-700 dark:text-emerald-400'
            }`}
          >
            <div className="flex items-center gap-2">
              {notice.tone === 'error' ? (
                <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
              ) : (
                <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
              )}
              <span>{notice.text}</span>
            </div>
            <button
              type="button"
              onClick={() => setNotice(null)}
              className="font-semibold hover:underline shrink-0"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* GCP Verification Summary Strip (Ground Control Mode) */}
        {isGcpMode && (
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
            <button
              type="button"
              onClick={() => setStatusFilter('All')}
              className={`p-3 rounded-md border text-left transition-colors ${
                statusFilter === 'All'
                  ? 'bg-slate-900 dark:bg-slate-800 border-studio-border-strong text-white'
                  : 'bg-studio-surface border-studio-border text-studio-ink hover:bg-studio-surface-hover'
              }`}
            >
              <div className="text-[10px] font-bold uppercase tracking-wider opacity-75">
                Total GCPs
              </div>
              <div className="text-lg font-bold font-mono tabular-nums">{gcpStatusCounts.total}</div>
            </button>
            <button
              type="button"
              onClick={() => setStatusFilter('Verified')}
              className={`p-3 rounded-md border text-left transition-colors ${
                statusFilter === 'Verified'
                  ? 'bg-[#15803D] border-emerald-600 dark:border-emerald-500 text-white'
                  : 'bg-studio-surface border-studio-border text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/50'
              }`}
            >
              <div className="text-[10px] font-bold uppercase tracking-wider opacity-80">Verified</div>
              <div className="text-lg font-bold font-mono tabular-nums">
                {gcpStatusCounts.verified}
              </div>
            </button>
            <button
              type="button"
              onClick={() => setStatusFilter('Measured')}
              className={`p-3 rounded-md border text-left transition-colors ${
                statusFilter === 'Measured'
                  ? 'bg-[#1D4ED8] border-[#1D4ED8] text-white'
                  : 'bg-studio-surface border-studio-border text-blue-700 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/50'
              }`}
            >
              <div className="text-[10px] font-bold uppercase tracking-wider opacity-80">Measured</div>
              <div className="text-lg font-bold font-mono tabular-nums">
                {gcpStatusCounts.measured}
              </div>
            </button>
            <button
              type="button"
              onClick={() => setStatusFilter('Proposed')}
              className={`p-3 rounded-md border text-left transition-colors ${
                statusFilter === 'Proposed'
                  ? 'bg-[#B45309] border-[#B45309] text-white'
                  : 'bg-studio-surface border-studio-border text-amber-700 dark:text-amber-400 hover:bg-amber-50 dark:hover:bg-amber-950/50'
              }`}
            >
              <div className="text-[10px] font-bold uppercase tracking-wider opacity-80">Proposed</div>
              <div className="text-lg font-bold font-mono tabular-nums">
                {gcpStatusCounts.proposed}
              </div>
            </button>
            <button
              type="button"
              onClick={() => setStatusFilter('Retired')}
              className={`p-3 rounded-md border text-left transition-colors col-span-2 sm:col-span-1 ${
                statusFilter === 'Retired'
                  ? 'bg-[#475569] border-[#475569] text-white'
                  : 'bg-studio-surface border-studio-border text-studio-ink-secondary hover:bg-studio-surface-hover'
              }`}
            >
              <div className="text-[10px] font-bold uppercase tracking-wider opacity-80">Retired</div>
              <div className="text-lg font-bold font-mono tabular-nums">
                {gcpStatusCounts.retired}
              </div>
            </button>
          </div>
        )}

        {/* Synchronised Interactive Map + Filterable List Grid */}
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
          {/* Interactive Map Column */}
          <div className="xl:col-span-7">
            <PoiInteractiveMap
              mode={mode}
              mapsApiKey={mapsApiKey}
              points={filteredPoints}
              selectedPointId={selectedPointId}
              focusTarget={focusTarget}
              pickMode={mapPickMode}
              onCancelPickMode={() => setMapPickMode(false)}
              onPickCoordinates={handleMapPicked}
              onSelectPoint={handleSelectAndCenter}
              onEditPoint={handleOpenEdit}
              hiddenCategories={isGcpMode ? undefined : hiddenCategories}
              onToggleCategoryVisibility={isGcpMode ? undefined : handleToggleCategoryVisibility}
              availableCategories={availableCategories}
            />
          </div>

          {/* Searchable Synchronised Register Column */}
          <div className="xl:col-span-5 bg-studio-surface border border-studio-border rounded-md shadow-xs flex flex-col overflow-hidden">
            {/* Search & Filter Controls */}
            <div className="p-3 bg-studio-muted/60 border-b border-studio-border space-y-2">
              <div className="relative">
                <Search
                  className="w-3.5 h-3.5 text-studio-ink-muted absolute left-2.5 top-2.5"
                  aria-hidden="true"
                />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={
                    isGcpMode
                      ? 'Search by GCP ID, name, CRS, EPSG, or operator…'
                      : 'Search POIs by name, ref, category, project, or notes…'
                  }
                  className="w-full h-8 pl-8 pr-3 text-xs bg-studio-surface border border-studio-border rounded text-studio-ink placeholder:text-studio-ink-muted focus:outline-none focus:border-studio-accent"
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  {!isGcpMode && (
                    <select
                      aria-label="Filter POI Category"
                      value={selectedCategoryFilter}
                      onChange={(e) => setSelectedCategoryFilter(e.target.value)}
                      className="h-7 px-2 rounded bg-studio-surface border border-studio-border text-xs font-medium text-studio-ink"
                    >
                      <option value="All">All Categories ({scopedPoints.length})</option>
                      {availableCategories.map((cat) => (
                        <option key={cat} value={cat}>
                          {cat}
                        </option>
                      ))}
                    </select>
                  )}

                  {(isGcpMode || selectedCategoryFilter === 'Ground Control Point') && (
                    <select
                      aria-label="Filter Verification Status"
                      value={statusFilter}
                      onChange={(e) => setStatusFilter(e.target.value)}
                      className="h-7 px-2 rounded bg-studio-surface border border-studio-border text-xs font-medium text-studio-ink"
                    >
                      <option value="All">All Verification Statuses</option>
                      <option value="Proposed">Proposed</option>
                      <option value="Measured">Measured</option>
                      <option value="Verified">Verified</option>
                      <option value="Retired">Retired</option>
                    </select>
                  )}
                </div>

                <span className="text-[11px] text-studio-ink-muted font-medium">
                  Showing <strong className="text-studio-ink">{filteredPoints.length}</strong> of{' '}
                  {scopedPoints.length}
                </span>
              </div>
            </div>

            {/* Records List */}
            {filteredPoints.length === 0 ? (
              <div className="p-8 text-center space-y-3">
                <div className="w-11 h-11 rounded-full bg-studio-accent-tint text-studio-accent-ink mx-auto flex items-center justify-center">
                  {isGcpMode ? (
                    <Target className="w-5 h-5 text-red-700 dark:text-red-400" aria-hidden="true" />
                  ) : (
                    <MapPin className="w-5 h-5" aria-hidden="true" />
                  )}
                </div>
                <div className="space-y-1">
                  <h3 className="text-sm font-bold text-studio-ink">
                    {isGcpMode ? 'No Ground Control Points found' : 'No Points of Interest found'}
                  </h3>
                  <p className="text-xs text-studio-ink-muted max-w-xs mx-auto">
                    {scopedPoints.length === 0
                      ? isGcpMode
                        ? 'Click "Add Ground Control Point" or "Pick on Map" to record your first survey control point.'
                        : 'Click "Add Point of Interest" or "Pick on Map" to record your first georeferenced point.'
                      : 'Adjust your search or filter selections to see matching records.'}
                  </p>
                </div>
              </div>
            ) : (
              <div className="divide-y divide-studio-border max-h-[540px] overflow-y-auto">
                {filteredPoints.map((item) => {
                  const style = getPoiCategoryStyle(item.category);
                  const isSelected = item.id === selectedPointId;
                  const sc = item.surveyControl;
                  const isGcp = item.category === 'Ground Control Point';

                  return (
                    <div
                      key={item.id}
                      onClick={() => handleSelectAndCenter(item)}
                      className={`p-3.5 cursor-pointer transition-colors space-y-2 ${
                        isSelected
                          ? 'bg-blue-50 dark:bg-blue-950/40 border-l-4 border-l-[#2F3B69]'
                          : 'hover:bg-studio-surface-hover'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span
                              className="w-2.5 h-2.5 rounded-full shrink-0"
                              style={{ backgroundColor: style.color }}
                            />
                            <h3 className="text-xs font-bold text-studio-ink leading-snug">
                              {item.name}
                            </h3>
                          </div>

                          <div className="flex flex-wrap items-center gap-1.5">
                            <span
                              className="px-1.5 py-0.5 rounded text-[10px] font-bold border"
                              style={{
                                backgroundColor: style.bg,
                                borderColor: style.border,
                                color: style.color,
                              }}
                            >
                              {item.category}
                            </span>

                            {(sc?.gcpId || item.referenceNumber) && (
                              <span className="px-1.5 py-0.5 rounded bg-studio-muted/60 border border-studio-border font-mono text-[10px] font-semibold text-studio-ink">
                                {sc?.gcpId || item.referenceNumber}
                              </span>
                            )}

                            {isGcp && sc && (
                              <span
                                className={`px-1.5 py-0.5 rounded border text-[10px] font-bold uppercase ${verificationBadgeClasses(
                                  sc.verificationStatus
                                )}`}
                              >
                                {sc.verificationStatus}
                              </span>
                            )}
                          </div>
                        </div>

                        <div
                          className="flex items-center gap-1 shrink-0"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <button
                            type="button"
                            onClick={() => handleSelectAndCenter(item)}
                            className="h-7 px-2 rounded border border-studio-border bg-studio-surface hover:bg-studio-muted text-[11px] font-semibold text-studio-accent-ink inline-flex items-center gap-1"
                            title="Centre map on point"
                          >
                            <Navigation className="w-3 h-3" aria-hidden="true" />
                            <span>Map</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleOpenEdit(item)}
                            className="h-7 px-2 rounded border border-studio-border bg-studio-surface hover:bg-studio-muted text-[11px] font-semibold text-studio-ink inline-flex items-center gap-1"
                            title="Edit record"
                          >
                            <Pencil className="w-3 h-3" aria-hidden="true" />
                            <span>Edit</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeleteConfirmPoint(item)}
                            className="h-7 w-7 rounded border border-studio-border bg-studio-surface hover:bg-red-50 dark:hover:bg-red-950/50 text-studio-ink-muted hover:text-red-700 dark:hover:text-red-400 inline-flex items-center justify-center"
                            title="Delete record"
                          >
                            <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                          </button>
                        </div>
                      </div>

                      {/* Coordinates & Metadata */}
                      <div className="text-[11px] font-mono tabular-nums text-studio-ink-secondary flex flex-wrap items-center gap-x-3 gap-y-0.5">
                        <span>
                          {item.rawLatitude ?? item.lat.toFixed(6)},{' '}
                          {item.rawLongitude ?? item.lng.toFixed(6)}
                        </span>
                        <span className="text-studio-ink-muted">{formatLatLngDms(item.lat, item.lng)}</span>
                        {(item.rawElevation || item.elevation !== undefined) && (
                          <span>Elev {item.rawElevation ?? item.elevation}m</span>
                        )}
                      </div>

                      <div className="text-[11px] text-studio-ink-muted flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
                        <span>
                          Source: <strong className="text-studio-ink">{item.coordinateSource}</strong>
                          {item.coordinateAccuracy !== undefined
                            ? ` (±${item.coordinateAccuracy}m)`
                            : ''}
                        </span>
                        {item.crs && <span>· CRS: {item.crs}</span>}
                        {item.projectName && <span>· {item.projectName}</span>}
                        <span>· {item.dateRecorded}</span>
                      </div>

                      {item.description && (
                        <p className="text-xs text-studio-ink-secondary leading-relaxed">{item.description}</p>
                      )}

                      {/* GCP Survey Control Summary Block */}
                      {isGcp && sc && (
                        <div className="p-2.5 rounded bg-red-50/70 dark:bg-red-950/35 border border-red-200 dark:border-red-800/70 text-[11px] space-y-1">
                          <div className="grid grid-cols-2 gap-x-3 gap-y-0.5 font-mono text-studio-ink">
                            <div>
                              <span className="text-studio-ink-muted">Easting:</span>{' '}
                              <strong>{sc.easting || '—'}</strong>
                            </div>
                            <div>
                              <span className="text-studio-ink-muted">Northing:</span>{' '}
                              <strong>{sc.northing || '—'}</strong>
                            </div>
                            <div>
                              <span className="text-studio-ink-muted">CRS:</span>{' '}
                              <span>
                                {sc.horizontalCrs || 'Unspecified'}{' '}
                                {sc.epsgCode ? `(${sc.epsgCode})` : ''}
                              </span>
                            </div>
                            <div>
                              <span className="text-studio-ink-muted">Vert Datum:</span>{' '}
                              <span>{sc.verticalDatum || 'Unspecified'}</span>
                            </div>
                          </div>
                          {(sc.surveyMethod || sc.equipment || sc.horizontalAccuracy || sc.verticalAccuracy) && (
                            <div className="text-studio-ink-secondary flex flex-wrap gap-x-3 gap-y-0.5 pt-0.5 border-t border-red-200/80 dark:border-red-800/60">
                              {sc.surveyMethod && <span>Method: {sc.surveyMethod}</span>}
                              {sc.equipment && <span>Equip: {sc.equipment}</span>}
                              {(sc.horizontalAccuracy || sc.verticalAccuracy) && (
                                <span className="font-mono">
                                  Acc: H ±{sc.horizontalAccuracy || '?'}m / V ±
                                  {sc.verticalAccuracy || '?'}m
                                </span>
                              )}
                            </div>
                          )}
                          {(sc.surveyOperator || sc.surveyDate || sc.verificationDate) && (
                            <div className="text-studio-ink-muted flex flex-wrap gap-x-3 gap-y-0.5">
                              {sc.surveyOperator && <span>Surveyor: {sc.surveyOperator}</span>}
                              {sc.surveyDate && <span>Surveyed: {sc.surveyDate}</span>}
                              {sc.verificationDate && <span>Verified: {sc.verificationDate}</span>}
                            </div>
                          )}
                          {sc.verificationNotes && (
                            <div className="text-studio-ink-secondary italic">{sc.verificationNotes}</div>
                          )}
                        </div>
                      )}

                      {/* Photo Thumbnail & 360 / Street View Quick Links */}
                      {(item.photoUrl ||
                        sc?.controlPhotoUrl ||
                        item.pano360Url ||
                        item.webUrl ||
                        item.streetViewUrl) && (
                        <div
                          className="flex flex-wrap items-center gap-2 pt-1"
                          onClick={(e) => e.stopPropagation()}
                        >
                          {(item.photoUrl || sc?.controlPhotoUrl) && (
                            <div className="inline-flex items-center gap-1.5 text-[11px] text-studio-ink-secondary">
                              <img
                                src={item.photoUrl || sc?.controlPhotoUrl}
                                alt={item.name}
                                className="w-10 h-8 object-cover rounded border border-studio-border"
                              />
                              <span className="inline-flex items-center gap-1">
                                <Camera className="w-3 h-3" aria-hidden="true" />
                                {Math.max(item.photos?.length || 0, 1)} photo
                                {(item.photos?.length || 0) > 1 ? 's' : ''}
                              </span>
                            </div>
                          )}
                          {(item.pano360Url || item.webUrl) && (
                            <a
                              href={item.pano360Url || item.webUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="h-6 px-2 rounded bg-violet-50 dark:bg-violet-950/40 border border-violet-300 dark:border-violet-700 text-violet-700 dark:text-violet-400 hover:bg-violet-100 dark:hover:bg-violet-950/60 text-[11px] font-semibold inline-flex items-center gap-1"
                            >
                              <ExternalLink className="w-3 h-3" aria-hidden="true" />
                              <span>Open 360° Viewer</span>
                            </a>
                          )}
                          {item.streetViewUrl && (
                            <a
                              href={item.streetViewUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="h-6 px-2 rounded bg-sky-50 dark:bg-sky-950/40 border border-sky-300 dark:border-sky-700 text-sky-700 dark:text-sky-400 hover:bg-sky-100 dark:hover:bg-sky-950/60 text-[11px] font-semibold inline-flex items-center gap-1"
                            >
                              <ExternalLink className="w-3 h-3" aria-hidden="true" />
                              <span>Street View</span>
                            </a>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Unified POI / GCP Editor Modal */}
      {isEditorOpen && editorDraft && (
        <PoiEditorModal
          mode={mode}
          draft={editorDraft}
          customCategories={customCategories}
          activeOperatorName={activeOperatorName}
          onChangeDraft={setEditorDraft}
          onRequestMapPick={handleRequestMapPickFromEditor}
          onClose={() => {
            setIsEditorOpen(false);
            setEditorDraft(null);
          }}
          onSave={handleEditorSave}
        />
      )}

      {/* Delete Confirmation Modal */}
      {deleteConfirmPoint && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/65 backdrop-blur-xs">
          <div className="bg-studio-surface border border-studio-border rounded-lg shadow-xl max-w-md w-full p-6 space-y-4">
            <div className="w-11 h-11 rounded-full bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-400 mx-auto flex items-center justify-center">
              <Trash2 className="w-5 h-5" aria-hidden="true" />
            </div>
            <div className="text-center space-y-1">
              <h3 className="text-sm font-bold text-studio-ink">Delete Record?</h3>
              <p className="text-xs text-studio-ink-muted leading-relaxed">
                Are you sure you want to permanently delete{' '}
                <strong className="text-studio-ink">{deleteConfirmPoint.name}</strong> from the
                shared POI/GCP register? This does not affect flight waypoints.
              </p>
            </div>
            <div className="flex items-center justify-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => setDeleteConfirmPoint(null)}
                className="h-8 px-4 rounded border border-studio-border bg-studio-surface hover:bg-studio-surface-hover text-studio-ink-secondary text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmDelete}
                className="h-8 px-4 rounded bg-[#B91C1C] hover:bg-[#991B1B] text-white text-xs font-semibold"
              >
                Delete Permanently
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
