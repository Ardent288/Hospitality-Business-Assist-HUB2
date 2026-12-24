import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronRight,
  Crosshair,
  Download,
  Edit3,
  Eye,
  EyeOff,
  FileCode2,
  FilePlus2,
  Image as ImageIcon,
  Layers,
  Loader2,
  Lock,
  MapPin,
  Move,
  Pentagon,
  Plus,
  RotateCcw,
  Route,
  Trash2,
  Undo2,
  Unlock,
  Upload,
  X,
} from 'lucide-react';
import { BRIDPORT_PARK_CENTER } from '../data/bridportParkGeoref';
import {
  computePolygonAreaSqM,
  computePolylineLengthMeters,
} from '../services/parkPlanningService';
import {
  MAX_LAYER_POINTS_PER_ITEM,
  MAX_LAYER_VECTOR_ITEMS,
  type ParkMapLayer,
  type ParkMapLayerImagePlacement,
  type ParkMapLayerVectorItem,
  type UpdateParkMapLayerPatch,
} from '../services/parkMapLayerService';
import type {
  SelectedCustomLayerFeature,
  VectorFeatureEditorDraft,
} from './ParkCustomLayersOverlay';

const VECTOR_COLOR_SWATCHES = [
  '#2563EB',
  '#0F766E',
  '#DC2626',
  '#D97706',
  '#7C3AED',
  '#0284C7',
  '#16A34A',
  '#DB2777',
];

const ACCEPTED_LAYER_EXTENSIONS =
  '.kml,.kmz,.geojson,.json,.gpx,.png,.jpg,.jpeg,.webp,.gif,.svg';

function formatBadgeLabel(format: string): string {
  return format.toUpperCase();
}

function formatBadgeClasses(layerKind: 'vector' | 'image'): string {
  return layerKind === 'image'
    ? 'bg-cyan-50 dark:bg-cyan-950/40 border-cyan-200 dark:border-cyan-800/70 text-cyan-700 dark:text-cyan-400'
    : 'bg-indigo-50 dark:bg-indigo-950/40 border-indigo-200 dark:border-indigo-800/70 text-indigo-800 dark:text-indigo-300';
}

/* ============================================================================
 * 1. Upload Modal (Drag & Drop + Multi-File Picker for KML, KMZ, PNG, JPEG...)
 * ============================================================================ */
export interface ParkMapLayerUploadModalProps {
  open: boolean;
  uploading: boolean;
  onClose: () => void;
  onUploadFiles: (files: File[]) => Promise<void>;
}

export const ParkMapLayerUploadModal: React.FC<ParkMapLayerUploadModalProps> = ({
  open,
  uploading,
  onClose,
  onUploadFiles,
}) => {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [draggingOver, setDraggingOver] = useState(false);

  if (!open) return null;

  const handleFilesSelected = (list: FileList | null) => {
    if (!list || list.length === 0 || uploading) return;
    const files = Array.from(list);
    void onUploadFiles(files);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Upload Custom Map Layers"
      className="fixed inset-0 z-50 bg-slate-950/65 backdrop-blur-[1px] flex items-center justify-center p-3"
    >
      <div className="bg-studio-surface border border-studio-border-strong rounded-lg shadow-xl w-full max-w-lg overflow-hidden">
        <div className="px-4 py-3 bg-slate-900 dark:bg-slate-800 text-white flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Upload className="w-4 h-4 text-[#93C5FD]" aria-hidden="true" />
            <div>
              <h2 className="text-sm font-bold">Upload Map Layer File</h2>
              <p className="text-[11px] text-studio-ink-muted">
                Import KML / KMZ, GeoJSON, GPX, or PNG / JPEG / WebP / SVG image overlays
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={uploading}
            aria-label="Close upload dialog"
            className="p-1.5 rounded text-studio-ink-muted hover:text-white hover:bg-white/10 transition-colors"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        <div className="p-4 space-y-3.5">
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDraggingOver(true);
            }}
            onDragLeave={() => setDraggingOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDraggingOver(false);
              handleFilesSelected(e.dataTransfer.files);
            }}
            onClick={() => {
              if (!uploading) inputRef.current?.click();
            }}
            className={`border-2 border-dashed rounded-lg p-6 text-center cursor-pointer transition-colors ${
              draggingOver
                ? 'border-[#2563EB] bg-blue-50 dark:bg-blue-950/40'
                : 'border-studio-border-strong bg-studio-muted/60 hover:border-studio-accent hover:bg-studio-surface-hover'
            }`}
          >
            <input
              ref={inputRef}
              type="file"
              multiple
              accept={ACCEPTED_LAYER_EXTENSIONS}
              className="hidden"
              onChange={(e) => {
                handleFilesSelected(e.target.files);
                e.target.value = '';
              }}
            />

            {uploading ? (
              <div className="flex flex-col items-center gap-2 py-2">
                <Loader2 className="w-7 h-7 animate-spin text-studio-accent-ink" aria-hidden="true" />
                <p className="text-xs font-bold text-studio-ink">
                  Processing &amp; saving map layer to cloud…
                </p>
                <p className="text-[11px] text-studio-ink-muted">
                  Parsing coordinates, styles, and optimizing imagery
                </p>
              </div>
            ) : (
              <div className="flex flex-col items-center gap-2">
                <div className="w-10 h-10 rounded-full bg-indigo-50 dark:bg-indigo-950/40 text-studio-accent-ink flex items-center justify-center">
                  <Upload className="w-5 h-5" aria-hidden="true" />
                </div>
                <div className="space-y-0.5">
                  <p className="text-xs font-bold text-studio-ink">
                    Drop map files here, or click to browse
                  </p>
                  <p className="text-[11px] text-studio-ink-muted">
                    You can select one or multiple files at once
                  </p>
                </div>
              </div>
            )}
          </div>

          <div className="grid grid-cols-2 gap-2 text-[11px]">
            <div className="p-2.5 rounded border border-studio-border bg-studio-muted/40 space-y-1">
              <div className="font-bold text-studio-ink flex items-center gap-1.5">
                <FileCode2 className="w-3.5 h-3.5 text-indigo-800 dark:text-indigo-300" aria-hidden="true" />
                <span>Geospatial Vector Files</span>
              </div>
              <p className="text-studio-ink-muted leading-relaxed">
                <strong>.KML, .KMZ</strong> (Google Earth, council GIS, including embedded ground overlays), plus <strong>.GeoJSON</strong> &amp; <strong>.GPX</strong>. Automatically placed at exact GPS coordinates.
              </p>
            </div>
            <div className="p-2.5 rounded border border-studio-border bg-studio-muted/40 space-y-1">
              <div className="font-bold text-studio-ink flex items-center gap-1.5">
                <ImageIcon className="w-3.5 h-3.5 text-cyan-700 dark:text-cyan-400" aria-hidden="true" />
                <span>Image Overlays</span>
              </div>
              <p className="text-studio-ink-muted leading-relaxed">
                <strong>.PNG, .JPG / .JPEG, .WebP, .GIF, .SVG</strong> site plans, drone photos, or service diagrams. Drag, scale, rotate, and adjust opacity directly over the satellite map.
              </p>
            </div>
          </div>
        </div>

        <div className="px-4 py-2.5 bg-studio-muted/60 border-t border-studio-border flex items-center justify-between">
          <span className="text-[11px] text-studio-ink-muted">
            Saved layers sync across devices for this property.
          </span>
          <button
            type="button"
            disabled={uploading}
            onClick={onClose}
            className="h-7 px-3 rounded border border-studio-border-strong bg-studio-surface hover:bg-studio-muted text-xs font-semibold text-studio-ink"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
};

/* ============================================================================
 * 2. Compact Sub-Bar under the Map Toolbar (Upload + Quick Layer Toggles)
 * ============================================================================ */
export interface ParkMapLayersSubBarProps {
  layers: ParkMapLayer[];
  canEdit: boolean;
  layersOnlyActive: boolean;
  managerOpen: boolean;
  aligningLayerId: string | null;
  editingVectorLayerId?: string | null;
  onOpenUpload: () => void;
  onCreateBlankKmlLayer?: () => void;
  onToggleLayersOnly: () => void;
  onToggleManager: () => void;
  onToggleLayerVisibility: (layer: ParkMapLayer) => void;
  onZoomToLayer: (layer: ParkMapLayer) => void;
  onStartAlignLayer: (layer: ParkMapLayer) => void;
  onEditVectorLayer?: (layer: ParkMapLayer) => void;
}

export const ParkMapLayersSubBar: React.FC<ParkMapLayersSubBarProps> = ({
  layers,
  canEdit,
  layersOnlyActive,
  managerOpen,
  aligningLayerId,
  editingVectorLayerId = null,
  onOpenUpload,
  onCreateBlankKmlLayer,
  onToggleLayersOnly,
  onToggleManager,
  onToggleLayerVisibility,
  onZoomToLayer,
  onStartAlignLayer,
  onEditVectorLayer,
}) => {
  const visibleCount = layers.filter((l) => l.visible).length;

  return (
    <div className="w-full max-w-full min-w-0 box-border overflow-hidden bg-indigo-50 dark:bg-indigo-950/40 border-b border-indigo-200 dark:border-indigo-800/70 px-3 sm:px-4 py-2 flex flex-col gap-1.5 text-[11px] shrink-0 z-10">
      {/* Row 1: Custom Layers title + primary actions — dynamically wraps to fit exact map width */}
      <div className="w-full max-w-full min-w-0 flex flex-wrap items-center gap-1.5">
        <span className="inline-flex items-center gap-1 font-bold text-indigo-800 dark:text-indigo-300 pr-1 whitespace-nowrap">
          <Layers className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          <span>
            Custom Layers ({visibleCount}/{layers.length})
          </span>
        </span>

        {canEdit && (
          <button
            type="button"
            onClick={onOpenUpload}
            className="h-6 px-2.5 rounded bg-[#3730A3] hover:bg-[#312E81] text-white font-semibold inline-flex items-center gap-1 whitespace-nowrap transition-colors"
            title="Upload KML, KMZ, GeoJSON, GPX, PNG, JPEG, WebP, or SVG map layers"
          >
            <Upload className="w-3 h-3 shrink-0" aria-hidden="true" />
            <span>+ Upload KML / Image</span>
          </button>
        )}

        {canEdit && onCreateBlankKmlLayer && (
          <button
            type="button"
            onClick={onCreateBlankKmlLayer}
            className="h-6 px-2 rounded border border-indigo-300 dark:border-indigo-700 bg-studio-surface hover:bg-indigo-100 dark:hover:bg-indigo-950/60 text-indigo-900 dark:text-indigo-300 font-semibold inline-flex items-center gap-1 whitespace-nowrap transition-colors"
            title="Create a new editable KML layer from scratch"
          >
            <FilePlus2 className="w-3 h-3 shrink-0" aria-hidden="true" />
            <span>+ New KML</span>
          </button>
        )}

        <button
          type="button"
          onClick={onToggleLayersOnly}
          className={`h-6 px-2 rounded border font-semibold inline-flex items-center gap-1 whitespace-nowrap transition-colors ${
            layersOnlyActive
              ? 'bg-slate-900 dark:bg-slate-800 border-studio-border-strong text-white'
              : 'bg-studio-surface border-indigo-300 dark:border-indigo-700 text-indigo-900 dark:text-indigo-300 hover:bg-indigo-100 dark:hover:bg-indigo-950/60'
          }`}
          title="Hide all park sites and works pins so only active map layers are displayed"
        >
          {layersOnlyActive ? (
            <EyeOff className="w-3 h-3 shrink-0" aria-hidden="true" />
          ) : (
            <Eye className="w-3 h-3 shrink-0" aria-hidden="true" />
          )}
          <span>{layersOnlyActive ? 'Features Hidden' : 'Layers Only'}</span>
        </button>

        <button
          type="button"
          onClick={onToggleManager}
          className={`h-6 px-2.5 rounded border font-semibold whitespace-nowrap ml-auto transition-colors ${
            managerOpen
              ? 'bg-[#3730A3] border-[#3730A3] text-white'
              : 'bg-studio-surface border-indigo-300 dark:border-indigo-700 text-indigo-900 dark:text-indigo-300 hover:bg-indigo-100 dark:hover:bg-indigo-950/60'
          }`}
        >
          {managerOpen ? 'Close Manager' : 'Manage Layers'}
        </button>
      </div>

      {/* Row 2+: KML & Image Layer Headings — strictly constrained to map width, adding extra lines as needed */}
      {layers.length > 0 && (
        <div className="w-full max-w-full min-w-0 flex flex-wrap items-start gap-1.5 pt-1.5 border-t border-indigo-200/80 dark:border-indigo-800/60">
          {layers.map((layer) => {
            const isAligning = aligningLayerId === layer.id;
            const isEditingVector = editingVectorLayerId === layer.id;
            return (
              <div
                key={layer.id}
                className={`flex items-stretch rounded border overflow-hidden max-w-full min-w-0 ${
                  isAligning || isEditingVector
                    ? 'border-[#0284C7] bg-sky-100 dark:bg-sky-950/60 text-sky-700 dark:text-sky-400'
                    : layer.visible
                    ? 'border-indigo-400 dark:border-indigo-600 bg-studio-surface text-studio-ink'
                    : 'border-studio-border-strong bg-studio-muted/60 text-studio-ink-muted'
                }`}
              >
                <button
                  type="button"
                  onClick={() => onToggleLayerVisibility(layer)}
                  className="min-h-6 px-2 py-0.5 flex items-center gap-1.5 font-semibold hover:bg-indigo-50/70 dark:hover:bg-indigo-950/45 transition-colors min-w-0 flex-1 text-left"
                  title={layer.visible ? `Hide "${layer.name}"` : `Show "${layer.name}"`}
                >
                  <span
                    className="w-2.5 h-2.5 rounded-full shrink-0 border border-black/15"
                    style={{
                      backgroundColor: layer.visible ? layer.color : '#CBD5E1',
                    }}
                  />
                  <span className="min-w-0 break-words [overflow-wrap:anywhere] leading-tight">
                    {layer.name}
                  </span>
                  <span className="text-[9px] font-mono opacity-75 shrink-0">
                    {formatBadgeLabel(layer.sourceFormat)}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => onZoomToLayer(layer)}
                  className="min-h-6 px-1.5 border-l border-studio-border hover:bg-indigo-50 dark:hover:bg-indigo-950/50 text-studio-ink-secondary inline-flex items-center justify-center shrink-0"
                  title={`Zoom map to "${layer.name}"`}
                >
                  <Crosshair className="w-3 h-3" aria-hidden="true" />
                </button>
                {layer.layerKind === 'vector' && canEdit && onEditVectorLayer && (
                  <button
                    type="button"
                    onClick={() => onEditVectorLayer(layer)}
                    className={`min-h-6 px-1.5 border-l border-studio-border inline-flex items-center justify-center shrink-0 transition-colors ${
                      isEditingVector
                        ? 'bg-[#3730A3] text-white'
                        : 'hover:bg-indigo-50 dark:hover:bg-indigo-950/50 text-indigo-800 dark:text-indigo-300'
                    }`}
                    title={`Edit or add features to "${layer.name}"`}
                  >
                    <Edit3 className="w-3 h-3" aria-hidden="true" />
                  </button>
                )}
                {layer.imageDataUrl && canEdit && (
                  <button
                    type="button"
                    onClick={() => onStartAlignLayer(layer)}
                    className={`min-h-6 px-1.5 border-l border-studio-border inline-flex items-center justify-center shrink-0 transition-colors ${
                      isAligning
                        ? 'bg-[#0284C7] text-white'
                        : 'hover:bg-sky-100 dark:hover:bg-sky-950/60 text-sky-700 dark:text-sky-400'
                    }`}
                    title={`Position, scale & rotate "${layer.name}" on map`}
                  >
                    <Move className="w-3 h-3" aria-hidden="true" />
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

/* ============================================================================
 * 3. Sidebar Layer Manager & Image Alignment Inspector Card
 * ============================================================================ */
export interface ParkMapLayersManagerCardProps {
  layers: ParkMapLayer[];
  canEdit: boolean;
  aligningLayerId: string | null;
  draftImagePlacement: ParkMapLayerImagePlacement | null;
  focusedLayerId?: string | null;
  activeVectorDraft?: VectorFeatureEditorDraft | null;
  onClose: () => void;
  onOpenUpload: () => void;
  onCreateBlankKmlLayer: () => Promise<void>;
  onUpdateLayer: (layerId: string, patch: UpdateParkMapLayerPatch) => Promise<void>;
  onDeleteLayer: (layer: ParkMapLayer) => Promise<void>;
  onZoomToLayer: (layer: ParkMapLayer) => void;
  onStartAlignLayer: (layer: ParkMapLayer) => void;
  onStopAlignLayer: () => void;
  onLiveImagePlacementChange: (next: ParkMapLayerImagePlacement) => void;
  onCommitImagePlacementChange: (layerId: string, next: ParkMapLayerImagePlacement) => Promise<void>;
  onStartAddVectorFeature: (layer: ParkMapLayer, kind: 'point' | 'line' | 'polygon') => void;
  onStartEditVectorFeature: (layer: ParkMapLayer, item: ParkMapLayerVectorItem) => void;
  onDeleteVectorFeature: (layerId: string, itemId: string) => Promise<void>;
  onSelectVectorFeature: (selection: SelectedCustomLayerFeature) => void;
  onDownloadKml: (layer: ParkMapLayer) => void;
}

export const ParkMapLayersManagerCard: React.FC<ParkMapLayersManagerCardProps> = ({
  layers,
  canEdit,
  aligningLayerId,
  draftImagePlacement,
  focusedLayerId = null,
  activeVectorDraft = null,
  onClose,
  onOpenUpload,
  onCreateBlankKmlLayer,
  onUpdateLayer,
  onDeleteLayer,
  onZoomToLayer,
  onStartAlignLayer,
  onStopAlignLayer,
  onLiveImagePlacementChange,
  onCommitImagePlacementChange,
  onStartAddVectorFeature,
  onStartEditVectorFeature,
  onDeleteVectorFeature,
  onSelectVectorFeature,
  onDownloadKml,
}) => {
  const [editingMetaId, setEditingMetaId] = useState<string | null>(null);
  const [nameDraft, setNameDraft] = useState('');
  const [notesDraft, setNotesDraft] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [expandedFeaturesLayerId, setExpandedFeaturesLayerId] = useState<string | null>(
    focusedLayerId
  );
  const [confirmDeleteItemKey, setConfirmDeleteItemKey] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [creatingBlank, setCreatingBlank] = useState(false);

  useEffect(() => {
    if (focusedLayerId) {
      setExpandedFeaturesLayerId(focusedLayerId);
    }
  }, [focusedLayerId]);

  const aligningLayer = aligningLayerId
    ? layers.find((l) => l.id === aligningLayerId) ?? null
    : null;
  const activePlacement =
    aligningLayer && draftImagePlacement
      ? draftImagePlacement
      : aligningLayer?.imagePlacement ?? null;

  const updateWidthMeters = (rawVal: number) => {
    if (!activePlacement) return;
    const widthMeters = Math.max(5, Math.min(25000, rawVal));
    const aspect =
      activePlacement.naturalWidth > 0 && activePlacement.naturalHeight > 0
        ? activePlacement.naturalWidth / activePlacement.naturalHeight
        : activePlacement.widthMeters / Math.max(1, activePlacement.heightMeters);
    const heightMeters = activePlacement.lockAspect
      ? Number(Math.max(5, widthMeters / Math.max(0.05, aspect)).toFixed(1))
      : activePlacement.heightMeters;
    onLiveImagePlacementChange({
      ...activePlacement,
      widthMeters: Number(widthMeters.toFixed(1)),
      heightMeters,
    });
  };

  const updateHeightMeters = (rawVal: number) => {
    if (!activePlacement) return;
    const heightMeters = Math.max(5, Math.min(25000, rawVal));
    const aspect =
      activePlacement.naturalWidth > 0 && activePlacement.naturalHeight > 0
        ? activePlacement.naturalWidth / activePlacement.naturalHeight
        : activePlacement.widthMeters / Math.max(1, activePlacement.heightMeters);
    const widthMeters = activePlacement.lockAspect
      ? Number(Math.max(5, heightMeters * aspect).toFixed(1))
      : activePlacement.widthMeters;
    onLiveImagePlacementChange({
      ...activePlacement,
      widthMeters,
      heightMeters: Number(heightMeters.toFixed(1)),
    });
  };

  return (
    <div className="bg-studio-surface border border-indigo-200 dark:border-indigo-800/70 rounded-md shadow-xs overflow-hidden">
      <div className="px-3 py-2 bg-indigo-50 dark:bg-indigo-950/40 border-b border-indigo-200 dark:border-indigo-800/70 flex flex-wrap items-center justify-between gap-1.5">
        <div className="flex items-center gap-1.5 min-w-0">
          <Layers className="w-3.5 h-3.5 text-indigo-800 dark:text-indigo-300 shrink-0" aria-hidden="true" />
          <span className="text-xs font-bold text-studio-ink">
            Map Layers ({layers.length})
          </span>
        </div>
        <div className="flex items-center gap-1">
          {canEdit && (
            <>
              <button
                type="button"
                disabled={creatingBlank}
                onClick={async () => {
                  setCreatingBlank(true);
                  try {
                    await onCreateBlankKmlLayer();
                  } finally {
                    setCreatingBlank(false);
                  }
                }}
                className="h-6 px-2 rounded border border-indigo-300 dark:border-indigo-700 bg-studio-surface hover:bg-indigo-100 dark:hover:bg-indigo-950/60 text-indigo-900 dark:text-indigo-300 text-[11px] font-semibold inline-flex items-center gap-1 disabled:opacity-50"
                title="Create a blank editable KML layer"
              >
                <FilePlus2 className="w-3 h-3" aria-hidden="true" />
                <span>New KML</span>
              </button>
              <button
                type="button"
                onClick={onOpenUpload}
                className="h-6 px-2 rounded bg-[#3730A3] hover:bg-[#312E81] text-white text-[11px] font-semibold inline-flex items-center gap-1"
              >
                <Upload className="w-3 h-3" aria-hidden="true" />
                <span>Upload</span>
              </button>
            </>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="Close custom layers manager"
            className="p-1 rounded text-studio-ink-secondary hover:bg-white/70"
          >
            <X className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Active Image Alignment Panel */}
      {aligningLayer && activePlacement && (
        <div className="p-3 bg-sky-50 dark:bg-sky-950/40 border-b border-sky-200 dark:border-sky-800/70 space-y-2.5 text-[11px]">
          <div className="flex items-center justify-between gap-2">
            <div className="font-bold text-sky-700 dark:text-sky-400 truncate">
              Aligning: {aligningLayer.name}
            </div>
            <button
              type="button"
              onClick={onStopAlignLayer}
              className="h-6 px-2 rounded bg-[#0369A1] hover:bg-[#075985] text-white font-semibold"
            >
              Done
            </button>
          </div>
          <p className="text-sky-900 dark:text-sky-300 leading-snug">
            Drag the blue <strong>Move</strong> handle or teal <strong>Scale / Rotate</strong>{' '}
            corner directly on the map, or fine-tune below.
          </p>

          <div className="grid grid-cols-2 gap-2">
            <label className="space-y-0.5">
              <span className="text-[10px] font-semibold text-sky-900 dark:text-sky-300">Width (meters)</span>
              <input
                type="number"
                min={5}
                max={25000}
                step={5}
                value={Math.round(activePlacement.widthMeters)}
                onChange={(e) => updateWidthMeters(Number(e.target.value) || 50)}
                onBlur={() => {
                  if (activePlacement) {
                    void onCommitImagePlacementChange(aligningLayer.id, activePlacement);
                  }
                }}
                className="w-full h-7 px-2 rounded border border-sky-300 dark:border-sky-700 bg-studio-surface font-mono text-xs text-studio-ink"
              />
            </label>
            <label className="space-y-0.5">
              <span className="text-[10px] font-semibold text-sky-900 dark:text-sky-300">Height (meters)</span>
              <input
                type="number"
                min={5}
                max={25000}
                step={5}
                value={Math.round(activePlacement.heightMeters)}
                onChange={(e) => updateHeightMeters(Number(e.target.value) || 50)}
                onBlur={() => {
                  if (activePlacement) {
                    void onCommitImagePlacementChange(aligningLayer.id, activePlacement);
                  }
                }}
                className="w-full h-7 px-2 rounded border border-sky-300 dark:border-sky-700 bg-studio-surface font-mono text-xs text-studio-ink"
              />
            </label>
          </div>

          <div className="space-y-1">
            <div className="flex items-center justify-between">
              <span className="text-[10px] font-semibold text-sky-900 dark:text-sky-300">
                Rotation: <span className="font-mono">{activePlacement.rotationDeg.toFixed(1)}°</span>
              </span>
              <button
                type="button"
                onClick={() => {
                  const next = {
                    ...activePlacement,
                    lockAspect: !activePlacement.lockAspect,
                  };
                  onLiveImagePlacementChange(next);
                  void onCommitImagePlacementChange(aligningLayer.id, next);
                }}
                className="inline-flex items-center gap-1 text-[10px] font-semibold text-sky-700 dark:text-sky-400 hover:underline"
              >
                {activePlacement.lockAspect ? (
                  <Lock className="w-3 h-3" aria-hidden="true" />
                ) : (
                  <Unlock className="w-3 h-3" aria-hidden="true" />
                )}
                <span>{activePlacement.lockAspect ? 'Aspect Locked' : 'Free Stretch'}</span>
              </button>
            </div>
            <input
              type="range"
              min={-180}
              max={180}
              step={0.5}
              value={activePlacement.rotationDeg}
              onChange={(e) => {
                onLiveImagePlacementChange({
                  ...activePlacement,
                  rotationDeg: Number(e.target.value),
                });
              }}
              onMouseUp={() => void onCommitImagePlacementChange(aligningLayer.id, activePlacement)}
              onTouchEnd={() => void onCommitImagePlacementChange(aligningLayer.id, activePlacement)}
              className="w-full accent-[#0284C7]"
            />
          </div>

          <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
            <button
              type="button"
              onClick={() => {
                const next: ParkMapLayerImagePlacement = {
                  ...activePlacement,
                  centerLat: Number(BRIDPORT_PARK_CENTER.lat.toFixed(6)),
                  centerLng: Number(BRIDPORT_PARK_CENTER.lng.toFixed(6)),
                };
                onLiveImagePlacementChange(next);
                void onCommitImagePlacementChange(aligningLayer.id, next);
              }}
              className="h-6 px-2 rounded border border-sky-300 dark:border-sky-700 bg-studio-surface hover:bg-sky-100 dark:hover:bg-sky-950/60 text-sky-700 dark:text-sky-400 font-semibold"
            >
              Center on Park
            </button>
            <button
              type="button"
              onClick={() => {
                const next: ParkMapLayerImagePlacement = {
                  ...activePlacement,
                  rotationDeg: 0,
                };
                onLiveImagePlacementChange(next);
                void onCommitImagePlacementChange(aligningLayer.id, next);
              }}
              className="h-6 px-2 rounded border border-sky-300 dark:border-sky-700 bg-studio-surface hover:bg-sky-100 dark:hover:bg-sky-950/60 text-sky-700 dark:text-sky-400 font-semibold inline-flex items-center gap-1"
            >
              <RotateCcw className="w-3 h-3" aria-hidden="true" />
              <span>0° North</span>
            </button>
            <button
              type="button"
              onClick={() => void onCommitImagePlacementChange(aligningLayer.id, activePlacement)}
              className="h-6 px-2.5 rounded bg-[#0F766E] hover:bg-[#115E59] text-white font-semibold ml-auto inline-flex items-center gap-1"
            >
              <Check className="w-3 h-3" aria-hidden="true" />
              <span>Save Position</span>
            </button>
          </div>
        </div>
      )}

      {/* Layer List */}
      <div className="divide-y divide-studio-border max-h-[380px] overflow-y-auto">
        {layers.length === 0 ? (
          <div className="p-4 text-center space-y-2">
            <p className="text-xs font-semibold text-studio-ink">No custom layers uploaded yet</p>
            <p className="text-[11px] text-studio-ink-muted">
              Upload KML / KMZ boundary or utility files, or PNG / JPEG site plans to overlay them
              directly on the map.
            </p>
            {canEdit && (
              <div className="flex items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={onOpenUpload}
                  className="h-7 px-3 rounded bg-[#3730A3] hover:bg-[#312E81] text-white text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Upload First Layer</span>
                </button>
                <button
                  type="button"
                  disabled={creatingBlank}
                  onClick={async () => {
                    setCreatingBlank(true);
                    try {
                      await onCreateBlankKmlLayer();
                    } finally {
                      setCreatingBlank(false);
                    }
                  }}
                  className="h-7 px-3 rounded border border-indigo-300 dark:border-indigo-700 bg-studio-surface hover:bg-indigo-50 dark:hover:bg-indigo-950/50 text-indigo-900 dark:text-indigo-300 text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <FilePlus2 className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>New KML Layer</span>
                </button>
              </div>
            )}
          </div>
        ) : (
          layers.map((layer) => {
            const isEditingMeta = editingMetaId === layer.id;
            const isAligning = aligningLayerId === layer.id;
            const isConfirmingDel = confirmDeleteId === layer.id;
            const isBusy = busyId === layer.id;

            return (
              <div key={layer.id} className="p-2.5 space-y-2 text-[11px]">
                <div className="flex flex-wrap items-start justify-between gap-1.5">
                  <div className="min-w-0 flex-1 basis-[170px]">
                    <div className="flex items-start gap-1.5">
                      <button
                        type="button"
                        onClick={() => void onUpdateLayer(layer.id, { visible: !layer.visible })}
                        className={`p-0.5 rounded transition-colors shrink-0 mt-0.5 ${
                          layer.visible
                            ? 'text-indigo-800 dark:text-indigo-300 hover:bg-indigo-50 dark:hover:bg-indigo-950/50'
                            : 'text-[#94A3B8] hover:bg-studio-surface-hover'
                        }`}
                        title={layer.visible ? 'Hide layer' : 'Show layer'}
                      >
                        {layer.visible ? (
                          <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                        ) : (
                          <EyeOff className="w-3.5 h-3.5" aria-hidden="true" />
                        )}
                      </button>
                      <span className="font-bold text-studio-ink break-words leading-snug">
                        {layer.name}
                      </span>
                      <span
                        className={`px-1.5 py-0.2 rounded border text-[9px] font-mono font-bold shrink-0 mt-0.5 ${formatBadgeClasses(
                          layer.layerKind
                        )}`}
                      >
                        {formatBadgeLabel(layer.sourceFormat)}
                      </span>
                    </div>
                    <div className="text-[10px] text-studio-ink-muted pl-5 break-words leading-snug">
                      {layer.layerKind === 'image'
                        ? `${Math.round(layer.imagePlacement.widthMeters)}m × ${Math.round(
                            layer.imagePlacement.heightMeters
                          )}m · ${layer.imagePlacement.rotationDeg.toFixed(0)}°`
                        : `${layer.vectorItems.length} feature${
                            layer.vectorItems.length === 1 ? '' : 's'
                          }${layer.imageDataUrl ? ' + ground image' : ''}`}
                      {' · '}
                      {layer.fileName}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => onZoomToLayer(layer)}
                      className="p-1 rounded border border-studio-border bg-studio-surface hover:bg-indigo-50 dark:hover:bg-indigo-950/50 text-studio-accent-ink"
                      title="Zoom map to layer"
                    >
                      <Crosshair className="w-3 h-3" aria-hidden="true" />
                    </button>
                    {layer.layerKind === 'vector' && (
                      <button
                        type="button"
                        onClick={() => onDownloadKml(layer)}
                        className="p-1 rounded border border-studio-border bg-studio-surface hover:bg-indigo-50 dark:hover:bg-indigo-950/50 text-indigo-800 dark:text-indigo-300"
                        title="Download this layer as a .KML file"
                      >
                        <Download className="w-3 h-3" aria-hidden="true" />
                      </button>
                    )}
                    {layer.imageDataUrl && canEdit && (
                      <button
                        type="button"
                        onClick={() =>
                          isAligning ? onStopAlignLayer() : onStartAlignLayer(layer)
                        }
                        className={`h-6 px-1.5 rounded border text-[10px] font-semibold inline-flex items-center gap-1 ${
                          isAligning
                            ? 'bg-[#0284C7] border-[#0284C7] text-white'
                            : 'bg-studio-surface border-sky-300 dark:border-sky-700 text-sky-700 dark:text-sky-400 hover:bg-sky-100 dark:hover:bg-sky-950/60'
                        }`}
                        title="Drag, scale, and rotate this image overlay on the map"
                      >
                        <Move className="w-3 h-3" aria-hidden="true" />
                        <span>{isAligning ? 'Aligning' : 'Align'}</span>
                      </button>
                    )}
                    {canEdit && (
                      <button
                        type="button"
                        onClick={() => {
                          if (isEditingMeta) {
                            setEditingMetaId(null);
                          } else {
                            setEditingMetaId(layer.id);
                            setNameDraft(layer.name);
                            setNotesDraft(layer.notes);
                          }
                        }}
                        className="p-1 rounded border border-studio-border bg-studio-surface hover:bg-studio-muted text-studio-ink-secondary"
                        title="Rename or edit layer notes"
                      >
                        <Edit3 className="w-3 h-3" aria-hidden="true" />
                      </button>
                    )}
                    {canEdit && !isConfirmingDel && (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(layer.id)}
                        className="p-1 rounded border border-red-200 dark:border-red-800/70 bg-red-50 dark:bg-red-950/40 hover:bg-red-100 dark:hover:bg-red-950/60 text-red-700 dark:text-red-400"
                        title="Delete layer"
                      >
                        <Trash2 className="w-3 h-3" aria-hidden="true" />
                      </button>
                    )}
                  </div>
                </div>

                {/* Opacity Slider & Optional Vector Color Picker */}
                <div className="flex items-center gap-2 pl-5">
                  <span className="text-[10px] text-studio-ink-muted w-12 shrink-0">
                    Opacity {Math.round(layer.opacity * 100)}%
                  </span>
                  <input
                    type="range"
                    aria-label={`Opacity for ${layer.name}`}
                    min={10}
                    max={100}
                    value={Math.round(layer.opacity * 100)}
                    onChange={(e) => {
                      const nextOpacity = Number(e.target.value) / 100;
                      void onUpdateLayer(layer.id, { opacity: nextOpacity });
                    }}
                    className="flex-1 accent-[#3730A3] h-1.5"
                  />
                  {layer.layerKind === 'vector' && canEdit && (
                    <input
                      type="color"
                      aria-label={`Accent color for ${layer.name}`}
                      value={layer.color}
                      onChange={(e) => void onUpdateLayer(layer.id, { color: e.target.value })}
                      className="w-5 h-5 rounded border border-studio-border-strong cursor-pointer p-0 bg-transparent"
                      title="Default layer accent color"
                    />
                  )}
                </div>

                {/* Vector / KML Layer Feature Actions & Expandable Feature List */}
                {layer.layerKind === 'vector' && (
                  <div className="pl-5 space-y-1.5 pt-0.5">
                    {canEdit && (
                      <div className="flex flex-wrap items-center gap-1">
                        <span className="text-[10px] font-semibold text-studio-ink-muted mr-0.5">
                          Add:
                        </span>
                        <button
                          type="button"
                          disabled={layer.vectorItems.length >= MAX_LAYER_VECTOR_ITEMS}
                          onClick={() => onStartAddVectorFeature(layer, 'point')}
                          className={`h-5 px-1.5 rounded border text-[10px] font-semibold inline-flex items-center gap-0.5 disabled:opacity-40 transition-colors ${
                            activeVectorDraft?.layerId === layer.id &&
                            activeVectorDraft.mode === 'create' &&
                            activeVectorDraft.kind === 'point'
                              ? 'bg-[#3730A3] border-[#3730A3] text-white'
                              : 'bg-studio-surface border-indigo-200 dark:border-indigo-800/70 text-indigo-800 dark:text-indigo-300 hover:bg-indigo-50 dark:hover:bg-indigo-950/50'
                          }`}
                          title="Add a new placemark point to this KML layer"
                        >
                          <Plus className="w-2.5 h-2.5" aria-hidden="true" />
                          <span>Point</span>
                        </button>
                        <button
                          type="button"
                          disabled={layer.vectorItems.length >= MAX_LAYER_VECTOR_ITEMS}
                          onClick={() => onStartAddVectorFeature(layer, 'line')}
                          className={`h-5 px-1.5 rounded border text-[10px] font-semibold inline-flex items-center gap-0.5 disabled:opacity-40 transition-colors ${
                            activeVectorDraft?.layerId === layer.id &&
                            activeVectorDraft.mode === 'create' &&
                            activeVectorDraft.kind === 'line'
                              ? 'bg-[#0284C7] border-[#0284C7] text-white'
                              : 'bg-studio-surface border-sky-200 dark:border-sky-800/70 text-sky-700 dark:text-sky-400 hover:bg-sky-50 dark:hover:bg-sky-950/50'
                          }`}
                          title="Draw a new line/path on this KML layer"
                        >
                          <Plus className="w-2.5 h-2.5" aria-hidden="true" />
                          <span>Line</span>
                        </button>
                        <button
                          type="button"
                          disabled={layer.vectorItems.length >= MAX_LAYER_VECTOR_ITEMS}
                          onClick={() => onStartAddVectorFeature(layer, 'polygon')}
                          className={`h-5 px-1.5 rounded border text-[10px] font-semibold inline-flex items-center gap-0.5 disabled:opacity-40 transition-colors ${
                            activeVectorDraft?.layerId === layer.id &&
                            activeVectorDraft.mode === 'create' &&
                            activeVectorDraft.kind === 'polygon'
                              ? 'bg-[#0F766E] border-[#0F766E] text-white'
                              : 'bg-studio-surface border-teal-200 dark:border-teal-800/70 text-teal-700 dark:text-teal-400 hover:bg-teal-50 dark:hover:bg-teal-950/50'
                          }`}
                          title="Draw a new polygon/zone on this KML layer"
                        >
                          <Plus className="w-2.5 h-2.5" aria-hidden="true" />
                          <span>Polygon</span>
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedFeaturesLayerId((prev) =>
                              prev === layer.id ? null : layer.id
                            )
                          }
                          className="h-5 px-1.5 rounded border border-studio-border bg-studio-muted/40 hover:bg-indigo-50 dark:hover:bg-indigo-950/50 text-studio-ink-secondary text-[10px] font-semibold inline-flex items-center gap-0.5 ml-auto"
                        >
                          {expandedFeaturesLayerId === layer.id ? (
                            <ChevronDown className="w-3 h-3" aria-hidden="true" />
                          ) : (
                            <ChevronRight className="w-3 h-3" aria-hidden="true" />
                          )}
                          <span>Items ({layer.vectorItems.length})</span>
                        </button>
                      </div>
                    )}

                    {!canEdit && layer.vectorItems.length > 0 && (
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedFeaturesLayerId((prev) =>
                            prev === layer.id ? null : layer.id
                          )
                        }
                        className="h-5 px-1.5 rounded border border-studio-border bg-studio-muted/40 hover:bg-indigo-50 dark:hover:bg-indigo-950/50 text-studio-ink-secondary text-[10px] font-semibold inline-flex items-center gap-0.5"
                      >
                        {expandedFeaturesLayerId === layer.id ? (
                          <ChevronDown className="w-3 h-3" aria-hidden="true" />
                        ) : (
                          <ChevronRight className="w-3 h-3" aria-hidden="true" />
                        )}
                        <span>Features ({layer.vectorItems.length})</span>
                      </button>
                    )}

                    {expandedFeaturesLayerId === layer.id && (
                      <div className="rounded border border-studio-border bg-studio-muted/40 divide-y divide-studio-border max-h-44 overflow-y-auto">
                        {layer.vectorItems.length === 0 ? (
                          <div className="p-2 text-[10px] text-studio-ink-muted italic">
                            No features yet. Use + Point, + Line, or + Polygon above to add to this
                            layer.
                          </div>
                        ) : (
                          layer.vectorItems.map((item) => {
                            const itemKey = `${layer.id}:${item.id}`;
                            const isConfirmingItemDel = confirmDeleteItemKey === itemKey;
                            const isActiveItem =
                              activeVectorDraft?.layerId === layer.id &&
                              activeVectorDraft.itemId === item.id;
                            const kindTag =
                              item.kind === 'point' ? 'PT' : item.kind === 'line' ? 'LN' : 'PG';
                            return (
                              <div
                                key={item.id}
                                className={`px-2 py-1 flex items-center justify-between gap-1.5 ${
                                  isActiveItem ? 'bg-indigo-50 dark:bg-indigo-950/40' : ''
                                }`}
                              >
                                <button
                                  type="button"
                                  onClick={() =>
                                    onSelectVectorFeature({
                                      layerId: layer.id,
                                      layerName: layer.name,
                                      sourceFormat: layer.sourceFormat,
                                      item,
                                    })
                                  }
                                  className="min-w-0 flex-1 flex items-center gap-1.5 text-left hover:text-indigo-800 dark:hover:text-indigo-300"
                                >
                                  <span
                                    className="w-2 h-2 rounded-full shrink-0 border border-black/15"
                                    style={{ backgroundColor: item.color }}
                                  />
                                  <span className="text-[9px] font-mono font-bold text-studio-ink-muted shrink-0">
                                    {kindTag}
                                  </span>
                                  <span className="truncate font-medium text-studio-ink">
                                    {item.name}
                                  </span>
                                </button>
                                {canEdit && !isConfirmingItemDel && (
                                  <div className="flex items-center gap-0.5 shrink-0">
                                    <button
                                      type="button"
                                      onClick={() => onStartEditVectorFeature(layer, item)}
                                      className="p-0.5 rounded text-indigo-800 dark:text-indigo-300 hover:bg-indigo-100 dark:hover:bg-indigo-950/60"
                                      title={`Edit "${item.name}"`}
                                    >
                                      <Edit3 className="w-3 h-3" aria-hidden="true" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setConfirmDeleteItemKey(itemKey)}
                                      className="p-0.5 rounded text-red-700 dark:text-red-400 hover:bg-red-100 dark:hover:bg-red-950/60"
                                      title={`Delete "${item.name}"`}
                                    >
                                      <Trash2 className="w-3 h-3" aria-hidden="true" />
                                    </button>
                                  </div>
                                )}
                                {canEdit && isConfirmingItemDel && (
                                  <div className="flex items-center gap-1 shrink-0">
                                    <button
                                      type="button"
                                      onClick={() => setConfirmDeleteItemKey(null)}
                                      className="px-1.5 py-0.5 rounded border border-studio-border bg-studio-surface text-[9px] font-semibold text-studio-ink-secondary"
                                    >
                                      No
                                    </button>
                                    <button
                                      type="button"
                                      disabled={busyId === itemKey}
                                      onClick={async () => {
                                        setBusyId(itemKey);
                                        try {
                                          await onDeleteVectorFeature(layer.id, item.id);
                                          setConfirmDeleteItemKey(null);
                                        } finally {
                                          setBusyId(null);
                                        }
                                      }}
                                      className="px-1.5 py-0.5 rounded bg-[#DC2626] text-white text-[9px] font-semibold"
                                    >
                                      Del
                                    </button>
                                  </div>
                                )}
                              </div>
                            );
                          })
                        )}
                      </div>
                    )}
                  </div>
                )}

                {/* Inline Rename / Notes Editor */}
                {isEditingMeta && (
                  <div className="pl-5 pt-1 space-y-1.5">
                    <input
                      type="text"
                      value={nameDraft}
                      onChange={(e) => setNameDraft(e.target.value)}
                      maxLength={140}
                      placeholder="Layer name"
                      className="w-full h-7 px-2 rounded border border-studio-border-strong text-xs text-studio-ink"
                    />
                    <textarea
                      rows={2}
                      value={notesDraft}
                      onChange={(e) => setNotesDraft(e.target.value)}
                      maxLength={2000}
                      placeholder="Layer notes (source, date, reference…)"
                      className="w-full px-2 py-1 rounded border border-studio-border-strong text-[11px] text-studio-ink"
                    />
                    <div className="flex items-center justify-end gap-1.5">
                      <button
                        type="button"
                        onClick={() => setEditingMetaId(null)}
                        className="h-6 px-2 rounded border border-studio-border text-studio-ink-secondary font-semibold"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={async () => {
                          setBusyId(layer.id);
                          try {
                            await onUpdateLayer(layer.id, {
                              name: nameDraft.trim() || layer.name,
                              notes: notesDraft.trim(),
                            });
                            setEditingMetaId(null);
                          } finally {
                            setBusyId(null);
                          }
                        }}
                        className="h-6 px-2.5 rounded bg-studio-accent text-white font-semibold"
                      >
                        Save
                      </button>
                    </div>
                  </div>
                )}

                {/* Confirm Delete Row */}
                {isConfirmingDel && (
                  <div className="pl-5 pt-1 flex items-center justify-between gap-2 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800/70 rounded px-2 py-1.5">
                    <span className="text-[11px] font-semibold text-red-700 dark:text-red-400">
                      Remove this layer permanently?
                    </span>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(null)}
                        className="h-6 px-2 rounded border border-studio-border bg-studio-surface text-studio-ink-secondary font-semibold"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={async () => {
                          setBusyId(layer.id);
                          try {
                            await onDeleteLayer(layer);
                            setConfirmDeleteId(null);
                          } finally {
                            setBusyId(null);
                          }
                        }}
                        className="h-6 px-2.5 rounded bg-[#DC2626] hover:bg-[#B91C1C] text-white font-semibold"
                      >
                        Delete
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};

/* ============================================================================
 * 4. Selected KML / Vector Feature Inspector Card
 * ============================================================================ */
export const ParkMapVectorFeatureInspectorCard: React.FC<{
  selection: SelectedCustomLayerFeature;
  canEdit?: boolean;
  saving?: boolean;
  onClose: () => void;
  onEdit?: () => void;
  onDelete?: () => Promise<void>;
}> = ({ selection, canEdit = false, saving = false, onClose, onEdit, onDelete }) => {
  const { item, layerName, sourceFormat } = selection;
  const [confirmDelete, setConfirmDelete] = useState(false);
  const firstPt = item.points[0];
  const lengthMeters =
    item.kind === 'line' ? Math.round(computePolylineLengthMeters(item.points)) : null;
  const areaSqM =
    item.kind === 'polygon' ? Math.round(computePolygonAreaSqM(item.points)) : null;

  useEffect(() => {
    setConfirmDelete(false);
  }, [item.id, selection.layerId]);

  return (
    <div className="bg-studio-surface border border-indigo-200 dark:border-indigo-800/70 rounded-md shadow-xs overflow-hidden text-xs">
      <div className="px-3 py-2 bg-indigo-50 dark:bg-indigo-950/40 border-b border-indigo-200 dark:border-indigo-800/70 flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <span
            className="w-2.5 h-2.5 rounded-full shrink-0"
            style={{ backgroundColor: item.color }}
          />
          <span className="font-bold text-studio-ink truncate">{item.name}</span>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close layer feature inspector"
          className="p-1 rounded text-studio-ink-secondary hover:bg-white/70"
        >
          <X className="w-3.5 h-3.5" aria-hidden="true" />
        </button>
      </div>
      <div className="p-3 space-y-2 text-[11px]">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="px-1.5 py-0.5 rounded bg-indigo-50 dark:bg-indigo-950/40 text-indigo-800 dark:text-indigo-300 font-semibold">
            {layerName} ({sourceFormat.toUpperCase()})
          </span>
          <span className="px-1.5 py-0.5 rounded bg-studio-muted text-studio-ink-secondary font-semibold capitalize">
            {item.kind}
          </span>
          {lengthMeters !== null && (
            <span className="font-mono text-studio-ink font-semibold">~{lengthMeters} m</span>
          )}
          {areaSqM !== null && (
            <span className="font-mono text-studio-ink font-semibold">~{areaSqM} m²</span>
          )}
        </div>

        {firstPt && (
          <div className="font-mono text-[10px] text-studio-ink-muted">
            GPS: {firstPt.lat.toFixed(6)}, {firstPt.lng.toFixed(6)}
            {item.points.length > 1 ? ` (${item.points.length} vertices)` : ''}
          </div>
        )}

        {item.description ? (
          <div className="p-2 rounded bg-studio-muted/60 border border-studio-border text-studio-ink whitespace-pre-wrap leading-relaxed max-h-40 overflow-y-auto">
            {item.description}
          </div>
        ) : (
          <p className="text-studio-ink-muted italic">No additional attributes or description in file.</p>
        )}

        {canEdit && (onEdit || onDelete) && (
          <div className="pt-1.5 border-t border-studio-border flex flex-wrap items-center gap-1.5">
            {onEdit && (
              <button
                type="button"
                disabled={saving}
                onClick={onEdit}
                className="h-7 px-2.5 rounded bg-[#3730A3] hover:bg-[#312E81] text-white text-[11px] font-semibold inline-flex items-center gap-1 disabled:opacity-50"
              >
                <Edit3 className="w-3 h-3" aria-hidden="true" />
                <span>Edit / Move</span>
              </button>
            )}
            {onDelete && !confirmDelete && (
              <button
                type="button"
                disabled={saving}
                onClick={() => setConfirmDelete(true)}
                className="h-7 px-2.5 rounded border border-red-200 dark:border-red-800/70 bg-red-50 dark:bg-red-950/40 hover:bg-red-100 dark:hover:bg-red-950/60 text-red-700 dark:text-red-400 text-[11px] font-semibold inline-flex items-center gap-1 ml-auto disabled:opacity-50"
              >
                <Trash2 className="w-3 h-3" aria-hidden="true" />
                <span>Delete</span>
              </button>
            )}
            {onDelete && confirmDelete && (
              <div className="w-full flex items-center justify-between gap-2 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800/70 rounded px-2 py-1.5 mt-1">
                <span className="text-[11px] font-semibold text-red-700 dark:text-red-400">
                  Remove from layer?
                </span>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(false)}
                    className="h-6 px-2 rounded border border-studio-border bg-studio-surface text-studio-ink-secondary font-semibold"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void onDelete()}
                    className="h-6 px-2.5 rounded bg-[#DC2626] hover:bg-[#B91C1C] text-white font-semibold"
                  >
                    Confirm
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};

/* ============================================================================
 * 5. KML / Vector Feature Create & Edit Card (Points, Lines & Polygons)
 * ============================================================================ */
export interface ParkMapVectorFeatureEditorCardProps {
  draft: VectorFeatureEditorDraft;
  saving: boolean;
  isAddingOnMap: boolean;
  onChange: (updater: (prev: VectorFeatureEditorDraft) => VectorFeatureEditorDraft) => void;
  onPickPointOnMap: () => void;
  onToggleDrawOnMap: () => void;
  onUndoLastPoint: () => void;
  onClearPoints: () => void;
  onSave: () => Promise<void>;
  onCancel: () => void;
}

export const ParkMapVectorFeatureEditorCard: React.FC<ParkMapVectorFeatureEditorCardProps> = ({
  draft,
  saving,
  isAddingOnMap,
  onChange,
  onPickPointOnMap,
  onToggleDrawOnMap,
  onUndoLastPoint,
  onClearPoints,
  onSave,
  onCancel,
}) => {
  const minPoints = draft.kind === 'point' ? 1 : draft.kind === 'line' ? 2 : 3;
  const hasEnoughPoints = draft.points.length >= minPoints;
  const firstPt = draft.points[0] ?? null;
  const lengthMeters =
    draft.kind === 'line' && draft.points.length >= 2
      ? Math.round(computePolylineLengthMeters(draft.points))
      : null;
  const areaSqM =
    draft.kind === 'polygon' && draft.points.length >= 3
      ? Math.round(computePolygonAreaSqM(draft.points))
      : null;

  const kindLabel =
    draft.kind === 'point' ? 'Point' : draft.kind === 'line' ? 'Line' : 'Polygon';

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (hasEnoughPoints && !saving) {
          void onSave();
        }
      }}
      className="bg-studio-surface border border-indigo-400 dark:border-indigo-600 rounded-md shadow-xs overflow-hidden text-xs"
    >
      <div className="px-3 py-2 bg-[#3730A3] text-white flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          {draft.kind === 'point' ? (
            <MapPin className="w-3.5 h-3.5 shrink-0 text-[#C7D2FE]" aria-hidden="true" />
          ) : draft.kind === 'line' ? (
            <Route className="w-3.5 h-3.5 shrink-0 text-[#BAE6FD]" aria-hidden="true" />
          ) : (
            <Pentagon className="w-3.5 h-3.5 shrink-0 text-[#99F6E4]" aria-hidden="true" />
          )}
          <div className="min-w-0">
            <div className="font-bold truncate">
              {draft.mode === 'create' ? `Add KML ${kindLabel}` : `Edit KML ${kindLabel}`}
            </div>
            <div className="text-[10px] text-[#C7D2FE] truncate">Layer: {draft.layerName}</div>
          </div>
        </div>
        <button
          type="button"
          onClick={onCancel}
          disabled={saving}
          aria-label="Cancel KML feature editor"
          className="p-1 rounded text-[#C7D2FE] hover:text-white hover:bg-white/10"
        >
          <X className="w-3.5 h-3.5" aria-hidden="true" />
        </button>
      </div>

      <div className="p-3 space-y-2.5 text-[11px]">
        {/* Name */}
        <label className="block space-y-1">
          <span className="font-semibold text-studio-ink">Feature Name</span>
          <input
            type="text"
            required
            maxLength={140}
            value={draft.name}
            onChange={(e) => onChange((prev) => ({ ...prev, name: e.target.value }))}
            placeholder={`e.g. ${
              draft.kind === 'point'
                ? 'Gate Valve, Hydrant, Site Marker'
                : draft.kind === 'line'
                ? 'Power Trench, Boundary Fence'
                : 'Works Zone, Car Park Area'
            }`}
            className="w-full h-7 px-2 rounded border border-studio-border-strong bg-studio-surface text-xs text-studio-ink"
          />
        </label>

        {/* Description / Notes */}
        <label className="block space-y-1">
          <span className="font-semibold text-studio-ink">Description / Notes</span>
          <textarea
            rows={2}
            maxLength={800}
            value={draft.description}
            onChange={(e) => onChange((prev) => ({ ...prev, description: e.target.value }))}
            placeholder="Optional details saved inside the KML feature…"
            className="w-full px-2 py-1 rounded border border-studio-border-strong bg-studio-surface text-[11px] text-studio-ink"
          />
        </label>

        {/* Style: Color + Width / Opacity */}
        <div className="space-y-1.5">
          <span className="font-semibold text-studio-ink block">Color &amp; Style</span>
          <div className="flex flex-wrap items-center gap-1.5">
            {VECTOR_COLOR_SWATCHES.map((swatch) => (
              <button
                key={swatch}
                type="button"
                onClick={() => onChange((prev) => ({ ...prev, color: swatch }))}
                aria-label={`Set color ${swatch}`}
                className={`w-5 h-5 rounded-full border-2 transition-transform ${
                  draft.color.toLowerCase() === swatch.toLowerCase()
                    ? 'border-studio-border-strong scale-110'
                    : 'border-white shadow-xs'
                }`}
                style={{ backgroundColor: swatch }}
              />
            ))}
            <input
              type="color"
              aria-label="Custom feature color"
              value={draft.color}
              onChange={(e) => onChange((prev) => ({ ...prev, color: e.target.value }))}
              className="w-6 h-5 rounded border border-studio-border-strong cursor-pointer p-0 bg-transparent ml-auto"
              title="Custom color"
            />
          </div>

          {draft.kind !== 'point' && (
            <div className="grid grid-cols-2 gap-2 pt-1">
              <label className="space-y-0.5">
                <span className="text-[10px] text-studio-ink-muted flex justify-between">
                  <span>Line Width</span>
                  <span className="font-mono font-semibold text-studio-ink">
                    {draft.strokeWidth}px
                  </span>
                </span>
                <input
                  type="range"
                  min={1}
                  max={10}
                  step={0.5}
                  value={draft.strokeWidth}
                  onChange={(e) =>
                    onChange((prev) => ({ ...prev, strokeWidth: Number(e.target.value) }))
                  }
                  className="w-full accent-[#3730A3] h-1.5"
                />
              </label>

              {draft.kind === 'polygon' && (
                <label className="space-y-0.5">
                  <span className="text-[10px] text-studio-ink-muted flex justify-between">
                    <span>Fill Opacity</span>
                    <span className="font-mono font-semibold text-studio-ink">
                      {Math.round(draft.fillOpacity * 100)}%
                    </span>
                  </span>
                  <input
                    type="range"
                    min={0}
                    max={85}
                    step={5}
                    value={Math.round(draft.fillOpacity * 100)}
                    onChange={(e) =>
                      onChange((prev) => ({
                        ...prev,
                        fillOpacity: Number(e.target.value) / 100,
                      }))
                    }
                    className="w-full accent-[#0F766E] h-1.5"
                  />
                </label>
              )}
            </div>
          )}
        </div>

        {/* Geometry Controls */}
        <div className="p-2 rounded bg-studio-muted/60 border border-studio-border space-y-2">
          {draft.kind === 'point' ? (
            <>
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-studio-ink">Pin Location</span>
                <button
                  type="button"
                  onClick={onPickPointOnMap}
                  className={`h-6 px-2 rounded border text-[10px] font-semibold inline-flex items-center gap-1 ${
                    isAddingOnMap
                      ? 'bg-[#D97706] border-[#D97706] text-white'
                      : 'bg-studio-surface border-indigo-200 dark:border-indigo-800/70 text-indigo-800 dark:text-indigo-300 hover:bg-indigo-50 dark:hover:bg-indigo-950/50'
                  }`}
                >
                  <Crosshair className="w-3 h-3" aria-hidden="true" />
                  <span>{isAddingOnMap ? 'Click Map Now…' : 'Place / Move on Map'}</span>
                </button>
              </div>
              {firstPt ? (
                <div className="grid grid-cols-2 gap-1.5">
                  <label className="space-y-0.5">
                    <span className="text-[10px] text-studio-ink-muted">Latitude</span>
                    <input
                      type="number"
                      step="0.000001"
                      value={firstPt.lat}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        if (!Number.isFinite(val)) return;
                        onChange((prev) => ({
                          ...prev,
                          points: [{ lat: val, lng: firstPt.lng }],
                        }));
                      }}
                      className="w-full h-6 px-1.5 rounded border border-studio-border-strong bg-studio-surface font-mono text-[11px]"
                    />
                  </label>
                  <label className="space-y-0.5">
                    <span className="text-[10px] text-studio-ink-muted">Longitude</span>
                    <input
                      type="number"
                      step="0.000001"
                      value={firstPt.lng}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        if (!Number.isFinite(val)) return;
                        onChange((prev) => ({
                          ...prev,
                          points: [{ lat: firstPt.lat, lng: val }],
                        }));
                      }}
                      className="w-full h-6 px-1.5 rounded border border-studio-border-strong bg-studio-surface font-mono text-[11px]"
                    />
                  </label>
                </div>
              ) : (
                <p className="text-[10px] text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/70 rounded px-2 py-1">
                  Click anywhere on the map to drop this pin.
                </p>
              )}
              <p className="text-[10px] text-studio-ink-muted">
                Tip: Drag the pin directly on the satellite map to fine-tune its position.
              </p>
            </>
          ) : (
            <>
              <div className="flex items-center justify-between gap-2">
                <div className="font-semibold text-studio-ink">
                  Vertices: <span className="font-mono">{draft.points.length}</span>
                  <span className="text-studio-ink-muted font-normal">
                    /{MAX_LAYER_POINTS_PER_ITEM}
                  </span>
                  {lengthMeters !== null && (
                    <span className="ml-1.5 font-mono text-sky-700 dark:text-sky-400">~{lengthMeters} m</span>
                  )}
                  {areaSqM !== null && (
                    <span className="ml-1.5 font-mono text-teal-700 dark:text-teal-400">~{areaSqM} m²</span>
                  )}
                </div>
                <button
                  type="button"
                  onClick={onToggleDrawOnMap}
                  className={`h-6 px-2 rounded border text-[10px] font-semibold ${
                    isAddingOnMap
                      ? 'bg-[#0284C7] border-[#0284C7] text-white'
                      : 'bg-studio-surface border-indigo-200 dark:border-indigo-800/70 text-indigo-800 dark:text-indigo-300 hover:bg-indigo-50 dark:hover:bg-indigo-950/50'
                  }`}
                >
                  {isAddingOnMap ? 'Adding on Map…' : '+ Click Map to Add'}
                </button>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={draft.points.length === 0}
                  onClick={onUndoLastPoint}
                  className="h-6 px-2 rounded border border-studio-border bg-studio-surface hover:bg-indigo-50 dark:hover:bg-indigo-950/50 text-studio-ink font-semibold inline-flex items-center gap-1 disabled:opacity-40"
                >
                  <Undo2 className="w-3 h-3" aria-hidden="true" />
                  <span>Undo Last</span>
                </button>
                <button
                  type="button"
                  disabled={draft.points.length === 0}
                  onClick={onClearPoints}
                  className="h-6 px-2 rounded border border-studio-border bg-studio-surface hover:bg-red-50 dark:hover:bg-red-950/50 text-red-700 dark:text-red-400 font-semibold disabled:opacity-40"
                >
                  Clear All
                </button>
              </div>
              <p className="text-[10px] text-studio-ink-muted leading-snug">
                Click map to append points, drag numbered handles to reshape, click{' '}
                <strong>+</strong> midpoints to insert a corner, or double-click a handle to remove
                it.
              </p>
              {!hasEnoughPoints && (
                <p className="text-[10px] text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/70 rounded px-2 py-1">
                  Add at least {minPoints} points on the map to save this {kindLabel.toLowerCase()}.
                </p>
              )}
            </>
          )}
        </div>

        {/* Footer Actions */}
        <div className="flex items-center justify-end gap-1.5 pt-1">
          <button
            type="button"
            disabled={saving}
            onClick={onCancel}
            className="h-7 px-3 rounded border border-studio-border-strong bg-studio-surface hover:bg-studio-muted text-studio-ink-secondary font-semibold"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving || !hasEnoughPoints || !draft.name.trim()}
            className="h-7 px-3 rounded bg-[#3730A3] hover:bg-[#312E81] disabled:opacity-40 text-white font-semibold inline-flex items-center gap-1"
          >
            {saving ? (
              <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />
            ) : (
              <Check className="w-3 h-3" aria-hidden="true" />
            )}
            <span>{draft.mode === 'create' ? 'Add to Layer' : 'Save Changes'}</span>
          </button>
        </div>
      </div>
    </form>
  );
};
