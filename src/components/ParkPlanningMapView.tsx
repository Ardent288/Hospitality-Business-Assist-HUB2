import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  APIProvider,
  AdvancedMarker,
  InfoWindow,
  Map as GoogleMap,
  useApiIsLoaded,
  useApiLoadingStatus,
  useMap,
  APILoadingStatus,
} from '@vis.gl/react-google-maps';
import {
  ArrowDownLeft,
  ArrowLeftRight,
  ArrowUpRight,
  Calendar,
  Check,
  CheckCircle2,
  Circle,
  ClipboardList,
  Compass,
  Copy,
  Crosshair,
  Download,
  Droplets,
  Edit3,
  Eye,
  EyeOff,
  FileText,
  Flag,
  Flame,
  Home,
  Layers,
  ListChecks,
  Map as MapIcon,
  MapPin,
  MapPinPlus,
  MessageSquarePlus,
  Pentagon,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  SlidersHorizontal,
  Trash2,
  Undo2,
  Users,
  Wrench,
  X,
  ZoomIn,
  ZoomOut,
  Navigation,
  Printer,
  Route,
  Sparkles,
  Upload,
} from 'lucide-react';
import { useSecurityContext } from '../context/SecurityContextProvider';
import {
  BRIDPORT_ALL_GCPS,
  BRIDPORT_ENTRANCE_GCPS,
  BRIDPORT_PARK_CENTER,
  BRIDPORT_PARK_FEATURES,
  MAP_GRAPHIC_GLOBAL_FIT,
  type BridportFeatureCategory,
} from '../data/bridportParkGeoref';
import { dailyBriefingService } from '../services/dailyBriefingService';
import {
  MAX_POLYGON_VERTICES,
  PARK_BASE_FEATURE_STATUSES,
  PARK_FEATURE_CATEGORIES,
  PARK_WORKS_FEATURE_STATUSES,
  PARK_WORKS_FEATURE_TYPES,
  PARK_WORKS_NOTE_STATUSES,
  PARK_WORKS_NOTE_TYPES,
  PARK_WORKS_PRIORITIES,
  computePolygonAreaSqM,
  computePolygonCentroid,
  computePolylineLengthMeters,
  formatFeatureScheduleLabel,
  getFeatureScheduleState,
  getHobartTodayIso,
  isFeatureVisibleOnDate,
  parkPlanningService,
  type LatLngPoint,
  type ParkBaseFeatureStatus,
  type ParkFeatureGeometryType,
  type ParkFeatureOverride,
  type ParkWorksFeature,
  type ParkWorksFeatureStatus,
  type ParkWorksFeatureType,
  type ParkWorksNote,
  type ParkWorksNoteStatus,
  type ParkWorksNoteType,
  type ParkWorksPriority,
} from '../services/parkPlanningService';
import {
  buildParkOperationalOverlay,
  buildShortStayNoteEntries,
  extractStayArrivalDeparture,
  formatArrivalDepartureLabel,
  getOperationalStatusSummaryLabel,
  resolveArrivalStayDates,
  resolveDepartureStayDates,
  type SiteOperationalStatus,
} from '../utils/parkOccupancyMatcher';
import {
  ParkFeatureListPanel,
  type FeatureInlinePatch,
  type UnifiedParkFeature,
} from './ParkFeatureListPanel';
import {
  DraftAreaDrawingOverlay,
  DraftLineDrawingOverlay,
  ParkAreaPolygonOverlay,
  ParkLinePolylineOverlay,
  UserLocationMarker,
} from './ParkMapOverlays';
import { ParkMapAiPlanner } from './ParkMapAiPlanner';
import { ParkMapExportModal } from './ParkMapExportModal';
import { ParkAnnualSitesTab } from './ParkAnnualSitesTab';
import {
  downloadCampAndPoweredSitesGeoJson,
  downloadCurrentMapGeoJson,
} from '../utils/parkSitesGeoJsonExporter';
import type { AiMapProposedAction } from '../services/parkMapAiService';
import {
  buildPlumbingAiSummaryFromNetwork,
  computePlumbingNetworkStats,
  computePlumbingPathMeters,
  findPlumbingIsolationInNetwork,
  type PlumbingPipeLine,
  type PlumbingValveNode,
  type PlumbingValveType,
} from '../data/bridportPlumbingMains';
import {
  loadCachedPlumbingRecords,
  mergePlumbingNetwork,
  parkPlumbingService,
  parseAffectedSiteCodes,
  type ParkPlumbingRecord,
} from '../services/parkPlumbingService';
import {
  ParkPlumbingMapOverlay,
  type SelectedPlumbingItem,
} from './ParkPlumbingMapOverlay';
import {
  ParkPlumbingInspector,
  PlumbingItemEditorCard,
  PlumbingRemovedItemsCard,
  PlumbingSourcePdfModal,
  type PlumbingEditorDraft,
} from './ParkPlumbingInspector';
import {
  exportLayerToKmlString,
  loadCachedMapLayers,
  MAX_LAYER_POINTS_PER_ITEM,
  MAX_LAYER_VECTOR_ITEMS,
  parkMapLayerService,
  type ParkMapLayer,
  type ParkMapLayerBounds,
  type ParkMapLayerImagePlacement,
  type ParkMapLayerVectorItem,
  type UpdateParkMapLayerPatch,
} from '../services/parkMapLayerService';
import { parseUploadedMapLayerFile } from '../utils/mapLayerFileParser';
import {
  CustomLayerBoundsController,
  ParkCustomLayersOverlay,
  type SelectedCustomLayerFeature,
  type VectorFeatureEditorDraft,
} from './ParkCustomLayersOverlay';
import {
  ParkMapLayersManagerCard,
  ParkMapLayersSubBar,
  ParkMapLayerUploadModal,
  ParkMapVectorFeatureEditorCard,
  ParkMapVectorFeatureInspectorCard,
} from './ParkMapLayersPanel';

type GoogleMapTypeId = 'satellite' | 'hybrid' | 'roadmap' | 'terrain';
type OperationalMapFilter = 'all' | 'occupied' | 'arriving' | 'departing' | 'turnover';
type MapPlacementMode =
  | 'none'
  | 'create-point'
  | 'draw-area'
  | 'draw-line'
  | 'reposition'
  | 'plumbing-place-valve'
  | 'plumbing-draw-pipe'
  | 'plumbing-reposition-valve'
  | 'kml-add-point'
  | 'kml-draw-line'
  | 'kml-draw-polygon'
  | 'kml-reposition-point';

const MapLocationController: React.FC<{
  userLocation: { lat: number; lng: number } | null;
  followUser: boolean;
  centerSeq: number;
  onUserDragMap: () => void;
}> = ({ userLocation, followUser, centerSeq, onUserDragMap }) => {
  const map = useMap();
  const lastPanRef = useRef<string>('');
  const lastCenterSeqRef = useRef<number>(0);
  const onDragRef = useRef(onUserDragMap);
  onDragRef.current = onUserDragMap;

  useEffect(() => {
    if (!map) return;
    const listener = map.addListener('dragstart', () => {
      onDragRef.current();
    });
    return () => {
      google.maps.event.removeListener(listener);
    };
  }, [map]);

  useEffect(() => {
    if (!map || !userLocation) return;
    const key = `${userLocation.lat.toFixed(6)},${userLocation.lng.toFixed(6)}`;
    const forceCenter = centerSeq > 0 && centerSeq !== lastCenterSeqRef.current;
    if (forceCenter) {
      lastCenterSeqRef.current = centerSeq;
      lastPanRef.current = key;
      map.panTo(userLocation);
      if ((map.getZoom() ?? 17) < 18) {
        map.setZoom(18);
      }
      return;
    }
    if (followUser && lastPanRef.current !== key) {
      lastPanRef.current = key;
      map.panTo(userLocation);
    }
  }, [map, userLocation, followUser, centerSeq]);

  return null;
};

const GMP_ATTRIBUTION_IDS = ['gmp_mcp_codeassist_v1_aistudio'];

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function triggerFileDownload(fileName: string, content: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
}

function findNearestPrecinct(lat: number, lng: number): string {
  let best = BRIDPORT_ENTRANCE_GCPS[0];
  let bestDistSq = Number.POSITIVE_INFINITY;
  for (const ent of BRIDPORT_ENTRANCE_GCPS) {
    const dLat = lat - ent.lat;
    const dLng = (lng - ent.lng) * Math.cos((lat * Math.PI) / 180);
    const distSq = dLat * dLat + dLng * dLng;
    if (distSq < bestDistSq) {
      bestDistSq = distSq;
      best = ent;
    }
  }
  return best ? best.precinct : 'Park-wide';
}

function formatShortDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString([], {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function isHighPriority(priority: ParkWorksPriority): boolean {
  return priority === 'High' || priority === 'Urgent';
}

function statusTextClass(status: string): string {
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

function priorityTextClass(priority: ParkWorksPriority): string {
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

function customMarkerColors(
  featureType: string,
  status: string,
  priority: ParkWorksPriority,
  isSelected: boolean
): { bg: string; border: string; text: string } {
  if (isSelected) {
    return { bg: '#FFFFFF', border: '#D97706', text: '#1B2340' };
  }
  if (status === 'Completed') {
    return { bg: '#15803D', border: '#DCFCE7', text: '#FFFFFF' };
  }
  if (priority === 'Urgent') {
    return { bg: '#B91C1C', border: '#FEE2E2', text: '#FFFFFF' };
  }
  switch (featureType) {
    case 'Hazard / Tree':
      return { bg: '#DC2626', border: '#FEE2E2', text: '#FFFFFF' };
    case 'Utility / Service':
      return { bg: '#0F766E', border: '#CCFBF1', text: '#FFFFFF' };
    case 'Infrastructure':
      return { bg: '#9333EA', border: '#F3E8FF', text: '#FFFFFF' };
    case 'Upgrade Plan':
      return { bg: '#2563EB', border: '#DBEAFE', text: '#FFFFFF' };
    case 'Signage / Access':
      return { bg: '#475569', border: '#F1F5F9', text: '#FFFFFF' };
    case 'Annual Site':
      return { bg: '#B45309', border: '#FEF3C7', text: '#FFFFFF' };
    case 'Works Zone':
    default:
      return { bg: '#D97706', border: '#FEF3C7', text: '#FFFFFF' };
  }
}

function operationalMarkerColors(
  occ: SiteOperationalStatus,
  isSelected: boolean
): { bg: string; border: string; text: string; ring: string } {
  if (isSelected) {
    return { bg: '#FFFFFF', border: '#2F3B69', text: '#1B2340', ring: 'ring-2 ring-[#38BDF8]' };
  }
  switch (occ.primaryStatus) {
    case 'turnover':
      return { bg: '#7E22CE', border: '#F3E8FF', text: '#FFFFFF', ring: 'ring-2 ring-purple-300 dark:ring-purple-700' };
    case 'arriving-pending':
      return { bg: '#EA580C', border: '#FFEDD5', text: '#FFFFFF', ring: 'ring-2 ring-orange-300 dark:ring-orange-700' };
    case 'arriving-checked-in':
      return { bg: '#DC2626', border: '#FEE2E2', text: '#FFFFFF', ring: 'ring-2 ring-red-300 dark:ring-red-700' };
    case 'departing-due':
      return { bg: '#64748B', border: '#F1F5F9', text: '#FFFFFF', ring: 'ring-2 ring-studio-border-strong' };
    case 'departing-checked-out':
      return { bg: '#475569', border: '#E2E8F0', text: '#FFFFFF', ring: 'ring-1 ring-studio-border-strong' };
    case 'occupied':
    default:
      return { bg: '#DC2626', border: '#FEE2E2', text: '#FFFFFF', ring: 'ring-1 ring-red-300 dark:ring-red-700' };
  }
}

function operationalPanelClasses(occ: SiteOperationalStatus): {
  box: string;
  title: string;
  subtle: string;
} {
  switch (occ.primaryStatus) {
    case 'turnover':
      return {
        box: 'bg-purple-50 dark:bg-purple-950/40 border-purple-200 dark:border-purple-800/70',
        title: 'text-purple-700 dark:text-purple-400',
        subtle: 'text-purple-700/80 dark:text-purple-400/80',
      };
    case 'arriving-pending':
      return {
        box: 'bg-orange-50 dark:bg-orange-950/40 border-orange-200 dark:border-orange-800/70',
        title: 'text-orange-700 dark:text-orange-400',
        subtle: 'text-orange-700/80 dark:text-orange-400/80',
      };
    case 'departing-due':
    case 'departing-checked-out':
      return {
        box: 'bg-studio-muted/60 border-studio-border-strong',
        title: 'text-studio-ink-secondary',
        subtle: 'text-studio-ink-muted',
      };
    case 'arriving-checked-in':
    case 'occupied':
    default:
      return {
        box: 'bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-800/70',
        title: 'text-red-700 dark:text-red-400',
        subtle: 'text-red-700/80 dark:text-red-400/80',
      };
  }
}

function parkMarkerColors(
  category: string,
  status: string,
  isSelected: boolean
): { bg: string; border: string; text: string } {
  if (isSelected) {
    return { bg: '#FFFFFF', border: '#2F3B69', text: '#1B2340' };
  }
  if (status === 'Completed') {
    return { bg: '#15803D', border: '#DCFCE7', text: '#FFFFFF' };
  }
  switch (category) {
    case 'Entrance':
      return { bg: '#FACC15', border: '#991B1B', text: '#7F1D1D' };
    case 'Powered Site':
      return { bg: '#0284C7', border: '#E0F2FE', text: '#FFFFFF' };
    case 'Camp Site':
      return { bg: '#15803D', border: '#DCFCE7', text: '#FFFFFF' };
    case 'Annual Site':
      return { bg: '#B45309', border: '#FEF3C7', text: '#FFFFFF' };
    case 'Cabin':
      return { bg: '#6D28D9', border: '#EDE9FE', text: '#FFFFFF' };
    case 'Facility':
    default:
      return { bg: '#1E293B', border: '#F8FAFC', text: '#F8FAFC' };
  }
}

/**
 * Custom Google Maps OverlayView that aligns Map5d_daddb236.png directly onto
 * Google Maps using the georeferenced global fit.
 */
const ParkGraphicMapOverlay: React.FC<{ visible: boolean; opacity: number }> = ({
  visible,
  opacity,
}) => {
  const map = useMap();

  useEffect(() => {
    if (!map || !visible || opacity <= 0 || typeof google === 'undefined' || !google.maps?.OverlayView) {
      return;
    }

    class BridportGraphicOverlay extends google.maps.OverlayView {
      private container: HTMLDivElement | null = null;
      private img: HTMLImageElement | null = null;

      onAdd(): void {
        const div = document.createElement('div');
        div.style.position = 'absolute';
        div.style.pointerEvents = 'none';
        div.style.transformOrigin = '50% 50%';

        const img = document.createElement('img');
        img.src = '/assets/aistudio/Map5d_daddb236.webp';
        img.alt = 'Bridport Seaside Caravan Park georeferenced graphic overlay';
        img.style.width = '100%';
        img.style.height = '100%';
        img.style.display = 'block';
        img.style.clipPath = 'inset(19.5% 1.8% 27.5% 1.8%)';
        img.style.opacity = String(opacity);

        div.appendChild(img);
        this.container = div;
        this.img = img;
        const panes = this.getPanes();
        panes?.overlayLayer.appendChild(div);
      }

      draw(): void {
        if (!this.container) return;
        const projection = this.getProjection();
        if (!projection) return;

        const {
          centerLat,
          centerLng,
          metersPerPixel,
          cssRotationDeg,
          imageWidthPx,
          imageHeightPx,
        } = MAP_GRAPHIC_GLOBAL_FIT;

        const centerPt = projection.fromLatLngToDivPixel(
          new google.maps.LatLng(centerLat, centerLng)
        );
        const northLat = centerLat + 100 / 111132.0;
        const northPt = projection.fromLatLngToDivPixel(
          new google.maps.LatLng(northLat, centerLng)
        );
        if (!centerPt || !northPt) return;

        const screenPxPerMeter = Math.abs(centerPt.y - northPt.y) / 100;
        const widthMeters = imageWidthPx * metersPerPixel;
        const heightMeters = imageHeightPx * metersPerPixel;
        const renderedW = widthMeters * screenPxPerMeter;
        const renderedH = heightMeters * screenPxPerMeter;

        this.container.style.width = `${renderedW}px`;
        this.container.style.height = `${renderedH}px`;
        this.container.style.left = `${centerPt.x - renderedW / 2}px`;
        this.container.style.top = `${centerPt.y - renderedH / 2}px`;
        this.container.style.transform = `rotate(${cssRotationDeg}deg)`;
        if (this.img) {
          this.img.style.opacity = String(opacity);
        }
      }

      onRemove(): void {
        if (this.container?.parentElement) {
          this.container.parentElement.removeChild(this.container);
        }
        this.container = null;
        this.img = null;
      }
    }

    const overlay = new BridportGraphicOverlay();
    overlay.setMap(map);
    return () => {
      overlay.setMap(null);
    };
  }, [map, visible, opacity]);

  return null;
};

/** Imperative Google Maps camera helper (pan to selected feature / fit entire park) */
const ParkMapCameraController: React.FC<{
  focusTarget: { lat: number; lng: number; zoom?: number; seq: number } | null;
  fitParkSeq: number;
  allFeatures: UnifiedParkFeature[];
}> = ({ focusTarget, fitParkSeq, allFeatures }) => {
  const map = useMap();

  useEffect(() => {
    if (!map || !focusTarget) return;
    map.panTo({ lat: focusTarget.lat, lng: focusTarget.lng });
    if (focusTarget.zoom !== undefined) {
      map.setZoom(focusTarget.zoom);
    }
  }, [map, focusTarget]);

  useEffect(() => {
    if (!map || fitParkSeq === 0 || typeof google === 'undefined') return;
    const bounds = new google.maps.LatLngBounds();
    for (const f of allFeatures) {
      bounds.extend({ lat: f.lat, lng: f.lng });
      if (f.geometryType === 'area') {
        for (const pt of f.polygon) bounds.extend(pt);
      }
    }
    map.fitBounds(bounds, 48);
  }, [map, fitParkSeq, allFeatures]);

  return null;
};

const MapsStatusOverlay: React.FC = () => {
  const isLoaded = useApiIsLoaded();
  const status = useApiLoadingStatus();

  if (status === APILoadingStatus.FAILED || status === APILoadingStatus.AUTH_FAILURE) {
    return (
      <div className="absolute inset-0 z-20 flex items-center justify-center bg-slate-950/85 p-6 text-center">
        <div className="max-w-md bg-studio-surface border border-red-200 dark:border-red-800/70 rounded-md p-5 space-y-2">
          <p className="text-sm font-bold text-red-700 dark:text-red-400">Google Maps failed to load</p>
          <p className="text-xs text-studio-ink-secondary">
            Please verify your Google Maps Platform API key or network connection and reload.
          </p>
        </div>
      </div>
    );
  }

  if (!isLoaded) {
    return (
      <div className="absolute inset-0 z-20 flex items-center justify-center bg-slate-900/75 text-white text-xs font-medium">
        Loading Google Maps Satellite imagery for Bridport Seaside Caravan Park…
      </div>
    );
  }

  return null;
};

const INFO_WINDOW_PIXEL_OFFSET: [number, number] = [0, -18];
const EMPTY_CUSTOM_LAYERS: ParkMapLayer[] = [];

export const ParkPlanningMapView: React.FC = () => {
  const {
    activeIdentity,
    activeProperty,
    activePropertyId,
    authorized,
    denialReason,
    hasCapability,
    firebaseUser,
    operationalContext,
    refreshOperationalContext,
    triggerLiveUpdate,
    isUpdatingOperational,
    lastUpdatedAt,
    workspaceConnected,
  } = useSecurityContext();
  const canView = authorized && hasCapability('today.view');

  const [mapsApiKey, setMapsApiKey] = useState<string>(
    () => (import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined)?.trim() || ''
  );
  const [mapsKeyChecked, setMapsKeyChecked] = useState<boolean>(() => Boolean(mapsApiKey));

  const [activeTab, setActiveTab] = useState<
    'map' | 'list' | 'annual-sites' | 'notes' | 'graphic'
  >('map');
  const [mapTypeId, setMapTypeId] = useState<GoogleMapTypeId>('satellite');
  const [mapZoom, setMapZoom] = useState<number>(17);
  const [showAllSiteNumbers, setShowAllSiteNumbers] = useState<boolean>(false);
  const [showGraphicOverlay, setShowGraphicOverlay] = useState<boolean>(false);
  const [graphicOverlayOpacity, setGraphicOverlayOpacity] = useState<number>(0.55);
  const [showWorksOnly, setShowWorksOnly] = useState<boolean>(false);
  const [showPriorityOnly, setShowPriorityOnly] = useState<boolean>(false);
  const [hideDoneOnMap, setHideDoneOnMap] = useState<boolean>(false);

  // Date-based automatic visibility controls (default: today in Australia/Hobart)
  const [mapViewDate, setMapViewDate] = useState<string>(() => getHobartTodayIso());
  const [showAllDatesOnMap, setShowAllDatesOnMap] = useState<boolean>(false);

  // Live Guests & Today Arrivals/Departures map layer controls (OFF by default)
  const [showLiveOccupancyLayer, setShowLiveOccupancyLayer] = useState<boolean>(false);
  const [operationalFilter, setOperationalFilter] = useState<OperationalMapFilter>('all');
  const [showUnmappedModal, setShowUnmappedModal] = useState<boolean>(false);
  const [busyMovementId, setBusyMovementId] = useState<string | null>(null);
  const [aiPlannerOpen, setAiPlannerOpen] = useState<boolean>(false);
  const [exportModalOpen, setExportModalOpen] = useState<boolean>(false);
  const [exportPresetTitle, setExportPresetTitle] = useState<string>('');
  const [exportPresetNotes, setExportPresetNotes] = useState<string>('');

  // Collated Park Plumbing Mains Layer controls (OFF by default)
  const [showPlumbingLayer, setShowPlumbingLayer] = useState<boolean>(false);
  const [plumbingShowMain, setPlumbingShowMain] = useState<boolean>(true);
  const [plumbingShowBranches, setPlumbingShowBranches] = useState<boolean>(true);
  const [plumbingShowValves, setPlumbingShowValves] = useState<boolean>(true);
  const [plumbingShowFire, setPlumbingShowFire] = useState<boolean>(false);
  const [plumbingShowZones, setPlumbingShowZones] = useState<boolean>(false);
  const [selectedPlumbingItem, setSelectedPlumbingItem] = useState<SelectedPlumbingItem | null>(
    null
  );
  const [plumbingSiteLookup, setPlumbingSiteLookup] = useState<string>('');
  const [showPlumbingPdfModal, setShowPlumbingPdfModal] = useState<boolean>(false);
  const [showGraphicPlumbingOverlay, setShowGraphicPlumbingOverlay] = useState<boolean>(false);
  const [plumbingRecords, setPlumbingRecords] = useState<ParkPlumbingRecord[]>(() =>
    loadCachedPlumbingRecords(activePropertyId)
  );
  const [plumbingEditorDraft, setPlumbingEditorDraft] = useState<PlumbingEditorDraft | null>(null);
  const [repositioningValve, setRepositioningValve] = useState<PlumbingValveNode | null>(null);
  const [optimisticValveCoords, setOptimisticValveCoords] = useState<Record<string, LatLngPoint>>(
    {}
  );
  const [savingPlumbing, setSavingPlumbing] = useState<boolean>(false);
  const [showRemovedPlumbingPanel, setShowRemovedPlumbingPanel] = useState<boolean>(false);

  // User-Uploaded Custom Map Layers (OFF by default when opening Park Planning Map)
  const [customLayers, setCustomLayers] = useState<ParkMapLayer[]>(() =>
    loadCachedMapLayers(activePropertyId)
  );
  const [showCustomLayersBar, setShowCustomLayersBar] = useState<boolean>(false);
  const [customLayersManagerOpen, setCustomLayersManagerOpen] = useState<boolean>(false);
  const [layerUploadModalOpen, setLayerUploadModalOpen] = useState<boolean>(false);
  const [uploadingLayers, setUploadingLayers] = useState<boolean>(false);
  const [aligningLayerId, setAligningLayerId] = useState<string | null>(null);
  const [draftImagePlacement, setDraftImagePlacement] =
    useState<ParkMapLayerImagePlacement | null>(null);
  const [layerBoundsTarget, setLayerBoundsTarget] = useState<{
    bounds: ParkMapLayerBounds;
    seq: number;
  } | null>(null);
  const [selectedCustomLayerFeature, setSelectedCustomLayerFeature] =
    useState<SelectedCustomLayerFeature | null>(null);
  const [vectorFeatureDraft, setVectorFeatureDraft] =
    useState<VectorFeatureEditorDraft | null>(null);
  const [savingVectorFeature, setSavingVectorFeature] = useState<boolean>(false);
  const [focusedLayerManagerId, setFocusedLayerManagerId] = useState<string | null>(null);

  const [mobileFiltersOpen, setMobileFiltersOpen] = useState<boolean>(false);
  const [isCompactViewport, setIsCompactViewport] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.matchMedia('(max-width: 1023px)').matches : false
  );

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const mq = window.matchMedia('(max-width: 1023px)');
    const update = () => setIsCompactViewport(mq.matches);
    update();
    mq.addEventListener('change', update);
    return () => mq.removeEventListener('change', update);
  }, []);

  const [categoryFilter, setCategoryFilter] = useState<string>('All Sites');
  const [precinctFilter, setPrecinctFilter] = useState<string>('All');
  const [searchQuery, setSearchQuery] = useState<string>('');

  // Firestore-backed custom features, built-in park feature overrides & notes
  const [customFeatures, setCustomFeatures] = useState<ParkWorksFeature[]>(() =>
    parkPlanningService.loadCachedFeatures(activePropertyId)
  );
  const [overrides, setOverrides] = useState<ParkFeatureOverride[]>(() =>
    parkPlanningService.loadCachedOverrides(activePropertyId)
  );
  const [notes, setNotes] = useState<ParkWorksNote[]>(() =>
    parkPlanningService.loadCachedNotes(activePropertyId)
  );
  const [syncError, setSyncError] = useState<string | null>(null);

  const [selectedFeatureId, setSelectedFeatureId] = useState<string | null>(null);
  const [focusTarget, setFocusTarget] = useState<{
    lat: number;
    lng: number;
    zoom?: number;
    seq: number;
  } | null>(null);
  const [fitParkSeq, setFitParkSeq] = useState<number>(0);

  // Placement, Area Drawing & Editing state
  const [placementMode, setPlacementMode] = useState<MapPlacementMode>('none');
  const pendingPointPresetRef = useRef<'works' | 'annual-site'>('works');
  const [draftPinCoords, setDraftPinCoords] = useState<LatLngPoint | null>(null);
  const [draftPolygonPoints, setDraftPolygonPoints] = useState<LatLngPoint[]>([]);
  const [draftLinePoints, setDraftLinePoints] = useState<LatLngPoint[]>([]);
  const [userLocation, setUserLocation] = useState<{ lat: number; lng: number; accuracy: number } | null>(null);
  const [followUser, setFollowUser] = useState<boolean>(false);
  const [locatingUser, setLocatingUser] = useState<boolean>(false);
  const [locationCenterSeq, setLocationCenterSeq] = useState<number>(0);
  const watchIdRef = useRef<number | null>(null);

  const startLocationWatch = useCallback((enableFollow: boolean) => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setNotice({
        tone: 'error',
        text: 'GPS geolocation is not supported by this browser or device.',
      });
      return;
    }

    setLocatingUser(true);
    const handleGeoError = (err: GeolocationPositionError) => {
      setLocatingUser(false);
      if (err.code === err.PERMISSION_DENIED) {
        setNotice({
          tone: 'error',
          text: 'Location permission was denied. Enable Location Services for this site in your browser settings to use live GPS tracking.',
        });
      } else if (err.code === err.POSITION_UNAVAILABLE) {
        setNotice({
          tone: 'error',
          text: 'GPS signal is currently unavailable. Move to an open area or check device location settings.',
        });
      } else {
        setNotice({
          tone: 'error',
          text: 'Timed out waiting for GPS lock. Try tapping My Location again.',
        });
      }
    };

    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocatingUser(false);
        setUserLocation({
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          accuracy: pos.coords.accuracy,
        });
        setLocationCenterSeq((s) => s + 1);
        setFollowUser(enableFollow);
        setNotice({
          tone: 'success',
          text: enableFollow
            ? `GPS live tracking active (±${Math.round(pos.coords.accuracy)}m) — Follow Me ON.`
            : `Centered on your GPS location (±${Math.round(pos.coords.accuracy)}m).`,
        });
      },
      handleGeoError,
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 5000 }
    );

    if (watchIdRef.current !== null) {
      navigator.geolocation.clearWatch(watchIdRef.current);
    }
    watchIdRef.current = navigator.geolocation.watchPosition(
      (pos) => {
        setLocatingUser(false);
        setUserLocation({
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          accuracy: pos.coords.accuracy,
        });
      },
      (err) => {
        if (err.code === err.PERMISSION_DENIED) {
          handleGeoError(err);
        }
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 3000 }
    );
  }, []);

  const handleToggleMyLocation = useCallback(() => {
    if (userLocation) {
      setLocationCenterSeq((s) => s + 1);
      setNotice({
        tone: 'info',
        text: `Centered on your GPS location (±${Math.round(userLocation.accuracy)}m).`,
      });
      return;
    }
    startLocationWatch(false);
  }, [userLocation, startLocationWatch]);

  const handleToggleFollowMe = useCallback(() => {
    if (!userLocation) {
      startLocationWatch(true);
      return;
    }
    setFollowUser((prev) => {
      const next = !prev;
      if (next) {
        setLocationCenterSeq((s) => s + 1);
      }
      setNotice({
        tone: 'info',
        text: next
          ? 'Follow Me ON — map will track your live GPS movement.'
          : 'Follow Me paused — live blue GPS dot remains visible.',
      });
      return next;
    });
  }, [userLocation, startLocationWatch]);

  const handleStopLocation = useCallback(() => {
    if (watchIdRef.current !== null && typeof navigator !== 'undefined' && navigator.geolocation) {
      navigator.geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }
    setUserLocation(null);
    setFollowUser(false);
    setLocatingUser(false);
  }, []);

  useEffect(() => {
    return () => {
      if (watchIdRef.current !== null && typeof navigator !== 'undefined' && navigator.geolocation) {
        navigator.geolocation.clearWatch(watchIdRef.current);
      }
    };
  }, []);
  const [showFeatureForm, setShowFeatureForm] = useState<boolean>(false);
  const [editingTarget, setEditingTarget] = useState<{
    id: string;
    kind: 'park' | 'custom';
  } | null>(null);
  const [featureGeometryDraft, setFeatureGeometryDraft] = useState<ParkFeatureGeometryType>('point');
  const [featureCodeDraft, setFeatureCodeDraft] = useState<string>('');
  const [featureLabelDraft, setFeatureLabelDraft] = useState<string>('');
  const [featureTypeDraft, setFeatureTypeDraft] = useState<string>('Works Zone');
  const [featureStatusDraft, setFeatureStatusDraft] = useState<ParkBaseFeatureStatus>('Planned');
  const [featurePriorityDraft, setFeaturePriorityDraft] = useState<ParkWorksPriority>('Medium');
  const [featureNoDatesDraft, setFeatureNoDatesDraft] = useState<boolean>(true);
  const [featureStartDateDraft, setFeatureStartDateDraft] = useState<string>('');
  const [featureEndDateDraft, setFeatureEndDateDraft] = useState<string>('');
  const [featureLatDraft, setFeatureLatDraft] = useState<string>('');
  const [featureLngDraft, setFeatureLngDraft] = useState<string>('');
  const [featurePrecinctDraft, setFeaturePrecinctDraft] = useState<string>('Park-wide');
  const [featureNotesDraft, setFeatureNotesDraft] = useState<string>('');
  const [savingFeature, setSavingFeature] = useState<boolean>(false);
  const [confirmInspectorDelete, setConfirmInspectorDelete] = useState<boolean>(false);

  // Add / Edit Note state attached to currently selected feature
  const [showNoteForm, setShowNoteForm] = useState<boolean>(false);
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [noteTitleDraft, setNoteTitleDraft] = useState<string>('');
  const [noteBodyDraft, setNoteBodyDraft] = useState<string>('');
  const [noteTypeDraft, setNoteTypeDraft] = useState<ParkWorksNoteType>('Maintenance');
  const [noteStatusDraft, setNoteStatusDraft] = useState<ParkWorksNoteStatus>('Planned');
  const [notePriorityDraft, setNotePriorityDraft] = useState<ParkWorksPriority>('Medium');
  const [noteTargetDateDraft, setNoteTargetDateDraft] = useState<string>('');
  const [savingNote, setSavingNote] = useState<boolean>(false);

  // Notes Log Filters
  const [logSearch, setLogSearch] = useState<string>('');
  const [logStatusFilter, setLogStatusFilter] = useState<string>('All');
  const [logPriorityFilter, setLogPriorityFilter] = useState<string>('All');

  const [graphicZoom, setGraphicZoom] = useState<number>(1);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ tone: 'success' | 'info' | 'error'; text: string } | null>(
    null
  );

  // Always refresh live operational context on mount & window focus so manual Today/Guests updates reflect immediately
  useEffect(() => {
    if (!canView || !firebaseUser) return;
    void refreshOperationalContext();
    const handleFocus = () => {
      void refreshOperationalContext();
    };
    window.addEventListener('focus', handleFocus);
    return () => {
      window.removeEventListener('focus', handleFocus);
    };
  }, [canView, firebaseUser, refreshOperationalContext]);

  // Fallback check to server /api/maps/config if VITE_GOOGLE_MAPS_API_KEY was not inlined
  useEffect(() => {
    if (mapsApiKey) {
      setMapsKeyChecked(true);
      return;
    }
    let cancelled = false;
    const params = new URLSearchParams({
      userId: activeIdentity.id,
      propertyId: activePropertyId,
    });
    fetch(`/api/maps/config?${params.toString()}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!cancelled && data?.apiKey) {
          setMapsApiKey(String(data.apiKey).trim());
        }
      })
      .catch(() => {
        // Handled cleanly in UI
      })
      .finally(() => {
        if (!cancelled) setMapsKeyChecked(true);
      });
    return () => {
      cancelled = true;
    };
  }, [activeIdentity.id, activePropertyId, mapsApiKey]);

  // Subscribe to Firestore collections for real-time persistence
  useEffect(() => {
    setCustomFeatures(parkPlanningService.loadCachedFeatures(activePropertyId));
    setOverrides(parkPlanningService.loadCachedOverrides(activePropertyId));
    setNotes(parkPlanningService.loadCachedNotes(activePropertyId));
    setPlumbingRecords(loadCachedPlumbingRecords(activePropertyId));
    const cachedLayers = loadCachedMapLayers(activePropertyId);
    setCustomLayers(cachedLayers);
    setSyncError(null);

    if (!firebaseUser) return;

    const unsubFeatures = parkPlanningService.subscribeFeatures(
      activePropertyId,
      (list) => {
        setCustomFeatures(list);
        setSyncError(null);
      },
      () => {
        setSyncError('Cloud sync unavailable — showing cached planning items.');
      }
    );

    const unsubOverrides = parkPlanningService.subscribeOverrides(
      activePropertyId,
      (list) => {
        setOverrides(list);
        setSyncError(null);
      },
      () => {
        setSyncError('Cloud sync unavailable — showing cached feature overrides.');
      }
    );

    const unsubNotes = parkPlanningService.subscribeNotes(
      activePropertyId,
      (list) => {
        setNotes(list);
        setSyncError(null);
      },
      () => {
        setSyncError('Cloud sync unavailable — showing cached planning notes.');
      }
    );

    const unsubPlumbing = parkPlumbingService.subscribePlumbingItems(
      activePropertyId,
      (list) => {
        setPlumbingRecords(list);
      },
      () => {
        setSyncError('Cloud sync unavailable — showing cached plumbing layer edits.');
      }
    );

    const unsubLayers = parkMapLayerService.subscribeLayers(
      activePropertyId,
      (list) => {
        setCustomLayers(list);
      },
      () => {
        setSyncError('Cloud sync unavailable — showing cached custom map layers.');
      }
    );

    return () => {
      unsubFeatures();
      unsubOverrides();
      unsubNotes();
      unsubPlumbing();
      unsubLayers();
    };
  }, [activePropertyId, firebaseUser]);

  const overridesByBaseId = useMemo(() => {
    const map = new Map<string, ParkFeatureOverride>();
    for (const ov of overrides) {
      map.set(ov.baseFeatureId, ov);
    }
    return map;
  }, [overrides]);

  // Unified list combining active built-in park features (merged with overrides) + custom features
  const { activeParkFeatures, deletedParkFeatures, unifiedFeatures, featureById } = useMemo(() => {
    const activePark: UnifiedParkFeature[] = [];
    const deletedPark: UnifiedParkFeature[] = [];

    for (const base of BRIDPORT_PARK_FEATURES) {
      const ov = overridesByBaseId.get(base.id);
      const merged: UnifiedParkFeature = ov
        ? {
            id: base.id,
            kind: 'park',
            code: ov.code,
            label: ov.label,
            categoryOrType: ov.category,
            status: ov.status,
            priority: ov.priority,
            geometryType: 'point',
            polygon: [],
            startDate: ov.startDate,
            endDate: ov.endDate,
            lat: ov.lat,
            lng: ov.lng,
            dms: ov.dms,
            precinct: ov.precinct,
            notes: ov.notes,
            isControlPoint: base.isControlPoint,
            isModifiedOverride: true,
            updatedByName: ov.updatedByName,
            updatedAt: ov.updatedAt,
          }
        : {
            id: base.id,
            kind: 'park',
            code: base.code,
            label: base.label,
            categoryOrType: base.category,
            status: 'Active',
            priority: 'Medium',
            geometryType: 'point',
            polygon: [],
            startDate: '',
            endDate: '',
            lat: base.lat,
            lng: base.lng,
            dms: base.dms,
            precinct: base.precinct,
            notes: base.notes ?? '',
            isControlPoint: base.isControlPoint,
            isModifiedOverride: false,
          };

      if (ov?.deleted) {
        deletedPark.push(merged);
      } else {
        activePark.push(merged);
      }
    }

    const customUnified: UnifiedParkFeature[] = customFeatures.map((cf) => ({
      id: cf.id,
      kind: 'custom',
      code: cf.code,
      label: cf.label,
      categoryOrType: cf.featureType,
      status: cf.status,
      priority: cf.priority,
      geometryType: cf.geometryType,
      polygon: cf.polygon,
      startDate: cf.startDate,
      endDate: cf.endDate,
      lat: cf.lat,
      lng: cf.lng,
      dms: cf.dms,
      precinct: cf.precinct,
      notes: cf.notes,
      updatedByName: cf.createdByName,
      updatedAt: cf.updatedAt,
    }));

    const all = [...customUnified, ...activePark];
    const byId = new Map<string, UnifiedParkFeature>();
    for (const f of all) byId.set(f.id, f);

    return {
      activeParkFeatures: activePark,
      deletedParkFeatures: deletedPark,
      unifiedFeatures: all,
      featureById: byId,
    };
  }, [overridesByBaseId, customFeatures]);

  // Live Guests (short-stay occupied) + Today (arrivals & departures) matched onto Bridport map sites
  const operationalOverlay = useMemo(() => {
    const customAccommodation = unifiedFeatures.filter((f) => f.kind === 'custom');
    return buildParkOperationalOverlay(operationalContext, [
      ...activeParkFeatures,
      ...customAccommodation,
    ]);
  }, [operationalContext, activeParkFeatures, unifiedFeatures]);

  const unmappedTotalCount =
    operationalOverlay.unmappedShortStay.length +
    operationalOverlay.unmappedArrivals.length +
    operationalOverlay.unmappedDepartures.length;

  const selectedFeature = useMemo(
    () => (selectedFeatureId ? featureById.get(selectedFeatureId) ?? null : null),
    [selectedFeatureId, featureById]
  );

  const selectedInfoWindowPosition = useMemo(
    () => (selectedFeature ? { lat: selectedFeature.lat, lng: selectedFeature.lng } : null),
    [selectedFeature?.lat, selectedFeature?.lng]
  );

  const handleCloseInfoWindow = useCallback(() => {
    setSelectedFeatureId(null);
  }, []);

  const selectedOccupancy = useMemo(
    () => (selectedFeature ? operationalOverlay.byFeatureId.get(selectedFeature.id) ?? null : null),
    [selectedFeature, operationalOverlay.byFeatureId]
  );

  const notesByFeatureId = useMemo(() => {
    const map = new Map<string, ParkWorksNote[]>();
    for (const note of notes) {
      const existing = map.get(note.featureId);
      if (existing) {
        existing.push(note);
      } else {
        map.set(note.featureId, [note]);
      }
    }
    return map;
  }, [notes]);

  const openNotesCountByFeatureId = useMemo(() => {
    const map = new Map<string, number>();
    for (const note of notes) {
      if (note.status !== 'Completed') {
        map.set(note.featureId, (map.get(note.featureId) ?? 0) + 1);
      }
    }
    return map;
  }, [notes]);

  const selectedFeatureNotes = useMemo(
    () => (selectedFeature ? notesByFeatureId.get(selectedFeature.id) ?? [] : []),
    [selectedFeature, notesByFeatureId]
  );

  const annualSiteFeatures = useMemo(
    () => unifiedFeatures.filter((f) => f.categoryOrType === 'Annual Site'),
    [unifiedFeatures]
  );

  const convertibleParkSites = useMemo(
    () =>
      activeParkFeatures.filter(
        (f) => f.categoryOrType === 'Powered Site' || f.categoryOrType === 'Camp Site'
      ),
    [activeParkFeatures]
  );

  const counts = useMemo(() => {
    const entrances = activeParkFeatures.filter((f) => f.categoryOrType === 'Entrance').length;
    const powered = activeParkFeatures.filter((f) => f.categoryOrType === 'Powered Site').length;
    const camp = activeParkFeatures.filter((f) => f.categoryOrType === 'Camp Site').length;
    const annual = unifiedFeatures.filter((f) => f.categoryOrType === 'Annual Site').length;
    const facilities = activeParkFeatures.filter(
      (f) => f.categoryOrType === 'Facility' || f.categoryOrType === 'Cabin'
    ).length;
    const areaTotal = customFeatures.filter((f) => f.geometryType === 'area').length;
    const lineTotal = customFeatures.filter((f) => f.geometryType === 'line').length;
    const priorityOpen = unifiedFeatures.filter(
      (f) => f.status !== 'Completed' && isHighPriority(f.priority)
    ).length;
    const doneTotal = unifiedFeatures.filter((f) => f.status === 'Completed').length;
    const openNotes = notes.filter((n) => n.status !== 'Completed').length;
    const hiddenByDateCount = unifiedFeatures.filter(
      (f) => !isFeatureVisibleOnDate(f.startDate, f.endDate, mapViewDate)
    ).length;

    return {
      parkTotal: activeParkFeatures.length,
      allTotal: unifiedFeatures.length,
      entrances,
      powered,
      camp,
      annual,
      facilities,
      customTotal: customFeatures.length,
      areaTotal,
      lineTotal,
      priorityOpen,
      doneTotal,
      notesTotal: notes.length,
      openNotes,
      hiddenByDateCount,
    };
  }, [activeParkFeatures, unifiedFeatures, customFeatures, notes, mapViewDate]);

  const precinctOptions = useMemo(() => BRIDPORT_ENTRANCE_GCPS.map((g) => g.precinct), []);

  const filteredMapFeatures = useMemo(() => {
    if (categoryFilter === 'None') return [];
    const q = searchQuery.trim().toLowerCase();
    return unifiedFeatures.filter((f) => {
      // Automatic date visibility filtering: features with assigned dates show ONLY on assigned dates
      if (!showAllDatesOnMap && !isFeatureVisibleOnDate(f.startDate, f.endDate, mapViewDate)) {
        return false;
      }

      if (hideDoneOnMap && f.status === 'Completed') return false;
      if (showPriorityOnly && !isHighPriority(f.priority)) return false;

      const occ = operationalOverlay.byFeatureId.get(f.id);
      if (operationalFilter !== 'all') {
        if (!occ) return false;
        if (operationalFilter === 'occupied' && !occ.isShortStayOccupied) return false;
        if (operationalFilter === 'arriving' && occ.arrivals.length === 0) return false;
        if (operationalFilter === 'departing' && occ.departures.length === 0) return false;
        if (operationalFilter === 'turnover' && !occ.isTurnover) return false;
      }

      if (showWorksOnly) {
        const hasNotes = (notesByFeatureId.get(f.id)?.length ?? 0) > 0;
        const isWorksItem =
          f.kind === 'custom' ||
          f.isModifiedOverride ||
          hasNotes ||
          isHighPriority(f.priority) ||
          f.status !== 'Active';
        if (!isWorksItem) return false;
      }

      if (categoryFilter !== 'All') {
        if (categoryFilter === 'Custom Works') {
          if (f.kind !== 'custom') return false;
        } else if (categoryFilter === 'Areas') {
          if (f.geometryType !== 'area') return false;
        } else if (categoryFilter === 'Lines') {
          if (f.geometryType !== 'line') return false;
        } else if (categoryFilter === 'All Sites') {
          if (
            f.categoryOrType !== 'Powered Site' &&
            f.categoryOrType !== 'Camp Site' &&
            f.categoryOrType !== 'Annual Site'
          ) {
            return false;
          }
        } else if (categoryFilter === 'Facilities & Cabin') {
          if (f.categoryOrType !== 'Facility' && f.categoryOrType !== 'Cabin') return false;
        } else if (f.categoryOrType !== categoryFilter) {
          return false;
        }
      }

      if (precinctFilter !== 'All' && f.precinct !== precinctFilter) return false;
      if (!q) return true;
      const attachedText = (notesByFeatureId.get(f.id) ?? [])
        .map((n) => `${n.title} ${n.body} ${n.workType}`)
        .join(' ');
      const occText = occ
        ? [
            getOperationalStatusSummaryLabel(occ),
            ...buildShortStayNoteEntries(occ, operationalContext?.briefingDate).map(
              (entry) => entry.formattedSummary
            ),
            ...occ.shortStayGuests.map((g) => `${g.name} ${g.groupName ?? ''} ${g.stayDates} ${g.note}`),
            ...occ.arrivals.map((a) => `${a.guestName} ${a.note}`),
            ...occ.departures.map((d) => d.guestName),
          ].join(' ')
        : '';
      return `${f.code} ${f.label} ${f.categoryOrType} ${f.geometryType} ${f.status} ${f.priority} ${f.startDate} ${f.endDate} ${f.precinct} ${f.notes} ${attachedText} ${occText}`
        .toLowerCase()
        .includes(q);
    });
  }, [
    unifiedFeatures,
    showAllDatesOnMap,
    mapViewDate,
    hideDoneOnMap,
    showPriorityOnly,
    operationalFilter,
    operationalOverlay.byFeatureId,
    showWorksOnly,
    categoryFilter,
    precinctFilter,
    searchQuery,
    notesByFeatureId,
    operationalContext?.briefingDate,
  ]);

  const filteredCustomOnMap = useMemo(
    () => filteredMapFeatures.filter((f) => f.kind === 'custom'),
    [filteredMapFeatures]
  );

  const filteredAreasOnMap = useMemo(
    () => filteredMapFeatures.filter((f) => f.geometryType === 'area' && f.polygon.length >= 3),
    [filteredMapFeatures]
  );

  const filteredLinesOnMap = useMemo(
    () => filteredMapFeatures.filter((f) => f.geometryType === 'line' && f.polygon.length >= 2),
    [filteredMapFeatures]
  );

  const filteredParkOnMap = useMemo(
    () => filteredMapFeatures.filter((f) => f.kind === 'park'),
    [filteredMapFeatures]
  );

  const showDetailedSiteBadges =
    categoryFilter !== 'None' &&
    (showAllSiteNumbers ||
      showWorksOnly ||
      showPriorityOnly ||
      operationalFilter !== 'all' ||
      mapZoom >= 18 ||
      searchQuery.trim().length > 0 ||
      precinctFilter !== 'All' ||
      categoryFilter !== 'All');

  const notify = useCallback((tone: 'success' | 'info' | 'error', text: string) => {
    setNotice({ tone, text });
  }, []);

  const handleSelectFeature = useCallback((feature: UnifiedParkFeature, zoom?: number) => {
    setShowFeatureForm(false);
    setEditingTarget(null);
    setDraftPinCoords(null);
    setDraftPolygonPoints([]);
    setDraftLinePoints([]);
    setPlacementMode('none');
    setShowNoteForm(false);
    setEditingNoteId(null);
    setConfirmInspectorDelete(false);
    setSelectedPlumbingItem(null);
    setSelectedCustomLayerFeature(null);
    setSelectedFeatureId(feature.id);
    setFocusTarget({
      lat: feature.lat,
      lng: feature.lng,
      zoom:
        zoom ??
        (feature.geometryType === 'area' || feature.geometryType === 'line'
          ? 18
          : feature.categoryOrType === 'Entrance'
          ? 18
          : 19),
      seq: Date.now(),
    });
  }, []);

  // ---- Custom Map Layer Handlers (KML, KMZ, GeoJSON, GPX, PNG/JPEG/WebP/GIF/SVG) ----
  const handleUploadCustomLayers = useCallback(
    async (files: File[]) => {
      if (!firebaseUser) {
        notify('error', 'Please sign in to upload and save custom map layers.');
        return;
      }
      setUploadingLayers(true);
      const actor = { uid: firebaseUser.uid, name: activeIdentity.name };
      const uploaded: ParkMapLayer[] = [];
      const errors: string[] = [];
      const notes: string[] = [];

      try {
        for (const file of files) {
          try {
            const parsed = await parseUploadedMapLayerFile(file, BRIDPORT_PARK_CENTER);
            const saved = await parkMapLayerService.createLayer(
              {
                ...parsed.input,
                propertyId: activePropertyId,
              },
              actor
            );
            uploaded.push(saved);
            if (parsed.warnings.length > 0) {
              notes.push(...parsed.warnings);
            }
          } catch (err) {
            errors.push(
              err instanceof Error ? err.message : `Failed to import "${file.name}".`
            );
          }
        }

        if (uploaded.length > 0) {
          const latest = uploaded[uploaded.length - 1];
          setShowCustomLayersBar(true);
          setCustomLayersManagerOpen(true);
          setLayerUploadModalOpen(false);
          setLayerBoundsTarget({ bounds: latest.bounds, seq: Date.now() });

          if (latest.layerKind === 'image' && latest.imageDataUrl) {
            setAligningLayerId(latest.id);
            setDraftImagePlacement(latest.imagePlacement);
          }

          const warnSuffix = notes.length > 0 ? ` (${notes[0]})` : '';
          notify(
            'success',
            uploaded.length === 1
              ? `Uploaded layer "${latest.name}" (${latest.sourceFormat.toUpperCase()}).${warnSuffix}`
              : `Uploaded ${uploaded.length} custom map layers.${warnSuffix}`
          );
        }

        if (errors.length > 0) {
          notify('error', errors.join(' '));
        }
      } finally {
        setUploadingLayers(false);
      }
    },
    [firebaseUser, activeIdentity.name, activePropertyId, notify]
  );

  const handleUpdateCustomLayer = useCallback(
    async (layerId: string, patch: UpdateParkMapLayerPatch) => {
      if (!firebaseUser) {
        notify('error', 'Please sign in to update custom map layers.');
        return;
      }
      try {
        await parkMapLayerService.updateLayer(layerId, patch, {
          uid: firebaseUser.uid,
          name: activeIdentity.name,
        });
      } catch (err) {
        notify(
          'error',
          err instanceof Error ? err.message : 'Unable to update custom map layer.'
        );
      }
    },
    [firebaseUser, activeIdentity.name, notify]
  );

  const handleDeleteCustomLayer = useCallback(
    async (layer: ParkMapLayer) => {
      if (!firebaseUser) return;
      try {
        await parkMapLayerService.deleteLayer(layer.id);
        if (aligningLayerId === layer.id) {
          setAligningLayerId(null);
          setDraftImagePlacement(null);
        }
        if (selectedCustomLayerFeature?.layerId === layer.id) {
          setSelectedCustomLayerFeature(null);
        }
        if (vectorFeatureDraft?.layerId === layer.id) {
          setVectorFeatureDraft(null);
          setPlacementMode('none');
        }
        notify('success', `Removed layer "${layer.name}".`);
      } catch (err) {
        notify(
          'error',
          err instanceof Error ? err.message : 'Unable to delete custom map layer.'
        );
      }
    },
    [firebaseUser, aligningLayerId, selectedCustomLayerFeature, vectorFeatureDraft, notify]
  );

  // Keep selected KML/vector feature in sync when customLayers updates from Firestore
  useEffect(() => {
    setSelectedCustomLayerFeature((prev) => {
      if (!prev) return null;
      const layer = customLayers.find((l) => l.id === prev.layerId);
      if (!layer) return null;
      const updatedItem = layer.vectorItems.find((i) => i.id === prev.item.id);
      if (!updatedItem) return null;
      return {
        layerId: layer.id,
        layerName: layer.name,
        sourceFormat: layer.sourceFormat,
        item: updatedItem,
      };
    });
  }, [customLayers]);

  const handleCreateBlankKmlLayer = useCallback(async () => {
    if (!firebaseUser) {
      notify('error', 'Please sign in to create a new KML map layer.');
      return;
    }
    const existingKmlCount = customLayers.filter((l) => l.layerKind === 'vector').length;
    const layerName = `Custom KML Layer ${existingKmlCount + 1}`;
    const safeFileBase = layerName.toLowerCase().replace(/[^a-z0-9]+/g, '-');
    const padLat = 0.0012;
    const padLng = 0.0016;
    try {
      const created = await parkMapLayerService.createLayer(
        {
          propertyId: activePropertyId,
          name: layerName,
          fileName: `${safeFileBase}.kml`,
          layerKind: 'vector',
          sourceFormat: 'kml',
          visible: true,
          opacity: 0.9,
          color: '#2563EB',
          notes: 'Created directly on Bridport Planning Map.',
          bounds: {
            north: Number((BRIDPORT_PARK_CENTER.lat + padLat).toFixed(6)),
            south: Number((BRIDPORT_PARK_CENTER.lat - padLat).toFixed(6)),
            east: Number((BRIDPORT_PARK_CENTER.lng + padLng).toFixed(6)),
            west: Number((BRIDPORT_PARK_CENTER.lng - padLng).toFixed(6)),
          },
          vectorItems: [],
          imageDataUrl: '',
          imagePlacement: {
            centerLat: BRIDPORT_PARK_CENTER.lat,
            centerLng: BRIDPORT_PARK_CENTER.lng,
            widthMeters: 220,
            heightMeters: 160,
            rotationDeg: 0,
            naturalWidth: 0,
            naturalHeight: 0,
            lockAspect: true,
          },
        },
        { uid: firebaseUser.uid, name: activeIdentity.name }
      );
      setShowCustomLayersBar(true);
      setCustomLayersManagerOpen(true);
      setFocusedLayerManagerId(created.id);
      notify(
        'success',
        `Created "${created.name}". Use + Point, + Line, or + Polygon to add features.`
      );
    } catch (err) {
      notify(
        'error',
        err instanceof Error ? err.message : 'Unable to create new KML layer.'
      );
    }
  }, [firebaseUser, customLayers, activePropertyId, activeIdentity.name, notify]);

  const handleStartAddVectorFeature = useCallback(
    (layer: ParkMapLayer, kind: 'point' | 'line' | 'polygon') => {
      if (!firebaseUser) {
        notify('error', 'Please sign in to add features to KML layers.');
        return;
      }
      if (layer.vectorItems.length >= MAX_LAYER_VECTOR_ITEMS) {
        notify(
          'error',
          `This layer already has the maximum of ${MAX_LAYER_VECTOR_ITEMS} vector features.`
        );
        return;
      }
      if (!layer.visible) {
        void handleUpdateCustomLayer(layer.id, { visible: true });
      }
      setAligningLayerId(null);
      setDraftImagePlacement(null);
      setPlumbingEditorDraft(null);
      setRepositioningValve(null);
      setSelectedPlumbingItem(null);
      setSelectedCustomLayerFeature(null);
      setShowFeatureForm(false);

      const nextNum = layer.vectorItems.filter((i) => i.kind === kind).length + 1;
      const defaultName =
        kind === 'point'
          ? `Point ${nextNum}`
          : kind === 'line'
          ? `Line ${nextNum}`
          : `Polygon ${nextNum}`;

      setVectorFeatureDraft({
        mode: 'create',
        layerId: layer.id,
        layerName: layer.name,
        itemId: null,
        kind,
        name: defaultName,
        description: '',
        color: layer.color || '#2563EB',
        strokeWidth: kind === 'point' ? 3 : 3.5,
        fillOpacity: kind === 'polygon' ? 0.25 : 0.2,
        points: [],
      });

      const nextMode: MapPlacementMode =
        kind === 'point'
          ? 'kml-add-point'
          : kind === 'line'
          ? 'kml-draw-line'
          : 'kml-draw-polygon';
      setPlacementMode(nextMode);
      notify(
        'info',
        kind === 'point'
          ? `Click anywhere on the map to place a new point in "${layer.name}".`
          : kind === 'line'
          ? `Click along the map to draw a new line in "${layer.name}", then click Add to Layer.`
          : `Click corners on the map to draw a polygon in "${layer.name}", then click Add to Layer.`
      );
    },
    [firebaseUser, handleUpdateCustomLayer, notify]
  );

  const handleStartEditVectorFeature = useCallback(
    (layer: ParkMapLayer, item: ParkMapLayerVectorItem) => {
      if (!firebaseUser) {
        notify('error', 'Please sign in to edit KML layer features.');
        return;
      }
      if (!layer.visible) {
        void handleUpdateCustomLayer(layer.id, { visible: true });
      }
      setAligningLayerId(null);
      setDraftImagePlacement(null);
      setPlumbingEditorDraft(null);
      setRepositioningValve(null);
      setSelectedPlumbingItem(null);
      setShowFeatureForm(false);

      setVectorFeatureDraft({
        mode: 'edit',
        layerId: layer.id,
        layerName: layer.name,
        itemId: item.id,
        kind: item.kind,
        name: item.name,
        description: item.description,
        color: item.color || layer.color || '#2563EB',
        strokeWidth: item.strokeWidth || 3,
        fillOpacity: item.fillOpacity ?? 0.25,
        points: item.points.map((pt) => ({ lat: pt.lat, lng: pt.lng })),
      });

      if (item.kind === 'line') {
        setPlacementMode('kml-draw-line');
      } else if (item.kind === 'polygon') {
        setPlacementMode('kml-draw-polygon');
      } else {
        setPlacementMode('none');
      }

      const anchor = item.points[0];
      if (anchor) {
        setFocusTarget({ lat: anchor.lat, lng: anchor.lng, zoom: 19, seq: Date.now() });
      }
      notify(
        'info',
        item.kind === 'point'
          ? `Editing "${item.name}" — drag the pin directly on the map or update details on the right.`
          : `Editing "${item.name}" — drag handles to reshape, click + midpoints to insert corners, or click map to append points.`
      );
    },
    [firebaseUser, handleUpdateCustomLayer, notify]
  );

  const handleSaveVectorFeatureDraft = useCallback(async () => {
    if (!firebaseUser || !vectorFeatureDraft) {
      notify('error', 'Please sign in to save KML layer edits.');
      return;
    }
    const targetLayer = customLayers.find((l) => l.id === vectorFeatureDraft.layerId);
    if (!targetLayer) {
      notify('error', 'Target map layer was not found.');
      return;
    }
    const minPoints =
      vectorFeatureDraft.kind === 'point' ? 1 : vectorFeatureDraft.kind === 'line' ? 2 : 3;
    if (vectorFeatureDraft.points.length < minPoints) {
      notify(
        'error',
        `Please place at least ${minPoints} point${minPoints === 1 ? '' : 's'} on the map first.`
      );
      return;
    }

    const sanitizedName = vectorFeatureDraft.name.trim().slice(0, 140) || 'Unnamed Feature';
    const sanitizedDesc = vectorFeatureDraft.description.trim().slice(0, 800);
    const savedItemId =
      vectorFeatureDraft.mode === 'edit' && vectorFeatureDraft.itemId
        ? vectorFeatureDraft.itemId
        : `kml_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;

    const nextItem: ParkMapLayerVectorItem = {
      id: savedItemId,
      kind: vectorFeatureDraft.kind,
      name: sanitizedName,
      description: sanitizedDesc,
      color: vectorFeatureDraft.color || targetLayer.color || '#2563EB',
      strokeWidth: Number(Math.max(1, Math.min(12, vectorFeatureDraft.strokeWidth)).toFixed(1)),
      fillOpacity: Number(Math.max(0, Math.min(1, vectorFeatureDraft.fillOpacity)).toFixed(2)),
      points: vectorFeatureDraft.points.slice(0, MAX_LAYER_POINTS_PER_ITEM).map((pt) => ({
        lat: Number(pt.lat.toFixed(6)),
        lng: Number(pt.lng.toFixed(6)),
      })),
    };

    const nextItems =
      vectorFeatureDraft.mode === 'edit' && vectorFeatureDraft.itemId
        ? targetLayer.vectorItems.map((existing) =>
            existing.id === vectorFeatureDraft.itemId ? nextItem : existing
          )
        : [...targetLayer.vectorItems, nextItem].slice(0, MAX_LAYER_VECTOR_ITEMS);

    setSavingVectorFeature(true);
    try {
      await parkMapLayerService.updateLayer(
        targetLayer.id,
        {
          vectorItems: nextItems,
          featureCount: nextItems.length,
        },
        { uid: firebaseUser.uid, name: activeIdentity.name }
      );
      setSelectedCustomLayerFeature({
        layerId: targetLayer.id,
        layerName: targetLayer.name,
        sourceFormat: targetLayer.sourceFormat,
        item: nextItem,
      });
      setVectorFeatureDraft(null);
      setPlacementMode('none');
      notify(
        'success',
        vectorFeatureDraft.mode === 'create'
          ? `Added "${nextItem.name}" to "${targetLayer.name}".`
          : `Saved changes to "${nextItem.name}".`
      );
    } catch (err) {
      notify(
        'error',
        err instanceof Error ? err.message : 'Unable to save KML feature changes.'
      );
    } finally {
      setSavingVectorFeature(false);
    }
  }, [firebaseUser, vectorFeatureDraft, customLayers, activeIdentity.name, notify]);

  const handleDeleteVectorFeature = useCallback(
    async (layerId: string, itemId: string) => {
      if (!firebaseUser) {
        notify('error', 'Please sign in to remove KML layer features.');
        return;
      }
      const targetLayer = customLayers.find((l) => l.id === layerId);
      if (!targetLayer) return;
      const targetItem = targetLayer.vectorItems.find((i) => i.id === itemId);
      const nextItems = targetLayer.vectorItems.filter((i) => i.id !== itemId);

      setSavingVectorFeature(true);
      try {
        await parkMapLayerService.updateLayer(
          layerId,
          {
            vectorItems: nextItems,
            featureCount: nextItems.length,
          },
          { uid: firebaseUser.uid, name: activeIdentity.name }
        );
        if (
          selectedCustomLayerFeature?.layerId === layerId &&
          selectedCustomLayerFeature.item.id === itemId
        ) {
          setSelectedCustomLayerFeature(null);
        }
        if (
          vectorFeatureDraft?.layerId === layerId &&
          vectorFeatureDraft.itemId === itemId
        ) {
          setVectorFeatureDraft(null);
          setPlacementMode('none');
        }
        notify(
          'success',
          `Removed "${targetItem?.name || 'feature'}" from "${targetLayer.name}".`
        );
      } catch (err) {
        notify(
          'error',
          err instanceof Error ? err.message : 'Unable to delete KML feature.'
        );
      } finally {
        setSavingVectorFeature(false);
      }
    },
    [
      firebaseUser,
      customLayers,
      activeIdentity.name,
      selectedCustomLayerFeature,
      vectorFeatureDraft,
      notify,
    ]
  );

  const handleDownloadLayerKml = useCallback(
    (layer: ParkMapLayer) => {
      try {
        const kmlString = exportLayerToKmlString(layer);
        const blob = new Blob([kmlString], {
          type: 'application/vnd.google-earth.kml+xml;charset=utf-8',
        });
        const url = URL.createObjectURL(blob);
        const safeName =
          layer.name
            .trim()
            .toLowerCase()
            .replace(/[^a-z0-9-_]+/g, '-')
            .replace(/^-+|-+$/g, '') || 'park-layer';
        const anchor = document.createElement('a');
        anchor.href = url;
        anchor.download = `${safeName}.kml`;
        document.body.appendChild(anchor);
        anchor.click();
        document.body.removeChild(anchor);
        URL.revokeObjectURL(url);
        notify('success', `Exported "${safeName}.kml" (${layer.vectorItems.length} features).`);
      } catch (err) {
        notify(
          'error',
          err instanceof Error ? err.message : 'Unable to export KML file.'
        );
      }
    },
    [notify]
  );

  const handleZoomToCustomLayer = useCallback((layer: ParkMapLayer) => {
    setLayerBoundsTarget({ bounds: layer.bounds, seq: Date.now() });
  }, []);

  const handleStartAlignCustomLayer = useCallback(
    (layer: ParkMapLayer) => {
      if (!layer.imageDataUrl) return;
      if (!layer.visible) {
        void handleUpdateCustomLayer(layer.id, { visible: true });
      }
      setAligningLayerId(layer.id);
      setDraftImagePlacement(layer.imagePlacement);
      setCustomLayersManagerOpen(true);
      setLayerBoundsTarget({ bounds: layer.bounds, seq: Date.now() });
      notify(
        'info',
        `Aligning "${layer.name}" — drag the blue Move handle or teal Scale/Rotate corner on the map.`
      );
    },
    [handleUpdateCustomLayer, notify]
  );

  const handleCommitCustomImagePlacement = useCallback(
    async (layerId: string, next: ParkMapLayerImagePlacement) => {
      setDraftImagePlacement(next);
      await handleUpdateCustomLayer(layerId, { imagePlacement: next });
    },
    [handleUpdateCustomLayer]
  );

  const handleToggleLayersOnlyMode = useCallback(() => {
    setCategoryFilter((prev) => {
      const next = prev === 'None' ? 'All' : 'None';
      notify(
        'info',
        next === 'None'
          ? 'Features hidden — showing active map layers only.'
          : 'Park features restored on map.'
      );
      return next;
    });
  }, [notify]);

  const plumbingNetwork = useMemo(
    () => mergePlumbingNetwork(plumbingRecords),
    [plumbingRecords]
  );

  const plumbingStats = useMemo(
    () => computePlumbingNetworkStats(plumbingNetwork),
    [plumbingNetwork]
  );

  const plumbingAiSummary = useMemo(
    () => buildPlumbingAiSummaryFromNetwork(plumbingNetwork),
    [plumbingNetwork]
  );

  // Keep selected plumbing item in sync whenever Firestore edits arrive
  useEffect(() => {
    setSelectedPlumbingItem((prev) => {
      if (!prev) return null;
      if (prev.kind === 'valve') {
        const updated = plumbingNetwork.valves.find((v) => v.id === prev.valve.id);
        return updated ? { kind: 'valve', valve: updated } : null;
      }
      if (prev.kind === 'pipe') {
        const updated = plumbingNetwork.pipes.find((p) => p.id === prev.pipe.id);
        return updated ? { kind: 'pipe', pipe: updated } : null;
      }
      const updated = plumbingNetwork.zones.find((z) => z.id === prev.zone.id);
      return updated ? { kind: 'zone', zone: updated } : null;
    });
  }, [plumbingNetwork]);

  const selectedSitePlumbing = useMemo(
    () =>
      selectedFeature && selectedFeature.kind === 'park'
        ? findPlumbingIsolationInNetwork(selectedFeature.code, plumbingNetwork)
        : null,
    [selectedFeature, plumbingNetwork]
  );

  const highlightedPlumbingZoneId = useMemo(() => {
    if (selectedPlumbingItem?.kind === 'zone') return selectedPlumbingItem.zone.id;
    if (selectedPlumbingItem?.kind === 'valve' && selectedPlumbingItem.valve.zoneId) {
      return selectedPlumbingItem.valve.zoneId;
    }
    return null;
  }, [selectedPlumbingItem]);

  const handleSelectPlumbingItem = useCallback((item: SelectedPlumbingItem) => {
    setShowFeatureForm(false);
    setPlumbingEditorDraft(null);
    setRepositioningValve(null);
    setPlacementMode((prev) =>
      prev === 'plumbing-place-valve' ||
      prev === 'plumbing-draw-pipe' ||
      prev === 'plumbing-reposition-valve'
        ? 'none'
        : prev
    );
    setSelectedPlumbingItem(item);
    if (item.kind === 'valve') {
      setFocusTarget({ lat: item.valve.lat, lng: item.valve.lng, zoom: 19, seq: Date.now() });
    } else if (item.kind === 'zone') {
      setFocusTarget({
        lat: item.zone.centroid.lat,
        lng: item.zone.centroid.lng,
        zoom: 18,
        seq: Date.now(),
      });
    } else if (item.kind === 'pipe' && item.pipe.points.length > 0) {
      const mid = item.pipe.points[Math.floor(item.pipe.points.length / 2)];
      setFocusTarget({ lat: mid.lat, lng: mid.lng, zoom: 18, seq: Date.now() });
    }
  }, []);

  const handlePlumbingSiteLookup = useCallback(
    (rawSiteCode: string) => {
      const cleaned = rawSiteCode.trim();
      if (!cleaned) return;
      const info = findPlumbingIsolationInNetwork(cleaned, plumbingNetwork);
      if (!info) {
        notify('info', `No specific shutoff valve record found for "${cleaned}". Try a site number (1–259) or facility (KITCH, CABIN, DUMP, AMN-221).`);
        return;
      }
      setShowPlumbingLayer(true);
      const targetValve = info.subValves[0] ?? info.mainStopValves[0] ?? null;
      if (targetValve) {
        handleSelectPlumbingItem({ kind: 'valve', valve: targetValve });
        notify(
          'success',
          `Site ${info.siteCode} shutoff: ${targetValve.code} (${targetValve.label})`
        );
      } else if (info.shutoffZone) {
        handleSelectPlumbingItem({ kind: 'zone', zone: info.shutoffZone });
      }
    },
    [plumbingNetwork, handleSelectPlumbingItem, notify]
  );

  // ---- Editable Plumbing Layer Actions (Add Valve, Draw Pipe, Edit, Move, Remove, Restore) ----
  const handleStartAddPlumbingValve = useCallback(() => {
    if (!firebaseUser) {
      notify('error', 'Please sign in with Google to add or edit plumbing assets.');
      return;
    }
    setShowPlumbingLayer(true);
    setShowFeatureForm(false);
    setSelectedPlumbingItem(null);
    setPlumbingEditorDraft(null);
    setRepositioningValve(null);
    setPlacementMode('plumbing-place-valve');
    notify('info', 'Click anywhere on the satellite map to drop a new valve or fire asset.');
  }, [firebaseUser, notify]);

  const handleStartDrawPlumbingPipe = useCallback(() => {
    if (!firebaseUser) {
      notify('error', 'Please sign in with Google to add or edit plumbing pipes.');
      return;
    }
    setShowPlumbingLayer(true);
    setShowFeatureForm(false);
    setSelectedPlumbingItem(null);
    setRepositioningValve(null);
    setPlumbingEditorDraft({
      mode: 'create',
      itemKind: 'pipe',
      editingItemId: null,
      isBuiltIn: false,
      code: `BR-${plumbingNetwork.pipes.length + 1}`,
      label: '',
      subType: 'branch',
      diameterLabel: 'Reticulation Branch',
      color: '#16A34A',
      precinct: 'Bridport Foreshore Park',
      lat: BRIDPORT_PARK_CENTER.lat,
      lng: BRIDPORT_PARK_CENTER.lng,
      points: [],
      affectedSitesText: '',
      isolationProcedure: '',
      notes: '',
      sourceSheets: 'Field Entry',
    });
    setPlacementMode('plumbing-draw-pipe');
    notify('info', 'Click along the satellite map to trace the pipe route (minimum 2 points).');
  }, [firebaseUser, plumbingNetwork.pipes.length, notify]);

  const handleStartEditPlumbingValve = useCallback(
    (valve: PlumbingValveNode) => {
      if (!firebaseUser) {
        notify('error', 'Please sign in with Google to edit plumbing assets.');
        return;
      }
      setShowFeatureForm(false);
      setRepositioningValve(null);
      setPlacementMode('none');
      setPlumbingEditorDraft({
        mode: 'edit',
        itemKind: 'valve',
        editingItemId: valve.id,
        isBuiltIn: !valve.isCustom,
        code: valve.code,
        label: valve.label,
        subType: valve.valveType,
        diameterLabel: '',
        color:
          valve.valveType === 'SV'
            ? '#0369A1'
            : valve.valveType === 'FH' || valve.valveType === 'FHR'
            ? '#DC2626'
            : '#CA8A04',
        precinct: valve.precinct,
        lat: valve.lat,
        lng: valve.lng,
        points: [],
        affectedSitesText: valve.isolatedSites.join(', '),
        isolationProcedure: valve.isolationProcedure,
        notes: valve.notes,
        sourceSheets: valve.sourceSheets,
      });
    },
    [firebaseUser, notify]
  );

  const handleStartEditPlumbingPipe = useCallback(
    (pipe: PlumbingPipeLine) => {
      if (!firebaseUser) {
        notify('error', 'Please sign in with Google to edit plumbing pipes.');
        return;
      }
      setShowFeatureForm(false);
      setRepositioningValve(null);
      const mid = pipe.points[Math.floor(pipe.points.length / 2)] ?? BRIDPORT_PARK_CENTER;
      setPlumbingEditorDraft({
        mode: 'edit',
        itemKind: 'pipe',
        editingItemId: pipe.id,
        isBuiltIn: !pipe.isCustom,
        code: pipe.code,
        label: pipe.label,
        subType: pipe.kind,
        diameterLabel: pipe.diameterLabel,
        color: pipe.color,
        precinct: pipe.precinct,
        lat: mid.lat,
        lng: mid.lng,
        points: pipe.points.map((p) => ({ lat: p.lat, lng: p.lng })),
        affectedSitesText: pipe.servedSites.join(', '),
        isolationProcedure: '',
        notes: pipe.notes,
        sourceSheets: pipe.sourceSheets,
      });
      setPlacementMode('plumbing-draw-pipe');
      notify('info', 'Drag white vertex handles on the map to reshape this pipe, or click the map to extend it.');
    },
    [firebaseUser, notify]
  );

  const handleMovePlumbingValveTo = useCallback(
    async (targetValve: PlumbingValveNode, rawLat: number, rawLng: number) => {
      if (!firebaseUser) {
        notify('error', 'Please sign in with Google to move plumbing valves.');
        return;
      }
      const nextLat = Number(rawLat.toFixed(6));
      const nextLng = Number(rawLng.toFixed(6));
      setOptimisticValveCoords((prev) => ({
        ...prev,
        [targetValve.id]: { lat: nextLat, lng: nextLng },
      }));
      setPlacementMode((prev) => (prev === 'plumbing-reposition-valve' ? 'none' : prev));
      setRepositioningValve(null);
      setSavingPlumbing(true);
      try {
        const actor = {
          uid: firebaseUser.uid,
          name: activeIdentity.name || firebaseUser.displayName || 'Park Staff',
        };
        const payload = {
          propertyId: activePropertyId,
          itemKind: 'valve' as const,
          deleted: false,
          code: targetValve.code,
          label: targetValve.label,
          subType: targetValve.valveType,
          diameterLabel: '',
          color:
            targetValve.valveType === 'SV'
              ? '#0369A1'
              : targetValve.valveType === 'FH' || targetValve.valveType === 'FHR'
              ? '#DC2626'
              : '#CA8A04',
          precinct: findNearestPrecinct(nextLat, nextLng),
          lat: nextLat,
          lng: nextLng,
          points: [],
          affectedSites: targetValve.isolatedSites,
          isolationProcedure: targetValve.isolationProcedure,
          notes: targetValve.notes,
          sourceSheets: targetValve.sourceSheets,
        };
        if (targetValve.isCustom) {
          await parkPlumbingService.updateCustomItem(targetValve.id, payload, actor);
        } else {
          await parkPlumbingService.upsertBuiltInOverride(targetValve.id, payload, actor);
        }
        notify('success', `Moved "${targetValve.code}" to ${nextLat}, ${nextLng}.`);
      } catch (err) {
        notify('error', err instanceof Error ? err.message : 'Unable to move valve.');
      } finally {
        setSavingPlumbing(false);
        setOptimisticValveCoords((prev) => {
          const next = { ...prev };
          delete next[targetValve.id];
          return next;
        });
      }
    },
    [firebaseUser, activeIdentity.name, activePropertyId, notify]
  );

  const handleStartRepositionPlumbingValve = useCallback(
    (valve: PlumbingValveNode) => {
      if (!firebaseUser) {
        notify('error', 'Please sign in with Google to move plumbing valves.');
        return;
      }
      setRepositioningValve(valve);
      setPlacementMode('plumbing-reposition-valve');
      notify('info', `Drag ${valve.code} directly on the map, or click its new location.`);
    },
    [firebaseUser, notify]
  );

  const handleSavePlumbingDraft = useCallback(async () => {
    if (!firebaseUser || !plumbingEditorDraft) return;
    if (plumbingEditorDraft.itemKind === 'pipe' && plumbingEditorDraft.points.length < 2) {
      notify('error', 'Please click at least 2 points on the map to trace the pipe route.');
      return;
    }
    setSavingPlumbing(true);
    try {
      const actor = {
        uid: firebaseUser.uid,
        name: activeIdentity.name || firebaseUser.displayName || 'Park Staff',
      };
      const payload = {
        propertyId: activePropertyId,
        itemKind: plumbingEditorDraft.itemKind,
        deleted: false,
        code: plumbingEditorDraft.code.trim(),
        label: plumbingEditorDraft.label.trim(),
        subType: plumbingEditorDraft.subType,
        diameterLabel: plumbingEditorDraft.diameterLabel.trim(),
        color: plumbingEditorDraft.color,
        precinct: plumbingEditorDraft.precinct,
        lat: plumbingEditorDraft.lat,
        lng: plumbingEditorDraft.lng,
        points: plumbingEditorDraft.points,
        affectedSites: parseAffectedSiteCodes(plumbingEditorDraft.affectedSitesText),
        isolationProcedure: plumbingEditorDraft.isolationProcedure.trim(),
        notes: plumbingEditorDraft.notes.trim(),
        sourceSheets:
          plumbingEditorDraft.mode === 'create'
            ? 'Field Entry'
            : plumbingEditorDraft.sourceSheets || 'Field Update',
      };

      if (plumbingEditorDraft.mode === 'create') {
        await parkPlumbingService.createCustomItem(payload, actor);
        notify(
          'success',
          `Added ${plumbingEditorDraft.itemKind === 'pipe' ? 'pipe' : 'valve'} "${payload.code}" to the plumbing layer.`
        );
      } else if (plumbingEditorDraft.editingItemId) {
        if (plumbingEditorDraft.isBuiltIn) {
          await parkPlumbingService.upsertBuiltInOverride(
            plumbingEditorDraft.editingItemId,
            payload,
            actor
          );
        } else {
          await parkPlumbingService.updateCustomItem(
            plumbingEditorDraft.editingItemId,
            payload,
            actor
          );
        }
        notify('success', `Saved changes to "${payload.code}".`);
      }

      setPlumbingEditorDraft(null);
      setRepositioningValve(null);
      setPlacementMode('none');
    } catch (err) {
      notify(
        'error',
        err instanceof Error ? err.message : 'Unable to save plumbing item.'
      );
    } finally {
      setSavingPlumbing(false);
    }
  }, [firebaseUser, plumbingEditorDraft, activeIdentity.name, activePropertyId, notify]);

  const handleRemovePlumbingValve = useCallback(
    async (valve: PlumbingValveNode) => {
      if (!firebaseUser) {
        notify('error', 'Please sign in with Google to remove plumbing assets.');
        return;
      }
      setSavingPlumbing(true);
      try {
        if (valve.isCustom) {
          await parkPlumbingService.deleteCustomItem(valve.id);
          notify('success', `Deleted custom valve "${valve.code}".`);
        } else {
          await parkPlumbingService.softDeleteBuiltInValve(valve, activePropertyId, {
            uid: firebaseUser.uid,
            name: activeIdentity.name || firebaseUser.displayName || 'Park Staff',
          });
          notify('info', `Removed "${valve.code}" from the plumbing layer (can be restored anytime).`);
        }
        setSelectedPlumbingItem(null);
        setPlumbingEditorDraft(null);
      } catch (err) {
        notify('error', err instanceof Error ? err.message : 'Unable to remove valve.');
      } finally {
        setSavingPlumbing(false);
      }
    },
    [firebaseUser, activePropertyId, activeIdentity.name, notify]
  );

  const handleRemovePlumbingPipe = useCallback(
    async (pipe: PlumbingPipeLine) => {
      if (!firebaseUser) {
        notify('error', 'Please sign in with Google to remove plumbing pipes.');
        return;
      }
      setSavingPlumbing(true);
      try {
        if (pipe.isCustom) {
          await parkPlumbingService.deleteCustomItem(pipe.id);
          notify('success', `Deleted custom pipe "${pipe.code}".`);
        } else {
          await parkPlumbingService.softDeleteBuiltInPipe(pipe, activePropertyId, {
            uid: firebaseUser.uid,
            name: activeIdentity.name || firebaseUser.displayName || 'Park Staff',
          });
          notify('info', `Removed "${pipe.code}" from the plumbing layer (can be restored anytime).`);
        }
        setSelectedPlumbingItem(null);
        setPlumbingEditorDraft(null);
      } catch (err) {
        notify('error', err instanceof Error ? err.message : 'Unable to remove pipe.');
      } finally {
        setSavingPlumbing(false);
      }
    },
    [firebaseUser, activePropertyId, activeIdentity.name, notify]
  );

  const handleRestoreBuiltInPlumbing = useCallback(
    async (baseItemId: string, label: string) => {
      if (!firebaseUser) return;
      setSavingPlumbing(true);
      try {
        await parkPlumbingService.restoreBuiltInItem(activePropertyId, baseItemId);
        notify('success', `Restored "${label}" to its original collated PDF specification.`);
      } catch (err) {
        notify('error', err instanceof Error ? err.message : 'Unable to restore plumbing asset.');
      } finally {
        setSavingPlumbing(false);
      }
    },
    [firebaseUser, activePropertyId, notify]
  );

  const handleSelectSiteByCode = useCallback(
    (siteCode: string) => {
      const norm = siteCode.trim().toUpperCase();
      const match = unifiedFeatures.find(
        (f) => f.kind === 'park' && f.code.toUpperCase() === norm
      );
      if (match) {
        handleSelectFeature(match, 19);
      }
    },
    [unifiedFeatures, handleSelectFeature]
  );

  const handleLogPlumbingJob = useCallback(
    (params: {
      code: string;
      label: string;
      lat: number;
      lng: number;
      precinct: string;
      notes: string;
    }) => {
      setSelectedPlumbingItem(null);
      setEditingTarget(null);
      setPlacementMode('none');
      setFeatureGeometryDraft('point');
      setFeatureCodeDraft(params.code);
      setFeatureLabelDraft(params.label);
      setFeatureTypeDraft('Utility / Service');
      setFeatureStatusDraft('Planned');
      setFeaturePriorityDraft('High');
      setFeatureNoDatesDraft(true);
      setFeatureStartDateDraft('');
      setFeatureEndDateDraft('');
      setFeatureLatDraft(params.lat.toFixed(6));
      setFeatureLngDraft(params.lng.toFixed(6));
      setDraftPinCoords({ lat: params.lat, lng: params.lng });
      setFeaturePrecinctDraft(params.precinct);
      setFeatureNotesDraft(params.notes);
      setShowFeatureForm(true);
      setFocusTarget({ lat: params.lat, lng: params.lng, zoom: 19, seq: Date.now() });
    },
    []
  );

  const handleCopyCoordinates = useCallback(
    (id: string, label: string, lat: number, lng: number, dms: string) => {
      const text = `${label}: ${lat.toFixed(6)}, ${lng.toFixed(6)} (${dms})`;
      navigator.clipboard?.writeText(text).catch(() => {});
      setCopiedId(id);
      window.setTimeout(() => setCopiedId(null), 1800);
    },
    []
  );

  // Live check-in / check-out actions directly from the Park Planning Map
  const handleToggleArrivalCheckIn = useCallback(
    async (arrivalId: string, nextCheckedIn: boolean, guestName: string) => {
      if (!firebaseUser) return;
      setBusyMovementId(arrivalId);
      try {
        await dailyBriefingService.updateArrivalCheckIn({
          userId: `fb:${firebaseUser.uid}`,
          propertyId: activePropertyId,
          arrivalId,
          checkedIn: nextCheckedIn,
        });
        await refreshOperationalContext();
        notify(
          'success',
          nextCheckedIn
            ? `Checked in ${guestName} — map & Today tab updated.`
            : `Reverted check-in for ${guestName}.`
        );
      } catch (err) {
        notify(
          'error',
          err instanceof Error ? err.message : 'Unable to update arrival check-in status.'
        );
      } finally {
        setBusyMovementId(null);
      }
    },
    [firebaseUser, activePropertyId, refreshOperationalContext, notify]
  );

  const handleToggleDepartureCheckOut = useCallback(
    async (departureId: string, nextCheckedOut: boolean, guestName: string) => {
      if (!firebaseUser) return;
      setBusyMovementId(departureId);
      try {
        await dailyBriefingService.updateDepartureCheckOut({
          userId: `fb:${firebaseUser.uid}`,
          propertyId: activePropertyId,
          departureId,
          checkedOut: nextCheckedOut,
        });
        await refreshOperationalContext();
        notify(
          'success',
          nextCheckedOut
            ? `Checked out ${guestName} — map & Today tab updated.`
            : `Reverted check-out for ${guestName}.`
        );
      } catch (err) {
        notify(
          'error',
          err instanceof Error ? err.message : 'Unable to update departure check-out status.'
        );
      } finally {
        setBusyMovementId(null);
      }
    },
    [firebaseUser, activePropertyId, refreshOperationalContext, notify]
  );

  const handleManualSyncOperational = useCallback(async () => {
    try {
      const report = await triggerLiveUpdate({
        trigger: 'manual',
        pullGmail: workspaceConnected,
        rescanDirectory: true,
      });
      if (report?.hasDataChanges) {
        notify('success', 'Synced latest daily reports & updated live site occupancy on the map.');
      } else {
        notify('info', 'Checked latest daily reports — Park Planning Map is up to date.');
      }
    } catch {
      notify('error', 'Unable to sync daily reports right now.');
    }
  }, [triggerLiveUpdate, workspaceConnected, notify]);

  // Unified mutation helpers (works seamlessly for BOTH custom features & built-in park features)
  const handleUpdateUnifiedFeature = useCallback(
    async (feature: UnifiedParkFeature, patch: FeatureInlinePatch) => {
      if (!firebaseUser) {
        notify('error', 'Please sign in with Google to save feature changes.');
        return;
      }
      try {
        if (feature.kind === 'custom') {
          const validType = (
            PARK_WORKS_FEATURE_TYPES.includes(patch.categoryOrType as ParkWorksFeatureType)
              ? patch.categoryOrType
              : 'Works Zone'
          ) as ParkWorksFeatureType;
          const validStatus = (
            PARK_WORKS_FEATURE_STATUSES.includes(patch.status as ParkWorksFeatureStatus)
              ? patch.status
              : 'Planned'
          ) as ParkWorksFeatureStatus;

          await parkPlanningService.updateFeature(
            feature.id,
            {
              code: patch.code,
              label: patch.label,
              featureType: validType,
              status: validStatus,
              priority: patch.priority,
              geometryType: patch.geometryType ?? feature.geometryType,
              polygon: patch.polygon ?? feature.polygon,
              startDate: patch.startDate,
              endDate: patch.endDate,
              lat: patch.lat,
              lng: patch.lng,
              precinct: patch.precinct,
              notes: patch.notes,
            },
            firebaseUser
          );
        } else {
          const validCat = (
            PARK_FEATURE_CATEGORIES.includes(patch.categoryOrType as BridportFeatureCategory)
              ? patch.categoryOrType
              : 'Powered Site'
          ) as BridportFeatureCategory;

          await parkPlanningService.upsertFeatureOverride(
            {
              propertyId: activePropertyId,
              baseFeatureId: feature.id,
              code: patch.code,
              label: patch.label,
              category: validCat,
              status: patch.status,
              priority: patch.priority,
              startDate: patch.startDate,
              endDate: patch.endDate,
              lat: patch.lat,
              lng: patch.lng,
              precinct: patch.precinct,
              notes: patch.notes,
              deleted: false,
            },
            firebaseUser,
            activeIdentity.name
          );
        }
      } catch {
        notify('error', 'Unable to update feature. Check permissions or network connection.');
      }
    },
    [firebaseUser, activePropertyId, activeIdentity.name, notify]
  );

  const handleToggleDone = useCallback(
    async (feature: UnifiedParkFeature) => {
      const nextStatus: ParkBaseFeatureStatus =
        feature.status === 'Completed'
          ? feature.kind === 'custom'
            ? 'Planned'
            : 'Active'
          : 'Completed';
      await handleUpdateUnifiedFeature(feature, {
        code: feature.code,
        label: feature.label,
        categoryOrType: feature.categoryOrType,
        status: nextStatus,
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
      notify(
        'success',
        nextStatus === 'Completed'
          ? `Marked "${feature.label}" as Done.`
          : `Reopened "${feature.label}".`
      );
    },
    [handleUpdateUnifiedFeature, notify]
  );

  const handleTogglePriority = useCallback(
    async (feature: UnifiedParkFeature) => {
      const nextPriority: ParkWorksPriority = isHighPriority(feature.priority) ? 'Medium' : 'High';
      await handleUpdateUnifiedFeature(feature, {
        code: feature.code,
        label: feature.label,
        categoryOrType: feature.categoryOrType,
        status: feature.status,
        priority: nextPriority,
        geometryType: feature.geometryType,
        polygon: feature.polygon,
        startDate: feature.startDate,
        endDate: feature.endDate,
        lat: feature.lat,
        lng: feature.lng,
        precinct: feature.precinct,
        notes: feature.notes,
      });
      notify(
        'success',
        nextPriority === 'High'
          ? `Marked "${feature.label}" as High Priority.`
          : `Cleared priority flag on "${feature.label}".`
      );
    },
    [handleUpdateUnifiedFeature, notify]
  );

  const handleDeleteUnifiedFeature = useCallback(
    async (feature: UnifiedParkFeature) => {
      if (!firebaseUser) {
        notify('error', 'Please sign in with Google to delete features.');
        return;
      }
      try {
        if (feature.kind === 'custom') {
          await parkPlanningService.deleteFeature(feature.id);
        } else {
          const validCat = (
            PARK_FEATURE_CATEGORIES.includes(feature.categoryOrType as BridportFeatureCategory)
              ? feature.categoryOrType
              : 'Powered Site'
          ) as BridportFeatureCategory;
          await parkPlanningService.upsertFeatureOverride(
            {
              propertyId: activePropertyId,
              baseFeatureId: feature.id,
              code: feature.code,
              label: feature.label,
              category: validCat,
              status: feature.status,
              priority: feature.priority,
              startDate: feature.startDate,
              endDate: feature.endDate,
              lat: feature.lat,
              lng: feature.lng,
              precinct: feature.precinct,
              notes: feature.notes,
              deleted: true,
            },
            firebaseUser,
            activeIdentity.name
          );
        }
        if (selectedFeatureId === feature.id) {
          setSelectedFeatureId(null);
        }
        setConfirmInspectorDelete(false);
        setShowFeatureForm(false);
        setEditingTarget(null);
        setDraftPolygonPoints([]);
        notify(
          'success',
          feature.kind === 'custom'
            ? `Deleted custom feature "${feature.label}".`
            : `Removed "${feature.label}" from the Park Planning Map (can be restored in Feature List).`
        );
      } catch {
        notify('error', 'Unable to delete this feature. Check your permissions.');
      }
    },
    [firebaseUser, activePropertyId, activeIdentity.name, selectedFeatureId, notify]
  );

  const handleRestoreParkFeature = useCallback(
    async (baseFeatureId: string) => {
      if (!firebaseUser) return;
      try {
        await parkPlanningService.resetFeatureOverride(activePropertyId, baseFeatureId);
        notify('success', 'Restored park feature to its original map record.');
      } catch {
        notify('error', 'Unable to restore park feature.');
      }
    },
    [firebaseUser, activePropertyId, notify]
  );

  const handleCreateFeatureDirect = useCallback(
    async (input: {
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
    }) => {
      if (!firebaseUser) {
        notify('error', 'Please sign in with Google to add new features.');
        return;
      }
      try {
        const created = await parkPlanningService.createFeature(
          {
            propertyId: activePropertyId,
            ...input,
          },
          firebaseUser,
          activeIdentity.name
        );
        notify('success', `Added "${created.label}" (${created.code}) to the Park Planning Map.`);
      } catch {
        notify('error', 'Unable to add feature. Check your permissions or connection.');
      }
    },
    [firebaseUser, activePropertyId, activeIdentity.name, notify]
  );

  const handleBulkUpdate = useCallback(
    async (
      targets: UnifiedParkFeature[],
      patch: { status?: ParkBaseFeatureStatus; priority?: ParkWorksPriority }
    ) => {
      if (!firebaseUser || targets.length === 0) return;
      for (const target of targets) {
        await handleUpdateUnifiedFeature(target, {
          code: target.code,
          label: target.label,
          categoryOrType: target.categoryOrType,
          status: patch.status ?? target.status,
          priority: patch.priority ?? target.priority,
          geometryType: target.geometryType,
          polygon: target.polygon,
          startDate: target.startDate,
          endDate: target.endDate,
          lat: target.lat,
          lng: target.lng,
          precinct: target.precinct,
          notes: target.notes,
        });
      }
      notify('success', `Updated ${targets.length} feature${targets.length === 1 ? '' : 's'}.`);
    },
    [firebaseUser, handleUpdateUnifiedFeature, notify]
  );

  const handleBulkDelete = useCallback(
    async (targets: UnifiedParkFeature[]) => {
      if (!firebaseUser || targets.length === 0) return;
      for (const target of targets) {
        await handleDeleteUnifiedFeature(target);
      }
      notify('success', `Deleted ${targets.length} feature${targets.length === 1 ? '' : 's'}.`);
    },
    [firebaseUser, handleDeleteUnifiedFeature, notify]
  );

  // Map placement, area drawing & inspector edit form handlers
  const beginAddPointFeature = useCallback(() => {
    pendingPointPresetRef.current = 'works';
    setActiveTab('map');
    setEditingTarget(null);
    setShowNoteForm(false);
    setEditingNoteId(null);
    setShowFeatureForm(false);
    setDraftPinCoords(null);
    setDraftPolygonPoints([]);
    setConfirmInspectorDelete(false);
    setFeatureGeometryDraft('point');
    setPlacementMode('create-point');
    notify(
      'info',
      'Point mode active — click anywhere on the Google Map to drop a point feature.'
    );
  }, [notify]);

  const beginAddAnnualSiteOnMap = useCallback(() => {
    pendingPointPresetRef.current = 'annual-site';
    setActiveTab('map');
    if (
      categoryFilter !== 'All' &&
      categoryFilter !== 'All Sites' &&
      categoryFilter !== 'Annual Site'
    ) {
      setCategoryFilter('All');
    }
    setEditingTarget(null);
    setShowNoteForm(false);
    setEditingNoteId(null);
    setShowFeatureForm(false);
    setDraftPinCoords(null);
    setDraftPolygonPoints([]);
    setConfirmInspectorDelete(false);
    setFeatureGeometryDraft('point');
    setPlacementMode('create-point');
    notify(
      'info',
      'Annual Site placement active — click anywhere on the Google Map to drop the new Annual Site.'
    );
  }, [categoryFilter, notify]);

  const beginDrawAreaFeature = useCallback(() => {
    setActiveTab('map');
    setEditingTarget(null);
    setShowNoteForm(false);
    setEditingNoteId(null);
    setShowFeatureForm(false);
    setDraftPinCoords(null);
    setDraftPolygonPoints([]);
    setConfirmInspectorDelete(false);
    setFeatureGeometryDraft('area');
    setPlacementMode('draw-area');
    notify(
      'info',
      'Area drawing active — click corners on the map (at least 3 points), then click Finish Area or click Point 1.'
    );
  }, [notify]);

  const openCreatePointFormAt = useCallback(
    (lat: number, lng: number) => {
      const isAnnualPreset = pendingPointPresetRef.current === 'annual-site';
      pendingPointPresetRef.current = 'works';
      const nextNum = customFeatures.length + 1;
      const nextAnnualNum = annualSiteFeatures.length + 1;
      setFeatureGeometryDraft('point');
      setDraftPolygonPoints([]);
      setDraftPinCoords({ lat, lng });
      setEditingTarget(null);
      setFeatureCodeDraft(
        isAnnualPreset
          ? `ANN-${String(nextAnnualNum).padStart(2, '0')}`
          : `WK-${String(nextNum).padStart(2, '0')}`
      );
      setFeatureLabelDraft(isAnnualPreset ? `Annual Site ${nextAnnualNum}` : '');
      setFeatureTypeDraft(isAnnualPreset ? 'Annual Site' : 'Works Zone');
      setFeatureStatusDraft(isAnnualPreset ? 'Active' : 'Planned');
      setFeaturePriorityDraft('Medium');
      setFeatureNoDatesDraft(true);
      setFeatureStartDateDraft('');
      setFeatureEndDateDraft('');
      setFeatureLatDraft(lat.toFixed(6));
      setFeatureLngDraft(lng.toFixed(6));
      setFeaturePrecinctDraft(findNearestPrecinct(lat, lng));
      setFeatureNotesDraft('');
      setShowFeatureForm(true);
      setPlacementMode('none');
    },
    [customFeatures.length, annualSiteFeatures.length]
  );

  const finishAreaDrawing = useCallback(() => {
    if (draftPolygonPoints.length < 3) {
      notify('error', 'Place at least 3 corners on the map to define an area.');
      return;
    }
    const centroid = computePolygonCentroid(draftPolygonPoints) ?? draftPolygonPoints[0];
    setFeatureGeometryDraft('area');
    setDraftPinCoords(centroid);
    setFeatureLatDraft(centroid.lat.toFixed(6));
    setFeatureLngDraft(centroid.lng.toFixed(6));
    setFeaturePrecinctDraft(findNearestPrecinct(centroid.lat, centroid.lng));
    if (!editingTarget) {
      const nextNum = customFeatures.length + 1;
      if (!featureCodeDraft) {
        setFeatureCodeDraft(`AR-${String(nextNum).padStart(2, '0')}`);
      }
      if (!featureLabelDraft) setFeatureLabelDraft('');
      setFeatureTypeDraft('Works Zone');
      setFeatureStatusDraft('Planned');
      setFeaturePriorityDraft('Medium');
      setFeatureNoDatesDraft(true);
      setFeatureStartDateDraft('');
      setFeatureEndDateDraft('');
    }
    setPlacementMode('none');
    setShowFeatureForm(true);
    const areaSqM = Math.round(computePolygonAreaSqM(draftPolygonPoints));
    notify(
      'success',
      `Area outline ready (${draftPolygonPoints.length} corners · ~${areaSqM.toLocaleString()} m²). Complete details and Save.`
    );
  }, [
    draftPolygonPoints,
    editingTarget,
    customFeatures.length,
    featureCodeDraft,
    featureLabelDraft,
    notify,
  ]);

  const beginDrawLineFeature = useCallback(() => {
    setActiveTab('map');
    setEditingTarget(null);
    setShowNoteForm(false);
    setEditingNoteId(null);
    setShowFeatureForm(false);
    setDraftPinCoords(null);
    setDraftLinePoints([]);
    setConfirmInspectorDelete(false);
    setFeatureGeometryDraft('line');
    setPlacementMode('draw-line');
    notify(
      'info',
      'Line tracing active — click points on the map (at least 2 points), then click Finish Line.'
    );
  }, [notify]);

  const finishLineDrawing = useCallback(() => {
    if (draftLinePoints.length < 2) {
      notify('error', 'Place at least 2 points on the map to define a line.');
      return;
    }
    const mid = draftLinePoints[Math.floor(draftLinePoints.length / 2)] || draftLinePoints[0];
    const lengthMeters = Math.round(computePolylineLengthMeters(draftLinePoints));
    setFeatureGeometryDraft('line');
    setDraftPinCoords(mid);
    setFeatureLatDraft(mid.lat.toFixed(6));
    setFeatureLngDraft(mid.lng.toFixed(6));
    setFeaturePrecinctDraft(findNearestPrecinct(mid.lat, mid.lng));
    if (!editingTarget) {
      const nextNum = customFeatures.length + 1;
      if (!featureCodeDraft) {
        setFeatureCodeDraft(`LN-${String(nextNum).padStart(2, '0')}`);
      }
      if (!featureLabelDraft) setFeatureLabelDraft('');
      setFeatureTypeDraft('Utility / Service');
      setFeatureStatusDraft('Planned');
      setFeaturePriorityDraft('Medium');
      setFeatureNoDatesDraft(true);
      setFeatureStartDateDraft('');
      setFeatureEndDateDraft('');
    }
    setPlacementMode('none');
    setShowFeatureForm(true);
    notify(
      'success',
      `Line path ready (${draftLinePoints.length} vertices · ~${lengthMeters.toLocaleString()} m). Complete details and Save.`
    );
  }, [
    draftLinePoints,
    editingTarget,
    customFeatures.length,
    featureCodeDraft,
    featureLabelDraft,
    notify,
  ]);

  const handleDraftLineVerticesEdited = useCallback((nextPoints: LatLngPoint[]) => {
    setDraftLinePoints(nextPoints);
    const mid = nextPoints[Math.floor(nextPoints.length / 2)] || nextPoints[0];
    if (mid) {
      setDraftPinCoords(mid);
      setFeatureLatDraft(mid.lat.toFixed(6));
      setFeatureLngDraft(mid.lng.toFixed(6));
    }
  }, []);

  const openEditFeatureForm = useCallback((feature: UnifiedParkFeature) => {
    setEditingTarget({ id: feature.id, kind: feature.kind });
    setFeatureGeometryDraft(feature.geometryType);
    setDraftPolygonPoints(feature.geometryType === 'area' ? feature.polygon : []);
    setDraftLinePoints(feature.geometryType === 'line' ? feature.polygon : []);
    setDraftPinCoords({ lat: feature.lat, lng: feature.lng });
    setFeatureCodeDraft(feature.code);
    setFeatureLabelDraft(feature.label);
    setFeatureTypeDraft(feature.categoryOrType);
    setFeatureStatusDraft(feature.status);
    setFeaturePriorityDraft(feature.priority);
    const hasDates = Boolean(feature.startDate || feature.endDate);
    setFeatureNoDatesDraft(!hasDates);
    setFeatureStartDateDraft(feature.startDate);
    setFeatureEndDateDraft(feature.endDate);
    setFeatureLatDraft(feature.lat.toFixed(6));
    setFeatureLngDraft(feature.lng.toFixed(6));
    setFeaturePrecinctDraft(feature.precinct);
    setFeatureNotesDraft(feature.notes);
    setShowFeatureForm(true);
    setShowNoteForm(false);
    setConfirmInspectorDelete(false);
    setPlacementMode('none');
  }, []);

  const handleMapClick = useCallback(
    (lat: number, lng: number) => {
      if (placementMode === 'create-point') {
        openCreatePointFormAt(lat, lng);
      } else if (placementMode === 'draw-area') {
        setDraftPolygonPoints((prev) => {
          if (prev.length >= MAX_POLYGON_VERTICES) {
            notify('info', `Maximum of ${MAX_POLYGON_VERTICES} vertices reached for one area.`);
            return prev;
          }
          return [
            ...prev,
            { lat: Number(lat.toFixed(6)), lng: Number(lng.toFixed(6)) },
          ];
        });
      } else if (placementMode === 'draw-line') {
        setDraftLinePoints((prev) => {
          if (prev.length >= MAX_POLYGON_VERTICES) {
            notify('info', `Maximum of ${MAX_POLYGON_VERTICES} vertices reached for one line.`);
            return prev;
          }
          return [
            ...prev,
            { lat: Number(lat.toFixed(6)), lng: Number(lng.toFixed(6)) },
          ];
        });
      } else if (placementMode === 'reposition') {
        setDraftPinCoords({ lat, lng });
        setFeatureLatDraft(lat.toFixed(6));
        setFeatureLngDraft(lng.toFixed(6));
        setFeaturePrecinctDraft(findNearestPrecinct(lat, lng));
        setPlacementMode('none');
        notify(
          'info',
          `Updated coordinates to ${lat.toFixed(6)}, ${lng.toFixed(6)}. Click Save Changes to apply.`
        );
      } else if (placementMode === 'plumbing-place-valve') {
        const nearestPrecinct = findNearestPrecinct(lat, lng);
        setPlumbingEditorDraft({
          mode: 'create',
          itemKind: 'valve',
          editingItemId: null,
          isBuiltIn: false,
          code: `GV-${plumbingNetwork.valves.length + 1}`,
          label: '',
          subType: 'GV',
          diameterLabel: '',
          color: '#CA8A04',
          precinct: nearestPrecinct,
          lat: Number(lat.toFixed(6)),
          lng: Number(lng.toFixed(6)),
          points: [],
          affectedSitesText: '',
          isolationProcedure: '',
          notes: '',
          sourceSheets: 'Field Entry',
        });
        setPlacementMode('none');
        notify('info', `Valve pin dropped at ${lat.toFixed(6)}, ${lng.toFixed(6)}. Fill details and save.`);
      } else if (placementMode === 'plumbing-draw-pipe') {
        setPlumbingEditorDraft((prev) => {
          if (!prev || prev.itemKind !== 'pipe') return prev;
          if (prev.points.length >= 60) {
            notify('info', 'Maximum of 60 vertices reached for one pipe.');
            return prev;
          }
          const nextPts = [
            ...prev.points,
            { lat: Number(lat.toFixed(6)), lng: Number(lng.toFixed(6)) },
          ];
          const mid = nextPts[Math.floor(nextPts.length / 2)];
          return {
            ...prev,
            points: nextPts,
            lat: mid.lat,
            lng: mid.lng,
            precinct:
              prev.points.length === 0 ? findNearestPrecinct(lat, lng) : prev.precinct,
          };
        });
      } else if (placementMode === 'plumbing-reposition-valve') {
        const nextLat = Number(lat.toFixed(6));
        const nextLng = Number(lng.toFixed(6));
        if (plumbingEditorDraft && plumbingEditorDraft.itemKind === 'valve') {
          setPlumbingEditorDraft((prev) =>
            prev
              ? {
                  ...prev,
                  lat: nextLat,
                  lng: nextLng,
                  precinct: findNearestPrecinct(nextLat, nextLng),
                }
              : prev
          );
          setPlacementMode('none');
          notify('info', `Moved valve pin to ${nextLat}, ${nextLng}. Click Save to apply.`);
        } else if (repositioningValve && firebaseUser) {
          void handleMovePlumbingValveTo(repositioningValve, nextLat, nextLng);
        } else {
          setPlacementMode('none');
        }
      } else if (
        placementMode === 'kml-add-point' ||
        placementMode === 'kml-reposition-point'
      ) {
        const nextPt = {
          lat: Number(lat.toFixed(6)),
          lng: Number(lng.toFixed(6)),
        };
        setVectorFeatureDraft((prev) =>
          prev && prev.kind === 'point' ? { ...prev, points: [nextPt] } : prev
        );
        setPlacementMode('none');
        notify(
          'info',
          `Pin placed at ${nextPt.lat}, ${nextPt.lng}. Drag pin to fine-tune or save in the right panel.`
        );
      } else if (
        placementMode === 'kml-draw-line' ||
        placementMode === 'kml-draw-polygon'
      ) {
        setVectorFeatureDraft((prev) => {
          if (!prev || prev.kind === 'point') return prev;
          if (prev.points.length >= MAX_LAYER_POINTS_PER_ITEM) {
            notify(
              'info',
              `Maximum of ${MAX_LAYER_POINTS_PER_ITEM} vertices reached for one KML feature.`
            );
            return prev;
          }
          return {
            ...prev,
            points: [
              ...prev.points,
              { lat: Number(lat.toFixed(6)), lng: Number(lng.toFixed(6)) },
            ],
          };
        });
      }
    },
    [
      placementMode,
      openCreatePointFormAt,
      notify,
      plumbingNetwork.valves.length,
      plumbingEditorDraft,
      repositioningValve,
      firebaseUser,
      handleMovePlumbingValveTo,
    ]
  );

  const handleDraftVerticesEdited = useCallback((nextPoints: LatLngPoint[]) => {
    setDraftPolygonPoints(nextPoints);
    const centroid = computePolygonCentroid(nextPoints);
    if (centroid) {
      setDraftPinCoords(centroid);
      setFeatureLatDraft(centroid.lat.toFixed(6));
      setFeatureLngDraft(centroid.lng.toFixed(6));
    }
  }, []);

  const handleSaveInspectorFeature = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser) {
      notify('error', 'Please sign in with Google to save map features.');
      return;
    }

    const isArea = editingTarget?.kind !== 'park' && featureGeometryDraft === 'area';
    const isLine = editingTarget?.kind !== 'park' && featureGeometryDraft === 'line';
    if (isArea && draftPolygonPoints.length < 3) {
      notify(
        'error',
        'An Area feature needs at least 3 corners drawn on the map. Click Draw Area to outline it.'
      );
      return;
    }
    if (isLine && draftLinePoints.length < 2) {
      notify(
        'error',
        'A Line feature needs at least 2 points traced on the map. Click Draw Line to trace it.'
      );
      return;
    }

    const centroid = isArea
      ? computePolygonCentroid(draftPolygonPoints)
      : isLine
      ? draftLinePoints[Math.floor(draftLinePoints.length / 2)] || draftLinePoints[0]
      : null;
    const geometryType = isArea ? 'area' : isLine ? 'line' : 'point';
    const polygon = isArea ? draftPolygonPoints : isLine ? draftLinePoints : [];
    const parsedLat = centroid ? centroid.lat : Number.parseFloat(featureLatDraft) || BRIDPORT_PARK_CENTER.lat;
    const parsedLng = centroid ? centroid.lng : Number.parseFloat(featureLngDraft) || BRIDPORT_PARK_CENTER.lng;

    const startDate = featureNoDatesDraft ? '' : featureStartDateDraft;
    const endDate = featureNoDatesDraft ? '' : featureEndDateDraft;

    setSavingFeature(true);
    try {
      if (editingTarget) {
        if (editingTarget.kind === 'park') {
          const validCat = (
            PARK_FEATURE_CATEGORIES.includes(featureTypeDraft as BridportFeatureCategory)
              ? featureTypeDraft
              : 'Powered Site'
          ) as BridportFeatureCategory;
          await parkPlanningService.upsertFeatureOverride(
            {
              propertyId: activePropertyId,
              baseFeatureId: editingTarget.id,
              code: featureCodeDraft,
              label: featureLabelDraft,
              category: validCat,
              status: featureStatusDraft,
              priority: featurePriorityDraft,
              startDate,
              endDate,
              lat: parsedLat,
              lng: parsedLng,
              precinct: featurePrecinctDraft,
              notes: featureNotesDraft,
              deleted: false,
            },
            firebaseUser,
            activeIdentity.name
          );
          notify('success', `Saved changes to "${featureLabelDraft.trim()}".`);
        } else {
          const validType = (
            PARK_WORKS_FEATURE_TYPES.includes(featureTypeDraft as ParkWorksFeatureType)
              ? featureTypeDraft
              : 'Works Zone'
          ) as ParkWorksFeatureType;
          const validStatus = (
            PARK_WORKS_FEATURE_STATUSES.includes(featureStatusDraft as ParkWorksFeatureStatus)
              ? featureStatusDraft
              : 'Planned'
          ) as ParkWorksFeatureStatus;
          await parkPlanningService.updateFeature(
            editingTarget.id,
            {
              code: featureCodeDraft,
              label: featureLabelDraft,
              featureType: validType,
              status: validStatus,
              priority: featurePriorityDraft,
              geometryType,
              polygon,
              startDate,
              endDate,
              lat: parsedLat,
              lng: parsedLng,
              precinct: featurePrecinctDraft,
              notes: featureNotesDraft,
            },
            firebaseUser
          );
          notify('success', `Saved changes to "${featureLabelDraft.trim()}".`);
        }
        setShowFeatureForm(false);
        setEditingTarget(null);
        setDraftPinCoords(null);
        setDraftPolygonPoints([]);
        setDraftLinePoints([]);
      } else {
        const validType = (
          PARK_WORKS_FEATURE_TYPES.includes(featureTypeDraft as ParkWorksFeatureType)
            ? featureTypeDraft
            : 'Works Zone'
        ) as ParkWorksFeatureType;
        const validStatus = (
          PARK_WORKS_FEATURE_STATUSES.includes(featureStatusDraft as ParkWorksFeatureStatus)
            ? featureStatusDraft
            : 'Planned'
        ) as ParkWorksFeatureStatus;

        const created = await parkPlanningService.createFeature(
          {
            propertyId: activePropertyId,
            code: featureCodeDraft,
            label: featureLabelDraft,
            featureType: validType,
            status: validStatus,
            priority: featurePriorityDraft,
            geometryType,
            polygon,
            startDate,
            endDate,
            lat: parsedLat,
            lng: parsedLng,
            precinct: featurePrecinctDraft,
            notes: featureNotesDraft,
          },
          firebaseUser,
          activeIdentity.name
        );
        setShowFeatureForm(false);
        setDraftPinCoords(null);
        setDraftPolygonPoints([]);
        setDraftLinePoints([]);
        setSelectedFeatureId(created.id);
        setFocusTarget({
          lat: created.lat,
          lng: created.lng,
          zoom: geometryType === 'area' || geometryType === 'line' ? 18 : 19,
          seq: Date.now(),
        });
        const visibleNow = isFeatureVisibleOnDate(created.startDate, created.endDate, mapViewDate);
        notify(
          'success',
          visibleNow
            ? `Added ${geometryType} "${created.label}" (${created.code}) to the Park Planning Map.`
            : `Saved scheduled ${geometryType} "${created.label}" (${formatFeatureScheduleLabel(
                created.startDate,
                created.endDate
              )}). It will automatically appear on those dates.`
        );
      }
    } finally {
      setSavingFeature(false);
    }
  };

  // Note CRUD handlers
  const openAddNoteForm = useCallback(() => {
    setEditingNoteId(null);
    setNoteTitleDraft('');
    setNoteBodyDraft('');
    setNoteTypeDraft('Maintenance');
    setNoteStatusDraft('Planned');
    setNotePriorityDraft('Medium');
    setNoteTargetDateDraft('');
    setShowNoteForm(true);
  }, []);

  const openEditNoteForm = useCallback((note: ParkWorksNote) => {
    setEditingNoteId(note.id);
    setNoteTitleDraft(note.title);
    setNoteBodyDraft(note.body);
    setNoteTypeDraft(note.workType);
    setNoteStatusDraft(note.status);
    setNotePriorityDraft(note.priority);
    setNoteTargetDateDraft(note.targetDate);
    setShowNoteForm(true);
  }, []);

  const handleSaveNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser || !selectedFeature) {
      notify('error', 'Sign in with Google and select a map feature before saving a note.');
      return;
    }
    if (!noteTitleDraft.trim() && !noteBodyDraft.trim()) {
      notify('error', 'Please enter a title or note details.');
      return;
    }

    setSavingNote(true);
    try {
      if (editingNoteId) {
        await parkPlanningService.updateNote(
          editingNoteId,
          {
            title: noteTitleDraft.trim() || noteBodyDraft.trim().slice(0, 80),
            body: noteBodyDraft.trim() || noteTitleDraft.trim(),
            workType: noteTypeDraft,
            status: noteStatusDraft,
            priority: notePriorityDraft,
            targetDate: noteTargetDateDraft,
          },
          firebaseUser
        );
        notify('success', 'Updated planning note.');
      } else {
        await parkPlanningService.createNote(
          {
            propertyId: activePropertyId,
            featureId: selectedFeature.id,
            featureCode: selectedFeature.code,
            featureLabel: selectedFeature.label,
            title: noteTitleDraft.trim() || noteBodyDraft.trim().slice(0, 80),
            body: noteBodyDraft.trim() || noteTitleDraft.trim(),
            workType: noteTypeDraft,
            status: noteStatusDraft,
            priority: notePriorityDraft,
            targetDate: noteTargetDateDraft,
          },
          firebaseUser,
          activeIdentity.name
        );
        notify('success', `Attached planning note to ${selectedFeature.label}.`);
      }
      setShowNoteForm(false);
      setEditingNoteId(null);
      setNoteTitleDraft('');
      setNoteBodyDraft('');
      setNoteTargetDateDraft('');
    } catch {
      notify('error', 'Unable to save planning note. Check your permissions or connection.');
    } finally {
      setSavingNote(false);
    }
  };

  const handleQuickNoteStatus = async (note: ParkWorksNote, nextStatus: ParkWorksNoteStatus) => {
    if (!firebaseUser) return;
    try {
      await parkPlanningService.updateNote(
        note.id,
        {
          title: note.title,
          body: note.body,
          workType: note.workType,
          status: nextStatus,
          priority: note.priority,
          targetDate: note.targetDate,
        },
        firebaseUser
      );
    } catch {
      notify('error', 'Unable to update note status.');
    }
  };

  const handleDeleteNote = async (note: ParkWorksNote) => {
    if (!firebaseUser) return;
    try {
      await parkPlanningService.deleteNote(note.id);
      if (editingNoteId === note.id) {
        setShowNoteForm(false);
        setEditingNoteId(null);
      }
      notify('success', `Deleted note "${note.title}".`);
    } catch {
      notify(
        'error',
        'Unable to delete this note. Only the creator, managers, or admins can delete it.'
      );
    }
  };

  const handleJumpToFeatureById = useCallback(
    (featureId: string) => {
      const match = featureById.get(featureId);
      if (match) {
        setActiveTab('map');
        handleSelectFeature(match, 19);
      }
    },
    [featureById, handleSelectFeature]
  );

  const handlePreviewAiLocation = useCallback(
    (lat: number, lng: number, featureId?: string) => {
      setActiveTab('map');
      if (featureId) {
        const match = featureById.get(featureId);
        if (match) {
          handleSelectFeature(match, 19);
          return;
        }
      }
      if (Number.isFinite(lat) && Number.isFinite(lng)) {
        setFocusTarget({ lat, lng, zoom: 19, seq: Date.now() });
      }
    },
    [featureById, handleSelectFeature]
  );

  const handleApplyAiAction = useCallback(
    async (action: AiMapProposedAction) => {
      if (!firebaseUser) {
        throw new Error('Sign in with Google to save AI-planned works to Firestore.');
      }

      if (action.actionType === 'focus_feature') {
        handlePreviewAiLocation(
          action.lat ?? BRIDPORT_PARK_CENTER.lat,
          action.lng ?? BRIDPORT_PARK_CENTER.lng,
          action.featureId || undefined
        );
        return;
      }

      if (action.actionType === 'create_note') {
        const targetById = action.featureId ? featureById.get(action.featureId) : undefined;
        const targetByCode =
          !targetById && action.featureCode
            ? unifiedFeatures.find(
                (f) => f.code.toLowerCase() === action.featureCode.toLowerCase()
              )
            : undefined;
        const target = targetById ?? targetByCode ?? selectedFeature ?? unifiedFeatures[0];
        if (!target) {
          throw new Error('Unable to match a park site or feature for this note.');
        }

        await parkPlanningService.createNote(
          {
            propertyId: activePropertyId,
            featureId: target.id,
            featureCode: target.code,
            featureLabel: target.label,
            title: action.noteTitle || 'AI Planned Works Note',
            body: action.noteBody || action.rationale || 'Scheduled works item.',
            workType: action.workType,
            status: action.noteStatus,
            priority: action.priority,
            targetDate: action.targetDate,
          },
          firebaseUser,
          activeIdentity.name
        );

        setActiveTab('map');
        handleSelectFeature(target, 19);
        notify('success', `Attached works note "${action.noteTitle}" to ${target.code} (${target.label}).`);
        return;
      }

      // create_feature (point, line, or area)
      const geometryType: ParkFeatureGeometryType =
        action.geometryType === 'area' && action.polygon.length >= 3
          ? 'area'
          : action.geometryType === 'line' && action.polygon.length >= 2
          ? 'line'
          : 'point';

      const polygon = geometryType === 'point' ? [] : action.polygon;
      let lat = action.lat;
      let lng = action.lng;
      if (geometryType === 'area' && polygon.length >= 3) {
        const c = computePolygonCentroid(polygon);
        if (c) {
          lat = c.lat;
          lng = c.lng;
        }
      } else if (geometryType === 'line' && polygon.length >= 2) {
        const mid = polygon[Math.floor(polygon.length / 2)];
        lat = mid.lat;
        lng = mid.lng;
      }
      if (typeof lat !== 'number' || !Number.isFinite(lat) || typeof lng !== 'number' || !Number.isFinite(lng)) {
        lat = selectedFeature?.lat ?? BRIDPORT_PARK_CENTER.lat;
        lng = selectedFeature?.lng ?? BRIDPORT_PARK_CENTER.lng;
      }

      const fallbackCode =
        geometryType === 'area'
          ? `AREA-${customFeatures.length + 1}`
          : geometryType === 'line'
          ? `LINE-${customFeatures.length + 1}`
          : `WRK-${customFeatures.length + 1}`;

      const created = await parkPlanningService.createFeature(
        {
          propertyId: activePropertyId,
          code: action.code || fallbackCode,
          label: action.label || 'AI Planned Work Item',
          featureType: action.featureType,
          status: action.status,
          priority: action.priority,
          geometryType,
          polygon,
          startDate: action.startDate,
          endDate: action.endDate,
          lat,
          lng,
          precinct: action.precinct || findNearestPrecinct(lat, lng),
          notes: action.notes || action.rationale || '',
        },
        firebaseUser,
        activeIdentity.name
      );

      setActiveTab('map');
      setSelectedFeatureId(created.id);
      setFocusTarget({
        lat: created.lat,
        lng: created.lng,
        zoom: geometryType === 'point' ? 19 : 18,
        seq: Date.now(),
      });
      if (!isFeatureVisibleOnDate(created.startDate, created.endDate, mapViewDate)) {
        setShowAllDatesOnMap(true);
      }
      notify(
        'success',
        `Added ${geometryType} "${created.label}" (${created.code}) to the Park Planning Map.`
      );
    },
    [
      activeIdentity.name,
      activePropertyId,
      customFeatures.length,
      featureById,
      firebaseUser,
      handlePreviewAiLocation,
      handleSelectFeature,
      mapViewDate,
      notify,
      selectedFeature,
      unifiedFeatures,
    ]
  );

  const handleSendAiPlanToPdf = useCallback((planTitle: string, planNotes: string) => {
    setExportPresetTitle(planTitle);
    setExportPresetNotes(planNotes);
    setExportModalOpen(true);
  }, []);

  const handleExportAllKml = () => {
    const categoryOrder: Array<{
      category: BridportFeatureCategory;
      folderName: string;
      styleId: string;
      iconHref: string;
      color: string;
      scale: string;
    }> = [
      {
        category: 'Entrance',
        folderName: 'Entrances (1–6)',
        styleId: 'style-entrance',
        iconHref: 'https://maps.google.com/mapfiles/kml/pushpin/purple-pushpin.png',
        color: 'ffed3a7c',
        scale: '1.15',
      },
      {
        category: 'Powered Site',
        folderName: 'Powered Sites',
        styleId: 'style-powered',
        iconHref: 'https://maps.google.com/mapfiles/kml/pushpin/ltblu-pushpin.png',
        color: 'ffc78402',
        scale: '0.95',
      },
      {
        category: 'Camp Site',
        folderName: 'Camp Sites',
        styleId: 'style-camp',
        iconHref: 'https://maps.google.com/mapfiles/kml/pushpin/ylw-pushpin.png',
        color: 'ff0677d9',
        scale: '0.95',
      },
      {
        category: 'Annual Site',
        folderName: 'Annual Sites',
        styleId: 'style-annual',
        iconHref: 'https://maps.google.com/mapfiles/kml/pushpin/ylw-pushpin.png',
        color: 'ff0953b4',
        scale: '1.05',
      },
      {
        category: 'Cabin',
        folderName: 'Cabins',
        styleId: 'style-cabin',
        iconHref: 'https://maps.google.com/mapfiles/kml/pushpin/grn-pushpin.png',
        color: 'ff699605',
        scale: '1.1',
      },
      {
        category: 'Facility',
        folderName: 'Facilities & Amenities',
        styleId: 'style-facility',
        iconHref: 'https://maps.google.com/mapfiles/kml/pushpin/wht-pushpin.png',
        color: 'ff693b2f',
        scale: '1.05',
      },
    ];

    const stylesXml = [
      ...categoryOrder.map(
        (cfg) => `    <Style id="${cfg.styleId}">
      <IconStyle>
        <scale>${cfg.scale}</scale>
        <Icon>
          <href>${cfg.iconHref}</href>
        </Icon>
      </IconStyle>
      <LabelStyle>
        <color>${cfg.color}</color>
        <scale>0.8</scale>
      </LabelStyle>
    </Style>`
      ),
      `    <Style id="style-works">
      <IconStyle>
        <scale>1.15</scale>
        <Icon>
          <href>https://maps.google.com/mapfiles/kml/pushpin/red-pushpin.png</href>
        </Icon>
      </IconStyle>
      <LabelStyle>
        <color>ff0677d9</color>
        <scale>0.85</scale>
      </LabelStyle>
      <LineStyle>
        <color>ff0677d9</color>
        <width>3</width>
      </LineStyle>
      <PolyStyle>
        <color>550677d9</color>
      </PolyStyle>
    </Style>`,
    ].join('\n');

    const parkFoldersXml = categoryOrder
      .map((cfg) => {
        const items = activeParkFeatures.filter((f) => f.categoryOrType === cfg.category);
        if (items.length === 0) return '';
        const placemarksXml = items
          .map((f) => {
            const attached = notesByFeatureId.get(f.id) ?? [];
            const occ = operationalOverlay.byFeatureId.get(f.id);
            const stayNoteLines = occ
              ? buildShortStayNoteEntries(occ, operationalContext?.briefingDate).map(
                  (entry) => `[Short Stay] ${entry.formattedSummary}`
                )
              : [];
            const descParts = [
              `Category: ${f.categoryOrType}`,
              `Status: ${f.status} | Priority: ${f.priority}`,
              `Schedule: ${formatFeatureScheduleLabel(f.startDate, f.endDate)}`,
              occ ? `Live Stay: ${getOperationalStatusSummaryLabel(occ)}` : '',
              ...stayNoteLines,
              `Precinct: ${f.precinct}`,
              `DMS: ${f.dms}`,
              `Decimal: ${f.lat.toFixed(6)}, ${f.lng.toFixed(6)}`,
              f.notes ? `Notes: ${f.notes}` : '',
              ...attached.map(
                (n) =>
                  `[Works Note · ${n.status} · ${n.priority} · ${n.workType}] ${n.title}: ${n.body}${
                    n.targetDate ? ` (Target: ${n.targetDate})` : ''
                  }`
              ),
            ].filter(Boolean);
            return `      <Placemark>
        <name>${escapeXml(
          f.categoryOrType === 'Powered Site' || f.categoryOrType === 'Camp Site' ? f.code : f.label
        )}</name>
        <styleUrl>#${cfg.styleId}</styleUrl>
        <description>${escapeXml(descParts.join('\n'))}</description>
        <ExtendedData>
          <Data name="code"><value>${escapeXml(f.code)}</value></Data>
          <Data name="label"><value>${escapeXml(f.label)}</value></Data>
          <Data name="category"><value>${escapeXml(f.categoryOrType)}</value></Data>
          <Data name="status"><value>${escapeXml(f.status)}</value></Data>
          <Data name="priority"><value>${escapeXml(f.priority)}</value></Data>
          <Data name="startDate"><value>${escapeXml(f.startDate)}</value></Data>
          <Data name="endDate"><value>${escapeXml(f.endDate)}</value></Data>
          <Data name="precinct"><value>${escapeXml(f.precinct)}</value></Data>
          <Data name="dms"><value>${escapeXml(f.dms)}</value></Data>
          <Data name="worksNoteCount"><value>${attached.length}</value></Data>
        </ExtendedData>
        <Point>
          <altitudeMode>clampToGround</altitudeMode>
          <coordinates>${f.lng.toFixed(6)},${f.lat.toFixed(6)},0</coordinates>
        </Point>
      </Placemark>`;
          })
          .join('\n');

        return `    <Folder>
      <name>${escapeXml(`${cfg.folderName} (${items.length})`)}</name>
${placemarksXml}
    </Folder>`;
      })
      .filter(Boolean);

    if (customFeatures.length > 0) {
      const customPlacemarksXml = customFeatures
        .map((cf) => {
          const attached = notesByFeatureId.get(cf.id) ?? [];
          const areaSqM = cf.geometryType === 'area' ? Math.round(computePolygonAreaSqM(cf.polygon)) : 0;
          const descParts = [
            `Type: ${cf.featureType} (${cf.geometryType === 'area' ? `Area · ${areaSqM} m²` : 'Point'})`,
            `Status: ${cf.status} | Priority: ${cf.priority}`,
            `Schedule: ${formatFeatureScheduleLabel(cf.startDate, cf.endDate)}`,
            `Precinct: ${cf.precinct}`,
            `DMS: ${cf.dms}`,
            `Decimal: ${cf.lat.toFixed(6)}, ${cf.lng.toFixed(6)}`,
            cf.notes ? `Notes: ${cf.notes}` : '',
            ...attached.map(
              (n) =>
                `[Works Note · ${n.status} · ${n.priority} · ${n.workType}] ${n.title}: ${n.body}${
                  n.targetDate ? ` (Target: ${n.targetDate})` : ''
                }`
            ),
          ].filter(Boolean);

          let geomXml = `        <Point>
          <altitudeMode>clampToGround</altitudeMode>
          <coordinates>${cf.lng.toFixed(6)},${cf.lat.toFixed(6)},0</coordinates>
        </Point>`;
          if (cf.geometryType === 'area' && cf.polygon.length >= 3) {
            const ring = [...cf.polygon, cf.polygon[0]]
              .map((pt) => `${pt.lng.toFixed(6)},${pt.lat.toFixed(6)},0`)
              .join(' ');
            geomXml = `        <Polygon>
          <altitudeMode>clampToGround</altitudeMode>
          <outerBoundaryIs>
            <LinearRing>
              <coordinates>${ring}</coordinates>
            </LinearRing>
          </outerBoundaryIs>
        </Polygon>`;
          } else if (cf.geometryType === 'line' && cf.polygon.length >= 2) {
            const coords = cf.polygon
              .map((pt) => `${pt.lng.toFixed(6)},${pt.lat.toFixed(6)},0`)
              .join(' ');
            geomXml = `        <LineString>
          <tessellate>1</tessellate>
          <altitudeMode>clampToGround</altitudeMode>
          <coordinates>${coords}</coordinates>
        </LineString>`;
          }

          return `      <Placemark>
        <name>${escapeXml(`${cf.code} — ${cf.label}`)}</name>
        <styleUrl>#style-works</styleUrl>
        <description>${escapeXml(descParts.join('\n'))}</description>
        <ExtendedData>
          <Data name="code"><value>${escapeXml(cf.code)}</value></Data>
          <Data name="geometryType"><value>${escapeXml(cf.geometryType)}</value></Data>
          <Data name="featureType"><value>${escapeXml(cf.featureType)}</value></Data>
          <Data name="status"><value>${escapeXml(cf.status)}</value></Data>
          <Data name="priority"><value>${escapeXml(cf.priority)}</value></Data>
          <Data name="startDate"><value>${escapeXml(cf.startDate)}</value></Data>
          <Data name="endDate"><value>${escapeXml(cf.endDate)}</value></Data>
          <Data name="precinct"><value>${escapeXml(cf.precinct)}</value></Data>
          <Data name="dms"><value>${escapeXml(cf.dms)}</value></Data>
        </ExtendedData>
${geomXml}
      </Placemark>`;
        })
        .join('\n');

      parkFoldersXml.unshift(`    <Folder>
      <name>${escapeXml(`Planning & Works Features (${customFeatures.length})`)}</name>
${customPlacemarksXml}
    </Folder>`);
    }

    const kml = `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
  <Document>
    <name>Bridport Seaside Caravan Park — Planning &amp; Works Map</name>
    <description>${escapeXml(
      `Bridport Seaside Caravan Park, Tasmania — ${activeParkFeatures.length} georeferenced park features, ${customFeatures.length} custom works features (${counts.areaTotal} areas, ${counts.lineTotal} lines), and ${notes.length} planning notes.`
    )}</description>
${stylesXml}
${parkFoldersXml.join('\n')}
  </Document>
</kml>`;

    const filename = 'bridport-park-planning-and-works.kml';
    triggerFileDownload(filename, kml, 'application/vnd.google-earth.kml+xml');
    notify(
      'success',
      `Downloaded ${filename} (${counts.allTotal} features & ${notes.length} notes).`
    );
  };

  const handleExportCampAndPoweredGeoJson = () => {
    const result = downloadCampAndPoweredSitesGeoJson(
      activeParkFeatures,
      'Bridport Seaside Caravan Park'
    );
    notify(
      'success',
      `Downloaded ${result.fileName} (${result.poweredCount} powered sites & ${result.campCount} camp sites with icons and numbers).`
    );
  };

  const handleExportCurrentMapGeoJson = () => {
    const visiblePipes = showPlumbingLayer
      ? plumbingNetwork.pipes.filter((p) => {
          if (p.kind === 'main-100mm') return plumbingShowMain;
          return plumbingShowBranches;
        })
      : [];
    const visibleValves = showPlumbingLayer
      ? plumbingNetwork.valves.filter((v) => {
          const isFire = v.valveType === 'FC' || v.valveType === 'FH' || v.valveType === 'FHR';
          return isFire ? plumbingShowFire : plumbingShowValves;
        })
      : [];
    const visibleCustomVectorLayers = showCustomLayersBar
      ? customLayers.filter((l) => l.visible && l.layerKind === 'vector')
      : [];

    const result = downloadCurrentMapGeoJson({
      propertyName: activeProperty?.name ?? 'Bridport Seaside Caravan Park',
      mapFeatures: filteredMapFeatures,
      notesByFeatureId,
      plumbingPipes: visiblePipes,
      plumbingValves: visibleValves,
      customVectorLayers: visibleCustomVectorLayers,
      activeFilterLabel: categoryFilter,
      mapViewDate,
    });

    const extras: string[] = [];
    if (result.plumbingCount > 0) extras.push(`${result.plumbingCount} plumbing items`);
    if (result.customLayerFeatureCount > 0) {
      extras.push(`${result.customLayerFeatureCount} custom layer features`);
    }
    notify(
      'success',
      `Downloaded ${result.fileName} (${result.mapFeatureCount} map features${
        extras.length > 0 ? ` + ${extras.join(' + ')}` : ''
      }).`
    );
  };

  // Filtered notes for Tab 3 (Notes Log)
  const filteredLogNotes = useMemo(() => {
    const q = logSearch.trim().toLowerCase();
    return notes.filter((n) => {
      if (logStatusFilter !== 'All' && n.status !== logStatusFilter) return false;
      if (logPriorityFilter !== 'All' && n.priority !== logPriorityFilter) return false;
      if (!q) return true;
      return `${n.featureCode} ${n.featureLabel} ${n.title} ${n.body} ${n.workType} ${n.createdByName}`
        .toLowerCase()
        .includes(q);
    });
  }, [notes, logSearch, logStatusFilter, logPriorityFilter]);

  const draftAreaSqM = useMemo(
    () => (draftPolygonPoints.length >= 3 ? Math.round(computePolygonAreaSqM(draftPolygonPoints)) : 0),
    [draftPolygonPoints]
  );

  const draftLineLengthMeters = useMemo(
    () => (draftLinePoints.length >= 2 ? Math.round(computePolylineLengthMeters(draftLinePoints)) : 0),
    [draftLinePoints]
  );

  const todayIso = getHobartTodayIso();

  if (!canView) {
    return (
      <div className="flex-1 overflow-y-auto p-6 bg-studio-canvas">
        <div className="max-w-xl mx-auto bg-studio-surface border border-studio-border rounded-md p-6 space-y-2">
          <div className="flex items-center gap-2 text-studio-ink font-semibold text-sm">
            <ShieldAlert className="w-4 h-4 text-red-700 dark:text-red-400" aria-hidden="true" />
            <span>Park Planning Map Restricted</span>
          </div>
          <p className="text-xs text-studio-ink-secondary">
            {denialReason ??
              'You do not have permission to view the Park Planning Map for this property.'}
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex-1 flex flex-col w-full max-w-full min-w-0 min-h-0 bg-studio-canvas overflow-y-auto overflow-x-hidden lg:overflow-hidden">
      {/* Top Workspace Header */}
      <div className="bg-studio-surface border-b border-studio-border px-3 sm:px-5 py-2.5 sm:py-3 shrink-0">
        <div className="flex flex-wrap items-center justify-between gap-2.5 sm:gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <MapPin className="w-4 h-4 text-studio-accent-ink shrink-0" aria-hidden="true" />
              <h1 className="text-sm sm:text-base font-bold text-studio-ink tracking-tight truncate">
                Park Planning &amp; Works Map — Bridport Seaside Caravan Park
              </h1>
            </div>
            <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] sm:text-xs text-studio-ink-muted">
              <span className="font-mono tabular-nums text-studio-ink">
                {counts.allTotal} features ({counts.customTotal} custom · {counts.areaTotal} areas)
              </span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums text-orange-700 dark:text-orange-400 font-semibold">
                {counts.priorityOpen} priority
              </span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums text-emerald-700 dark:text-emerald-400 font-semibold">
                {counts.doneTotal} done
              </span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums text-red-600 dark:text-red-400 font-semibold">
                {operationalOverlay.counts.shortStayOccupiedTotal} short-stay occupied
              </span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums text-orange-600 dark:text-orange-400 font-semibold">
                {operationalOverlay.counts.arrivingTotal} arriving
              </span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums text-studio-ink-secondary font-semibold">
                {operationalOverlay.counts.departingTotal} departing
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 max-w-full shrink-0">
            <div
              role="tablist"
              aria-label="Park Planning Map sections"
              className="inline-flex items-center p-0.5 rounded bg-studio-accent-tint border border-studio-border max-w-full overflow-x-auto"
            >
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'map'}
                onClick={() => setActiveTab('map')}
                className={`h-7 px-3 rounded text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 ${
                  activeTab === 'map'
                    ? 'bg-studio-surface text-studio-ink shadow-xs'
                    : 'text-studio-ink-secondary hover:text-studio-ink'
                }`}
              >
                <MapIcon className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Park Works Map</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'list'}
                onClick={() => setActiveTab('list')}
                className={`h-7 px-3 rounded text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 ${
                  activeTab === 'list'
                    ? 'bg-studio-surface text-studio-ink shadow-xs'
                    : 'text-studio-ink-secondary hover:text-studio-ink'
                }`}
              >
                <ListChecks className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Feature List ({counts.allTotal})</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'annual-sites'}
                onClick={() => setActiveTab('annual-sites')}
                className={`h-7 px-3 rounded text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 ${
                  activeTab === 'annual-sites'
                    ? 'bg-studio-surface text-amber-800 dark:text-amber-300 shadow-xs'
                    : 'text-studio-ink-secondary hover:text-studio-ink'
                }`}
              >
                <Home className="w-3.5 h-3.5 text-amber-700 dark:text-amber-400" aria-hidden="true" />
                <span>Annual Sites ({counts.annual})</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'notes'}
                onClick={() => setActiveTab('notes')}
                className={`h-7 px-3 rounded text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 ${
                  activeTab === 'notes'
                    ? 'bg-studio-surface text-studio-ink shadow-xs'
                    : 'text-studio-ink-secondary hover:text-studio-ink'
                }`}
              >
                <ClipboardList className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Notes ({counts.notesTotal})</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'graphic'}
                onClick={() => setActiveTab('graphic')}
                className={`h-7 px-3 rounded text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 ${
                  activeTab === 'graphic'
                    ? 'bg-studio-surface text-studio-ink shadow-xs'
                    : 'text-studio-ink-secondary hover:text-studio-ink'
                }`}
              >
                <Layers className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Park Map Graphic</span>
              </button>
            </div>

            <button
              type="button"
              onClick={beginAddPointFeature}
              className={`h-8 px-2.5 rounded text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 ${
                placementMode === 'create-point'
                  ? 'bg-[#D97706] hover:bg-[#B45309] text-white'
                  : 'bg-studio-accent hover:bg-studio-accent-hover text-white'
              }`}
            >
              <MapPinPlus className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{placementMode === 'create-point' ? 'Click Map…' : 'Add Point'}</span>
            </button>

            <button
              type="button"
              onClick={beginDrawAreaFeature}
              className={`h-8 px-2.5 rounded text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 ${
                placementMode === 'draw-area'
                  ? 'bg-[#D97706] hover:bg-[#B45309] text-white'
                  : 'bg-[#0F766E] hover:bg-[#0D625B] text-white'
              }`}
            >
              <Pentagon className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{placementMode === 'draw-area' ? 'Drawing Area…' : 'Draw Area'}</span>
            </button>

            <button
              type="button"
              onClick={beginDrawLineFeature}
              className={`h-8 px-2.5 rounded text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 ${
                placementMode === 'draw-line'
                  ? 'bg-[#D97706] hover:bg-[#B45309] text-white'
                  : 'bg-[#0284C7] hover:bg-[#0369A1] text-white'
              }`}
            >
              <Route className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{placementMode === 'draw-line' ? 'Drawing Line…' : 'Draw Line'}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setActiveTab('map');
                setAiPlannerOpen((prev) => !prev);
              }}
              className={`h-8 px-2.5 rounded text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 ${
                aiPlannerOpen
                  ? 'bg-[#7C3AED] hover:bg-[#6D28D9] text-white shadow-xs'
                  : 'bg-slate-900 dark:bg-slate-800 hover:bg-studio-accent text-white'
              }`}
              title="Open AI Works Planner to add jobs, lines, zones, and work plans"
            >
              <Sparkles className="w-3.5 h-3.5 text-[#FBBF24]" aria-hidden="true" />
              <span>AI Planner</span>
            </button>

            <button
              type="button"
              onClick={() => setExportModalOpen(true)}
              className="h-8 px-2.5 rounded border border-studio-accent bg-indigo-50 dark:bg-indigo-950/40 hover:bg-indigo-100 dark:hover:bg-indigo-950/60 text-studio-ink text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
              title="Download high-resolution PDF map or print with plans and notes"
            >
              <Printer className="w-3.5 h-3.5 text-studio-accent-ink" aria-hidden="true" />
              <span>PDF / Print</span>
            </button>

            <button
              type="button"
              onClick={handleExportCampAndPoweredGeoJson}
              className="h-8 px-2.5 rounded border border-[#0284C7] bg-sky-50 dark:bg-sky-950/40 hover:bg-sky-100 dark:hover:bg-sky-950/60 text-sky-700 dark:text-sky-400 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
              title={`Download GeoJSON with all ${counts.powered} powered sites and ${counts.camp} camp sites (retaining site numbers, colours & SVG badge icons)`}
            >
              <Download className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" aria-hidden="true" />
              <span>Sites GeoJSON ({counts.powered + counts.camp})</span>
            </button>

            <button
              type="button"
              onClick={handleExportCurrentMapGeoJson}
              className="h-8 px-2.5 rounded border border-[#0F766E] bg-teal-50 dark:bg-teal-950/40 hover:bg-teal-100 dark:hover:bg-teal-950/60 text-teal-700 dark:text-teal-400 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
              title="Download GeoJSON file of the current map view (currently filtered features, active plumbing mains & visible custom layers)"
            >
              <Download className="w-3.5 h-3.5 text-teal-700 dark:text-teal-400" aria-hidden="true" />
              <span>Map GeoJSON</span>
            </button>

            <button
              type="button"
              onClick={handleExportAllKml}
              className="h-8 px-2.5 rounded border border-studio-border-strong bg-studio-surface hover:bg-studio-surface-hover text-studio-ink text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
              title="Download KML file with all mapped park features, custom points & areas, and notes"
            >
              <Download className="w-3.5 h-3.5 text-studio-accent-ink" aria-hidden="true" />
              <span>KML</span>
            </button>
          </div>
        </div>
      </div>

      {/* Notice / Sync Banner */}
      {(notice || syncError) && (
        <div
          role="status"
          className={`px-5 py-2 border-b text-xs flex items-center justify-between gap-3 shrink-0 ${
            notice?.tone === 'error' || syncError
              ? 'bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-800/70 text-red-700 dark:text-red-400'
              : notice?.tone === 'info'
              ? 'bg-blue-50 dark:bg-blue-950/40 border-blue-200 dark:border-blue-800/70 text-blue-700 dark:text-blue-400'
              : 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800/70 text-emerald-700 dark:text-emerald-400'
          }`}
        >
          <div className="flex items-center gap-2 min-w-0">
            <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span className="truncate">{notice?.text ?? syncError}</span>
          </div>
          {notice && (
            <button
              type="button"
              onClick={() => setNotice(null)}
              className="font-semibold hover:underline whitespace-nowrap shrink-0"
            >
              Dismiss
            </button>
          )}
        </div>
      )}

      {/* TAB 1: INTERACTIVE PARK PLANNING & WORKS MAP */}
      {activeTab === 'map' && (
        <div className="w-full max-w-full min-w-0 flex flex-col lg:flex-row lg:flex-1 lg:min-h-0 lg:overflow-hidden">
          {/* Main Google Map Column */}
          <div className="w-full max-w-full min-w-0 flex flex-col relative overflow-x-hidden lg:flex-1 lg:min-h-0 lg:overflow-hidden">
            {/* Map Controls Toolbar (Row 1: Search, Category, Date Schedule, View Controls) */}
            <div className="w-full max-w-full min-w-0 bg-studio-muted/60 border-b border-studio-border px-3 sm:px-4 py-2 flex flex-wrap items-center justify-between gap-2 shrink-0 z-10">
              <div className="flex flex-wrap items-center gap-1.5 text-xs w-full lg:w-auto">
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Find site, guest, area, work item…"
                  className="h-7 flex-1 min-w-[150px] lg:flex-none lg:w-48 px-2.5 rounded border border-studio-border bg-studio-surface text-xs text-studio-ink placeholder:text-studio-ink-muted focus:outline-none focus:border-studio-accent"
                />
                <button
                  type="button"
                  onClick={handleToggleMyLocation}
                  disabled={locatingUser}
                  className={`h-7 px-2 rounded border text-[11px] font-semibold inline-flex items-center gap-1 transition-colors whitespace-nowrap shrink-0 ${
                    userLocation
                      ? 'bg-blue-50 dark:bg-blue-950/40 border-[#3B82F6] text-blue-700 dark:text-blue-400'
                      : 'bg-studio-surface border-studio-border text-studio-ink hover:bg-studio-muted'
                  }`}
                  title={
                    userLocation
                      ? `GPS active (±${Math.round(userLocation.accuracy)}m) — click to center on your location`
                      : 'Enable live GPS location on the map'
                  }
                >
                  <Navigation className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{locatingUser ? 'Locating…' : 'My Location'}</span>
                </button>
                <button
                  type="button"
                  onClick={handleToggleFollowMe}
                  disabled={locatingUser}
                  className={`h-7 px-2 rounded border text-[11px] font-semibold inline-flex items-center gap-1 transition-colors whitespace-nowrap shrink-0 ${
                    followUser
                      ? 'bg-[#0284C7] border-[#0284C7] text-white shadow-xs'
                      : 'bg-studio-surface border-studio-border text-studio-ink hover:bg-studio-muted'
                  }`}
                  title="Continuously center the map on your live GPS position as you move"
                >
                  <Crosshair className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{followUser ? 'Follow Me: ON' : 'Follow Me'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setMobileFiltersOpen((v) => !v)}
                  className={`lg:hidden h-7 px-2.5 rounded border text-[11px] font-semibold inline-flex items-center gap-1 transition-colors whitespace-nowrap shrink-0 ${
                    mobileFiltersOpen
                      ? 'bg-studio-accent border-studio-accent text-white'
                      : 'bg-studio-surface border-studio-border text-studio-ink hover:bg-studio-muted'
                  }`}
                >
                  <SlidersHorizontal className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{mobileFiltersOpen ? 'Hide Filters' : 'Filters & Layers'}</span>
                </button>
                <div
                  className={`${
                    mobileFiltersOpen ? 'flex' : 'hidden'
                  } lg:flex flex-wrap items-center gap-1.5 w-full lg:w-auto`}
                >
                <select
                  aria-label="Filter feature category"
                  value={categoryFilter}
                  onChange={(e) => setCategoryFilter(e.target.value)}
                  className="h-7 px-2 rounded border border-studio-border bg-studio-surface text-xs text-studio-ink"
                >
                  <option value="All">All Features ({counts.allTotal})</option>
                  <option value="None">No Features (Layers Only)</option>
                  <option value="Custom Works">Custom Works ({counts.customTotal})</option>
                  <option value="Areas">Area Polygons ({counts.areaTotal})</option>
                  <option value="Lines">Lines / Paths ({counts.lineTotal})</option>
                  <option value="Entrance">Entrances 1–6 ({counts.entrances})</option>
                  <option value="All Sites">
                    All Sites — Powered, Camp &amp; Annual (
                    {counts.powered + counts.camp + counts.annual})
                  </option>
                  <option value="Powered Site">Powered Sites ({counts.powered})</option>
                  <option value="Camp Site">Camp Sites ({counts.camp})</option>
                  <option value="Annual Site">Annual Sites ({counts.annual})</option>
                  <option value="Facilities & Cabin">Facilities &amp; Cabin ({counts.facilities})</option>
                </select>
                <select
                  aria-label="Filter park precinct"
                  value={precinctFilter}
                  onChange={(e) => setPrecinctFilter(e.target.value)}
                  className="h-7 px-2 rounded border border-studio-border bg-studio-surface text-xs text-studio-ink max-w-[155px]"
                >
                  <option value="All">All Precincts</option>
                  {precinctOptions.map((p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  ))}
                </select>

                {/* Automatic Date Visibility Picker */}
                <div className="inline-flex items-center gap-1 px-2 h-7 rounded border border-studio-border bg-studio-surface">
                  <Calendar className="w-3 h-3 text-studio-accent-ink shrink-0" aria-hidden="true" />
                  <input
                    type="date"
                    aria-label="Map visibility date"
                    value={mapViewDate}
                    onChange={(e) => setMapViewDate(e.target.value || todayIso)}
                    className="font-mono text-[11px] text-studio-ink bg-transparent focus:outline-none"
                  />
                  {mapViewDate !== todayIso && (
                    <button
                      type="button"
                      onClick={() => setMapViewDate(todayIso)}
                      className="text-[10px] font-semibold text-studio-accent-ink hover:underline ml-0.5"
                    >
                      Today
                    </button>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => setShowAllDatesOnMap((v) => !v)}
                  className={`h-7 px-2 rounded border text-[11px] font-semibold inline-flex items-center gap-1 transition-colors whitespace-nowrap shrink-0 ${
                    showAllDatesOnMap
                      ? 'bg-studio-accent border-studio-accent text-white'
                      : counts.hiddenByDateCount > 0
                      ? 'bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-800/70 text-amber-800 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-950/60'
                      : 'bg-studio-surface border-studio-border text-studio-ink-secondary hover:bg-studio-muted'
                  }`}
                  title="Features with Start/Finish dates automatically show only on their assigned dates. Toggle to preview all dates."
                >
                  <span>
                    {showAllDatesOnMap
                      ? 'Showing All Dates'
                      : counts.hiddenByDateCount > 0
                      ? `${counts.hiddenByDateCount} Hidden by Date`
                      : 'Scheduled Filter On'}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => setShowPriorityOnly((v) => !v)}
                  className={`h-7 px-2 rounded border text-[11px] font-semibold inline-flex items-center gap-1 transition-colors whitespace-nowrap shrink-0 ${
                    showPriorityOnly
                      ? 'bg-[#C2410C] border-[#C2410C] text-white'
                      : 'bg-studio-surface border-studio-border text-studio-ink hover:bg-studio-muted'
                  }`}
                >
                  <Flag className="w-3 h-3" aria-hidden="true" />
                  <span>Priority ({counts.priorityOpen})</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowWorksOnly((v) => !v)}
                  className={`h-7 px-2 rounded border text-[11px] font-semibold inline-flex items-center gap-1 transition-colors whitespace-nowrap shrink-0 ${
                    showWorksOnly
                      ? 'bg-[#D97706] border-[#D97706] text-white'
                      : 'bg-studio-surface border-studio-border text-studio-ink hover:bg-studio-muted'
                  }`}
                >
                  <Wrench className="w-3 h-3" aria-hidden="true" />
                  <span>Works</span>
                </button>
                <button
                  type="button"
                  onClick={() => setHideDoneOnMap((v) => !v)}
                  className={`h-7 px-2 rounded border text-[11px] font-semibold inline-flex items-center gap-1 transition-colors whitespace-nowrap shrink-0 ${
                    hideDoneOnMap
                      ? 'bg-[#15803D] border-emerald-600 dark:border-emerald-500 text-white'
                      : 'bg-studio-surface border-studio-border text-studio-ink hover:bg-studio-muted'
                  }`}
                >
                  <CheckCircle2 className="w-3 h-3" aria-hidden="true" />
                  <span>{hideDoneOnMap ? 'Done Hidden' : 'Hide Done'}</span>
                </button>
                </div>
              </div>

              <div
                className={`${
                  mobileFiltersOpen ? 'flex' : 'hidden'
                } lg:flex flex-wrap items-center gap-1.5 text-xs w-full lg:w-auto`}
              >
                <div
                  role="group"
                  aria-label="Google Maps view type"
                  className="inline-flex items-center p-0.5 rounded bg-studio-surface border border-studio-border"
                >
                  {(
                    [
                      { id: 'satellite', label: 'Satellite' },
                      { id: 'hybrid', label: 'Hybrid' },
                      { id: 'roadmap', label: 'Map' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setMapTypeId(opt.id)}
                      className={`h-6 px-2 rounded text-[11px] font-semibold transition-colors whitespace-nowrap shrink-0 ${
                        mapTypeId === opt.id
                          ? 'bg-studio-accent text-white'
                          : 'text-studio-ink-secondary hover:text-studio-ink'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>

                <button
                  type="button"
                  onClick={() => setShowAllSiteNumbers((v) => !v)}
                  className={`h-7 px-2 rounded border text-[11px] font-semibold inline-flex items-center gap-1 transition-colors whitespace-nowrap shrink-0 ${
                    showAllSiteNumbers
                      ? 'bg-studio-accent border-studio-accent text-white'
                      : 'bg-studio-surface border-studio-border text-studio-ink hover:bg-studio-muted'
                  }`}
                >
                  {showAllSiteNumbers ? (
                    <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                  ) : (
                    <EyeOff className="w-3.5 h-3.5" aria-hidden="true" />
                  )}
                  <span>Site #s</span>
                </button>

                <button
                  type="button"
                  onClick={() => setShowPlumbingLayer((v) => !v)}
                  className={`h-7 px-2 rounded border text-[11px] font-semibold inline-flex items-center gap-1 transition-colors whitespace-nowrap shrink-0 ${
                    showPlumbingLayer
                      ? 'bg-[#0369A1] border-[#0369A1] text-white'
                      : 'bg-studio-surface border-studio-border text-studio-ink hover:bg-studio-muted'
                  }`}
                  title="Toggle collated 100mm water mains, branch pipes, stop valves (SV), gate valves (GV/FC) & shutoff zones"
                >
                  <Droplets className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Plumbing</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    if (customLayers.length === 0 && !showCustomLayersBar) {
                      setShowCustomLayersBar(true);
                      setLayerUploadModalOpen(true);
                    } else {
                      setShowCustomLayersBar((v) => !v);
                    }
                  }}
                  className={`h-7 px-2 rounded border text-[11px] font-semibold inline-flex items-center gap-1 transition-colors whitespace-nowrap shrink-0 ${
                    showCustomLayersBar
                      ? 'bg-[#3730A3] border-[#3730A3] text-white'
                      : 'bg-studio-surface border-studio-border text-studio-ink hover:bg-studio-muted'
                  }`}
                  title="Upload & manage custom KML, KMZ, GeoJSON, GPX, PNG, and JPEG map layers"
                >
                  <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>
                    {customLayers.length > 0
                      ? `Files (${
                          showCustomLayersBar
                            ? customLayers.filter((l) => l.visible).length
                            : 0
                        }/${customLayers.length})`
                      : 'Upload Layer'}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => setShowGraphicOverlay((v) => !v)}
                  className={`h-7 px-2 rounded border text-[11px] font-semibold inline-flex items-center gap-1 transition-colors whitespace-nowrap shrink-0 ${
                    showGraphicOverlay
                      ? 'bg-[#0F766E] border-[#0F766E] text-white'
                      : 'bg-studio-surface border-studio-border text-studio-ink hover:bg-studio-muted'
                  }`}
                >
                  <Layers className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Overlay</span>
                </button>

                {showGraphicOverlay && (
                  <label className="inline-flex items-center gap-1 px-2 h-7 rounded bg-studio-surface border border-studio-border text-[11px] text-studio-ink-secondary">
                    <input
                      type="range"
                      aria-label="Overlay opacity"
                      min={15}
                      max={95}
                      value={Math.round(graphicOverlayOpacity * 100)}
                      onChange={(e) => setGraphicOverlayOpacity(Number(e.target.value) / 100)}
                      className="w-12 accent-[#0F766E]"
                    />
                  </label>
                )}

                <button
                  type="button"
                  onClick={() => setFitParkSeq((s) => s + 1)}
                  className="h-7 px-2 rounded border border-studio-border bg-studio-surface hover:bg-studio-muted text-studio-ink text-[11px] font-semibold inline-flex items-center gap-1 whitespace-nowrap shrink-0"
                  title="Fit entire Bridport Seaside Caravan Park"
                >
                  <Crosshair className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Fit</span>
                </button>
              </div>
            </div>

            {/* Live Guests (Short Stay) & Today Arrivals/Departures Operational Bar */}
            <div className="w-full max-w-full min-w-0 bg-studio-surface border-b border-studio-border px-3 sm:px-4 py-1.5 flex flex-wrap items-center justify-between gap-1.5 text-[11px] shrink-0 z-10">
              <div className="flex flex-wrap items-center gap-1.5 min-w-0 max-w-full">
                <button
                  type="button"
                  onClick={() => setShowLiveOccupancyLayer((v) => !v)}
                  className={`h-6 px-2 rounded border font-semibold inline-flex items-center gap-1 transition-colors whitespace-nowrap ${
                    showLiveOccupancyLayer
                      ? 'bg-studio-accent border-studio-accent text-white'
                      : 'bg-studio-muted/60 border-studio-border text-studio-ink-secondary hover:bg-studio-muted'
                  }`}
                  title="Highlight current short-stay occupied sites (Guests tab) and arrivals/departures (Today tab) on the map"
                >
                  <Users className="w-3 h-3" aria-hidden="true" />
                  <span>Live Stays: {showLiveOccupancyLayer ? 'ON' : 'OFF'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setShowLiveOccupancyLayer(true);
                    setOperationalFilter((cur) => (cur === 'occupied' ? 'all' : 'occupied'));
                  }}
                  className={`h-6 px-2 rounded border font-semibold inline-flex items-center gap-1 transition-colors whitespace-nowrap ${
                    operationalFilter === 'occupied'
                      ? 'bg-[#DC2626] border-red-600 dark:border-red-500 text-white'
                      : 'bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-800/70 text-red-700 dark:text-red-400 hover:bg-red-100 dark:hover:bg-red-950/60'
                  }`}
                >
                  <span>Occupied Short Stay</span>
                  <span className="font-mono tabular-nums font-bold">
                    {operationalOverlay.counts.shortStayOccupiedMapped}
                    {operationalOverlay.counts.shortStayOccupiedTotal >
                    operationalOverlay.counts.shortStayOccupiedMapped
                      ? `/${operationalOverlay.counts.shortStayOccupiedTotal}`
                      : ''}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setShowLiveOccupancyLayer(true);
                    setOperationalFilter((cur) => (cur === 'arriving' ? 'all' : 'arriving'));
                  }}
                  className={`h-6 px-2 rounded border font-semibold inline-flex items-center gap-1 transition-colors whitespace-nowrap ${
                    operationalFilter === 'arriving'
                      ? 'bg-[#EA580C] border-[#EA580C] text-white'
                      : 'bg-orange-50 dark:bg-orange-950/40 border-orange-200 dark:border-orange-800/70 text-orange-700 dark:text-orange-400 hover:bg-orange-100 dark:hover:bg-orange-950/60'
                  }`}
                >
                  <ArrowDownLeft className="w-3 h-3" aria-hidden="true" />
                  <span>Arriving</span>
                  <span className="font-mono tabular-nums font-bold">
                    {operationalOverlay.counts.arrivingTotal}
                  </span>
                  {operationalOverlay.counts.arrivingCheckedIn > 0 && (
                    <span className="opacity-85 font-mono">
                      ({operationalOverlay.counts.arrivingCheckedIn} in)
                    </span>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setShowLiveOccupancyLayer(true);
                    setOperationalFilter((cur) => (cur === 'departing' ? 'all' : 'departing'));
                  }}
                  className={`h-6 px-2 rounded border font-semibold inline-flex items-center gap-1 transition-colors whitespace-nowrap ${
                    operationalFilter === 'departing'
                      ? 'bg-[#64748B] border-[#64748B] text-white'
                      : 'bg-studio-muted border-studio-border-strong text-studio-ink-secondary hover:bg-studio-muted'
                  }`}
                >
                  <ArrowUpRight className="w-3 h-3" aria-hidden="true" />
                  <span>Departing</span>
                  <span className="font-mono tabular-nums font-bold">
                    {operationalOverlay.counts.departingTotal}
                  </span>
                  {operationalOverlay.counts.departingCheckedOut > 0 && (
                    <span className="opacity-85 font-mono">
                      ({operationalOverlay.counts.departingCheckedOut} out)
                    </span>
                  )}
                </button>

                {operationalOverlay.counts.turnoverSites > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setShowLiveOccupancyLayer(true);
                      setOperationalFilter((cur) => (cur === 'turnover' ? 'all' : 'turnover'));
                    }}
                    className={`h-6 px-2 rounded border font-semibold inline-flex items-center gap-1 transition-colors whitespace-nowrap ${
                      operationalFilter === 'turnover'
                        ? 'bg-[#7E22CE] border-[#7E22CE] text-white'
                        : 'bg-purple-50 dark:bg-purple-950/40 border-purple-200 dark:border-purple-800/70 text-purple-700 dark:text-purple-400 hover:bg-purple-100 dark:hover:bg-purple-950/60'
                    }`}
                  >
                    <ArrowLeftRight className="w-3 h-3" aria-hidden="true" />
                    <span>Turnover {operationalOverlay.counts.turnoverSites}</span>
                  </button>
                )}

                {operationalFilter !== 'all' && (
                  <button
                    type="button"
                    onClick={() => setOperationalFilter('all')}
                    className="h-6 px-1.5 text-studio-ink-muted hover:text-studio-ink font-semibold"
                  >
                    Clear filter
                  </button>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2 text-studio-ink-muted min-w-0 max-w-full">
                {unmappedTotalCount > 0 && (
                  <button
                    type="button"
                    onClick={() => setShowUnmappedModal((v) => !v)}
                    className="h-6 px-2 rounded border border-amber-200 dark:border-amber-800/70 bg-amber-50 dark:bg-amber-950/40 hover:bg-amber-100 dark:hover:bg-amber-950/60 text-amber-800 dark:text-amber-300 font-semibold whitespace-nowrap"
                  >
                    {unmappedTotalCount} unmapped site{unmappedTotalCount === 1 ? '' : 's'}
                  </button>
                )}
                {operationalOverlay.counts.shortStayOccupiedTotal === 0 &&
                operationalOverlay.counts.arrivingTotal === 0 &&
                operationalOverlay.counts.departingTotal === 0 ? (
                  <span className="text-[10px] font-medium text-amber-700 dark:text-amber-300 whitespace-nowrap">
                    No Stay List loaded — click Sync Reports or upload in Reports
                  </span>
                ) : (
                  (operationalContext?.stayingListReportDate || operationalContext?.briefingDate) && (
                    <span
                      className={`hidden sm:inline font-mono text-[10px] whitespace-nowrap ${
                        operationalContext.stayingListUsingFallback
                          ? 'text-amber-700 dark:text-amber-300 font-semibold'
                          : ''
                      }`}
                      title={
                        operationalContext.stayingListUsingFallback
                          ? 'Showing Bookings_Staying_List.pdf fallback until Staying_List.pdf is synced — click Sync Reports to pull Staying List with Group Bookings'
                          : operationalContext?.dataSourceLabel || undefined
                      }
                    >
                      Stay List {operationalContext.stayingListReportDate || operationalContext.briefingDate}
                      {operationalContext.stayingListUsingFallback
                        ? ' (Sync Staying List)'
                        : operationalContext.dataSourceLabel?.startsWith('Cloud Backup')
                        ? ' (Cloud)'
                        : ''}
                    </span>
                  )
                )}
                {lastUpdatedAt && (
                  <span className="hidden md:inline font-mono text-[10px]">
                    Synced {formatShortDateTime(lastUpdatedAt)}
                  </span>
                )}
                <button
                  type="button"
                  disabled={isUpdatingOperational}
                  onClick={() => void handleManualSyncOperational()}
                  className="h-6 px-2 rounded border border-studio-border-strong bg-studio-muted/60 hover:bg-studio-muted disabled:opacity-50 text-studio-accent-ink font-semibold inline-flex items-center gap-1 whitespace-nowrap"
                  title="Sync latest emailed/uploaded daily reports and refresh live site occupancy"
                >
                  <RefreshCw
                    className={`w-3 h-3 ${isUpdatingOperational ? 'animate-spin' : ''}`}
                    aria-hidden="true"
                  />
                  <span>{isUpdatingOperational ? 'Syncing…' : 'Sync Reports'}</span>
                </button>
              </div>
            </div>

            {/* User-Uploaded Custom Map Layers Sub-Bar (KML, KMZ, GeoJSON, GPX, PNG, JPEG...) */}
            {showCustomLayersBar && (
              <ParkMapLayersSubBar
                layers={customLayers}
                canEdit={Boolean(firebaseUser)}
                layersOnlyActive={categoryFilter === 'None'}
                managerOpen={customLayersManagerOpen}
                aligningLayerId={aligningLayerId}
                editingVectorLayerId={vectorFeatureDraft?.layerId ?? null}
                onOpenUpload={() => setLayerUploadModalOpen(true)}
                onCreateBlankKmlLayer={() => void handleCreateBlankKmlLayer()}
                onToggleLayersOnly={handleToggleLayersOnlyMode}
                onToggleManager={() => setCustomLayersManagerOpen((v) => !v)}
                onToggleLayerVisibility={(layer) =>
                  void handleUpdateCustomLayer(layer.id, { visible: !layer.visible })
                }
                onZoomToLayer={handleZoomToCustomLayer}
                onStartAlignLayer={handleStartAlignCustomLayer}
                onEditVectorLayer={(layer) => {
                  setCustomLayersManagerOpen(true);
                  setFocusedLayerManagerId(layer.id);
                }}
              />
            )}

            {/* Collated & Editable Plumbing Mains Layer Control Sub-Bar */}
            {showPlumbingLayer && (
              <div className="w-full max-w-full min-w-0 bg-sky-50 dark:bg-sky-950/40 border-b border-sky-200 dark:border-sky-800/70 px-3 sm:px-4 py-1.5 flex flex-wrap items-center justify-between gap-1.5 text-[11px] shrink-0 z-10">
                <div className="flex flex-wrap items-center gap-1.5 min-w-0 max-w-full">
                  <span className="inline-flex items-center gap-1 font-bold text-sky-700 dark:text-sky-400 pr-1 whitespace-nowrap">
                    <Droplets className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Plumbing Mains ({plumbingStats.totalMainMeters}m)</span>
                  </span>

                  <button
                    type="button"
                    onClick={() => setPlumbingShowMain((v) => !v)}
                    className={`h-6 px-2 rounded border font-semibold inline-flex items-center gap-1.5 whitespace-nowrap transition-colors ${
                      plumbingShowMain
                        ? 'bg-orange-50 dark:bg-orange-950/40 border-[#F97316] text-orange-800 dark:text-orange-300'
                        : 'bg-studio-surface border-studio-border-strong text-studio-ink-muted'
                    }`}
                  >
                    <span className="w-3 h-1 rounded-full bg-[#F97316] inline-block" />
                    <span>100mm Main</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setPlumbingShowValves((v) => !v)}
                    className={`h-6 px-2 rounded border font-semibold inline-flex items-center gap-1 whitespace-nowrap transition-colors ${
                      plumbingShowValves
                        ? 'bg-[#0369A1] border-[#0369A1] text-white'
                        : 'bg-studio-surface border-studio-border-strong text-studio-ink-muted'
                    }`}
                  >
                    <span>
                      SV ({plumbingStats.svCount}) &amp; GV/FC ({plumbingStats.subValveCount})
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setPlumbingShowBranches((v) => !v)}
                    className={`h-6 px-2 rounded border font-semibold inline-flex items-center gap-1 whitespace-nowrap transition-colors ${
                      plumbingShowBranches
                        ? 'bg-cyan-50 dark:bg-cyan-950/40 border-[#0891B2] text-cyan-800 dark:text-cyan-300'
                        : 'bg-studio-surface border-studio-border-strong text-studio-ink-muted'
                    }`}
                  >
                    <span>Branches</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setPlumbingShowZones((v) => !v)}
                    className={`h-6 px-2 rounded border font-semibold inline-flex items-center gap-1 whitespace-nowrap transition-colors ${
                      plumbingShowZones
                        ? 'bg-indigo-50 dark:bg-indigo-950/40 border-[#4F46E5] text-indigo-800 dark:text-indigo-300'
                        : 'bg-studio-surface border-studio-border-strong text-studio-ink-muted'
                    }`}
                  >
                    <span>Shutoff Zones ({plumbingStats.zoneCount})</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setPlumbingShowFire((v) => !v)}
                    className={`h-6 px-2 rounded border font-semibold inline-flex items-center gap-1 whitespace-nowrap transition-colors ${
                      plumbingShowFire
                        ? 'bg-red-50 dark:bg-red-950/40 border-red-600 dark:border-red-500 text-red-700 dark:text-red-400'
                        : 'bg-studio-surface border-studio-border-strong text-studio-ink-muted'
                    }`}
                  >
                    <Flame className="w-3 h-3" aria-hidden="true" />
                    <span>FH/FHR ({plumbingStats.fireCount})</span>
                  </button>

                  <span className="h-4 w-px bg-sky-200 dark:bg-sky-900/60 mx-0.5 hidden sm:inline-block" />

                  <button
                    type="button"
                    onClick={handleStartAddPlumbingValve}
                    className={`h-6 px-2 rounded border font-semibold inline-flex items-center gap-1 whitespace-nowrap transition-colors ${
                      placementMode === 'plumbing-place-valve'
                        ? 'bg-[#0284C7] border-[#0284C7] text-white'
                        : 'bg-studio-surface border-[#0284C7] text-sky-700 dark:text-sky-400 hover:bg-sky-100 dark:hover:bg-sky-950/60'
                    }`}
                    title="Click on the map to add a new valve, tap, or fire hydrant"
                  >
                    <MapPinPlus className="w-3 h-3" aria-hidden="true" />
                    <span>+ Add Valve</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleStartDrawPlumbingPipe}
                    className={`h-6 px-2 rounded border font-semibold inline-flex items-center gap-1 whitespace-nowrap transition-colors ${
                      placementMode === 'plumbing-draw-pipe' && plumbingEditorDraft?.mode === 'create'
                        ? 'bg-[#0284C7] border-[#0284C7] text-white'
                        : 'bg-studio-surface border-[#0284C7] text-sky-700 dark:text-sky-400 hover:bg-sky-100 dark:hover:bg-sky-950/60'
                    }`}
                    title="Click along the map to draw a new water main or reticulation branch"
                  >
                    <Route className="w-3 h-3" aria-hidden="true" />
                    <span>+ Draw Pipe</span>
                  </button>

                  {plumbingNetwork.deletedBuiltIns.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setShowRemovedPlumbingPanel((v) => !v)}
                      className="h-6 px-2 rounded border border-[#F59E0B] bg-amber-50 dark:bg-amber-950/40 hover:bg-amber-100 dark:hover:bg-amber-950/60 text-amber-800 dark:text-amber-300 font-semibold inline-flex items-center gap-1 whitespace-nowrap"
                      title="View or restore removed built-in plumbing assets"
                    >
                      <RotateCcw className="w-3 h-3" aria-hidden="true" />
                      <span>Removed ({plumbingNetwork.deletedBuiltIns.length})</span>
                    </button>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-1.5 min-w-0 max-w-full">
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      handlePlumbingSiteLookup(plumbingSiteLookup);
                    }}
                    className="inline-flex items-center gap-1"
                  >
                    <input
                      type="text"
                      value={plumbingSiteLookup}
                      onChange={(e) => setPlumbingSiteLookup(e.target.value)}
                      placeholder="Find shutoff for site #…"
                      aria-label="Find water shutoff valve by site number"
                      className="h-6 w-36 px-2 rounded border border-sky-300 dark:border-sky-700 bg-studio-surface text-[11px] text-studio-ink placeholder:text-[#64748B] focus:outline-none focus:border-[#0369A1]"
                    />
                    <button
                      type="submit"
                      className="h-6 px-2 rounded bg-[#0369A1] hover:bg-[#075985] text-white font-semibold whitespace-nowrap"
                    >
                      Find Valve
                    </button>
                  </form>

                  <button
                    type="button"
                    onClick={() => setShowPlumbingPdfModal(true)}
                    className="h-6 px-2 rounded border border-sky-300 dark:border-sky-700 bg-studio-surface hover:bg-sky-100 dark:hover:bg-sky-950/60 text-sky-700 dark:text-sky-400 font-semibold inline-flex items-center gap-1 whitespace-nowrap"
                    title="View original 12-sheet scanned park plumbing maps"
                  >
                    <FileText className="w-3 h-3" aria-hidden="true" />
                    <span>Scan PDF</span>
                  </button>
                </div>
              </div>
            )}

            {/* Unmapped Sites Expandable Strip */}
            {showUnmappedModal && unmappedTotalCount > 0 && (
              <div className="bg-amber-50 dark:bg-amber-950/40 border-b border-amber-200 dark:border-amber-800/70 px-4 py-2 text-xs text-amber-800 dark:text-amber-300 space-y-1.5 shrink-0 z-10">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold">
                    Sites from Guests / Today reports not yet matched to a GPS pin ({unmappedTotalCount})
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowUnmappedModal(false)}
                    className="font-semibold hover:underline"
                  >
                    Close
                  </button>
                </div>
                <div className="flex flex-wrap gap-1.5 text-[11px]">
                  {operationalOverlay.unmappedArrivals.map((a) => {
                    const dates = resolveArrivalStayDates(
                      a,
                      operationalOverlay.unmappedShortStay,
                      operationalContext?.briefingDate || todayIso
                    );
                    const dateLabel = formatArrivalDepartureLabel(dates);
                    return (
                      <span
                        key={`ua-${a.id}`}
                        className="px-2 py-0.5 rounded bg-orange-50 dark:bg-orange-950/40 border border-orange-200 dark:border-orange-800/70 text-orange-700 dark:text-orange-400 font-medium"
                      >
                        Arriving: {a.site || 'Unassigned'} ({a.guestName}
                        {dateLabel ? ` · ${dateLabel}` : ''})
                      </span>
                    );
                  })}
                  {operationalOverlay.unmappedDepartures.map((d) => {
                    const dates = resolveDepartureStayDates(
                      d,
                      operationalOverlay.unmappedShortStay,
                      operationalContext?.briefingDate || todayIso
                    );
                    const dateLabel = formatArrivalDepartureLabel(dates);
                    return (
                      <span
                        key={`ud-${d.id}`}
                        className="px-2 py-0.5 rounded bg-studio-muted border border-studio-border-strong text-studio-ink-secondary font-medium"
                      >
                        Departing: {d.site || 'Unassigned'} ({d.guestName}
                        {dateLabel ? ` · ${dateLabel}` : ''})
                      </span>
                    );
                  })}
                  {operationalOverlay.unmappedShortStay.map((g) => {
                    const dateLabel = formatArrivalDepartureLabel(
                      extractStayArrivalDeparture(g.stayDates)
                    );
                    return (
                      <span
                        key={`ug-${g.id}`}
                        className="px-2 py-0.5 rounded bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800/70 text-red-700 dark:text-red-400 font-medium"
                      >
                        Occupied: {g.site || 'Unassigned'} ({g.name}
                        {dateLabel ? ` · ${dateLabel}` : ''})
                      </span>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Placement / Area / Line / Plumbing / KML Drawing Mode Banner */}
            {placementMode !== 'none' && (
              <div className="bg-amber-50 dark:bg-amber-950/40 border-b border-amber-200 dark:border-amber-800/70 px-4 py-2 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-800 dark:text-amber-300 shrink-0 z-10">
                <div className="flex items-center gap-2 font-semibold">
                  {placementMode === 'draw-area' || placementMode === 'kml-draw-polygon' ? (
                    <Pentagon className="w-4 h-4 shrink-0 text-teal-700 dark:text-teal-400" aria-hidden="true" />
                  ) : placementMode === 'draw-line' ||
                    placementMode === 'plumbing-draw-pipe' ||
                    placementMode === 'kml-draw-line' ? (
                    <Route className="w-4 h-4 shrink-0 text-sky-600 dark:text-sky-400" aria-hidden="true" />
                  ) : placementMode === 'plumbing-place-valve' ||
                    placementMode === 'plumbing-reposition-valve' ? (
                    <Droplets className="w-4 h-4 shrink-0 text-sky-700 dark:text-sky-400" aria-hidden="true" />
                  ) : (
                    <MapPinPlus className="w-4 h-4 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden="true" />
                  )}
                  <span>
                    {placementMode === 'draw-area'
                      ? `Area Drawing Active — ${draftPolygonPoints.length} corner${
                          draftPolygonPoints.length === 1 ? '' : 's'
                        } placed${
                          draftAreaSqM > 0 ? ` (~${draftAreaSqM.toLocaleString()} m²)` : ''
                        }. Click map to add corners (minimum 3), then click Finish Area or corner #1.`
                      : placementMode === 'draw-line'
                      ? `Line Drawing Active — ${draftLinePoints.length} point${
                          draftLinePoints.length === 1 ? '' : 's'
                        } placed${
                          draftLineLengthMeters > 0
                            ? ` (~${draftLineLengthMeters.toLocaleString()} m)`
                            : ''
                        }. Click along the path (minimum 2 points), then click Finish Line.`
                      : placementMode === 'plumbing-place-valve'
                      ? 'Add Plumbing Valve Active — click anywhere on the satellite map to drop your new valve, tap, or fire asset.'
                      : placementMode === 'plumbing-reposition-valve'
                      ? `Move Plumbing Valve Active — drag ${
                          repositioningValve?.code || plumbingEditorDraft?.code || 'this valve'
                        } directly on the map OR click its new location.`
                      : placementMode === 'plumbing-draw-pipe'
                      ? `Plumbing Pipe Route Active — ${
                          plumbingEditorDraft?.points.length ?? 0
                        } point${
                          (plumbingEditorDraft?.points.length ?? 0) === 1 ? '' : 's'
                        } (~${computePlumbingPathMeters(
                          plumbingEditorDraft?.points ?? []
                        )} m). Click map to add vertices or drag white handles, then save in the right panel.`
                      : placementMode === 'kml-add-point' ||
                        placementMode === 'kml-reposition-point'
                      ? `KML Point Placement (${
                          vectorFeatureDraft?.layerName || 'Layer'
                        }) — click anywhere on the map to set the pin location.`
                      : placementMode === 'kml-draw-line'
                      ? `KML Line Editing (${vectorFeatureDraft?.layerName || 'Layer'}) — ${
                          vectorFeatureDraft?.points.length ?? 0
                        } point${
                          (vectorFeatureDraft?.points.length ?? 0) === 1 ? '' : 's'
                        }${
                          (vectorFeatureDraft?.points.length ?? 0) >= 2
                            ? ` (~${Math.round(
                                computePolylineLengthMeters(vectorFeatureDraft?.points ?? [])
                              ).toLocaleString()} m)`
                            : ''
                        }. Click map to add points, drag handles to reshape, then save in the right panel.`
                      : placementMode === 'kml-draw-polygon'
                      ? `KML Polygon Editing (${vectorFeatureDraft?.layerName || 'Layer'}) — ${
                          vectorFeatureDraft?.points.length ?? 0
                        } corner${
                          (vectorFeatureDraft?.points.length ?? 0) === 1 ? '' : 's'
                        }${
                          (vectorFeatureDraft?.points.length ?? 0) >= 3
                            ? ` (~${Math.round(
                                computePolygonAreaSqM(vectorFeatureDraft?.points ?? [])
                              ).toLocaleString()} m²)`
                            : ''
                        }. Click map to add corners, drag handles to reshape, then save in the right panel.`
                      : placementMode === 'create-point'
                      ? 'Point Placement Active — click anywhere on the satellite map to drop your new planning or works feature.'
                      : 'Reposition Mode Active — click the new location on the map to move this feature.'}
                  </span>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {placementMode === 'draw-area' && (
                    <>
                      <button
                        type="button"
                        disabled={draftPolygonPoints.length === 0}
                        onClick={() => setDraftPolygonPoints((prev) => prev.slice(0, -1))}
                        className="h-6 px-2 rounded border border-[#F59E0B] bg-studio-surface disabled:opacity-40 text-amber-800 dark:text-amber-300 text-[11px] font-semibold inline-flex items-center gap-1 hover:bg-amber-100 dark:hover:bg-amber-950/60"
                      >
                        <Undo2 className="w-3 h-3" aria-hidden="true" />
                        <span>Undo</span>
                      </button>
                      <button
                        type="button"
                        disabled={draftPolygonPoints.length === 0}
                        onClick={() => setDraftPolygonPoints([])}
                        className="h-6 px-2 rounded border border-[#F59E0B] bg-studio-surface disabled:opacity-40 text-amber-800 dark:text-amber-300 text-[11px] font-semibold hover:bg-amber-100 dark:hover:bg-amber-950/60"
                      >
                        Clear
                      </button>
                      <button
                        type="button"
                        disabled={draftPolygonPoints.length < 3}
                        onClick={finishAreaDrawing}
                        className="h-6 px-2.5 rounded bg-[#0F766E] hover:bg-[#0D625B] disabled:opacity-40 text-white text-[11px] font-semibold whitespace-nowrap"
                      >
                        Finish Area ({draftPolygonPoints.length})
                      </button>
                    </>
                  )}
                  {placementMode === 'draw-line' && (
                    <>
                      <button
                        type="button"
                        disabled={draftLinePoints.length === 0}
                        onClick={() => setDraftLinePoints((prev) => prev.slice(0, -1))}
                        className="h-6 px-2 rounded border border-[#F59E0B] bg-studio-surface disabled:opacity-40 text-amber-800 dark:text-amber-300 text-[11px] font-semibold inline-flex items-center gap-1 hover:bg-amber-100 dark:hover:bg-amber-950/60"
                      >
                        <Undo2 className="w-3 h-3" aria-hidden="true" />
                        <span>Undo</span>
                      </button>
                      <button
                        type="button"
                        disabled={draftLinePoints.length === 0}
                        onClick={() => setDraftLinePoints([])}
                        className="h-6 px-2 rounded border border-[#F59E0B] bg-studio-surface disabled:opacity-40 text-amber-800 dark:text-amber-300 text-[11px] font-semibold hover:bg-amber-100 dark:hover:bg-amber-950/60"
                      >
                        Clear
                      </button>
                      <button
                        type="button"
                        disabled={draftLinePoints.length < 2}
                        onClick={finishLineDrawing}
                        className="h-6 px-2.5 rounded bg-[#0284C7] hover:bg-[#0369A1] disabled:opacity-40 text-white text-[11px] font-semibold whitespace-nowrap"
                      >
                        Finish Line ({draftLinePoints.length})
                      </button>
                    </>
                  )}
                  {placementMode === 'plumbing-draw-pipe' && (
                    <>
                      <button
                        type="button"
                        disabled={(plumbingEditorDraft?.points.length ?? 0) === 0}
                        onClick={() =>
                          setPlumbingEditorDraft((prev) =>
                            prev ? { ...prev, points: prev.points.slice(0, -1) } : prev
                          )
                        }
                        className="h-6 px-2 rounded border border-[#F59E0B] bg-studio-surface disabled:opacity-40 text-amber-800 dark:text-amber-300 text-[11px] font-semibold inline-flex items-center gap-1 hover:bg-amber-100 dark:hover:bg-amber-950/60"
                      >
                        <Undo2 className="w-3 h-3" aria-hidden="true" />
                        <span>Undo</span>
                      </button>
                      <button
                        type="button"
                        disabled={(plumbingEditorDraft?.points.length ?? 0) === 0}
                        onClick={() =>
                          setPlumbingEditorDraft((prev) =>
                            prev ? { ...prev, points: [] } : prev
                          )
                        }
                        className="h-6 px-2 rounded border border-[#F59E0B] bg-studio-surface disabled:opacity-40 text-amber-800 dark:text-amber-300 text-[11px] font-semibold hover:bg-amber-100 dark:hover:bg-amber-950/60"
                      >
                        Clear
                      </button>
                    </>
                  )}
                  {(placementMode === 'kml-draw-line' ||
                    placementMode === 'kml-draw-polygon') && (
                    <>
                      <button
                        type="button"
                        disabled={(vectorFeatureDraft?.points.length ?? 0) === 0}
                        onClick={() =>
                          setVectorFeatureDraft((prev) =>
                            prev ? { ...prev, points: prev.points.slice(0, -1) } : prev
                          )
                        }
                        className="h-6 px-2 rounded border border-[#F59E0B] bg-studio-surface disabled:opacity-40 text-amber-800 dark:text-amber-300 text-[11px] font-semibold inline-flex items-center gap-1 hover:bg-amber-100 dark:hover:bg-amber-950/60"
                      >
                        <Undo2 className="w-3 h-3" aria-hidden="true" />
                        <span>Undo</span>
                      </button>
                      <button
                        type="button"
                        disabled={(vectorFeatureDraft?.points.length ?? 0) === 0}
                        onClick={() =>
                          setVectorFeatureDraft((prev) =>
                            prev ? { ...prev, points: [] } : prev
                          )
                        }
                        className="h-6 px-2 rounded border border-[#F59E0B] bg-studio-surface disabled:opacity-40 text-amber-800 dark:text-amber-300 text-[11px] font-semibold hover:bg-amber-100 dark:hover:bg-amber-950/60"
                      >
                        Clear
                      </button>
                    </>
                  )}
                  {placementMode === 'create-point' && (
                    <button
                      type="button"
                      onClick={() =>
                        openCreatePointFormAt(
                          BRIDPORT_PARK_CENTER.lat,
                          BRIDPORT_PARK_CENTER.lng
                        )
                      }
                      className="h-6 px-2 rounded border border-[#F59E0B] bg-studio-surface text-amber-800 dark:text-amber-300 text-[11px] font-semibold hover:bg-amber-100 dark:hover:bg-amber-950/60 whitespace-nowrap"
                    >
                      Enter GPS Manually
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      const prevMode = placementMode;
                      setPlacementMode('none');
                      setRepositioningValve(null);
                      if (prevMode === 'plumbing-draw-pipe') {
                        setPlumbingEditorDraft(null);
                      }
                      if (
                        (prevMode === 'kml-add-point' ||
                          prevMode === 'kml-draw-line' ||
                          prevMode === 'kml-draw-polygon') &&
                        vectorFeatureDraft?.mode === 'create' &&
                        vectorFeatureDraft.points.length === 0
                      ) {
                        setVectorFeatureDraft(null);
                      }
                      if (!showFeatureForm) {
                        setDraftPolygonPoints([]);
                        setDraftLinePoints([]);
                      }
                    }}
                    className="h-6 px-2 rounded bg-[#92400E] text-white text-[11px] font-semibold hover:bg-[#78350F] whitespace-nowrap"
                  >
                    {placementMode === 'kml-draw-line' || placementMode === 'kml-draw-polygon'
                      ? 'Stop Clicking'
                      : 'Cancel'}
                  </button>
                </div>
              </div>
            )}

            {/* Google Map Viewport */}
            <div
              className={`relative w-full h-[62dvh] min-h-[380px] max-h-[620px] lg:h-auto lg:max-h-none lg:flex-1 lg:min-h-[460px] bg-slate-900 ${
                placementMode !== 'none' ? 'cursor-crosshair' : ''
              }`}
            >
              {mapsApiKey ? (
                <APIProvider
                  apiKey={mapsApiKey}
                  libraries={['marker', 'geometry']}
                  language="en"
                  region="AU"
                >
                  <MapsStatusOverlay />
                  <GoogleMap
                    style={{ width: '100%', height: '100%' }}
                    defaultCenter={BRIDPORT_PARK_CENTER}
                    defaultZoom={17}
                    mapId="DEMO_MAP_ID"
                    mapTypeId={mapTypeId}
                    gestureHandling={isCompactViewport ? 'cooperative' : 'greedy'}
                    disableDefaultUI={false}
                    mapTypeControl={false}
                    streetViewControl={true}
                    fullscreenControl={true}
                    scaleControl={true}
                    tilt={0}
                    internalUsageAttributionIds={GMP_ATTRIBUTION_IDS}
                    onCameraChanged={(ev) => {
                      if (typeof ev.detail.zoom === 'number') {
                        setMapZoom(ev.detail.zoom);
                      }
                    }}
                    onClick={(ev) => {
                      const ll = ev.detail.latLng;
                      if (ll && placementMode !== 'none') {
                        handleMapClick(ll.lat, ll.lng);
                      }
                    }}
                  >
                    <ParkMapCameraController
                      focusTarget={focusTarget}
                      fitParkSeq={fitParkSeq}
                      allFeatures={unifiedFeatures}
                    />
                    <MapLocationController
                      userLocation={userLocation}
                      followUser={followUser}
                      centerSeq={locationCenterSeq}
                      onUserDragMap={() => setFollowUser(false)}
                    />
                    <UserLocationMarker location={userLocation} />
                    <ParkGraphicMapOverlay
                      visible={showGraphicOverlay}
                      opacity={graphicOverlayOpacity}
                    />
                    <CustomLayerBoundsController targetBounds={layerBoundsTarget} />
                    <ParkCustomLayersOverlay
                      layers={showCustomLayersBar ? customLayers : EMPTY_CUSTOM_LAYERS}
                      aligningLayerId={aligningLayerId}
                      draftImagePlacement={draftImagePlacement}
                      selectedFeature={selectedCustomLayerFeature}
                      isPlacementActive={placementMode !== 'none'}
                      vectorDraft={vectorFeatureDraft}
                      onVectorDraftPointsChange={(nextPoints) =>
                        setVectorFeatureDraft((prev) =>
                          prev ? { ...prev, points: nextPoints } : prev
                        )
                      }
                      onLiveImagePlacementChange={setDraftImagePlacement}
                      onCommitImagePlacementChange={(layerId, next) =>
                        void handleCommitCustomImagePlacement(layerId, next)
                      }
                      onSelectVectorFeature={(sel) => {
                        setSelectedPlumbingItem(null);
                        setSelectedCustomLayerFeature(sel);
                      }}
                      onMapPlacementClick={handleMapClick}
                    />
                    <ParkPlumbingMapOverlay
                      visible={showPlumbingLayer}
                      pipes={plumbingNetwork.pipes}
                      valves={plumbingNetwork.valves}
                      zones={plumbingNetwork.zones}
                      showMain100mm={plumbingShowMain}
                      showBranches={plumbingShowBranches}
                      showValves={plumbingShowValves}
                      showFire={plumbingShowFire}
                      showZones={plumbingShowZones}
                      canEdit={Boolean(firebaseUser)}
                      selectedItem={selectedPlumbingItem}
                      highlightedZoneId={highlightedPlumbingZoneId}
                      isPlacementActive={placementMode !== 'none'}
                      editingPipeId={
                        plumbingEditorDraft?.itemKind === 'pipe'
                          ? plumbingEditorDraft.editingItemId
                          : null
                      }
                      editingValveId={
                        plumbingEditorDraft?.itemKind === 'valve'
                          ? plumbingEditorDraft.editingItemId
                          : null
                      }
                      repositioningValveId={repositioningValve?.id ?? null}
                      optimisticValveCoords={optimisticValveCoords}
                      draftPipePoints={
                        plumbingEditorDraft?.itemKind === 'pipe'
                          ? plumbingEditorDraft.points
                          : []
                      }
                      draftPipeColor={plumbingEditorDraft?.color ?? '#0284C7'}
                      isDrawingOrEditingPipe={
                        plumbingEditorDraft?.itemKind === 'pipe'
                      }
                      onDraftPipeVerticesChange={(nextPts) => {
                        setPlumbingEditorDraft((prev) => {
                          if (!prev || prev.itemKind !== 'pipe') return prev;
                          const mid =
                            nextPts[Math.floor(nextPts.length / 2)] ?? {
                              lat: prev.lat,
                              lng: prev.lng,
                            };
                          return {
                            ...prev,
                            points: nextPts,
                            lat: mid.lat,
                            lng: mid.lng,
                          };
                        });
                      }}
                      draftValveCoords={
                        plumbingEditorDraft?.itemKind === 'valve'
                          ? {
                              lat: plumbingEditorDraft.lat,
                              lng: plumbingEditorDraft.lng,
                            }
                          : null
                      }
                      draftValveCode={plumbingEditorDraft?.code}
                      draftValveType={
                        plumbingEditorDraft?.itemKind === 'valve'
                          ? (plumbingEditorDraft.subType as PlumbingValveType)
                          : undefined
                      }
                      onDraftValveMoved={(lat, lng) => {
                        const nextLat = Number(lat.toFixed(6));
                        const nextLng = Number(lng.toFixed(6));
                        setPlumbingEditorDraft((prev) =>
                          prev && prev.itemKind === 'valve'
                            ? {
                                ...prev,
                                lat: nextLat,
                                lng: nextLng,
                                precinct: findNearestPrecinct(nextLat, nextLng),
                              }
                            : prev
                        );
                      }}
                      onValveDragged={(valve, lat, lng) => {
                        void handleMovePlumbingValveTo(valve, lat, lng);
                      }}
                      onSelectItem={handleSelectPlumbingItem}
                      onMapPlacementClick={handleMapClick}
                    />

                    {/* Custom Area (Polygon) Overlays */}
                    {filteredAreasOnMap.map((areaFeature) => {
                      // Hide the static polygon while actively editing this exact area's vertices
                      if (showFeatureForm && editingTarget?.id === areaFeature.id) {
                        return null;
                      }
                      const outsideDate = !isFeatureVisibleOnDate(
                        areaFeature.startDate,
                        areaFeature.endDate,
                        mapViewDate
                      );
                      return (
                        <ParkAreaPolygonOverlay
                          key={`poly-${areaFeature.id}`}
                          feature={areaFeature}
                          isSelected={selectedFeature?.id === areaFeature.id}
                          isDimmedOutsideDate={outsideDate}
                          isPlacementActive={placementMode !== 'none'}
                          onSelect={handleSelectFeature}
                          onMapPlacementClick={handleMapClick}
                        />
                      );
                    })}

                    {/* Custom Line (Path) Overlays */}
                    {filteredLinesOnMap.map((lineFeature) => {
                      if (showFeatureForm && editingTarget?.id === lineFeature.id) {
                        return null;
                      }
                      const outsideDate = !isFeatureVisibleOnDate(
                        lineFeature.startDate,
                        lineFeature.endDate,
                        mapViewDate
                      );
                      return (
                        <ParkLinePolylineOverlay
                          key={`line-${lineFeature.id}`}
                          feature={lineFeature}
                          isSelected={selectedFeature?.id === lineFeature.id}
                          isDimmedOutsideDate={outsideDate}
                          isPlacementActive={placementMode !== 'none'}
                          onSelect={handleSelectFeature}
                          onMapPlacementClick={handleMapClick}
                        />
                      );
                    })}

                    {/* Live Draft / Editable Area Polygon Drawing Overlay */}
                    <DraftAreaDrawingOverlay
                      points={draftPolygonPoints}
                      isDrawingMode={placementMode === 'draw-area'}
                      isEditable={showFeatureForm && featureGeometryDraft === 'area'}
                      onVerticesChange={handleDraftVerticesEdited}
                      onFinishArea={finishAreaDrawing}
                    />

                    {/* Live Draft / Editable Line Path Drawing Overlay */}
                    <DraftLineDrawingOverlay
                      points={draftLinePoints}
                      isDrawingMode={placementMode === 'draw-line'}
                      isEditable={showFeatureForm && featureGeometryDraft === 'line'}
                      onVerticesChange={handleDraftLineVerticesEdited}
                    />

                    {/* Built-In Park Features (with override status, priority, done & LIVE Guests/Today stay badges) */}
                    {filteredParkOnMap.map((feature) => {
                      const isSelected = selectedFeature?.id === feature.id;
                      const isEntrance = feature.categoryOrType === 'Entrance';
                      const isKeyFacility =
                        feature.categoryOrType === 'Facility' || feature.categoryOrType === 'Cabin';
                      const isDone = feature.status === 'Completed';
                      const isPriority = !isDone && isHighPriority(feature.priority);
                      const featureNotes = notesByFeatureId.get(feature.id) ?? [];
                      const openCount = openNotesCountByFeatureId.get(feature.id) ?? 0;
                      const hasNotes = featureNotes.length > 0;
                      const occ = showLiveOccupancyLayer
                        ? operationalOverlay.byFeatureId.get(feature.id)
                        : undefined;
                      const outsideDate = !isFeatureVisibleOnDate(
                        feature.startDate,
                        feature.endDate,
                        mapViewDate
                      );

                      const occColors = occ ? operationalMarkerColors(occ, isSelected) : null;
                      const baseColors = parkMarkerColors(
                        feature.categoryOrType,
                        feature.status,
                        isSelected
                      );
                      const bg = occColors ? occColors.bg : baseColors.bg;
                      const border = occColors ? occColors.border : baseColors.border;
                      const text = occColors ? occColors.text : baseColors.text;

                      const showBadge =
                        isSelected ||
                        Boolean(occ) ||
                        isEntrance ||
                        isKeyFacility ||
                        hasNotes ||
                        isPriority ||
                        isDone ||
                        showDetailedSiteBadges;

                      const stayNoteEntries = occ
                        ? buildShortStayNoteEntries(occ, operationalContext?.briefingDate || todayIso)
                        : [];
                      const tooltipParts = [
                        `${feature.label} (${feature.categoryOrType})`,
                        occ ? getOperationalStatusSummaryLabel(occ) : null,
                        ...stayNoteEntries.map((entry) => entry.formattedSummary),
                        feature.startDate || feature.endDate
                          ? `Dates: ${formatFeatureScheduleLabel(feature.startDate, feature.endDate)}`
                          : null,
                        feature.dms,
                      ].filter(Boolean);

                      return (
                        <AdvancedMarker
                          key={feature.id}
                          position={{ lat: feature.lat, lng: feature.lng }}
                          title={tooltipParts.join(' · ')}
                          zIndex={
                            isSelected
                              ? 520
                              : occ?.isTurnover
                              ? 450
                              : occ && (occ.arrivals.length > 0 || occ.departures.length > 0)
                              ? 430
                              : isPriority
                              ? 410
                              : occ
                              ? 360
                              : hasNotes || isDone
                              ? 340
                              : isEntrance
                              ? 300
                              : isKeyFacility
                              ? 200
                              : 100
                          }
                          onClick={() => {
                            if (placementMode !== 'none') {
                              handleMapClick(feature.lat, feature.lng);
                              return;
                            }
                            handleSelectFeature(feature);
                          }}
                        >
                          {showBadge ? (
                            <div
                              style={{
                                backgroundColor: bg,
                                borderColor: border,
                                color: text,
                              }}
                              className={`border font-mono font-bold shadow-md select-none cursor-pointer transition-transform inline-flex items-center gap-0.5 ${
                                outsideDate ? 'opacity-50 border-dashed' : ''
                              } ${
                                isSelected
                                  ? 'px-2 py-0.5 text-[11px] rounded scale-110 ring-2 ring-[#38BDF8]'
                                  : occColors
                                  ? `px-1.5 py-0.5 text-[10px] rounded ${occColors.ring}`
                                  : isPriority
                                  ? 'px-1.5 py-0.5 text-[10px] rounded ring-2 ring-[#EF4444]'
                                  : openCount > 0
                                  ? 'px-1.5 py-0.5 text-[10px] rounded ring-2 ring-[#F59E0B]'
                                  : isDone
                                  ? 'px-1.5 py-0.5 text-[10px] rounded ring-1 ring-white/80'
                                  : isEntrance
                                  ? 'px-2 py-0.5 text-[11px] rounded'
                                  : isKeyFacility
                                  ? 'px-1.5 py-0.5 text-[10px] rounded'
                                  : 'px-1 py-0 text-[10px] leading-4 rounded-xs'
                              }`}
                            >
                              {occ?.primaryStatus === 'turnover' && (
                                <ArrowLeftRight className="w-2.5 h-2.5 shrink-0" aria-hidden="true" />
                              )}
                              {occ?.primaryStatus === 'arriving-pending' && (
                                <ArrowDownLeft className="w-2.5 h-2.5 shrink-0" aria-hidden="true" />
                              )}
                              {occ?.primaryStatus === 'arriving-checked-in' && (
                                <Check className="w-2.5 h-2.5 shrink-0" aria-hidden="true" />
                              )}
                              {occ?.primaryStatus === 'departing-due' && (
                                <ArrowUpRight className="w-2.5 h-2.5 shrink-0" aria-hidden="true" />
                              )}
                              {occ?.primaryStatus === 'departing-checked-out' && (
                                <Check className="w-2.5 h-2.5 shrink-0" aria-hidden="true" />
                              )}
                              {!occ && isDone && (
                                <Check className="w-2.5 h-2.5 shrink-0" aria-hidden="true" />
                              )}
                              {isPriority && (
                                <Flag
                                  className="w-2.5 h-2.5 shrink-0 text-[#FCA5A5]"
                                  aria-hidden="true"
                                />
                              )}
                              <span>{feature.code}</span>
                              {hasNotes && (
                                <span
                                  className={`px-1 rounded-xs text-[9px] font-sans font-bold ${
                                    openCount > 0
                                      ? 'bg-[#F59E0B] text-white'
                                      : 'bg-[#15803D] text-white'
                                  }`}
                                >
                                  {featureNotes.length}
                                </span>
                              )}
                            </div>
                          ) : (
                            <div
                              style={{
                                backgroundColor: bg,
                                borderColor: border,
                              }}
                              className={`w-2.5 h-2.5 rounded-full border shadow-xs cursor-pointer hover:scale-150 transition-transform ${
                                outsideDate ? 'opacity-40' : ''
                              }`}
                            />
                          )}
                        </AdvancedMarker>
                      );
                    })}

                    {/* User-Created Custom Planning & Works Features (Point Markers + Area/Line Labels) */}
                    {filteredCustomOnMap.map((cf) => {
                      const isSelected = selectedFeature?.id === cf.id;
                      const isDone = cf.status === 'Completed';
                      const isPriority = !isDone && isHighPriority(cf.priority);
                      const isArea = cf.geometryType === 'area';
                      const isLine = cf.geometryType === 'line';
                      const attachedCount = notesByFeatureId.get(cf.id)?.length ?? 0;
                      const outsideDate = !isFeatureVisibleOnDate(
                        cf.startDate,
                        cf.endDate,
                        mapViewDate
                      );
                      const colors = customMarkerColors(
                        cf.categoryOrType,
                        cf.status,
                        cf.priority,
                        isSelected
                      );

                      return (
                        <AdvancedMarker
                          key={cf.id}
                          position={{ lat: cf.lat, lng: cf.lng }}
                          title={`${cf.code} — ${cf.label} (${cf.categoryOrType} · ${
                            isArea ? 'Area' : isLine ? 'Line' : 'Point'
                          } · ${formatFeatureScheduleLabel(cf.startDate, cf.endDate)})`}
                          zIndex={isSelected ? 600 : isPriority ? 480 : 420}
                          onClick={() => {
                            if (placementMode !== 'none') {
                              handleMapClick(cf.lat, cf.lng);
                              return;
                            }
                            handleSelectFeature(cf);
                          }}
                        >
                          <div
                            style={{
                              backgroundColor: colors.bg,
                              borderColor: colors.border,
                              color: colors.text,
                            }}
                            className={`border-2 font-mono font-bold shadow-lg select-none cursor-pointer transition-transform inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] ${
                              outsideDate ? 'opacity-55 border-dashed' : ''
                            } ${
                              isSelected
                                ? 'scale-110 ring-2 ring-[#38BDF8]'
                                : isPriority
                                ? 'ring-2 ring-[#EF4444]'
                                : ''
                            }`}
                          >
                            {isDone ? (
                              <Check className="w-3 h-3 shrink-0" aria-hidden="true" />
                            ) : cf.categoryOrType === 'Annual Site' ? (
                              <Home className="w-2.5 h-2.5 shrink-0" aria-hidden="true" />
                            ) : isArea ? (
                              <Pentagon className="w-3 h-3 shrink-0" aria-hidden="true" />
                            ) : isLine ? (
                              <Route className="w-3 h-3 shrink-0" aria-hidden="true" />
                            ) : isPriority ? (
                              <Flag className="w-2.5 h-2.5 shrink-0" aria-hidden="true" />
                            ) : (
                              <Wrench className="w-2.5 h-2.5 shrink-0" aria-hidden="true" />
                            )}
                            <span>{cf.code}</span>
                            {(cf.startDate || cf.endDate) && (
                              <Calendar className="w-2.5 h-2.5 shrink-0 opacity-90" aria-hidden="true" />
                            )}
                            {attachedCount > 0 && (
                              <span className="px-1 rounded-xs text-[9px] bg-black/25 text-white">
                                {attachedCount}
                              </span>
                            )}
                          </div>
                        </AdvancedMarker>
                      );
                    })}

                    {/* Draft New / Repositioned Point Feature Pin Preview */}
                    {draftPinCoords && showFeatureForm && featureGeometryDraft === 'point' && (
                      <AdvancedMarker
                        position={draftPinCoords}
                        zIndex={700}
                        title="Feature location preview"
                      >
                        <div className="px-2 py-0.5 rounded bg-[#D97706] border-2 border-white text-white font-mono font-bold text-[11px] shadow-lg ring-2 ring-amber-200 dark:ring-amber-800">
                          {featureCodeDraft.trim() || 'NEW'}
                        </div>
                      </AdvancedMarker>
                    )}

                    {/* Anchored InfoWindow for Selected Feature */}
                    {selectedFeature && selectedInfoWindowPosition && !showFeatureForm && (
                      <InfoWindow
                        position={selectedInfoWindowPosition}
                        onCloseClick={handleCloseInfoWindow}
                        pixelOffset={INFO_WINDOW_PIXEL_OFFSET}
                        shouldFocus={false}
                      >
                        <div className="min-w-[215px] max-w-[270px] text-studio-ink p-0.5 space-y-1">
                          <div className="font-bold text-xs leading-snug">
                            {selectedFeature.label}
                          </div>
                          <div className="text-[11px] text-studio-ink-muted">
                            {selectedFeature.categoryOrType}
                            {selectedFeature.geometryType === 'area'
                              ? ` · Area (${Math.round(
                                  computePolygonAreaSqM(selectedFeature.polygon)
                                ).toLocaleString()} m²)`
                              : selectedFeature.geometryType === 'line'
                              ? ` · Line (${Math.round(
                                  computePolylineLengthMeters(selectedFeature.polygon)
                                ).toLocaleString()} m)`
                              : ''}{' '}
                            ·{' '}
                            <span className={`font-semibold ${statusTextClass(selectedFeature.status)}`}>
                              {selectedFeature.status}
                            </span>
                          </div>
                          {selectedOccupancy && (() => {
                            const panel = operationalPanelClasses(selectedOccupancy);
                            const stayEntries = buildShortStayNoteEntries(
                              selectedOccupancy,
                              operationalContext?.briefingDate || todayIso
                            );
                            return (
                              <div
                                className={`text-[11px] font-semibold border rounded px-1.5 py-1 space-y-0.5 ${panel.box} ${panel.title}`}
                              >
                                <div>{getOperationalStatusSummaryLabel(selectedOccupancy)}</div>
                                {stayEntries.map((entry) => {
                                  const dateText = formatArrivalDepartureLabel({
                                    arrivalDate: entry.arrivalDate,
                                    departureDate: entry.departureDate,
                                  });
                                  const textColor =
                                    entry.role === 'arriving'
                                      ? 'text-orange-700 dark:text-orange-400'
                                      : entry.role === 'departing'
                                      ? 'text-studio-ink-secondary'
                                      : 'text-studio-ink';
                                  return (
                                    <div key={entry.id} className={`text-[10px] font-normal ${textColor}`}>
                                      <div className="font-medium truncate">{entry.guestName}</div>
                                      {dateText && (
                                        <div className="font-mono text-[9.5px] opacity-90">
                                          {dateText}
                                        </div>
                                      )}
                                      {entry.note && (
                                        <div className="text-[9.5px] text-studio-ink-secondary line-clamp-2">
                                          {entry.note}
                                        </div>
                                      )}
                                    </div>
                                  );
                                })}
                              </div>
                            );
                          })()}
                          {(selectedFeature.startDate || selectedFeature.endDate) && (
                            <div className="text-[10px] font-mono text-studio-accent-ink">
                              Dates: {formatFeatureScheduleLabel(selectedFeature.startDate, selectedFeature.endDate)}
                            </div>
                          )}
                          <div className="text-[10px] font-mono tabular-nums text-studio-ink-muted">
                            {selectedFeature.dms}
                          </div>
                        </div>
                      </InfoWindow>
                    )}
                  </GoogleMap>
                </APIProvider>
              ) : (
                <div className="absolute inset-0 flex items-center justify-center p-6 text-center bg-slate-900 text-slate-200">
                  <div className="max-w-md space-y-2">
                    <p className="text-sm font-bold">
                      {mapsKeyChecked
                        ? 'Google Maps API key not detected yet'
                        : 'Checking Google Maps configuration…'}
                    </p>
                    <p className="text-xs text-slate-400">
                      {mapsKeyChecked
                        ? 'Restart the app server or ensure VITE_GOOGLE_MAPS_API_KEY is available in your environment.'
                        : 'Connecting to Google Maps Platform…'}
                    </p>
                  </div>
                </div>
              )}

              {/* Always-Visible Floating Live GPS Controls Overlay (Mobile & Desktop) */}
              {mapsApiKey && (
                <div className="absolute bottom-3 left-3 z-20 flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={handleToggleMyLocation}
                    disabled={locatingUser}
                    className={`h-8 px-2.5 rounded border shadow-md text-[11px] font-semibold inline-flex items-center gap-1.5 transition-colors ${
                      userLocation
                        ? 'bg-studio-surface border-[#3B82F6] text-blue-700 dark:text-blue-400'
                        : 'bg-studio-surface/95 border-studio-border text-studio-ink hover:bg-white'
                    }`}
                  >
                    <Navigation className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>
                      {locatingUser
                        ? 'Locating…'
                        : userLocation
                        ? `GPS ±${Math.round(userLocation.accuracy)}m`
                        : 'My Location'}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={handleToggleFollowMe}
                    disabled={locatingUser}
                    className={`h-8 px-2.5 rounded border shadow-md text-[11px] font-semibold inline-flex items-center gap-1.5 transition-colors ${
                      followUser
                        ? 'bg-[#0284C7] border-[#0284C7] text-white'
                        : 'bg-studio-surface/95 border-studio-border text-studio-ink hover:bg-white'
                    }`}
                  >
                    <Crosshair className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>{followUser ? 'Follow: ON' : 'Follow Me'}</span>
                  </button>
                  {userLocation && (
                    <button
                      type="button"
                      onClick={handleStopLocation}
                      title="Stop live GPS tracking"
                      aria-label="Stop live GPS tracking"
                      className="h-8 w-8 rounded border border-studio-border bg-studio-surface/95 hover:bg-white text-studio-ink-muted hover:text-studio-ink shadow-md inline-flex items-center justify-center"
                    >
                      <X className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* Compact Map Legend Footer */}
            <div className="bg-studio-surface border-t border-studio-border px-4 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-studio-ink-muted shrink-0">
              <div className="flex flex-wrap items-center gap-3">
                <span className="inline-flex items-center gap-1.5 font-medium text-studio-ink">
                  <span className="w-2.5 h-2.5 rounded-xs bg-[#DC2626] inline-block" />
                  Occupied Short Stay
                </span>
                <span className="inline-flex items-center gap-1.5 font-medium text-studio-ink">
                  <span className="w-2.5 h-2.5 rounded-xs bg-[#EA580C] ring-1 ring-orange-300 dark:ring-orange-700 inline-block" />
                  Arriving
                </span>
                <span className="inline-flex items-center gap-1.5 font-medium text-studio-ink">
                  <span className="w-2.5 h-2.5 rounded-xs bg-[#64748B] ring-1 ring-studio-border-strong inline-block" />
                  Departing
                </span>
                <span className="inline-flex items-center gap-1.5 font-medium text-studio-ink">
                  <span className="w-2.5 h-2.5 rounded-xs bg-[#7E22CE] inline-block" />
                  Turnover
                </span>
                <span className="inline-flex items-center gap-1.5 font-medium text-studio-ink">
                  <span className="w-2.5 h-2.5 rounded-xs bg-[#F59E0B]/40 border border-[#D97706] inline-block" />
                  Works Point / Area
                </span>
                <span className="inline-flex items-center gap-1.5 font-medium text-studio-ink">
                  <span className="w-3.5 h-1 rounded-xs bg-[#0284C7] inline-block" />
                  Works Line
                </span>
                <span className="inline-flex items-center gap-1.5 font-medium text-studio-ink">
                  <span className="w-2.5 h-2.5 rounded-xs bg-[#B45309] border border-amber-200 dark:border-amber-800/70 inline-block" />
                  Annual Site
                </span>
                <span className="inline-flex items-center gap-1.5 font-medium text-studio-ink">
                  <span className="w-2.5 h-2.5 rounded-xs bg-[#15803D] inline-block" />
                  Works Done
                </span>
              </div>
              <span className="font-mono tabular-nums">
                Showing {filteredMapFeatures.length}/{counts.allTotal} · {mapViewDate} · Zoom{' '}
                {mapZoom.toFixed(1)}
              </span>
            </div>
          </div>

          {/* Right Works, Scheduling & Live Stay Inspector Sidebar */}
          <div className="w-full lg:w-[410px] bg-studio-surface border-t lg:border-t-0 lg:border-l border-studio-border flex flex-col shrink-0 lg:overflow-hidden">
            <div className="flex flex-col lg:flex-1 lg:overflow-y-auto lg:min-h-0">
              {customLayersManagerOpen && (
                <div className="p-3 border-b border-studio-border bg-studio-muted/40">
                  <ParkMapLayersManagerCard
                    layers={customLayers}
                    canEdit={Boolean(firebaseUser)}
                    aligningLayerId={aligningLayerId}
                    draftImagePlacement={draftImagePlacement}
                    focusedLayerId={focusedLayerManagerId}
                    activeVectorDraft={vectorFeatureDraft}
                    onClose={() => {
                      setCustomLayersManagerOpen(false);
                      setAligningLayerId(null);
                      setDraftImagePlacement(null);
                    }}
                    onOpenUpload={() => setLayerUploadModalOpen(true)}
                    onCreateBlankKmlLayer={handleCreateBlankKmlLayer}
                    onUpdateLayer={handleUpdateCustomLayer}
                    onDeleteLayer={handleDeleteCustomLayer}
                    onZoomToLayer={handleZoomToCustomLayer}
                    onStartAlignLayer={handleStartAlignCustomLayer}
                    onStopAlignLayer={() => {
                      setAligningLayerId(null);
                      setDraftImagePlacement(null);
                    }}
                    onLiveImagePlacementChange={setDraftImagePlacement}
                    onCommitImagePlacementChange={handleCommitCustomImagePlacement}
                    onStartAddVectorFeature={handleStartAddVectorFeature}
                    onStartEditVectorFeature={handleStartEditVectorFeature}
                    onDeleteVectorFeature={handleDeleteVectorFeature}
                    onSelectVectorFeature={(sel) => {
                      setSelectedPlumbingItem(null);
                      setSelectedCustomLayerFeature(sel);
                      const pt = sel.item.points[0];
                      if (pt) {
                        setFocusTarget({ lat: pt.lat, lng: pt.lng, zoom: 19, seq: Date.now() });
                      }
                    }}
                    onDownloadKml={handleDownloadLayerKml}
                  />
                </div>
              )}
              {vectorFeatureDraft && !showFeatureForm && (
                <div className="p-3 border-b border-studio-border bg-studio-muted/40">
                  <ParkMapVectorFeatureEditorCard
                    draft={vectorFeatureDraft}
                    saving={savingVectorFeature}
                    isAddingOnMap={
                      placementMode === 'kml-add-point' ||
                      placementMode === 'kml-reposition-point' ||
                      placementMode === 'kml-draw-line' ||
                      placementMode === 'kml-draw-polygon'
                    }
                    onChange={(updater) =>
                      setVectorFeatureDraft((prev) => (prev ? updater(prev) : prev))
                    }
                    onPickPointOnMap={() => {
                      setPlacementMode('kml-reposition-point');
                      notify('info', 'Click anywhere on the satellite map to set this pin.');
                    }}
                    onToggleDrawOnMap={() => {
                      const drawMode: MapPlacementMode =
                        vectorFeatureDraft.kind === 'polygon'
                          ? 'kml-draw-polygon'
                          : 'kml-draw-line';
                      setPlacementMode((prev) => (prev === drawMode ? 'none' : drawMode));
                    }}
                    onUndoLastPoint={() =>
                      setVectorFeatureDraft((prev) =>
                        prev ? { ...prev, points: prev.points.slice(0, -1) } : prev
                      )
                    }
                    onClearPoints={() =>
                      setVectorFeatureDraft((prev) => (prev ? { ...prev, points: [] } : prev))
                    }
                    onSave={handleSaveVectorFeatureDraft}
                    onCancel={() => {
                      setVectorFeatureDraft(null);
                      setPlacementMode('none');
                    }}
                  />
                </div>
              )}
              {selectedCustomLayerFeature && !vectorFeatureDraft && !showFeatureForm && (
                <div className="p-3 border-b border-studio-border bg-studio-muted/40">
                  <ParkMapVectorFeatureInspectorCard
                    selection={selectedCustomLayerFeature}
                    canEdit={Boolean(firebaseUser)}
                    saving={savingVectorFeature}
                    onClose={() => setSelectedCustomLayerFeature(null)}
                    onEdit={() => {
                      const targetLayer = customLayers.find(
                        (l) => l.id === selectedCustomLayerFeature.layerId
                      );
                      if (targetLayer) {
                        handleStartEditVectorFeature(
                          targetLayer,
                          selectedCustomLayerFeature.item
                        );
                      }
                    }}
                    onDelete={() =>
                      handleDeleteVectorFeature(
                        selectedCustomLayerFeature.layerId,
                        selectedCustomLayerFeature.item.id
                      )
                    }
                  />
                </div>
              )}
              {showRemovedPlumbingPanel && plumbingNetwork.deletedBuiltIns.length > 0 && (
                <PlumbingRemovedItemsCard
                  removedItems={plumbingNetwork.deletedBuiltIns}
                  saving={savingPlumbing}
                  onRestore={handleRestoreBuiltInPlumbing}
                  onClose={() => setShowRemovedPlumbingPanel(false)}
                />
              )}
              {plumbingEditorDraft && !showFeatureForm && (
                <PlumbingItemEditorCard
                  draft={plumbingEditorDraft}
                  saving={savingPlumbing}
                  onChange={(updater) =>
                    setPlumbingEditorDraft((prev) => (prev ? updater(prev) : prev))
                  }
                  onPickValveOnMap={() => {
                    setPlacementMode('plumbing-reposition-valve');
                    notify('info', 'Click anywhere on the satellite map to set this valve location.');
                  }}
                  onUndoLastPipePoint={() =>
                    setPlumbingEditorDraft((prev) =>
                      prev ? { ...prev, points: prev.points.slice(0, -1) } : prev
                    )
                  }
                  onClearPipePoints={() =>
                    setPlumbingEditorDraft((prev) =>
                      prev ? { ...prev, points: [] } : prev
                    )
                  }
                  onSave={handleSavePlumbingDraft}
                  onCancel={() => {
                    setPlumbingEditorDraft(null);
                    setRepositioningValve(null);
                    setPlacementMode('none');
                  }}
                />
              )}
              {selectedPlumbingItem && !plumbingEditorDraft && !showFeatureForm && (
                <ParkPlumbingInspector
                  selectedItem={selectedPlumbingItem}
                  allValves={plumbingNetwork.valves}
                  allZones={plumbingNetwork.zones}
                  parkFeatures={unifiedFeatures}
                  occupancyByFeatureId={operationalOverlay.byFeatureId}
                  canEdit={Boolean(firebaseUser)}
                  saving={savingPlumbing}
                  onClose={() => setSelectedPlumbingItem(null)}
                  onFocusCoords={(lat, lng, zoom) =>
                    setFocusTarget({ lat, lng, zoom: zoom ?? 19, seq: Date.now() })
                  }
                  onSelectValve={(v) => handleSelectPlumbingItem({ kind: 'valve', valve: v })}
                  onSelectSiteByCode={handleSelectSiteByCode}
                  onCopyCoords={handleCopyCoordinates}
                  copiedId={copiedId}
                  onLogPlumbingJob={handleLogPlumbingJob}
                  onOpenSourcePdf={() => setShowPlumbingPdfModal(true)}
                  onStartEditValve={handleStartEditPlumbingValve}
                  onStartEditPipe={handleStartEditPlumbingPipe}
                  onStartRepositionValve={handleStartRepositionPlumbingValve}
                  onRemoveValve={handleRemovePlumbingValve}
                  onRemovePipe={handleRemovePlumbingPipe}
                  onRestoreBuiltIn={handleRestoreBuiltInPlumbing}
                />
              )}
              {showFeatureForm ? (
                <form
                  onSubmit={(e) => void handleSaveInspectorFeature(e)}
                  className="p-4 border-b border-studio-border space-y-3 text-xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-sm font-bold text-studio-ink">
                      {editingTarget
                        ? editingTarget.kind === 'custom'
                          ? 'Edit Works Feature'
                          : 'Edit Park Feature'
                        : featureGeometryDraft === 'area'
                        ? 'New Park Area Feature'
                        : featureGeometryDraft === 'line'
                        ? 'New Park Line Feature'
                        : 'New Park Point Feature'}
                    </h2>
                    <button
                      type="button"
                      onClick={() => {
                        setShowFeatureForm(false);
                        setEditingTarget(null);
                        setDraftPinCoords(null);
                        setDraftPolygonPoints([]);
                        setDraftLinePoints([]);
                        setPlacementMode('none');
                      }}
                      className="text-studio-ink-muted hover:text-studio-ink"
                      aria-label="Close feature form"
                    >
                      <X className="w-4 h-4" aria-hidden="true" />
                    </button>
                  </div>

                  {/* Point vs Line vs Area Geometry Toggle (Custom features only) */}
                  {editingTarget?.kind !== 'park' && (
                    <div className="bg-studio-muted/60 border border-studio-border rounded p-2 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold text-studio-ink-secondary">Feature Geometry</span>
                        <div className="inline-flex p-0.5 rounded bg-studio-surface border border-studio-border">
                          <button
                            type="button"
                            onClick={() => {
                              setFeatureGeometryDraft('point');
                              setDraftPolygonPoints([]);
                              setDraftLinePoints([]);
                              setPlacementMode('none');
                            }}
                            className={`h-6 px-2 rounded text-[11px] font-semibold inline-flex items-center gap-1 ${
                              featureGeometryDraft === 'point'
                                ? 'bg-studio-accent text-white'
                                : 'text-studio-ink-secondary'
                            }`}
                          >
                            <MapPin className="w-3 h-3" aria-hidden="true" />
                            <span>Point</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setFeatureGeometryDraft('line');
                              setDraftPolygonPoints([]);
                              if (draftLinePoints.length < 2) {
                                setPlacementMode('draw-line');
                                notify(
                                  'info',
                                  'Click at least 2 points on the map to trace this line, then click Finish Line.'
                                );
                              }
                            }}
                            className={`h-6 px-2 rounded text-[11px] font-semibold inline-flex items-center gap-1 ${
                              featureGeometryDraft === 'line'
                                ? 'bg-[#0284C7] text-white'
                                : 'text-studio-ink-secondary'
                            }`}
                          >
                            <Route className="w-3 h-3" aria-hidden="true" />
                            <span>Line</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setFeatureGeometryDraft('area');
                              setDraftLinePoints([]);
                              if (draftPolygonPoints.length < 3) {
                                setPlacementMode('draw-area');
                                notify(
                                  'info',
                                  'Click at least 3 corners on the map to outline this area, then click Finish Area.'
                                );
                              }
                            }}
                            className={`h-6 px-2 rounded text-[11px] font-semibold inline-flex items-center gap-1 ${
                              featureGeometryDraft === 'area'
                                ? 'bg-[#0F766E] text-white'
                                : 'text-studio-ink-secondary'
                            }`}
                          >
                            <Pentagon className="w-3 h-3" aria-hidden="true" />
                            <span>Area</span>
                          </button>
                        </div>
                      </div>

                      {featureGeometryDraft === 'area' && (
                        <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-studio-border text-[11px]">
                          <span className="text-teal-700 dark:text-teal-400 font-medium font-mono tabular-nums">
                            {draftPolygonPoints.length >= 3
                              ? `${draftPolygonPoints.length} corners · ~${draftAreaSqM.toLocaleString()} m²`
                              : 'No area outline yet (min 3 corners)'}
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              setDraftPolygonPoints([]);
                              setPlacementMode('draw-area');
                              notify(
                                'info',
                                'Redrawing area — click corners on the map, then click Finish Area.'
                              );
                            }}
                            className="font-semibold text-studio-accent-ink hover:underline"
                          >
                            {draftPolygonPoints.length >= 3 ? 'Redraw on Map' : 'Draw on Map'}
                          </button>
                          {draftPolygonPoints.length >= 3 && (
                            <div className="w-full text-[10px] text-studio-ink-muted">
                              Tip: Drag any corner handle directly on the map to adjust this area.
                            </div>
                          )}
                        </div>
                      )}

                      {featureGeometryDraft === 'line' && (
                        <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-studio-border text-[11px]">
                          <span className="text-sky-600 dark:text-sky-400 font-medium font-mono tabular-nums">
                            {draftLinePoints.length >= 2
                              ? `${draftLinePoints.length} vertices · ~${draftLineLengthMeters.toLocaleString()} m`
                              : 'No line path yet (min 2 points)'}
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              setDraftLinePoints([]);
                              setPlacementMode('draw-line');
                              notify(
                                'info',
                                'Redrawing line — click points along the path, then click Finish Line.'
                              );
                            }}
                            className="font-semibold text-studio-accent-ink hover:underline"
                          >
                            {draftLinePoints.length >= 2 ? 'Redraw on Map' : 'Draw on Map'}
                          </button>
                          {draftLinePoints.length >= 2 && (
                            <div className="w-full text-[10px] text-studio-ink-muted">
                              Tip: Drag any vertex handle directly on the map to adjust this line.
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  )}

                  <div className="grid grid-cols-3 gap-2">
                    <label className="space-y-1">
                      <span className="font-semibold text-studio-ink-secondary">Short Code</span>
                      <input
                        type="text"
                        required
                        maxLength={24}
                        value={featureCodeDraft}
                        onChange={(e) => setFeatureCodeDraft(e.target.value)}
                        placeholder={
                          featureGeometryDraft === 'area'
                            ? 'AR-01'
                            : featureGeometryDraft === 'line'
                            ? 'LN-01'
                            : 'WK-01'
                        }
                        className="w-full h-8 px-2 rounded border border-studio-border font-mono text-studio-ink"
                      />
                    </label>
                    <label className="col-span-2 space-y-1">
                      <span className="font-semibold text-studio-ink-secondary">Feature Name</span>
                      <input
                        type="text"
                        required
                        maxLength={140}
                        value={featureLabelDraft}
                        onChange={(e) => setFeatureLabelDraft(e.target.value)}
                        placeholder={
                          featureGeometryDraft === 'area'
                            ? 'e.g. Mowing / Turf Reseeding Zone — Ent 3'
                            : featureGeometryDraft === 'line'
                            ? 'e.g. Water Main / Trench Line — Ent 2 to 4'
                            : 'e.g. Stormwater Drain Pit — Ent 4'
                        }
                        className="w-full h-8 px-2 rounded border border-studio-border text-studio-ink"
                      />
                    </label>
                  </div>

                  <div className="grid grid-cols-3 gap-2">
                    <label className="space-y-1">
                      <span className="font-semibold text-studio-ink-secondary">
                        {editingTarget?.kind === 'park' ? 'Category' : 'Type'}
                      </span>
                      <select
                        value={featureTypeDraft}
                        onChange={(e) => setFeatureTypeDraft(e.target.value)}
                        className="w-full h-8 px-1.5 rounded border border-studio-border bg-studio-surface text-studio-ink"
                      >
                        {(editingTarget?.kind === 'park'
                          ? PARK_FEATURE_CATEGORIES
                          : PARK_WORKS_FEATURE_TYPES
                        ).map((t) => (
                          <option key={t} value={t}>
                            {t}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="space-y-1">
                      <span className="font-semibold text-studio-ink-secondary">Status</span>
                      <select
                        value={featureStatusDraft}
                        onChange={(e) =>
                          setFeatureStatusDraft(e.target.value as ParkBaseFeatureStatus)
                        }
                        className="w-full h-8 px-1.5 rounded border border-studio-border bg-studio-surface text-studio-ink"
                      >
                        {(editingTarget?.kind === 'park'
                          ? PARK_BASE_FEATURE_STATUSES
                          : PARK_WORKS_FEATURE_STATUSES
                        ).map((s) => (
                          <option key={s} value={s}>
                            {s}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="space-y-1">
                      <span className="font-semibold text-studio-ink-secondary">Priority</span>
                      <select
                        value={featurePriorityDraft}
                        onChange={(e) =>
                          setFeaturePriorityDraft(e.target.value as ParkWorksPriority)
                        }
                        className="w-full h-8 px-1.5 rounded border border-studio-border bg-studio-surface text-studio-ink"
                      >
                        {PARK_WORKS_PRIORITIES.map((p) => (
                          <option key={p} value={p}>
                            {p}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>

                  {/* Start & Finish Date Visibility Scheduling */}
                  <div className="bg-studio-muted/60 border border-studio-border rounded p-2.5 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-studio-ink-secondary inline-flex items-center gap-1">
                        <Calendar className="w-3.5 h-3.5 text-studio-accent-ink" aria-hidden="true" />
                        <span>Visibility Dates</span>
                      </span>
                      <span className="text-[10px] text-studio-ink-muted">
                        {featureNoDatesDraft ? 'Always shown' : 'Auto-shown on assigned dates'}
                      </span>
                    </div>
                    <label className="flex items-center gap-2 text-[11px] font-semibold text-studio-ink cursor-pointer">
                      <input
                        type="checkbox"
                        checked={featureNoDatesDraft}
                        onChange={(e) => {
                          const checked = e.target.checked;
                          setFeatureNoDatesDraft(checked);
                          if (checked) {
                            setFeatureStartDateDraft('');
                            setFeatureEndDateDraft('');
                          } else {
                            setFeatureStartDateDraft((prev) => prev || mapViewDate);
                            setFeatureEndDateDraft((prev) => prev || mapViewDate);
                          }
                        }}
                        className="accent-[#2F3B69]"
                      />
                      <span>No dates assigned (visible until removed)</span>
                    </label>
                    <div className="grid grid-cols-2 gap-2">
                      <label className="space-y-0.5">
                        <span className="text-[10px] font-semibold text-studio-ink-muted">Start Date</span>
                        <input
                          type="date"
                          disabled={featureNoDatesDraft}
                          value={featureStartDateDraft}
                          onChange={(e) => {
                            setFeatureStartDateDraft(e.target.value);
                            if (e.target.value) setFeatureNoDatesDraft(false);
                          }}
                          className="w-full h-7 px-2 rounded border border-studio-border bg-studio-surface text-studio-ink disabled:bg-studio-muted disabled:text-studio-ink-muted font-mono text-[11px]"
                        />
                      </label>
                      <label className="space-y-0.5">
                        <span className="text-[10px] font-semibold text-studio-ink-muted">Finish Date</span>
                        <input
                          type="date"
                          disabled={featureNoDatesDraft}
                          value={featureEndDateDraft}
                          onChange={(e) => {
                            setFeatureEndDateDraft(e.target.value);
                            if (e.target.value) setFeatureNoDatesDraft(false);
                          }}
                          className="w-full h-7 px-2 rounded border border-studio-border bg-studio-surface text-studio-ink disabled:bg-studio-muted disabled:text-studio-ink-muted font-mono text-[11px]"
                        />
                      </label>
                    </div>
                  </div>

                  <label className="block space-y-1">
                    <span className="font-semibold text-studio-ink-secondary">Precinct</span>
                    <select
                      value={featurePrecinctDraft}
                      onChange={(e) => setFeaturePrecinctDraft(e.target.value)}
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

                  {featureGeometryDraft === 'point' && (
                    <div className="bg-studio-muted/60 border border-studio-border rounded p-2.5 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-studio-ink-secondary">GPS Coordinates</span>
                        <button
                          type="button"
                          onClick={() => setPlacementMode('reposition')}
                          className="text-[11px] font-semibold text-studio-accent-ink hover:underline"
                        >
                          Pick on Map
                        </button>
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <input
                          type="number"
                          step="0.000001"
                          required
                          value={featureLatDraft}
                          onChange={(e) => {
                            setFeatureLatDraft(e.target.value);
                            const lat = Number.parseFloat(e.target.value);
                            const lng = Number.parseFloat(featureLngDraft);
                            if (Number.isFinite(lat) && Number.isFinite(lng)) {
                              setDraftPinCoords({ lat, lng });
                            }
                          }}
                          placeholder="Latitude"
                          className="h-7 px-2 rounded border border-studio-border bg-studio-surface font-mono text-[11px] tabular-nums"
                        />
                        <input
                          type="number"
                          step="0.000001"
                          required
                          value={featureLngDraft}
                          onChange={(e) => {
                            setFeatureLngDraft(e.target.value);
                            const lat = Number.parseFloat(featureLatDraft);
                            const lng = Number.parseFloat(e.target.value);
                            if (Number.isFinite(lat) && Number.isFinite(lng)) {
                              setDraftPinCoords({ lat, lng });
                            }
                          }}
                          placeholder="Longitude"
                          className="h-7 px-2 rounded border border-studio-border bg-studio-surface font-mono text-[11px] tabular-nums"
                        />
                      </div>
                    </div>
                  )}

                  <label className="block space-y-1">
                    <span className="font-semibold text-studio-ink-secondary">Scope / Planning Notes</span>
                    <textarea
                      rows={3}
                      maxLength={4000}
                      value={featureNotesDraft}
                      onChange={(e) => setFeatureNotesDraft(e.target.value)}
                      placeholder="Describe planned works, materials, access considerations, or contractors…"
                      className="w-full p-2 rounded border border-studio-border text-studio-ink resize-y"
                    />
                  </label>

                  <div className="flex items-center gap-2 pt-1">
                    <button
                      type="submit"
                      disabled={savingFeature}
                      className="flex-1 h-8 px-3 rounded bg-studio-accent hover:bg-studio-accent-hover disabled:opacity-50 text-white font-semibold transition-colors"
                    >
                      {savingFeature
                        ? 'Saving…'
                        : editingTarget
                        ? 'Save Changes'
                        : featureGeometryDraft === 'area'
                        ? 'Save Area to Map'
                        : featureGeometryDraft === 'line'
                        ? 'Save Line to Map'
                        : 'Save Point to Map'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setShowFeatureForm(false);
                        setEditingTarget(null);
                        setDraftPinCoords(null);
                        setDraftPolygonPoints([]);
                        setDraftLinePoints([]);
                        setPlacementMode('none');
                      }}
                      className="h-8 px-3 rounded border border-studio-border bg-studio-surface hover:bg-studio-surface-hover text-studio-ink-secondary font-semibold"
                    >
                      Cancel
                    </button>
                  </div>
                </form>
              ) : selectedFeature ? (
                <div className="p-4 border-b border-studio-border space-y-3">
                  {/* Selected Feature Header */}
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-[11px] text-studio-ink-muted truncate">
                        {selectedFeature.categoryOrType}
                        {selectedFeature.geometryType === 'area'
                          ? ` · Area (${Math.round(
                              computePolygonAreaSqM(selectedFeature.polygon)
                            ).toLocaleString()} m²)`
                          : selectedFeature.geometryType === 'line'
                          ? ` · Line (${Math.round(
                              computePolylineLengthMeters(selectedFeature.polygon)
                            ).toLocaleString()} m)`
                          : ''}{' '}
                        · {selectedFeature.precinct}
                      </div>
                      <h2 className="text-base font-bold text-studio-ink leading-snug mt-0.5 break-words">
                        {selectedFeature.label}
                      </h2>
                      <div className="mt-0.5 text-[11px] flex flex-wrap items-center gap-x-2 gap-y-0.5">
                        <span className={`font-semibold ${statusTextClass(selectedFeature.status)}`}>
                          {selectedFeature.status}
                        </span>
                        <span aria-hidden="true" className="text-studio-ink-muted">·</span>
                        <span className={priorityTextClass(selectedFeature.priority)}>
                          {selectedFeature.priority} priority
                        </span>
                        <span aria-hidden="true" className="text-studio-ink-muted">·</span>
                        <span className="font-mono text-studio-ink-muted">{selectedFeature.code}</span>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setSelectedFeatureId(null)}
                      className="text-xs text-studio-ink-muted hover:text-studio-ink font-semibold shrink-0"
                    >
                      Clear
                    </button>
                  </div>

                  {/* Live Guests & Today Operational Status Card (when site has active short-stay / arrival / departure) */}
                  {selectedOccupancy && (() => {
                    const panel = operationalPanelClasses(selectedOccupancy);
                    const briefingDate = operationalContext?.briefingDate || todayIso;
                    return (
                      <div className={`border rounded p-3 space-y-2 text-xs ${panel.box}`}>
                        <div className="flex items-center justify-between gap-2">
                          <span className={`font-bold inline-flex items-center gap-1.5 ${panel.title}`}>
                            <Users className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>{getOperationalStatusSummaryLabel(selectedOccupancy)}</span>
                          </span>
                          <span className={`text-[10px] font-semibold ${panel.subtle}`}>
                            Synced with Today &amp; Guests
                          </span>
                        </div>

                        {/* Departures Today with direct Check-Out toggle (Grey) */}
                        {selectedOccupancy.departures.map((dep) => {
                          const depDates = resolveDepartureStayDates(
                            dep,
                            selectedOccupancy.shortStayGuests,
                            briefingDate
                          );
                          return (
                            <div
                              key={dep.id}
                              className="bg-studio-surface border border-studio-border-strong rounded p-2 flex items-center justify-between gap-2"
                            >
                              <div className="min-w-0 space-y-0.5">
                                <div className="text-[10px] font-bold uppercase tracking-wider text-studio-ink-secondary">
                                  Departing Today {dep.departureTime ? `· ${dep.departureTime}` : ''}
                                </div>
                                <div className="font-semibold text-studio-ink truncate">
                                  {dep.guestName}
                                </div>
                                {(depDates.arrivalDate || depDates.departureDate) && (
                                  <div className="text-[10px] font-mono text-studio-ink-secondary flex flex-wrap gap-x-2">
                                    <span>Arrival: {depDates.arrivalDate || '—'}</span>
                                    <span>Departure: {depDates.departureDate || '—'}</span>
                                  </div>
                                )}
                                {dep.checkedOut && dep.checkedOutBy && (
                                  <div className="text-[10px] text-studio-ink-muted">
                                    Checked out by {dep.checkedOutBy}
                                  </div>
                                )}
                              </div>
                              <button
                                type="button"
                                disabled={busyMovementId === dep.id}
                                onClick={() =>
                                  void handleToggleDepartureCheckOut(
                                    dep.id,
                                    !dep.checkedOut,
                                    dep.guestName
                                  )
                                }
                                className={`h-7 px-2.5 rounded border text-[11px] font-semibold whitespace-nowrap shrink-0 ${
                                  dep.checkedOut
                                    ? 'bg-[#475569] border-[#475569] text-white'
                                    : 'bg-studio-muted border-[#94A3B8] text-studio-ink-secondary hover:bg-studio-muted'
                                }`}
                              >
                                {busyMovementId === dep.id
                                  ? 'Saving…'
                                  : dep.checkedOut
                                  ? 'Checked Out'
                                  : 'Check Out'}
                              </button>
                            </div>
                          );
                        })}

                        {/* Arrivals Today with direct Check-In toggle (Orange -> Red once Checked In) */}
                        {selectedOccupancy.arrivals.map((arr) => {
                          const arrDates = resolveArrivalStayDates(
                            arr,
                            selectedOccupancy.shortStayGuests,
                            briefingDate
                          );
                          return (
                            <div
                              key={arr.id}
                              className="bg-studio-surface border border-orange-200 dark:border-orange-800/70 rounded p-2 flex items-center justify-between gap-2"
                            >
                              <div className="min-w-0 space-y-0.5">
                                <div className="text-[10px] font-bold uppercase tracking-wider text-orange-700 dark:text-orange-400">
                                  Arriving Today {arr.arrivalTime ? `· ${arr.arrivalTime}` : ''}
                                </div>
                                <div className="font-semibold text-studio-ink truncate">
                                  {arr.guestName}
                                </div>
                                {(arrDates.arrivalDate || arrDates.departureDate) && (
                                  <div className="text-[10px] font-mono text-orange-800 dark:text-orange-300 flex flex-wrap gap-x-2">
                                    <span>Arrival: {arrDates.arrivalDate || '—'}</span>
                                    <span>Departure: {arrDates.departureDate || '—'}</span>
                                  </div>
                                )}
                                {arr.note && (
                                  <div className="text-[10px] text-studio-ink-secondary line-clamp-2">
                                    {arr.note}
                                  </div>
                                )}
                              </div>
                              <button
                                type="button"
                                disabled={busyMovementId === arr.id}
                                onClick={() =>
                                  void handleToggleArrivalCheckIn(arr.id, !arr.checkedIn, arr.guestName)
                                }
                                className={`h-7 px-2.5 rounded border text-[11px] font-semibold whitespace-nowrap shrink-0 ${
                                  arr.checkedIn
                                    ? 'bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-800/70 text-red-700 dark:text-red-400'
                                    : 'bg-[#EA580C] border-[#EA580C] text-white hover:bg-[#C2410C]'
                                }`}
                              >
                                {busyMovementId === arr.id
                                  ? 'Saving…'
                                  : arr.checkedIn
                                  ? 'Checked In'
                                  : 'Check In'}
                              </button>
                            </div>
                          );
                        })}

                        {/* In-house Short Stay Guests from Guests Tab (Red) — always showing Arrival & Departure dates */}
                        {selectedOccupancy.shortStayGuests.map((guest) => {
                          const stayDates = extractStayArrivalDeparture(guest.stayDates);
                          return (
                            <div
                              key={guest.id}
                              className="bg-studio-surface border border-red-200 dark:border-red-800/70 rounded p-2 space-y-1"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="font-semibold text-studio-ink truncate">
                                  {guest.name}
                                </span>
                                {guest.paxBreakdown && (
                                  <span className="text-[10px] font-mono text-red-700 dark:text-red-400 font-semibold shrink-0">
                                    {guest.paxBreakdown}
                                  </span>
                                )}
                              </div>
                              {guest.groupName && (
                                <div className="text-[10px] font-semibold text-studio-accent-ink">
                                  Group Booking: {guest.groupName}
                                </div>
                              )}
                              <div className="text-[10px] font-mono text-red-800 dark:text-red-300 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800/70 rounded px-1.5 py-0.5 flex flex-wrap gap-x-3 gap-y-0.5">
                                <span>Arrival: {stayDates.arrivalDate || '—'}</span>
                                <span>Departure: {stayDates.departureDate || '—'}</span>
                              </div>
                              {guest.carRego && (
                                <div className="text-[10px] text-studio-ink-muted">
                                  Rego: {guest.carRego}
                                </div>
                              )}
                              {guest.note && (
                                <div className="text-[10px] text-studio-ink-secondary whitespace-pre-wrap">
                                  Note: {guest.note}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    );
                  })()}

                  {/* Quick Feature Action Controls: Mark Done, Mark Priority, Edit, Delete */}
                  <div className="grid grid-cols-2 gap-1.5 text-xs">
                    <button
                      type="button"
                      onClick={() => void handleToggleDone(selectedFeature)}
                      className={`h-8 px-2.5 rounded border font-semibold inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap ${
                        selectedFeature.status === 'Completed'
                          ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800/70 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-100 dark:hover:bg-emerald-950/60'
                          : 'bg-studio-surface border-studio-border text-studio-ink hover:border-emerald-600 dark:hover:border-emerald-500 hover:text-emerald-700 dark:hover:text-emerald-400'
                      }`}
                    >
                      {selectedFeature.status === 'Completed' ? (
                        <>
                          <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Done (Reopen)</span>
                        </>
                      ) : (
                        <>
                          <Circle className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Mark Done</span>
                        </>
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => void handleTogglePriority(selectedFeature)}
                      className={`h-8 px-2.5 rounded border font-semibold inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap ${
                        isHighPriority(selectedFeature.priority)
                          ? 'bg-orange-50 dark:bg-orange-950/40 border-orange-200 dark:border-orange-800/70 text-orange-700 dark:text-orange-400 hover:bg-orange-100 dark:hover:bg-orange-950/60'
                          : 'bg-studio-surface border-studio-border text-studio-ink hover:border-[#C2410C] hover:text-orange-700 dark:hover:text-orange-400'
                      }`}
                    >
                      <Flag className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>
                        {isHighPriority(selectedFeature.priority)
                          ? `${selectedFeature.priority} Priority`
                          : 'Mark Priority'}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => openEditFeatureForm(selectedFeature)}
                      className="h-8 px-2.5 rounded border border-studio-border-strong bg-studio-muted/60 hover:bg-studio-muted text-studio-ink font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
                    >
                      <Edit3 className="w-3.5 h-3.5 text-studio-accent-ink" aria-hidden="true" />
                      <span>Edit Feature</span>
                    </button>

                    {confirmInspectorDelete ? (
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => void handleDeleteUnifiedFeature(selectedFeature)}
                          className="flex-1 h-8 px-2 rounded bg-[#B91C1C] hover:bg-[#991B1B] text-white text-[11px] font-semibold"
                        >
                          Confirm
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmInspectorDelete(false)}
                          className="h-8 px-2 rounded border border-studio-border bg-studio-surface text-studio-ink-secondary text-[11px] font-semibold"
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmInspectorDelete(true)}
                        className="h-8 px-2.5 rounded border border-red-200 dark:border-red-800/70 bg-red-50 dark:bg-red-950/40 hover:bg-red-100 dark:hover:bg-red-950/60 text-red-700 dark:text-red-400 font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
                      >
                        <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Delete Feature</span>
                      </button>
                    )}
                  </div>

                  {/* Assigned Schedule Summary Banner */}
                  <div className="bg-studio-muted/60 border border-studio-border rounded px-3 py-2 flex items-center justify-between gap-2 text-[11px]">
                    <div className="inline-flex items-center gap-1.5 text-studio-ink font-medium">
                      <Calendar className="w-3.5 h-3.5 text-studio-accent-ink" aria-hidden="true" />
                      <span>
                        {formatFeatureScheduleLabel(
                          selectedFeature.startDate,
                          selectedFeature.endDate
                        )}
                      </span>
                    </div>
                    <span
                      className={`font-semibold ${
                        getFeatureScheduleState(
                          selectedFeature.startDate,
                          selectedFeature.endDate,
                          mapViewDate
                        ) === 'always'
                          ? 'text-studio-ink-muted'
                          : getFeatureScheduleState(
                              selectedFeature.startDate,
                              selectedFeature.endDate,
                              mapViewDate
                            ) === 'active'
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : 'text-amber-700 dark:text-amber-400'
                      }`}
                    >
                      {getFeatureScheduleState(
                        selectedFeature.startDate,
                        selectedFeature.endDate,
                        mapViewDate
                      ) === 'always'
                        ? 'Visible until removed'
                        : getFeatureScheduleState(
                            selectedFeature.startDate,
                            selectedFeature.endDate,
                            mapViewDate
                          ) === 'active'
                        ? `Active on ${mapViewDate}`
                        : `Hidden on ${mapViewDate}`}
                    </span>
                  </div>

                  {/* Collated Water Shutoff Valves Card for Selected Park Site */}
                  {selectedSitePlumbing && (
                    <div className="rounded border border-sky-200 dark:border-sky-800/70 bg-sky-50 dark:bg-sky-950/40 px-3 py-2 space-y-1.5 text-[11px]">
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1 font-bold text-sky-700 dark:text-sky-400">
                          <Droplets className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Water Isolation Valves</span>
                        </span>
                        {selectedSitePlumbing.shutoffZone && (
                          <span className="text-[10px] font-semibold text-sky-900 dark:text-sky-300 truncate max-w-[180px]">
                            {selectedSitePlumbing.shutoffZone.name}
                          </span>
                        )}
                      </div>
                      <div className="flex flex-wrap gap-1">
                        {selectedSitePlumbing.subValves.map((v) => (
                          <button
                            key={v.id}
                            type="button"
                            onClick={() => {
                              setShowPlumbingLayer(true);
                              handleSelectPlumbingItem({ kind: 'valve', valve: v });
                            }}
                            className="px-2 py-0.5 rounded bg-yellow-50 dark:bg-amber-950/45 border border-amber-300 dark:border-amber-700 hover:bg-amber-200 dark:hover:bg-amber-900/60 text-amber-800 dark:text-amber-300 text-[10px] font-bold"
                          >
                            {v.code} ({v.valveType})
                          </button>
                        ))}
                        {selectedSitePlumbing.mainStopValves.map((sv) => (
                          <button
                            key={sv.id}
                            type="button"
                            onClick={() => {
                              setShowPlumbingLayer(true);
                              handleSelectPlumbingItem({ kind: 'valve', valve: sv });
                            }}
                            className="px-2 py-0.5 rounded bg-sky-100 dark:bg-sky-950/60 border border-sky-300 dark:border-sky-700 hover:bg-sky-200 dark:hover:bg-sky-900/60 text-sky-700 dark:text-sky-400 text-[10px] font-bold"
                          >
                            {sv.code} (100mm Main)
                          </button>
                        ))}
                      </div>
                      {selectedSitePlumbing.shutoffZone && (
                        <p className="text-[10.5px] text-sky-900/90 dark:text-sky-300/90 leading-snug">
                          {selectedSitePlumbing.shutoffZone.isolationProcedure}
                        </p>
                      )}
                    </div>
                  )}

                  {/* Quick Priority & Status Selectors */}
                  <div className="grid grid-cols-2 gap-2 text-xs">
                    <label className="space-y-0.5">
                      <span className="text-[10px] font-semibold uppercase tracking-wider text-studio-ink-muted">
                        Status
                      </span>
                      <select
                        value={selectedFeature.status}
                        onChange={(e) =>
                          void handleUpdateUnifiedFeature(selectedFeature, {
                            code: selectedFeature.code,
                            label: selectedFeature.label,
                            categoryOrType: selectedFeature.categoryOrType,
                            status: e.target.value as ParkBaseFeatureStatus,
                            priority: selectedFeature.priority,
                            geometryType: selectedFeature.geometryType,
                            polygon: selectedFeature.polygon,
                            startDate: selectedFeature.startDate,
                            endDate: selectedFeature.endDate,
                            lat: selectedFeature.lat,
                            lng: selectedFeature.lng,
                            precinct: selectedFeature.precinct,
                            notes: selectedFeature.notes,
                          })
                        }
                        className="w-full h-7 px-2 rounded border border-studio-border bg-studio-surface text-[11px] font-semibold text-studio-ink"
                      >
                        {(selectedFeature.kind === 'custom'
                          ? PARK_WORKS_FEATURE_STATUSES
                          : PARK_BASE_FEATURE_STATUSES
                        ).map((s) => (
                          <option key={s} value={s}>
                            {s}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="space-y-0.5">
                      <span className="text-[10px] font-semibold uppercase tracking-wider text-studio-ink-muted">
                        Priority Level
                      </span>
                      <select
                        value={selectedFeature.priority}
                        onChange={(e) =>
                          void handleUpdateUnifiedFeature(selectedFeature, {
                            code: selectedFeature.code,
                            label: selectedFeature.label,
                            categoryOrType: selectedFeature.categoryOrType,
                            status: selectedFeature.status,
                            priority: e.target.value as ParkWorksPriority,
                            geometryType: selectedFeature.geometryType,
                            polygon: selectedFeature.polygon,
                            startDate: selectedFeature.startDate,
                            endDate: selectedFeature.endDate,
                            lat: selectedFeature.lat,
                            lng: selectedFeature.lng,
                            precinct: selectedFeature.precinct,
                            notes: selectedFeature.notes,
                          })
                        }
                        className="w-full h-7 px-2 rounded border border-studio-border bg-studio-surface text-[11px] font-semibold text-studio-ink"
                      >
                        {PARK_WORKS_PRIORITIES.map((p) => (
                          <option key={p} value={p}>
                            {p}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>

                  {/* Coordinates & Details Box */}
                  <div className="bg-studio-muted/60 border border-studio-border rounded p-3 space-y-2 text-xs">
                    <div className="flex items-center justify-between text-[11px] text-studio-ink-muted">
                      <span className="inline-flex items-center gap-1 font-semibold text-studio-accent-ink">
                        <Compass className="w-3.5 h-3.5" aria-hidden="true" />
                        {selectedFeature.geometryType === 'area'
                          ? `Area Centroid (${selectedFeature.polygon.length} corners)`
                          : selectedFeature.kind === 'custom'
                          ? 'Custom Feature GPS'
                          : selectedFeature.isControlPoint
                          ? 'Verified GPS Control Point (GCP)'
                          : 'Georeferenced Site GPS (TPS)'}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          handleCopyCoordinates(
                            selectedFeature.id,
                            selectedFeature.label,
                            selectedFeature.lat,
                            selectedFeature.lng,
                            selectedFeature.dms
                          )
                        }
                        className="inline-flex items-center gap-1 text-studio-accent-ink hover:underline font-semibold"
                      >
                        {copiedId === selectedFeature.id ? (
                          <>
                            <Check className="w-3 h-3 text-emerald-700 dark:text-emerald-400" aria-hidden="true" />
                            <span className="text-emerald-700 dark:text-emerald-400">Copied</span>
                          </>
                        ) : (
                          <>
                            <Copy className="w-3 h-3" aria-hidden="true" />
                            <span>Copy</span>
                          </>
                        )}
                      </button>
                    </div>
                    <div className="font-mono tabular-nums text-[11px] text-studio-ink bg-studio-surface px-2 py-1 rounded border border-studio-border">
                      {selectedFeature.dms}
                    </div>
                    <div className="font-mono tabular-nums text-[11px] text-studio-ink-muted flex justify-between">
                      <span>Lat: {selectedFeature.lat.toFixed(6)}</span>
                      <span>Lng: {selectedFeature.lng.toFixed(6)}</span>
                    </div>

                    {selectedFeature.notes && (
                      <p className="text-[11px] text-studio-ink-secondary pt-1.5 border-t border-studio-border whitespace-pre-wrap leading-relaxed">
                        {selectedFeature.notes}
                      </p>
                    )}

                    {selectedFeature.kind === 'park' && selectedFeature.isModifiedOverride && (
                      <div className="pt-1.5 border-t border-studio-border flex items-center justify-between gap-2 text-[11px]">
                        <span className="text-studio-ink-muted truncate">
                          Edited by {selectedFeature.updatedByName ?? 'Staff'}
                        </span>
                        <button
                          type="button"
                          onClick={() => void handleRestoreParkFeature(selectedFeature.id)}
                          className="inline-flex items-center gap-1 font-semibold text-studio-accent-ink hover:underline shrink-0"
                        >
                          <RotateCcw className="w-3 h-3" aria-hidden="true" />
                          <span>Reset to Original</span>
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Attached Planning & Works Notes */}
                  <div className="space-y-2.5 pt-1">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-xs font-bold text-studio-ink">
                        Planning &amp; Works Notes ({selectedFeatureNotes.length})
                      </h3>
                      <button
                        type="button"
                        onClick={openAddNoteForm}
                        className="h-7 px-2.5 rounded bg-studio-accent hover:bg-studio-accent-hover text-white text-[11px] font-semibold inline-flex items-center gap-1 whitespace-nowrap shrink-0"
                      >
                        <MessageSquarePlus className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Add Note</span>
                      </button>
                    </div>

                    {showNoteForm && (
                      <form
                        onSubmit={(e) => void handleSaveNote(e)}
                        className="bg-studio-muted/60 border border-studio-border-strong rounded p-3 space-y-2.5 text-xs"
                      >
                        <div className="flex items-center justify-between">
                          <span className="font-bold text-studio-ink">
                            {editingNoteId
                              ? 'Edit Planning Note'
                              : `New Note on ${selectedFeature.code}`}
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              setShowNoteForm(false);
                              setEditingNoteId(null);
                            }}
                            className="text-studio-ink-muted hover:text-studio-ink"
                            aria-label="Cancel note"
                          >
                            <X className="w-3.5 h-3.5" aria-hidden="true" />
                          </button>
                        </div>

                        <input
                          type="text"
                          required
                          maxLength={160}
                          value={noteTitleDraft}
                          onChange={(e) => setNoteTitleDraft(e.target.value)}
                          placeholder="Short title (e.g. Replace power head, Trim overhanging branch)…"
                          className="w-full h-8 px-2.5 rounded border border-studio-border bg-studio-surface text-studio-ink"
                        />

                        <div className="grid grid-cols-2 gap-2">
                          <select
                            aria-label="Work type"
                            value={noteTypeDraft}
                            onChange={(e) => setNoteTypeDraft(e.target.value as ParkWorksNoteType)}
                            className="h-7 px-2 rounded border border-studio-border bg-studio-surface text-[11px] text-studio-ink"
                          >
                            {PARK_WORKS_NOTE_TYPES.map((t) => (
                              <option key={t} value={t}>
                                {t}
                              </option>
                            ))}
                          </select>
                          <select
                            aria-label="Note status"
                            value={noteStatusDraft}
                            onChange={(e) =>
                              setNoteStatusDraft(e.target.value as ParkWorksNoteStatus)
                            }
                            className="h-7 px-2 rounded border border-studio-border bg-studio-surface text-[11px] text-studio-ink"
                          >
                            {PARK_WORKS_NOTE_STATUSES.map((s) => (
                              <option key={s} value={s}>
                                {s}
                              </option>
                            ))}
                          </select>
                          <select
                            aria-label="Note priority"
                            value={notePriorityDraft}
                            onChange={(e) =>
                              setNotePriorityDraft(e.target.value as ParkWorksPriority)
                            }
                            className="h-7 px-2 rounded border border-studio-border bg-studio-surface text-[11px] text-studio-ink"
                          >
                            {PARK_WORKS_PRIORITIES.map((p) => (
                              <option key={p} value={p}>
                                Priority: {p}
                              </option>
                            ))}
                          </select>
                          <input
                            type="date"
                            aria-label="Target date"
                            value={noteTargetDateDraft}
                            onChange={(e) => setNoteTargetDateDraft(e.target.value)}
                            className="h-7 px-2 rounded border border-studio-border bg-studio-surface text-[11px] font-mono text-studio-ink"
                          />
                        </div>

                        <textarea
                          rows={3}
                          required
                          maxLength={6000}
                          value={noteBodyDraft}
                          onChange={(e) => setNoteBodyDraft(e.target.value)}
                          placeholder="Works instructions, observations, parts required, or contractor notes…"
                          className="w-full p-2 rounded border border-studio-border bg-studio-surface text-studio-ink resize-y"
                        />

                        <div className="flex items-center gap-2">
                          <button
                            type="submit"
                            disabled={savingNote}
                            className="flex-1 h-7 px-3 rounded bg-studio-accent hover:bg-studio-accent-hover disabled:opacity-50 text-white text-[11px] font-semibold"
                          >
                            {savingNote ? 'Saving…' : 'Save Note'}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setShowNoteForm(false);
                              setEditingNoteId(null);
                            }}
                            className="h-7 px-2.5 rounded border border-studio-border bg-studio-surface text-[11px] font-semibold text-studio-ink-secondary"
                          >
                            Cancel
                          </button>
                        </div>
                      </form>
                    )}

                    {selectedFeatureNotes.length === 0 ? (
                      <div className="border border-dashed border-studio-border rounded p-3 text-center text-[11px] text-studio-ink-muted">
                        No planning or works notes attached to {selectedFeature.code} yet.
                      </div>
                    ) : (
                      <div className="space-y-2">
                        {selectedFeatureNotes.map((note) => (
                          <div
                            key={note.id}
                            className="border border-studio-border rounded p-2.5 bg-studio-surface space-y-1.5 text-xs"
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="font-semibold text-studio-ink leading-snug">
                                {note.title}
                              </div>
                              <select
                                aria-label={`Status for ${note.title}`}
                                value={note.status}
                                onChange={(e) =>
                                  void handleQuickNoteStatus(
                                    note,
                                    e.target.value as ParkWorksNoteStatus
                                  )
                                }
                                className={`h-6 px-1.5 rounded border border-studio-border bg-studio-muted/60 text-[10px] font-semibold shrink-0 ${statusTextClass(
                                  note.status
                                )}`}
                              >
                                {PARK_WORKS_NOTE_STATUSES.map((s) => (
                                  <option key={s} value={s}>
                                    {s}
                                  </option>
                                ))}
                              </select>
                            </div>

                            <div className="text-[11px] text-studio-ink-muted flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                              <span>{note.workType}</span>
                              <span aria-hidden="true">·</span>
                              <span className={priorityTextClass(note.priority)}>
                                {note.priority}
                              </span>
                              {note.targetDate && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span className="font-mono tabular-nums">
                                    Target {note.targetDate}
                                  </span>
                                </>
                              )}
                            </div>

                            <p className="text-[11px] text-studio-ink-secondary whitespace-pre-wrap leading-relaxed">
                              {note.body}
                            </p>

                            <div className="pt-1 border-t border-studio-border flex items-center justify-between gap-2 text-[10px] text-studio-ink-muted">
                              <span className="truncate">
                                {note.createdByName} · {formatShortDateTime(note.updatedAt)}
                              </span>
                              <div className="flex items-center gap-2 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => openEditNoteForm(note)}
                                  className="font-semibold text-studio-accent-ink hover:underline"
                                >
                                  Edit
                                </button>
                                <button
                                  type="button"
                                  onClick={() => void handleDeleteNote(note)}
                                  className="font-semibold text-red-700 dark:text-red-400 hover:underline"
                                >
                                  Delete
                                </button>
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              ) : (
                <div className="p-5 border-b border-studio-border text-center space-y-2">
                  <MapPin className="w-5 h-5 text-studio-accent-ink mx-auto" aria-hidden="true" />
                  <h3 className="text-xs font-bold text-studio-ink">
                    Select Any Site, Area, or Add a Feature
                  </h3>
                  <p className="text-[11px] text-studio-ink-muted leading-relaxed">
                    Click any site to inspect live Guests/Today check-in &amp; check-out status,
                    mark works done, assign start/finish dates, or draw point &amp; area features.
                  </p>
                </div>
              )}

              {/* Quick Entrances 1–6 Jump Bar */}
              <div className="px-4 py-2.5 bg-studio-muted/60 border-b border-studio-border shrink-0 space-y-1.5">
                <div className="text-[10px] font-bold uppercase tracking-wider text-studio-ink-muted">
                  Jump to Entrance
                </div>
                <div className="grid grid-cols-3 gap-1.5">
                  {[...BRIDPORT_ENTRANCE_GCPS].reverse().map((ent) => {
                    const feature = featureById.get(ent.id);
                    if (!feature) return null;
                    const active = selectedFeature?.id === ent.id;
                    return (
                      <button
                        key={ent.id}
                        type="button"
                        onClick={() => handleSelectFeature(feature, 18)}
                        className={`h-7 px-2 rounded border text-[11px] font-mono font-bold transition-colors ${
                          active
                            ? 'bg-studio-accent border-studio-accent text-white'
                            : 'bg-studio-surface border-studio-border text-studio-ink hover:bg-studio-muted'
                        }`}
                      >
                        {feature.code}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Compact Directory */}
              <div className="divide-y divide-studio-border max-h-[420px] overflow-y-auto lg:max-h-none lg:overflow-visible">
                {filteredCustomOnMap.length > 0 && (
                  <div>
                    <div className="px-4 py-1.5 bg-amber-50 dark:bg-amber-950/40 border-b border-amber-200 dark:border-amber-800/70 text-[10px] font-bold uppercase tracking-wider text-amber-800 dark:text-amber-300">
                      Custom Points &amp; Areas ({filteredCustomOnMap.length})
                    </div>
                    <div className="divide-y divide-studio-border">
                      {filteredCustomOnMap.map((cf) => {
                        const isSelected = selectedFeature?.id === cf.id;
                        const noteCount = notesByFeatureId.get(cf.id)?.length ?? 0;
                        return (
                          <button
                            key={cf.id}
                            type="button"
                            onClick={() => handleSelectFeature(cf)}
                            className={`w-full px-4 py-2 text-left flex items-center justify-between gap-2 transition-colors ${
                              isSelected ? 'bg-studio-accent-tint' : 'hover:bg-studio-surface-hover'
                            }`}
                          >
                            <div className="min-w-0">
                              <div
                                className={`text-xs font-semibold truncate ${
                                  cf.status === 'Completed'
                                    ? 'line-through text-studio-ink-muted'
                                    : 'text-studio-ink'
                                }`}
                              >
                                <span
                                  className={`font-mono mr-1.5 ${
                                    cf.geometryType === 'area'
                                      ? 'text-teal-700 dark:text-teal-400'
                                      : cf.geometryType === 'line'
                                      ? 'text-sky-600 dark:text-sky-400'
                                      : 'text-amber-600 dark:text-amber-400'
                                  }`}
                                >
                                  {cf.code}
                                </span>
                                {cf.label}
                              </div>
                              <div className="text-[10px] text-studio-ink-muted truncate">
                                {cf.geometryType === 'area'
                                  ? 'Area'
                                  : cf.geometryType === 'line'
                                  ? `Line (~${Math.round(
                                      computePolylineLengthMeters(cf.polygon)
                                    ).toLocaleString()} m)`
                                  : 'Point'}{' '}
                                · {cf.categoryOrType} ·{' '}
                                {formatFeatureScheduleLabel(cf.startDate, cf.endDate)}
                                {noteCount > 0 ? ` · ${noteCount} note${noteCount === 1 ? '' : 's'}` : ''}
                              </div>
                            </div>
                            <span className={`text-[10px] shrink-0 ${priorityTextClass(cf.priority)}`}>
                              {cf.priority}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {filteredParkOnMap.length === 0 && filteredCustomOnMap.length === 0 ? (
                  <div className="p-6 text-center text-xs text-studio-ink-muted">
                    No park features match the current filter.
                  </div>
                ) : (
                  filteredParkOnMap.map((feature) => {
                    const isSelected = selectedFeature?.id === feature.id;
                    const noteCount = notesByFeatureId.get(feature.id)?.length ?? 0;
                    const occ = operationalOverlay.byFeatureId.get(feature.id);
                    return (
                      <button
                        key={feature.id}
                        type="button"
                        onClick={() => handleSelectFeature(feature)}
                        className={`w-full px-4 py-2 text-left flex items-center justify-between gap-2 transition-colors ${
                          isSelected ? 'bg-studio-accent-tint' : 'hover:bg-studio-surface-hover'
                        }`}
                      >
                        <div className="min-w-0">
                          <div
                            className={`text-xs font-semibold truncate ${
                              feature.status === 'Completed'
                                ? 'line-through text-studio-ink-muted'
                                : 'text-studio-ink'
                            }`}
                          >
                            {feature.label}
                          </div>
                          <div className="text-[10px] text-studio-ink-muted truncate">
                            {occ ? (
                              <span className="font-semibold text-teal-700 dark:text-teal-400">
                                {getOperationalStatusSummaryLabel(occ)}
                              </span>
                            ) : (
                              <span className="font-mono tabular-nums">
                                {feature.lat.toFixed(5)}, {feature.lng.toFixed(5)}
                              </span>
                            )}
                            {isHighPriority(feature.priority) && (
                              <span className={`ml-1.5 ${priorityTextClass(feature.priority)}`}>
                                · {feature.priority}
                              </span>
                            )}
                            {noteCount > 0 && (
                              <span className="font-semibold text-amber-600 dark:text-amber-400">
                                {' '}
                                · {noteCount} note{noteCount === 1 ? '' : 's'}
                              </span>
                            )}
                          </div>
                        </div>
                        <span
                          className={`text-[10px] font-medium shrink-0 ${
                            feature.status === 'Completed'
                              ? 'text-emerald-700 dark:text-emerald-400 font-semibold'
                              : 'text-studio-ink-muted'
                          }`}
                        >
                          {feature.status === 'Completed' ? 'Done' : feature.categoryOrType}
                        </span>
                      </button>
                    );
                  })
                )}
              </div>
            </div>
          </div>

          {aiPlannerOpen && (
            <ParkMapAiPlanner
              open={aiPlannerOpen}
              onClose={() => setAiPlannerOpen(false)}
              userId={activeIdentity.id}
              propertyId={activePropertyId}
              propertyName={activeProperty?.name ?? 'Bridport Seaside Caravan Park'}
              todayIso={todayIso}
              selectedFeature={selectedFeature}
              allParkFeatures={unifiedFeatures}
              customFeatures={customFeatures}
              notes={notes}
              occupancyByFeatureId={operationalOverlay.byFeatureId}
              plumbingSummary={plumbingAiSummary}
              onApplyAction={handleApplyAiAction}
              onPreviewLocation={handlePreviewAiLocation}
              onSendPlanToPdf={handleSendAiPlanToPdf}
            />
          )}
        </div>
      )}

      {/* TAB 2: EDITABLE & DOWNLOADABLE FEATURE LIST */}
      {activeTab === 'list' && (
        <ParkFeatureListPanel
          features={unifiedFeatures}
          deletedParkFeatures={deletedParkFeatures}
          notesByFeatureId={notesByFeatureId}
          occupancyByFeatureId={operationalOverlay.byFeatureId}
          briefingDate={operationalContext?.briefingDate || todayIso}
          mapViewDate={mapViewDate}
          onToggleDone={handleToggleDone}
          onTogglePriority={handleTogglePriority}
          onUpdateFeature={handleUpdateUnifiedFeature}
          onDeleteFeature={handleDeleteUnifiedFeature}
          onRestoreParkFeature={handleRestoreParkFeature}
          onCreateFeatureDirect={handleCreateFeatureDirect}
          onBulkUpdate={handleBulkUpdate}
          onBulkDelete={handleBulkDelete}
          onLocateOnMap={(feature) => {
            setActiveTab('map');
            if (!isFeatureVisibleOnDate(feature.startDate, feature.endDate, mapViewDate)) {
              setShowAllDatesOnMap(true);
            }
            handleSelectFeature(
              feature,
              feature.geometryType === 'area' || feature.geometryType === 'line' ? 18 : 19
            );
          }}
          onStartPlaceOnMap={beginAddPointFeature}
          onStartDrawAreaOnMap={beginDrawAreaFeature}
          onStartDrawLineOnMap={beginDrawLineFeature}
          onNotify={notify}
        />
      )}

      {/* TAB 2B: DEDICATED ANNUAL SITES MANAGER */}
      {activeTab === 'annual-sites' && (
        <ParkAnnualSitesTab
          annualSites={annualSiteFeatures}
          convertibleParkSites={convertibleParkSites}
          notesByFeatureId={notesByFeatureId}
          propertyName={activeProperty?.name ?? 'Bridport Seaside Caravan Park'}
          canEdit={Boolean(firebaseUser)}
          onCreateAnnualSite={async (input) => {
            await handleCreateFeatureDirect({
              code: input.code,
              label: input.label,
              featureType: 'Annual Site',
              status: input.status,
              priority: input.priority,
              geometryType: 'point',
              polygon: [],
              startDate: '',
              endDate: '',
              lat: input.lat,
              lng: input.lng,
              precinct: input.precinct,
              notes: input.notes,
            });
          }}
          onUpdateFeature={handleUpdateUnifiedFeature}
          onDeleteFeature={handleDeleteUnifiedFeature}
          onRestoreParkFeature={handleRestoreParkFeature}
          onLocateOnMap={(feature) => {
            setActiveTab('map');
            if (
              categoryFilter !== 'All' &&
              categoryFilter !== 'All Sites' &&
              categoryFilter !== 'Annual Site'
            ) {
              setCategoryFilter('All');
            }
            if (!isFeatureVisibleOnDate(feature.startDate, feature.endDate, mapViewDate)) {
              setShowAllDatesOnMap(true);
            }
            handleSelectFeature(feature, 19);
          }}
          onStartPlaceAnnualSiteOnMap={beginAddAnnualSiteOnMap}
          onNotify={notify}
        />
      )}

      {/* TAB 3: PLANNING & WORKS NOTES LOG */}
      {activeTab === 'notes' && (
        <div className="lg:flex-1 lg:overflow-y-auto p-3 sm:p-5">
          <div className="max-w-6xl mx-auto space-y-4">
            <div className="bg-studio-surface border border-studio-border rounded-md p-3.5 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="search"
                  value={logSearch}
                  onChange={(e) => setLogSearch(e.target.value)}
                  placeholder="Search notes, sites, work types, authors…"
                  className="h-8 w-64 px-2.5 rounded border border-studio-border text-xs text-studio-ink"
                />
                <select
                  aria-label="Filter note status"
                  value={logStatusFilter}
                  onChange={(e) => setLogStatusFilter(e.target.value)}
                  className="h-8 px-2 rounded border border-studio-border bg-studio-surface text-xs text-studio-ink"
                >
                  <option value="All">All Statuses</option>
                  {PARK_WORKS_NOTE_STATUSES.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
                <select
                  aria-label="Filter note priority"
                  value={logPriorityFilter}
                  onChange={(e) => setLogPriorityFilter(e.target.value)}
                  className="h-8 px-2 rounded border border-studio-border bg-studio-surface text-xs text-studio-ink"
                >
                  <option value="All">All Priorities</option>
                  {PARK_WORKS_PRIORITIES.map((p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  ))}
                </select>
              </div>
              <span className="font-mono tabular-nums text-[11px] text-studio-ink-muted">
                {filteredLogNotes.length} note{filteredLogNotes.length === 1 ? '' : 's'}
              </span>
            </div>

            <div className="bg-studio-surface border border-studio-border rounded-md overflow-hidden">
              <div className="px-4 py-2.5 bg-studio-muted/60 border-b border-studio-border">
                <h2 className="text-xs font-bold uppercase tracking-wider text-studio-ink">
                  Site &amp; Feature Planning Notes ({filteredLogNotes.length})
                </h2>
              </div>
              {filteredLogNotes.length === 0 ? (
                <div className="p-6 text-center text-xs text-studio-ink-muted">
                  No planning notes recorded yet. Click any site, entrance, cabin, facility, or
                  works feature on the map to attach a note.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead>
                      <tr className="bg-studio-muted/60 border-b border-studio-border text-[11px] text-studio-ink-muted">
                        <th className="px-4 py-2 font-semibold">Feature / Site</th>
                        <th className="px-3 py-2 font-semibold">Note &amp; Details</th>
                        <th className="px-3 py-2 font-semibold">Work Type</th>
                        <th className="px-3 py-2 font-semibold">Status</th>
                        <th className="px-3 py-2 font-semibold">Priority</th>
                        <th className="px-3 py-2 font-semibold">Target Date</th>
                        <th className="px-4 py-2 font-semibold text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-studio-border">
                      {filteredLogNotes.map((note) => {
                        const siteOcc = operationalOverlay.byFeatureId.get(note.featureId);
                        const stayEntries = siteOcc
                          ? buildShortStayNoteEntries(
                              siteOcc,
                              operationalContext?.briefingDate || todayIso
                            )
                          : [];
                        return (
                        <tr key={note.id} className="hover:bg-studio-surface-hover align-top">
                          <td className="px-4 py-2.5 whitespace-nowrap">
                            <div className="font-semibold text-studio-ink">{note.featureLabel}</div>
                            <div className="text-[10px] font-mono text-studio-ink-muted">
                              {note.featureCode}
                            </div>
                            {stayEntries.length > 0 && (
                              <div className="mt-1 space-y-0.5">
                                {stayEntries.map((entry) => (
                                  <div
                                    key={entry.id}
                                    className="text-[10px] font-mono text-red-700 dark:text-red-400 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800/70 rounded px-1.5 py-0.5 max-w-[230px] truncate"
                                    title={entry.formattedSummary}
                                  >
                                    {entry.guestName} ·{' '}
                                    {formatArrivalDepartureLabel({
                                      arrivalDate: entry.arrivalDate,
                                      departureDate: entry.departureDate,
                                    })}
                                  </div>
                                ))}
                              </div>
                            )}
                          </td>
                          <td className="px-3 py-2.5 max-w-md">
                            <div className="font-semibold text-studio-ink">{note.title}</div>
                            <div className="text-[11px] text-studio-ink-secondary mt-0.5 whitespace-pre-wrap">
                              {note.body}
                            </div>
                            <div className="text-[10px] text-studio-ink-muted mt-1">
                              {note.createdByName} · {formatShortDateTime(note.updatedAt)}
                            </div>
                          </td>
                          <td className="px-3 py-2.5 text-studio-ink-secondary whitespace-nowrap">
                            {note.workType}
                          </td>
                          <td className="px-3 py-2.5 whitespace-nowrap">
                            <select
                              aria-label={`Status for ${note.title}`}
                              value={note.status}
                              onChange={(e) =>
                                void handleQuickNoteStatus(
                                  note,
                                  e.target.value as ParkWorksNoteStatus
                                )
                              }
                              className={`h-7 px-1.5 rounded border border-studio-border bg-studio-surface text-[11px] font-semibold ${statusTextClass(
                                note.status
                              )}`}
                            >
                              {PARK_WORKS_NOTE_STATUSES.map((s) => (
                                <option key={s} value={s}>
                                  {s}
                                </option>
                              ))}
                            </select>
                          </td>
                          <td
                            className={`px-3 py-2.5 whitespace-nowrap ${priorityTextClass(
                              note.priority
                            )}`}
                          >
                            {note.priority}
                          </td>
                          <td className="px-3 py-2.5 font-mono tabular-nums text-studio-ink-secondary whitespace-nowrap">
                            {note.targetDate || '—'}
                          </td>
                          <td className="px-4 py-2.5 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => handleJumpToFeatureById(note.featureId)}
                                className="font-semibold text-studio-accent-ink hover:underline"
                              >
                                View on Map
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleDeleteNote(note)}
                                className="font-semibold text-red-700 dark:text-red-400 hover:underline"
                              >
                                Delete
                              </button>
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
        </div>
      )}

      {/* TAB 4: PARK MAP GRAPHIC REFERENCE (Map5d.png + Verified GPS Control Points) */}
      {activeTab === 'graphic' && (
        <div className="flex flex-col lg:flex-1 lg:min-h-0 lg:overflow-y-auto bg-studio-canvas">
          <div className="bg-[#0F172A] flex flex-col shrink-0">
            <div className="bg-slate-900 border-b border-slate-800 px-5 py-3 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-bold text-white flex items-center gap-2">
                  <Layers className="w-4 h-4 text-cyan-400" aria-hidden="true" />
                  <span>Bridport Seaside Caravan Park — Official Park Layout Graphic</span>
                </h2>
                <p className="text-xs text-slate-400">
                  Georeferenced to Google Maps via {BRIDPORT_ALL_GCPS.length} verified GPS control
                  points (2D Thin-Plate Spline).
                </p>
              </div>
              <div className="flex items-center gap-1.5 bg-slate-800 p-1 rounded border border-slate-700 flex-wrap">
                <button
                  type="button"
                  onClick={() => setShowGraphicPlumbingOverlay((v) => !v)}
                  className={`h-7 px-2.5 rounded text-xs font-semibold inline-flex items-center gap-1 transition-colors ${
                    showGraphicPlumbingOverlay
                      ? 'bg-[#0369A1] text-white'
                      : 'bg-slate-700 hover:bg-slate-600 text-slate-200'
                  }`}
                >
                  <Droplets className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Plumbing Overlay: {showGraphicPlumbingOverlay ? 'ON' : 'OFF'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowPlumbingPdfModal(true)}
                  className="h-7 px-2.5 rounded bg-slate-700 hover:bg-slate-600 text-white text-xs font-semibold inline-flex items-center gap-1"
                >
                  <FileText className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Source Scan PDF</span>
                </button>
                <button
                  type="button"
                  onClick={() => setGraphicZoom((z) => Math.min(2.5, z + 0.25))}
                  className="h-7 px-2.5 rounded bg-slate-700 hover:bg-slate-600 text-white text-xs font-semibold inline-flex items-center gap-1"
                >
                  <ZoomIn className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Zoom In</span>
                </button>
                <button
                  type="button"
                  onClick={() => setGraphicZoom((z) => Math.max(0.75, z - 0.25))}
                  className="h-7 px-2.5 rounded bg-slate-700 hover:bg-slate-600 text-white text-xs font-semibold inline-flex items-center gap-1"
                >
                  <ZoomOut className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Zoom Out</span>
                </button>
                <button
                  type="button"
                  onClick={() => setGraphicZoom(1)}
                  className="h-7 px-2.5 rounded bg-slate-700 hover:bg-slate-600 text-white text-xs font-semibold"
                >
                  Reset
                </button>
              </div>
            </div>

            <div className="overflow-auto p-6 flex items-center justify-center max-h-[68vh]">
              <div
                style={{ transform: `scale(${graphicZoom})`, transformOrigin: 'center center' }}
                className="relative transition-transform duration-200 shadow-2xl rounded-lg overflow-hidden border border-slate-700 bg-black/40 max-w-6xl"
              >
                <img
                  src="/assets/aistudio/Map5d_daddb236.webp"
                  alt="Bridport Seaside Caravan Park Official Map Graphic"
                  className="w-full h-auto object-contain max-h-[62vh] block"
                />
                {showGraphicPlumbingOverlay && (
                  <svg
                    viewBox="0 0 266 100"
                    preserveAspectRatio="none"
                    className="absolute inset-0 w-full h-full pointer-events-none"
                    aria-label="Scaled Bridport Park Plumbing Mains Overlay"
                  >
                    {/* Branch pipes */}
                    {plumbingNetwork.pipes.filter((p) => p.kind !== 'main-100mm').map((pipe) => (
                      <polyline
                        key={`g-pipe-${pipe.id}`}
                        points={pipe.points
                          .map((pt) => `${(pt.graphicX * 2.66).toFixed(2)},${pt.graphicY}`)
                          .join(' ')}
                        fill="none"
                        stroke={pipe.color}
                        strokeWidth={0.45}
                        strokeDasharray="1.1 0.7"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        opacity={0.85}
                      />
                    ))}
                    {/* 100mm Main spine */}
                    {plumbingNetwork.pipes.filter((p) => p.kind === 'main-100mm').map((pipe) => (
                      <g key={`g-main-${pipe.id}`}>
                        <polyline
                          points={pipe.points
                            .map((pt) => `${(pt.graphicX * 2.66).toFixed(2)},${pt.graphicY}`)
                            .join(' ')}
                          fill="none"
                          stroke="#FFFFFF"
                          strokeWidth={1.15}
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          opacity={0.92}
                        />
                        <polyline
                          points={pipe.points
                            .map((pt) => `${(pt.graphicX * 2.66).toFixed(2)},${pt.graphicY}`)
                            .join(' ')}
                          fill="none"
                          stroke={pipe.color}
                          strokeWidth={0.7}
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      </g>
                    ))}
                    {/* Main Stop Valves (SV) & Sub-Valves */}
                    {plumbingNetwork.valves.filter(
                      (v) => v.valveType !== 'FH' && v.valveType !== 'FHR'
                    ).map((v) =>
                      v.valveType === 'SV' ? (
                        <g key={`g-sv-${v.id}`}>
                          <circle
                            cx={v.graphicX * 2.66}
                            cy={v.graphicY}
                            r={1.35}
                            fill="#0369A1"
                            stroke="#FDE047"
                            strokeWidth={0.35}
                          />
                        </g>
                      ) : (
                        <circle
                          key={`g-gv-${v.id}`}
                          cx={v.graphicX * 2.66}
                          cy={v.graphicY}
                          r={0.75}
                          fill={v.isCustom ? '#BAE6FD' : '#FEF08A'}
                          stroke={v.isCustom ? '#0284C7' : '#CA8A04'}
                          strokeWidth={0.22}
                        />
                      )
                    )}
                  </svg>
                )}
              </div>
            </div>

            <div className="bg-slate-900 border-t border-slate-800 px-5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
              <span>
                Turn on <strong className="text-white">Overlay</strong> inside the Park Works Map
                tab to align this layout directly over Google Satellite imagery.
              </span>
              <button
                type="button"
                onClick={() => {
                  setShowGraphicOverlay(true);
                  setActiveTab('map');
                }}
                className="font-semibold text-cyan-400 hover:underline"
              >
                View Aligned Overlay on Map →
              </button>
            </div>
          </div>

          <div className="p-5 max-w-6xl w-full mx-auto">
            <div className="bg-studio-surface border border-studio-border rounded-md overflow-hidden">
              <div className="px-5 py-3 border-b border-studio-border bg-studio-muted/60">
                <h3 className="text-xs font-bold uppercase tracking-wider text-studio-ink">
                  Verified Park GPS Reference Points ({BRIDPORT_ALL_GCPS.length} Points)
                </h3>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-studio-muted/60 border-b border-studio-border text-studio-ink-muted">
                    <tr>
                      <th className="px-4 py-2 font-semibold">Feature</th>
                      <th className="px-4 py-2 font-semibold">DMS Coordinates</th>
                      <th className="px-4 py-2 font-semibold">Decimal Lat / Lng</th>
                      <th className="px-4 py-2 font-semibold text-right">Locate</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-studio-border">
                    {BRIDPORT_ALL_GCPS.map((gcp) => (
                      <tr key={gcp.id} className="hover:bg-studio-surface-hover">
                        <td className="px-4 py-2 font-semibold text-studio-ink">{gcp.label}</td>
                        <td className="px-4 py-2 font-mono tabular-nums text-studio-ink">
                          {gcp.dms}
                        </td>
                        <td className="px-4 py-2 font-mono tabular-nums text-studio-ink-secondary">
                          {gcp.lat.toFixed(6)}, {gcp.lng.toFixed(6)}
                        </td>
                        <td className="px-4 py-2 text-right">
                          <button
                            type="button"
                            onClick={() => handleJumpToFeatureById(gcp.id)}
                            className="font-semibold text-studio-accent-ink hover:underline"
                          >
                            Focus on Map
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      )}

      <ParkMapExportModal
        open={exportModalOpen}
        onClose={() => setExportModalOpen(false)}
        propertyId={activePropertyId}
        propertyName={activeProperty?.name ?? 'Bridport Seaside Caravan Park'}
        userId={activeIdentity.id}
        preparedBy={activeIdentity.name}
        mapViewDate={mapViewDate}
        initialPlanTitle={exportPresetTitle}
        initialPlanNotes={exportPresetNotes}
        initialShowPlumbingMains={showPlumbingLayer}
        plumbingPipes={plumbingNetwork.pipes}
        plumbingValves={plumbingNetwork.valves}
        customLayers={showCustomLayersBar ? customLayers : EMPTY_CUSTOM_LAYERS}
        allParkFeatures={unifiedFeatures}
        filteredMapFeatures={filteredMapFeatures}
        notesByFeatureId={notesByFeatureId}
        occupancyByFeatureId={operationalOverlay.byFeatureId}
        onExportComplete={(msg) => notify('success', msg)}
      />

      <ParkMapLayerUploadModal
        open={layerUploadModalOpen}
        uploading={uploadingLayers}
        onClose={() => setLayerUploadModalOpen(false)}
        onUploadFiles={handleUploadCustomLayers}
      />

      <PlumbingSourcePdfModal
        open={showPlumbingPdfModal}
        onClose={() => setShowPlumbingPdfModal(false)}
      />
    </div>
  );
};
