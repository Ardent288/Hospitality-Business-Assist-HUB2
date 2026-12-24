import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Download,
  FileText,
  Layers,
  Loader2,
  Printer,
  RefreshCw,
  X,
} from 'lucide-react';
import {
  downloadParkPlanningMapPdf,
  printParkPlanningMap,
  renderAnnotatedMapCanvas,
  type MapExportBaseStyle,
  type MapExportCropMode,
  type MapExportOptions,
  type MapExportPageFormat,
  type NumberedMapPlanItem,
  type RenderedMapExportImage,
} from '../utils/parkMapPdfExporter';
import {
  downloadCampAndPoweredSitesGeoJson,
  downloadCurrentMapGeoJson,
} from '../utils/parkSitesGeoJsonExporter';
import type { UnifiedParkFeature } from './ParkFeatureListPanel';
import type { ParkWorksNote } from '../services/parkPlanningService';
import type { SiteOperationalStatus } from '../utils/parkOccupancyMatcher';
import type { PlumbingPipeLine, PlumbingValveNode } from '../data/bridportPlumbingMains';
import type { ParkMapLayer } from '../services/parkMapLayerService';

type ExportScopeMode =
  | 'works-and-noted'
  | 'custom-works-only'
  | 'open-works-only'
  | 'priority-only'
  | 'all-filtered'
  | 'none';

export interface ParkMapExportModalProps {
  open: boolean;
  onClose: () => void;
  propertyId: string;
  propertyName: string;
  userId: string;
  preparedBy: string;
  mapViewDate: string;
  initialPlanTitle?: string;
  initialPlanNotes?: string;
  initialShowPlumbingMains?: boolean;
  plumbingPipes?: PlumbingPipeLine[];
  plumbingValves?: PlumbingValveNode[];
  customLayers?: ParkMapLayer[];
  allParkFeatures: UnifiedParkFeature[];
  filteredMapFeatures: UnifiedParkFeature[];
  notesByFeatureId: Map<string, ParkWorksNote[]>;
  occupancyByFeatureId: Map<string, SiteOperationalStatus>;
  onExportComplete: (message: string) => void;
}

export const ParkMapExportModal: React.FC<ParkMapExportModalProps> = ({
  open,
  onClose,
  propertyId,
  propertyName,
  userId,
  preparedBy,
  mapViewDate,
  initialPlanTitle,
  initialPlanNotes,
  initialShowPlumbingMains = false,
  plumbingPipes,
  plumbingValves,
  customLayers = [],
  allParkFeatures,
  filteredMapFeatures,
  notesByFeatureId,
  occupancyByFeatureId,
  onExportComplete,
}) => {
  const [baseStyle, setBaseStyle] = useState<MapExportBaseStyle>('graphic');
  const [cropMode, setCropMode] = useState<MapExportCropMode>('full');
  const [pageFormat, setPageFormat] = useState<MapExportPageFormat>('a4-landscape');
  const [scopeMode, setScopeMode] = useState<ExportScopeMode>('works-and-noted');

  const [planTitle, setPlanTitle] = useState(
    () => initialPlanTitle || `Bridport Park Works & Maintenance Plan`
  );
  const [planSubtitle, setPlanSubtitle] = useState(
    () => `${propertyName} — Site Works Map & Briefing`
  );
  const [planNotes, setPlanNotes] = useState(() => initialPlanNotes || '');

  const [showCalloutNumbers, setShowCalloutNumbers] = useState(true);
  const [showFeatureLabels, setShowFeatureLabels] = useState(true);
  const [showOccupancyLayer, setShowOccupancyLayer] = useState(false);
  const [showPlumbingMainsLayer, setShowPlumbingMainsLayer] = useState(
    () => initialShowPlumbingMains
  );
  const [showCustomLayers, setShowCustomLayers] = useState(true);
  const [showOnMapNotesBox, setShowOnMapNotesBox] = useState(true);
  const [includeWorksSchedule, setIncludeWorksSchedule] = useState(true);
  const [includeAttachedNotes, setIncludeAttachedNotes] = useState(true);

  const [rendering, setRendering] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);
  const [preview, setPreview] = useState<RenderedMapExportImage | null>(null);
  const [renderError, setRenderError] = useState<string | null>(null);

  // Sync incoming AI plan title/notes and current plumbing toggle when modal opens
  useEffect(() => {
    if (!open) return;
    if (initialPlanTitle && initialPlanTitle.trim()) {
      setPlanTitle(initialPlanTitle.trim());
    }
    if (initialPlanNotes && initialPlanNotes.trim()) {
      setPlanNotes(initialPlanNotes.trim());
    }
    setShowPlumbingMainsLayer(Boolean(initialShowPlumbingMains));
  }, [open, initialPlanTitle, initialPlanNotes, initialShowPlumbingMains]);

  const plottedItems = useMemo<NumberedMapPlanItem[]>(() => {
    if (scopeMode === 'none') return [];
    const sourcePool =
      scopeMode === 'all-filtered' ? filteredMapFeatures : allParkFeatures;

    const matched = sourcePool.filter((f) => {
      const attached = notesByFeatureId.get(f.id) ?? [];
      if (scopeMode === 'custom-works-only') {
        return f.kind === 'custom';
      }
      if (scopeMode === 'open-works-only') {
        return (
          (f.kind === 'custom' || attached.length > 0) && f.status !== 'Completed'
        );
      }
      if (scopeMode === 'priority-only') {
        return (
          (f.priority === 'High' || f.priority === 'Urgent') &&
          f.status !== 'Completed'
        );
      }
      if (scopeMode === 'works-and-noted') {
        return (
          f.kind === 'custom' ||
          attached.length > 0 ||
          f.priority === 'High' ||
          f.priority === 'Urgent' ||
          f.status === 'Planned' ||
          f.status === 'In Progress' ||
          f.status === 'On Hold'
        );
      }
      return true;
    });

    // Sort: Urgent -> High -> Medium -> Low, custom works first
    const prioRank: Record<string, number> = { Urgent: 0, High: 1, Medium: 2, Low: 3 };
    const sorted = [...matched].sort((a, b) => {
      if (a.kind !== b.kind) return a.kind === 'custom' ? -1 : 1;
      const pa = prioRank[a.priority] ?? 9;
      const pb = prioRank[b.priority] ?? 9;
      if (pa !== pb) return pa - pb;
      return a.code.localeCompare(b.code, undefined, { numeric: true });
    });

    return sorted.slice(0, 60).map((feature, idx) => ({
      index: idx + 1,
      feature,
      notes: notesByFeatureId.get(feature.id) ?? [],
      occupancy: occupancyByFeatureId.get(feature.id),
    }));
  }, [scopeMode, filteredMapFeatures, allParkFeatures, notesByFeatureId, occupancyByFeatureId]);

  const exportOptions = useMemo<MapExportOptions>(
    () => ({
      baseStyle,
      cropMode,
      pageFormat,
      planTitle,
      planSubtitle,
      planNotes,
      preparedBy,
      propertyName,
      propertyId,
      userId,
      mapViewDate,
      showCalloutNumbers,
      showFeatureLabels,
      showOccupancyLayer,
      showPlumbingMainsLayer,
      showCustomLayers,
      showOnMapNotesBox,
      includeWorksSchedule,
      includeAttachedNotes,
    }),
    [
      baseStyle,
      cropMode,
      pageFormat,
      planTitle,
      planSubtitle,
      planNotes,
      preparedBy,
      propertyName,
      propertyId,
      userId,
      mapViewDate,
      showCalloutNumbers,
      showFeatureLabels,
      showOccupancyLayer,
      showPlumbingMainsLayer,
      showCustomLayers,
      showOnMapNotesBox,
      includeWorksSchedule,
      includeAttachedNotes,
    ]
  );

  // Re-render live annotated map preview whenever options change
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      setRendering(true);
      setRenderError(null);
      void renderAnnotatedMapCanvas({
        options: exportOptions,
        items: plottedItems,
        allParkFeatures,
        occupancyByFeatureId,
        plumbingPipes,
        plumbingValves,
        customLayers,
      })
        .then((res) => {
          if (!cancelled) {
            setPreview(res);
          }
        })
        .catch((err) => {
          if (!cancelled) {
            setRenderError(
              err instanceof Error ? err.message : 'Unable to render map preview.'
            );
          }
        })
        .finally(() => {
          if (!cancelled) setRendering(false);
        });
    }, 140);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [
    open,
    exportOptions,
    plottedItems,
    allParkFeatures,
    occupancyByFeatureId,
    plumbingPipes,
    plumbingValves,
    customLayers,
  ]);

  if (!open) return null;

  const handleDownloadPdf = async () => {
    setExportingPdf(true);
    setRenderError(null);
    try {
      const rendered =
        preview ??
        (await renderAnnotatedMapCanvas({
          options: exportOptions,
          items: plottedItems,
          allParkFeatures,
          occupancyByFeatureId,
          plumbingPipes,
          plumbingValves,
          customLayers,
        }));
      const fileName = downloadParkPlanningMapPdf({
        renderedMap: rendered,
        options: exportOptions,
        items: plottedItems,
      });
      onExportComplete(
        `Downloaded PDF "${fileName}" (${plottedItems.length} plotted works items & notes).`
      );
    } catch (err) {
      setRenderError(
        err instanceof Error ? err.message : 'Unable to generate PDF map.'
      );
    } finally {
      setExportingPdf(false);
    }
  };

  const handlePrint = async () => {
    setExportingPdf(true);
    setRenderError(null);
    try {
      const rendered =
        preview ??
        (await renderAnnotatedMapCanvas({
          options: exportOptions,
          items: plottedItems,
          allParkFeatures,
          occupancyByFeatureId,
          plumbingPipes,
          plumbingValves,
          customLayers,
        }));
      printParkPlanningMap({
        renderedMap: rendered,
        options: exportOptions,
        items: plottedItems,
      });
      onExportComplete('Opened print dialog for the annotated Park Planning Map & notes.');
    } catch (err) {
      setRenderError(
        err instanceof Error ? err.message : 'Unable to prepare map for printing.'
      );
    } finally {
      setExportingPdf(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Download PDF and Print Park Planning Map"
      className="fixed inset-0 z-50 bg-slate-950/65 backdrop-blur-[1px] flex items-center justify-center p-2 sm:p-4"
    >
      <div className="bg-studio-surface border border-studio-border-strong rounded-lg shadow-xl w-full max-w-6xl max-h-[94vh] flex flex-col overflow-hidden">
        {/* Modal Header */}
        <div className="px-4 py-3 bg-slate-900 dark:bg-slate-800 text-white flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <FileText className="w-4 h-4 text-[#93C5FD] shrink-0" aria-hidden="true" />
            <div className="min-w-0">
              <h2 className="text-sm font-bold truncate">
                Download PDF &amp; Print Park Planning Map
              </h2>
              <p className="text-[11px] text-studio-ink-muted truncate">
                Plot works zones, utility lines, site pins, plans &amp; notes onto a printable map pack
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close PDF and Print dialog"
            className="p-1.5 rounded text-studio-ink-muted hover:text-white hover:bg-white/10 transition-colors"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        {/* Main Two-Column Body */}
        <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-y-auto lg:overflow-hidden">
          {/* Left Settings & Plan Notes Column */}
          <div className="w-full lg:w-[370px] shrink-0 border-b lg:border-b-0 lg:border-r border-studio-border p-4 space-y-3.5 overflow-y-auto bg-studio-muted/40">
            <div className="space-y-1">
              <label className="block text-[11px] font-semibold text-studio-ink">
                Plan / Map Title
              </label>
              <input
                type="text"
                value={planTitle}
                onChange={(e) => setPlanTitle(e.target.value)}
                maxLength={120}
                placeholder="e.g. Week 49 Park Maintenance & Works Plan"
                className="w-full h-8 px-2.5 rounded border border-studio-border-strong bg-studio-surface text-xs text-studio-ink focus:outline-none focus:border-studio-accent"
              />
            </div>

            <div className="space-y-1">
              <label className="block text-[11px] font-semibold text-studio-ink">
                Subtitle / Contractor Reference
              </label>
              <input
                type="text"
                value={planSubtitle}
                onChange={(e) => setPlanSubtitle(e.target.value)}
                maxLength={140}
                className="w-full h-8 px-2.5 rounded border border-studio-border-strong bg-studio-surface text-xs text-studio-ink focus:outline-none focus:border-studio-accent"
              />
            </div>

            <div className="space-y-1">
              <label className="block text-[11px] font-semibold text-studio-ink">
                Plans &amp; Site Notes (Printed on Map &amp; PDF)
              </label>
              <textarea
                rows={4}
                value={planNotes}
                onChange={(e) => setPlanNotes(e.target.value)}
                placeholder="Add work instructions, safety notes, contractor directions, staging sequence, or paste from the AI Works Planner…"
                className="w-full px-2.5 py-2 rounded border border-studio-border-strong bg-studio-surface text-xs text-studio-ink placeholder:text-studio-ink-muted focus:outline-none focus:border-studio-accent"
              />
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div className="space-y-1">
                <label className="block text-[11px] font-semibold text-studio-ink">
                  Map Style
                </label>
                <select
                  value={baseStyle}
                  onChange={(e) => setBaseStyle(e.target.value as MapExportBaseStyle)}
                  className="w-full h-8 px-2 rounded border border-studio-border-strong bg-studio-surface text-xs text-studio-ink"
                >
                  <option value="graphic">Park Site Plan Graphic</option>
                  <option value="satellite">Satellite Aerial</option>
                  <option value="hybrid">Satellite + Roads</option>
                </select>
              </div>

              <div className="space-y-1">
                <label className="block text-[11px] font-semibold text-studio-ink">
                  Area / Zoom
                </label>
                <select
                  value={cropMode}
                  onChange={(e) => setCropMode(e.target.value as MapExportCropMode)}
                  className="w-full h-8 px-2 rounded border border-studio-border-strong bg-studio-surface text-xs text-studio-ink"
                >
                  <option value="full">Full Park</option>
                  <option value="fit-works">Auto-Fit Plotted Works</option>
                  <option value="north">North (Ent 6–5)</option>
                  <option value="central">Central (Ent 4–3)</option>
                  <option value="south">South (Ent 2–1)</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div className="space-y-1">
                <label className="block text-[11px] font-semibold text-studio-ink">
                  Jobs to Include
                </label>
                <select
                  value={scopeMode}
                  onChange={(e) => setScopeMode(e.target.value as ExportScopeMode)}
                  className="w-full h-8 px-2 rounded border border-studio-border-strong bg-studio-surface text-xs text-studio-ink"
                >
                  <option value="works-and-noted">All Works &amp; Noted Sites</option>
                  <option value="none">No Features (Layers Only)</option>
                  <option value="open-works-only">Open Works (Excl. Done)</option>
                  <option value="priority-only">Priority Only (High/Urgent)</option>
                  <option value="custom-works-only">Custom Map Features Only</option>
                  <option value="all-filtered">Current Map Filter ({filteredMapFeatures.length})</option>
                </select>
              </div>

              <div className="space-y-1">
                <label className="block text-[11px] font-semibold text-studio-ink">
                  Paper Format
                </label>
                <select
                  value={pageFormat}
                  onChange={(e) => setPageFormat(e.target.value as MapExportPageFormat)}
                  className="w-full h-8 px-2 rounded border border-studio-border-strong bg-studio-surface text-xs text-studio-ink"
                >
                  <option value="a4-landscape">A4 Landscape</option>
                  <option value="a3-landscape">A3 Landscape (Wall Map)</option>
                  <option value="a4-portrait">A4 Portrait</option>
                </select>
              </div>
            </div>

            <div className="space-y-1.5 pt-1 border-t border-studio-border">
              <div className="text-[11px] font-semibold text-studio-ink flex items-center gap-1.5">
                <Layers className="w-3.5 h-3.5 text-studio-accent-ink" aria-hidden="true" />
                <span>Map &amp; Document Layers</span>
              </div>
              <label className="flex items-center gap-2 text-xs text-studio-ink cursor-pointer">
                <input
                  type="checkbox"
                  checked={showCalloutNumbers}
                  onChange={(e) => setShowCalloutNumbers(e.target.checked)}
                  className="rounded border-studio-border-strong"
                />
                <span>Numbered callout pins (#1, #2…) matching schedule</span>
              </label>
              <label className="flex items-center gap-2 text-xs text-studio-ink cursor-pointer">
                <input
                  type="checkbox"
                  checked={showFeatureLabels}
                  onChange={(e) => setShowFeatureLabels(e.target.checked)}
                  className="rounded border-studio-border-strong"
                />
                <span>Show job code &amp; title labels on map</span>
              </label>
              <label className="flex items-center gap-2 text-xs text-studio-ink cursor-pointer">
                <input
                  type="checkbox"
                  checked={showOccupancyLayer}
                  onChange={(e) => setShowOccupancyLayer(e.target.checked)}
                  className="rounded border-studio-border-strong"
                />
                <span>Overlay live guest occupancy dots</span>
              </label>
              <label className="flex items-center gap-2 text-xs text-studio-ink cursor-pointer">
                <input
                  type="checkbox"
                  checked={showPlumbingMainsLayer}
                  onChange={(e) => setShowPlumbingMainsLayer(e.target.checked)}
                  className="rounded border-studio-border-strong"
                />
                <span>Overlay Plumbing Mains (100mm water main, SV &amp; GV/FC valves)</span>
              </label>
              {customLayers.length > 0 && (
                <label className="flex items-center gap-2 text-xs text-studio-ink cursor-pointer">
                  <input
                    type="checkbox"
                    checked={showCustomLayers}
                    onChange={(e) => setShowCustomLayers(e.target.checked)}
                    className="rounded border-studio-border-strong"
                  />
                  <span>
                    Overlay uploaded custom layers ({customLayers.filter((l) => l.visible).length} active)
                  </span>
                </label>
              )}
              <label className="flex items-center gap-2 text-xs text-studio-ink cursor-pointer">
                <input
                  type="checkbox"
                  checked={showOnMapNotesBox}
                  onChange={(e) => setShowOnMapNotesBox(e.target.checked)}
                  className="rounded border-studio-border-strong"
                />
                <span>Stamp Plan &amp; Notes box directly onto map corner</span>
              </label>
              <label className="flex items-center gap-2 text-xs text-studio-ink cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeWorksSchedule}
                  onChange={(e) => setIncludeWorksSchedule(e.target.checked)}
                  className="rounded border-studio-border-strong"
                />
                <span>Include numbered Works Schedule pages ({plottedItems.length} items)</span>
              </label>
              <label className="flex items-center gap-2 text-xs text-studio-ink cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeAttachedNotes}
                  disabled={!includeWorksSchedule}
                  onChange={(e) => setIncludeAttachedNotes(e.target.checked)}
                  className="rounded border-studio-border-strong"
                />
                <span>Include all attached Park Works Notes under each item</span>
              </label>
            </div>
          </div>

          {/* Right Live Preview & Plotted Items Column */}
          <div className="flex-1 min-w-0 p-4 flex flex-col gap-3 overflow-y-auto bg-studio-canvas">
            <div className="flex items-center justify-between gap-2">
              <div className="text-xs font-bold text-studio-ink">
                Live Printable Map Preview ({plottedItems.length} plotted item
                {plottedItems.length === 1 ? '' : 's'})
              </div>
              {rendering && (
                <span className="inline-flex items-center gap-1.5 text-[11px] text-studio-accent-ink font-medium">
                  <RefreshCw className="w-3 h-3 animate-spin" aria-hidden="true" />
                  Updating preview…
                </span>
              )}
            </div>

            {preview?.fallbackNotice && (
              <div className="px-3 py-2 rounded border border-orange-200 dark:border-orange-800/70 bg-orange-50 dark:bg-orange-950/40 text-[11px] text-orange-800 dark:text-orange-300 flex items-center gap-2">
                <AlertCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>{preview.fallbackNotice}</span>
              </div>
            )}

            {renderError && (
              <div className="px-3 py-2 rounded border border-red-200 dark:border-red-800/70 bg-red-50 dark:bg-red-950/40 text-[11px] text-red-700 dark:text-red-400 flex items-center gap-2">
                <AlertCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>{renderError}</span>
              </div>
            )}

            <div className="bg-studio-surface border border-studio-border-strong rounded-md overflow-hidden shadow-xs min-h-[240px] flex items-center justify-center relative">
              {preview ? (
                <img
                  src={preview.dataUrl}
                  alt="Annotated park planning map preview"
                  className="w-full h-auto max-h-[420px] object-contain block"
                />
              ) : (
                <div className="py-16 flex flex-col items-center gap-2 text-xs text-studio-ink-muted">
                  <Loader2 className="w-5 h-5 animate-spin text-studio-accent-ink" aria-hidden="true" />
                  <span>Rendering high-resolution map preview…</span>
                </div>
              )}
            </div>

            {/* Compact Numbered Index Preview */}
            <div className="bg-studio-surface border border-studio-border rounded-md p-3 space-y-2">
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-bold text-studio-ink">
                  Included Works Index &amp; Attached Notes
                </span>
                <span className="text-studio-ink-muted font-mono">
                  {plottedItems.reduce((sum, it) => sum + it.notes.length, 0)} attached notes
                </span>
              </div>
              {plottedItems.length === 0 ? (
                <p className="text-[11px] text-studio-ink-muted">
                  No works items match this filter yet. You can still export the clean map with your
                  custom Plan &amp; Site Notes above, or switch “Jobs to Include”.
                </p>
              ) : (
                <div className="max-h-40 overflow-y-auto divide-y divide-studio-border">
                  {plottedItems.map((it) => (
                    <div
                      key={it.feature.id}
                      className="py-1.5 flex items-center justify-between gap-2 text-[11px]"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-studio-accent text-white text-[10px] font-bold shrink-0">
                          {it.index}
                        </span>
                        <span className="font-semibold text-studio-ink truncate">
                          {it.feature.code} — {it.feature.label}
                        </span>
                      </div>
                      <div className="text-[10px] text-studio-ink-muted whitespace-nowrap shrink-0">
                        {it.feature.priority} · {it.feature.status}
                        {it.notes.length > 0 ? ` · ${it.notes.length} note${it.notes.length === 1 ? '' : 's'}` : ''}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Footer Actions */}
        <div className="px-4 py-3 bg-studio-surface border-t border-studio-border flex flex-wrap items-center justify-between gap-2 shrink-0">
          <span className="text-[11px] text-studio-ink-muted">
            Downloads a crisp multi-page PDF with map, custom plan notes &amp; numbered works schedule.
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="h-8 px-3 rounded border border-studio-border-strong bg-studio-surface hover:bg-studio-muted text-xs font-semibold text-studio-ink transition-colors"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => {
                const res = downloadCampAndPoweredSitesGeoJson(allParkFeatures, propertyName);
                onExportComplete(
                  `Downloaded ${res.fileName} (${res.poweredCount} powered sites & ${res.campCount} camp sites with icons and numbers).`
                );
              }}
              className="h-8 px-3 rounded border border-[#0284C7] bg-sky-50 dark:bg-sky-950/40 hover:bg-sky-100 dark:hover:bg-sky-950/60 text-xs font-semibold text-sky-700 dark:text-sky-400 inline-flex items-center gap-1.5 transition-colors"
              title="Download GeoJSON of all Camp Sites and Powered Sites with site numbers and icons"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Sites GeoJSON</span>
            </button>
            <button
              type="button"
              onClick={() => {
                const res = downloadCurrentMapGeoJson({
                  propertyName,
                  mapFeatures: filteredMapFeatures,
                  notesByFeatureId,
                  plumbingPipes: initialShowPlumbingMains ? plumbingPipes : [],
                  plumbingValves: initialShowPlumbingMains ? plumbingValves : [],
                  customVectorLayers: customLayers.filter(
                    (l) => l.visible && l.layerKind === 'vector'
                  ),
                  mapViewDate,
                });
                onExportComplete(
                  `Downloaded ${res.fileName} (${res.totalCount} features from current map view).`
                );
              }}
              className="h-8 px-3 rounded border border-[#0F766E] bg-teal-50 dark:bg-teal-950/40 hover:bg-teal-100 dark:hover:bg-teal-950/60 text-xs font-semibold text-teal-700 dark:text-teal-400 inline-flex items-center gap-1.5 transition-colors"
              title="Download GeoJSON of all features and active layers currently shown on the map"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Map GeoJSON</span>
            </button>
            <button
              type="button"
              disabled={exportingPdf || rendering}
              onClick={() => void handlePrint()}
              className="h-8 px-3.5 rounded border border-studio-accent bg-studio-surface hover:bg-indigo-50 dark:hover:bg-indigo-950/50 disabled:opacity-50 text-xs font-semibold text-studio-accent-ink inline-flex items-center gap-1.5 transition-colors"
            >
              <Printer className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Print Map</span>
            </button>
            <button
              type="button"
              disabled={exportingPdf || rendering}
              onClick={() => void handleDownloadPdf()}
              className="h-8 px-4 rounded bg-studio-accent hover:bg-slate-800 dark:hover:bg-slate-700 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors"
            >
              {exportingPdf ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Download className="w-3.5 h-3.5" aria-hidden="true" />
              )}
              <span>{exportingPdf ? 'Generating PDF…' : 'Download PDF'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
