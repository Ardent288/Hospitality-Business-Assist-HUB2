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
  ArrowDown,
  ArrowUp,
  Camera,
  Check,
  CheckCircle2,
  Compass,
  Copy,
  Crosshair,
  Download,
  Eye,
  EyeOff,
  Layers,
  Map as MapIcon,
  MapPin,
  MapPinPlus,
  Navigation,
  Plus,
  Route,
  ShieldAlert,
  SlidersHorizontal,
  Sparkles,
  Target,
  Trash2,
  Undo2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { useSecurityContext } from '../context/SecurityContextProvider';
import { UserLocationMarker } from './ParkMapOverlays';
import { PointsOfInterestPanel } from './PointsOfInterestPanel';
import { poiSystemService, type PointOfInterest } from '../services/poiSystemService';
import {
  BRIDPORT_ALL_GCPS,
  BRIDPORT_ENTRANCE_GCPS,
  BRIDPORT_PARK_CENTER,
  BRIDPORT_PARK_FEATURES,
  MAP_GRAPHIC_GLOBAL_FIT,
  USER_DJI_FLEET,
  formatLatLngDms,
  type BridportFeatureCategory,
  type BridportParkFeature,
} from '../data/bridportParkGeoref';
import type { ActiveWorkspaceView } from '../types/hba';

interface DroneMappingViewProps {
  onNavigateView: (view: ActiveWorkspaceView) => void;
  onAskAssistant: (prompt: string) => void;
}

type GoogleMapTypeId = 'satellite' | 'hybrid' | 'roadmap' | 'terrain';

interface FlightWaypoint {
  id: string;
  code: string;
  label: string;
  lat: number;
  lng: number;
  dms: string;
  altitudeMeters: number;
  isCustomPoint?: boolean;
}

interface SavedFlightPlan {
  id: string;
  title: string;
  droneModel: string;
  altitudeMeters: number;
  notes: string;
  createdAt: string;
  waypoints: FlightWaypoint[];
}

const FLIGHT_PLANS_STORAGE_KEY = 'hba.bridport.droneFlightPlans.v1';
const GMP_ATTRIBUTION_IDS = ['gmp_mcp_codeassist_v1_aistudio'];

function loadSavedFlightPlans(): SavedFlightPlan[] {
  try {
    const raw = window.localStorage.getItem(FLIGHT_PLANS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveFlightPlans(plans: SavedFlightPlan[]): void {
  try {
    window.localStorage.setItem(FLIGHT_PLANS_STORAGE_KEY, JSON.stringify(plans));
  } catch {
    // Ignore storage quota errors
  }
}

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

/**
 * Custom Google Maps OverlayView that aligns Map5d_daddb236.png directly onto
 * Google Maps using the 6 Entrance GPS Control Points (Entrances 1–6).
 */
interface ParkGraphicOverlayProps {
  visible: boolean;
  opacity: number;
}

const ParkGraphicMapOverlay: React.FC<ParkGraphicOverlayProps> = ({ visible, opacity }) => {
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
        // Clip out the outer dark-blue banner and bottom text legend so only the park map shows over satellite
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
        // Compute current map pixels-per-meter at Bridport latitude using a 100m North offset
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

/** Imperative Google Maps camera helper (pan to selected site / fit all 6 entrances) */
const MapCameraController: React.FC<{
  focusTarget: { lat: number; lng: number; zoom?: number; seq: number } | null;
  fitParkSeq: number;
  waypoints: FlightWaypoint[];
}> = ({ focusTarget, fitParkSeq, waypoints }) => {
  const map = useMap();
  const polylineRef = useRef<google.maps.Polyline | null>(null);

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
    for (const f of BRIDPORT_PARK_FEATURES) {
      bounds.extend({ lat: f.lat, lng: f.lng });
    }
    map.fitBounds(bounds, 48);
  }, [map, fitParkSeq]);

  // Draw active flight plan polyline directly on Google Maps
  useEffect(() => {
    if (!map || typeof google === 'undefined') return;
    if (polylineRef.current) {
      polylineRef.current.setMap(null);
      polylineRef.current = null;
    }
    if (waypoints.length >= 2) {
      polylineRef.current = new google.maps.Polyline({
        path: waypoints.map((wp) => ({ lat: wp.lat, lng: wp.lng })),
        geodesic: true,
        strokeColor: '#38BDF8',
        strokeOpacity: 0.95,
        strokeWeight: 3,
        map,
      });
    }
    return () => {
      if (polylineRef.current) {
        polylineRef.current.setMap(null);
        polylineRef.current = null;
      }
    };
  }, [map, waypoints]);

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

function markerColorsForCategory(
  category: BridportFeatureCategory,
  isSelected: boolean
): { bg: string; border: string; text: string } {
  if (isSelected) {
    return { bg: '#FFFFFF', border: '#2F3B69', text: '#1B2340' };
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
      return { bg: '#1E293B', border: '#F8FAFC', text: '#F8FAFC' };
  }
}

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

export const DroneMappingView: React.FC<DroneMappingViewProps> = ({
  onAskAssistant,
}) => {
  const { activeIdentity, activePropertyId, authorized, denialReason, hasCapability } =
    useSecurityContext();
  const canView = authorized && hasCapability('mapping.view');

  const [mapsApiKey, setMapsApiKey] = useState<string>(
    () => (import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined)?.trim() || ''
  );
  const [mapsKeyChecked, setMapsKeyChecked] = useState<boolean>(() => Boolean(mapsApiKey));

  const [primarySection, setPrimarySection] = useState<
    'flight-planning' | 'points-of-interest' | 'ground-control'
  >('flight-planning');
  const [activeTab, setActiveTab] = useState<'map' | 'graphic' | 'missions' | 'fleet'>('map');
  const [pois, setPois] = useState<PointOfInterest[]>(() => poiSystemService.loadStoredPoints());
  const [customPoiCategories, setCustomPoiCategories] = useState<string[]>(() =>
    poiSystemService.loadCustomCategories()
  );

  const gcpCount = useMemo(
    () => pois.filter((p) => p.category === 'Ground Control Point').length,
    [pois]
  );

  const handleSavePoi = useCallback((point: PointOfInterest, newCustomCategory?: string) => {
    setPois((prev) => {
      const exists = prev.some((p) => p.id === point.id);
      const next = exists
        ? prev.map((p) => (p.id === point.id ? { ...point, createdAt: p.createdAt } : p))
        : [point, ...prev];
      poiSystemService.saveStoredPoints(next);
      return next;
    });
    if (newCustomCategory) {
      setCustomPoiCategories((prev) => {
        const next = Array.from(new Set([...prev, newCustomCategory]));
        poiSystemService.saveCustomCategories(next);
        return next;
      });
    }
  }, []);

  const handleDeletePoi = useCallback((pointId: string) => {
    setPois((prev) => {
      const next = prev.filter((p) => p.id !== pointId);
      poiSystemService.saveStoredPoints(next);
      return next;
    });
  }, []);

  const handleImportPois = useCallback((imported: PointOfInterest[]) => {
    if (imported.length === 0) return;
    setPois((prev) => {
      const byId = new Map(prev.map((p) => [p.id, p]));
      for (const item of imported) {
        byId.set(item.id, item);
      }
      const next = Array.from(byId.values());
      poiSystemService.saveStoredPoints(next);
      return next;
    });
  }, []);
  const [mapTypeId, setMapTypeId] = useState<GoogleMapTypeId>('satellite');
  const [mapZoom, setMapZoom] = useState<number>(17);
  const [showAllSiteNumbers, setShowAllSiteNumbers] = useState<boolean>(false);
  const [showGraphicOverlay, setShowGraphicOverlay] = useState<boolean>(false);
  const [graphicOverlayOpacity, setGraphicOverlayOpacity] = useState<number>(0.55);

  const [categoryFilter, setCategoryFilter] = useState<string>('All');
  const [precinctFilter, setPrecinctFilter] = useState<string>('All');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [selectedFeature, setSelectedFeature] = useState<BridportParkFeature | null>(
    () => BRIDPORT_PARK_FEATURES.find((f) => f.id === 'ent-1') ?? null
  );
  const [selectedMapPoint, setSelectedMapPoint] = useState<{
    lat: number;
    lng: number;
    dms: string;
  } | null>(null);
  const [customPointLabel, setCustomPointLabel] = useState<string>('');
  const [selectedWaypointId, setSelectedWaypointId] = useState<string | null>(null);
  const [waypointPickMode, setWaypointPickMode] = useState<boolean>(false);
  const [mobileControlsOpen, setMobileControlsOpen] = useState<boolean>(false);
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
  const [focusTarget, setFocusTarget] = useState<{
    lat: number;
    lng: number;
    zoom?: number;
    seq: number;
  } | null>(null);
  const [fitParkSeq, setFitParkSeq] = useState<number>(0);

  const [userLocation, setUserLocation] = useState<{ lat: number; lng: number; accuracy: number } | null>(null);
  const [followUser, setFollowUser] = useState<boolean>(false);
  const [locatingUser, setLocatingUser] = useState<boolean>(false);
  const [locationCenterSeq, setLocationCenterSeq] = useState<number>(0);
  const watchIdRef = useRef<number | null>(null);

  const [selectedDrone, setSelectedDrone] = useState<string>(USER_DJI_FLEET[0].model);
  const [draftPlanTitle, setDraftPlanTitle] = useState<string>('');
  const [draftAltitude, setDraftAltitude] = useState<number>(45);
  const [draftNotes, setDraftNotes] = useState<string>('');
  const [draftWaypoints, setDraftWaypoints] = useState<FlightWaypoint[]>([]);
  const [manualWpLabel, setManualWpLabel] = useState<string>('');
  const [manualWpLat, setManualWpLat] = useState<string>('');
  const [manualWpLng, setManualWpLng] = useState<string>('');
  const [savedPlans, setSavedPlans] = useState<SavedFlightPlan[]>(() => loadSavedFlightPlans());

  const [graphicZoom, setGraphicZoom] = useState<number>(1);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ tone: 'success' | 'info' | 'error'; text: string } | null>(null);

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
          text: 'Location permission was denied. Enable Location Services for this site in browser settings to use live GPS.',
        });
      } else if (err.code === err.POSITION_UNAVAILABLE) {
        setNotice({
          tone: 'error',
          text: 'GPS signal is unavailable. Move to an open area or check device location settings.',
        });
      } else {
        setNotice({
          tone: 'error',
          text: 'Timed out waiting for GPS lock. Tap My Location to try again.',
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
            ? `Live GPS tracking active (±${Math.round(pos.coords.accuracy)}m) — Follow Me ON.`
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

  // Fallback check to server /api/maps/config if VITE_GOOGLE_MAPS_API_KEY was not inlined at build time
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
        // Ignore network error; handled gracefully in UI
      })
      .finally(() => {
        if (!cancelled) setMapsKeyChecked(true);
      });
    return () => {
      cancelled = true;
    };
  }, [activeIdentity.id, activePropertyId, mapsApiKey]);

  const counts = useMemo(() => {
    const entrances = BRIDPORT_PARK_FEATURES.filter((f) => f.category === 'Entrance').length;
    const powered = BRIDPORT_PARK_FEATURES.filter((f) => f.category === 'Powered Site').length;
    const camp = BRIDPORT_PARK_FEATURES.filter((f) => f.category === 'Camp Site').length;
    const facilities = BRIDPORT_PARK_FEATURES.filter(
      (f) => f.category === 'Facility' || f.category === 'Cabin'
    ).length;
    return {
      total: BRIDPORT_PARK_FEATURES.length,
      entrances,
      powered,
      camp,
      facilities,
    };
  }, []);

  const precinctOptions = useMemo(
    () => BRIDPORT_ENTRANCE_GCPS.map((g) => g.precinct),
    []
  );

  const filteredFeatures = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return BRIDPORT_PARK_FEATURES.filter((f) => {
      if (categoryFilter !== 'All') {
        if (categoryFilter === 'Facilities & Cabin') {
          if (f.category !== 'Facility' && f.category !== 'Cabin') return false;
        } else if (f.category !== categoryFilter) {
          return false;
        }
      }
      if (precinctFilter !== 'All' && f.precinct !== precinctFilter) return false;
      if (!q) return true;
      return (
        f.code.toLowerCase().includes(q) ||
        f.label.toLowerCase().includes(q) ||
        f.precinct.toLowerCase().includes(q) ||
        f.category.toLowerCase().includes(q) ||
        (f.notes ?? '').toLowerCase().includes(q)
      );
    });
  }, [categoryFilter, precinctFilter, searchQuery]);

  const showDetailedSiteBadges =
    showAllSiteNumbers ||
    mapZoom >= 18 ||
    searchQuery.trim().length > 0 ||
    precinctFilter !== 'All' ||
    categoryFilter !== 'All';

  const selectedWaypointIndex = useMemo(
    () =>
      selectedWaypointId ? draftWaypoints.findIndex((wp) => wp.id === selectedWaypointId) : -1,
    [draftWaypoints, selectedWaypointId]
  );
  const selectedWaypoint =
    selectedWaypointIndex >= 0 ? draftWaypoints[selectedWaypointIndex] : null;

  const handleSelectFeature = useCallback((feature: BridportParkFeature, zoom?: number) => {
    setSelectedMapPoint(null);
    setSelectedWaypointId(null);
    setSelectedFeature(feature);
    setFocusTarget({
      lat: feature.lat,
      lng: feature.lng,
      zoom: zoom ?? (feature.category === 'Entrance' ? 18 : 19),
      seq: Date.now(),
    });
  }, []);

  const handleCopyCoordinates = useCallback((feature: BridportParkFeature) => {
    const text = `${feature.label}: ${feature.lat.toFixed(6)}, ${feature.lng.toFixed(6)} (${feature.dms})`;
    navigator.clipboard?.writeText(text).catch(() => {});
    setCopiedId(feature.id);
    window.setTimeout(() => setCopiedId(null), 1800);
  }, []);

  const handleCopyCustomPoint = useCallback((lat: number, lng: number, dms: string, label?: string) => {
    const prefix = label?.trim() ? `${label.trim()}: ` : 'Map Point: ';
    const text = `${prefix}${lat.toFixed(6)}, ${lng.toFixed(6)} (${dms})`;
    navigator.clipboard?.writeText(text).catch(() => {});
    setCopiedId('custom-map-point');
    window.setTimeout(() => setCopiedId(null), 1800);
  }, []);

  const handleAddWaypoint = useCallback(
    (feature: BridportParkFeature) => {
      const wp: FlightWaypoint = {
        id: `wp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        code: feature.code,
        label: feature.label,
        lat: feature.lat,
        lng: feature.lng,
        dms: feature.dms,
        altitudeMeters: draftAltitude,
      };
      setDraftWaypoints((prev) => [...prev, wp]);
      setNotice({
        tone: 'success',
        text: `Added ${feature.label} (${feature.lat.toFixed(5)}, ${feature.lng.toFixed(5)}) to ${selectedDrone} flight plan.`,
      });
    },
    [draftAltitude, selectedDrone]
  );

  const handleAddCustomWaypoint = useCallback(
    (lat: number, lng: number, customLabel?: string) => {
      const roundedLat = Number(lat.toFixed(6));
      const roundedLng = Number(lng.toFixed(6));
      const dms = formatLatLngDms(roundedLat, roundedLng);
      const nextNum = draftWaypoints.length + 1;
      const code = `WP${nextNum}`;
      const label = customLabel?.trim() || `Custom Point ${nextNum}`;
      const wp: FlightWaypoint = {
        id: `wp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        code,
        label,
        lat: roundedLat,
        lng: roundedLng,
        dms,
        altitudeMeters: draftAltitude,
        isCustomPoint: true,
      };
      setDraftWaypoints((prev) => [...prev, wp]);
      setNotice({
        tone: 'success',
        text: `Added waypoint #${nextNum} "${label}" (${roundedLat.toFixed(5)}, ${roundedLng.toFixed(5)}) at ${draftAltitude}m AGL.`,
      });
    },
    [draftAltitude, draftWaypoints.length]
  );

  const handleMapClick = useCallback(
    (lat: number, lng: number) => {
      const roundedLat = Number(lat.toFixed(6));
      const roundedLng = Number(lng.toFixed(6));
      if (waypointPickMode) {
        setSelectedFeature(null);
        setSelectedMapPoint(null);
        setSelectedWaypointId(null);
        handleAddCustomWaypoint(roundedLat, roundedLng);
        return;
      }
      setSelectedFeature(null);
      setSelectedWaypointId(null);
      setCustomPointLabel('');
      setSelectedMapPoint({
        lat: roundedLat,
        lng: roundedLng,
        dms: formatLatLngDms(roundedLat, roundedLng),
      });
    },
    [waypointPickMode, handleAddCustomWaypoint]
  );

  const handleMoveWaypoint = useCallback((waypointId: string, lat: number, lng: number) => {
    const roundedLat = Number(lat.toFixed(6));
    const roundedLng = Number(lng.toFixed(6));
    const dms = formatLatLngDms(roundedLat, roundedLng);
    setDraftWaypoints((prev) =>
      prev.map((wp) =>
        wp.id === waypointId
          ? {
              ...wp,
              lat: roundedLat,
              lng: roundedLng,
              dms,
            }
          : wp
      )
    );
  }, []);

  const handleUpdateWaypoint = useCallback(
    (waypointId: string, patch: { label?: string; altitudeMeters?: number }) => {
      setDraftWaypoints((prev) =>
        prev.map((wp) => (wp.id === waypointId ? { ...wp, ...patch } : wp))
      );
    },
    []
  );

  const handleReorderWaypoint = useCallback((index: number, delta: -1 | 1) => {
    setDraftWaypoints((prev) => {
      const target = index + delta;
      if (target < 0 || target >= prev.length) return prev;
      const copy = [...prev];
      const [moved] = copy.splice(index, 1);
      copy.splice(target, 0, moved);
      return copy;
    });
  }, []);

  const handleAddManualWaypoint = (e: React.FormEvent) => {
    e.preventDefault();
    const lat = Number.parseFloat(manualWpLat);
    const lng = Number.parseFloat(manualWpLng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
      setNotice({
        tone: 'info',
        text: 'Enter valid numeric latitude (-90 to 90) and longitude (-180 to 180).',
      });
      return;
    }
    handleAddCustomWaypoint(lat, lng, manualWpLabel);
    setManualWpLabel('');
    setManualWpLat('');
    setManualWpLng('');
  };

  const handleSaveFlightPlan = () => {
    if (draftWaypoints.length === 0) {
      setNotice({
        tone: 'info',
        text: 'Click anywhere on the Google Map or select a site/entrance to add waypoints first.',
      });
      return;
    }
    const title =
      draftPlanTitle.trim() ||
      `Bridport ${selectedDrone} Plan (${draftWaypoints.map((w) => w.code).slice(0, 3).join(' → ')})`;
    const newPlan: SavedFlightPlan = {
      id: `fp-${Date.now()}`,
      title,
      droneModel: selectedDrone,
      altitudeMeters: draftAltitude,
      notes: draftNotes.trim(),
      createdAt: new Date().toISOString(),
      waypoints: draftWaypoints,
    };
    const next = [newPlan, ...savedPlans];
    setSavedPlans(next);
    saveFlightPlans(next);
    setDraftPlanTitle('');
    setDraftNotes('');
    setDraftWaypoints([]);
    setNotice({
      tone: 'success',
      text: `Saved flight plan "${title}" with ${newPlan.waypoints.length} GPS waypoint(s).`,
    });
  };

  const handleDeletePlan = (planId: string) => {
    const next = savedPlans.filter((p) => p.id !== planId);
    setSavedPlans(next);
    saveFlightPlans(next);
  };

  const handleExportKml = (title: string, waypoints: FlightWaypoint[]) => {
    if (waypoints.length === 0) return;
    const coordsLine = waypoints
      .map((w) => `${w.lng.toFixed(6)},${w.lat.toFixed(6)},${w.altitudeMeters}`)
      .join(' ');
    const placemarks = waypoints
      .map(
        (w, idx) => `    <Placemark>
      <name>${escapeXml(`${idx + 1}. ${w.label}`)}</name>
      <description>${escapeXml(`${w.dms} | Alt: ${w.altitudeMeters}m AGL`)}</description>
      <Point>
        <altitudeMode>relativeToGround</altitudeMode>
        <coordinates>${w.lng.toFixed(6)},${w.lat.toFixed(6)},${w.altitudeMeters}</coordinates>
      </Point>
    </Placemark>`
      )
      .join('\n');

    const kml = `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
  <Document>
    <name>${escapeXml(title)}</name>
${placemarks}
    <Placemark>
      <name>${escapeXml(`${title} Path`)}</name>
      <LineString>
        <altitudeMode>relativeToGround</altitudeMode>
        <coordinates>${coordsLine}</coordinates>
      </LineString>
    </Placemark>
  </Document>
</kml>`;
    const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'bridport-flight';
    triggerFileDownload(`${slug}.kml`, kml, 'application/vnd.google-earth.kml+xml');
  };

  const handleExportCsv = (title: string, waypoints: FlightWaypoint[]) => {
    if (waypoints.length === 0) return;
    const header = 'waypoint_index,code,label,latitude,longitude,altitude_m,dms\n';
    const rows = waypoints
      .map(
        (w, idx) =>
          `${idx + 1},"${w.code}","${w.label.replace(/"/g, '""')}",${w.lat.toFixed(6)},${w.lng.toFixed(6)},${w.altitudeMeters},"${w.dms.replace(/"/g, '""')}"`
      )
      .join('\n');
    const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'bridport-waypoints';
    triggerFileDownload(`${slug}.csv`, header + rows, 'text/csv;charset=utf-8');
  };

  const handleExportAllFeaturesKml = () => {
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

    const stylesXml = categoryOrder
      .map(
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
      )
      .join('\n');

    const foldersXml = categoryOrder
      .map((cfg) => {
        const items = BRIDPORT_PARK_FEATURES.filter((f) => f.category === cfg.category);
        if (items.length === 0) return '';
        const placemarksXml = items
          .map((f) => {
            const sourceLabel = f.isControlPoint
              ? 'Verified GPS Control Point (GCP)'
              : 'Georeferenced Site GPS (2D TPS)';
            const descParts = [
              `Category: ${f.category}`,
              `Precinct: ${f.precinct}`,
              `DMS: ${f.dms}`,
              `Decimal: ${f.lat.toFixed(6)}, ${f.lng.toFixed(6)}`,
              `Alignment: ${sourceLabel}`,
              f.notes ? `Notes: ${f.notes}` : '',
            ].filter(Boolean);
            return `      <Placemark>
        <name>${escapeXml(f.category === 'Powered Site' || f.category === 'Camp Site' ? f.code : f.label)}</name>
        <styleUrl>#${cfg.styleId}</styleUrl>
        <description>${escapeXml(descParts.join('\n'))}</description>
        <ExtendedData>
          <Data name="code"><value>${escapeXml(f.code)}</value></Data>
          <Data name="label"><value>${escapeXml(f.label)}</value></Data>
          <Data name="category"><value>${escapeXml(f.category)}</value></Data>
          <Data name="precinct"><value>${escapeXml(f.precinct)}</value></Data>
          <Data name="dms"><value>${escapeXml(f.dms)}</value></Data>
          <Data name="alignment"><value>${escapeXml(sourceLabel)}</value></Data>${
            f.notes ? `\n          <Data name="notes"><value>${escapeXml(f.notes)}</value></Data>` : ''
          }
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
      .filter(Boolean)
      .join('\n');

    const kml = `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
  <Document>
    <name>Bridport Seaside Caravan Park — All Mapped Features</name>
    <description>${escapeXml(
      `Bridport Seaside Caravan Park, Tasmania — ${BRIDPORT_PARK_FEATURES.length} georeferenced features aligned via ${BRIDPORT_ALL_GCPS.length} verified GPS Ground Control Points (2D Thin-Plate Spline).`
    )}</description>
${stylesXml}
${foldersXml}
  </Document>
</kml>`;

    const filename = 'bridport-seaside-caravan-park-all-features.kml';
    triggerFileDownload(filename, kml, 'application/vnd.google-earth.kml+xml');
    setNotice({
      tone: 'success',
      text: `Downloaded ${filename} with all ${BRIDPORT_PARK_FEATURES.length} mapped features (${BRIDPORT_ALL_GCPS.length} verified GCPs).`,
    });
  };

  if (!canView) {
    return (
      <div className="flex-1 overflow-y-auto p-6 bg-studio-canvas">
        <div className="max-w-xl mx-auto bg-studio-surface border border-studio-border rounded-md p-6 space-y-2">
          <div className="flex items-center gap-2 text-studio-ink font-semibold text-sm">
            <ShieldAlert className="w-4 h-4 text-red-700 dark:text-red-400" aria-hidden="true" />
            <span>Drone &amp; Mapping Restricted</span>
          </div>
          <p className="text-xs text-studio-ink-secondary">
            {denialReason ?? 'You do not have permission to view Drone & Mapping for this property.'}
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex-1 flex flex-col min-w-0 min-h-0 bg-studio-canvas overflow-y-auto overflow-x-hidden lg:overflow-hidden">
      {/* Top Workspace Header */}
      <div className="bg-studio-surface border-b border-studio-border px-3 sm:px-5 pt-2.5 sm:pt-3 pb-0 shrink-0">
        <div className="flex flex-wrap items-center justify-between gap-2.5 sm:gap-3 pb-2.5">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <MapIcon className="w-4 h-4 text-studio-accent-ink shrink-0" aria-hidden="true" />
              <h1 className="text-sm sm:text-base font-bold text-studio-ink tracking-tight truncate">
                Drones &amp; Mapping — Bridport Seaside Caravan Park, Tasmania
              </h1>
            </div>
            <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] sm:text-xs text-studio-ink-muted">
              <span>
                Aligned via <strong className="text-studio-ink">{BRIDPORT_ALL_GCPS.length} Verified GPS Control Points (2D TPS)</strong>
              </span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums text-studio-ink">
                {pois.length} POIs · {gcpCount} GCPs · {savedPlans.length} flight plan{savedPlans.length === 1 ? '' : 's'}
              </span>
              <span aria-hidden="true">·</span>
              <span>
                Active Aircraft: <strong className="text-studio-accent-ink">{selectedDrone}</strong>
              </span>
            </div>
          </div>

          {primarySection === 'flight-planning' && (
            <div className="flex flex-wrap items-center gap-2 max-w-full shrink-0">
              <div
                role="tablist"
                aria-label="Flight Planning workspace views"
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
                  <span>Google Map</span>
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
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === 'missions'}
                  onClick={() => setActiveTab('missions')}
                  className={`h-7 px-3 rounded text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 ${
                    activeTab === 'missions'
                      ? 'bg-studio-surface text-studio-ink shadow-xs'
                      : 'text-studio-ink-secondary hover:text-studio-ink'
                  }`}
                >
                  <Route className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>
                    Flight Plans ({savedPlans.length}
                    {draftWaypoints.length > 0 ? ` + ${draftWaypoints.length} wp` : ''})
                  </span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === 'fleet'}
                  onClick={() => setActiveTab('fleet')}
                  className={`h-7 px-3 rounded text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 ${
                    activeTab === 'fleet'
                      ? 'bg-studio-surface text-studio-ink shadow-xs'
                      : 'text-studio-ink-secondary hover:text-studio-ink'
                  }`}
                >
                  <Camera className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>DJI Fleet ({USER_DJI_FLEET.length})</span>
                </button>
              </div>

              <button
                type="button"
                onClick={handleExportAllFeaturesKml}
                className="h-8 px-3 rounded bg-studio-accent hover:bg-studio-accent-hover text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 shadow-xs"
                title={`Download KML file with all ${counts.total} mapped features organized by category`}
              >
                <Download className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Export All KML ({counts.total})</span>
              </button>
            </div>
          )}
        </div>

        {/* Primary Three-Section Subtab Navigation: Flight Planning | Points of Interest | Ground Control */}
        <div
          role="tablist"
          aria-label="Drones & Mapping primary sections"
          className="flex items-center gap-1 border-t border-studio-border -mx-3 sm:-mx-5 px-3 sm:px-5 pt-1.5 overflow-x-auto"
        >
          <button
            type="button"
            role="tab"
            aria-selected={primarySection === 'flight-planning'}
            onClick={() => setPrimarySection('flight-planning')}
            className={`px-3.5 py-2 text-xs font-bold inline-flex items-center gap-2 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
              primarySection === 'flight-planning'
                ? 'border-studio-accent text-studio-ink bg-studio-muted/60 rounded-t'
                : 'border-transparent text-studio-ink-muted hover:text-studio-ink hover:bg-studio-surface-hover rounded-t'
            }`}
          >
            <Route className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Flight Planning</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={primarySection === 'points-of-interest'}
            onClick={() => setPrimarySection('points-of-interest')}
            className={`px-3.5 py-2 text-xs font-bold inline-flex items-center gap-2 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
              primarySection === 'points-of-interest'
                ? 'border-studio-accent text-studio-ink bg-studio-muted/60 rounded-t'
                : 'border-transparent text-studio-ink-muted hover:text-studio-ink hover:bg-studio-surface-hover rounded-t'
            }`}
          >
            <MapPin className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Points of Interest</span>
            <span className="px-1.5 py-0.5 rounded bg-studio-accent-tint text-studio-accent-ink font-mono text-[10px] tabular-nums">
              {pois.length}
            </span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={primarySection === 'ground-control'}
            onClick={() => setPrimarySection('ground-control')}
            className={`px-3.5 py-2 text-xs font-bold inline-flex items-center gap-2 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
              primarySection === 'ground-control'
                ? 'border-red-600 dark:border-red-500 text-red-800 dark:text-red-300 bg-red-50/70 dark:bg-red-950/35 rounded-t'
                : 'border-transparent text-studio-ink-muted hover:text-red-800 dark:hover:text-red-300 hover:bg-red-50/50 dark:hover:bg-red-950/30 rounded-t'
            }`}
          >
            <Target className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Ground Control</span>
            <span className="px-1.5 py-0.5 rounded bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800/70 text-red-700 dark:text-red-400 font-mono text-[10px] tabular-nums">
              {gcpCount}
            </span>
          </button>
        </div>
      </div>

      {/* SECTION 2: POINTS OF INTEREST (Shared POI Data Store) */}
      {primarySection === 'points-of-interest' && (
        <PointsOfInterestPanel
          mode="poi"
          mapsApiKey={mapsApiKey}
          points={pois}
          customCategories={customPoiCategories}
          activeOperatorName={activeIdentity.name}
          onSavePoint={handleSavePoi}
          onDeletePoint={handleDeletePoi}
          onImportPoints={handleImportPois}
        />
      )}

      {/* SECTION 3: GROUND CONTROL POINTS (Specialised View over Shared POI Data Store) */}
      {primarySection === 'ground-control' && (
        <PointsOfInterestPanel
          mode="gcp"
          mapsApiKey={mapsApiKey}
          points={pois}
          customCategories={customPoiCategories}
          activeOperatorName={activeIdentity.name}
          onSavePoint={handleSavePoi}
          onDeletePoint={handleDeletePoi}
          onImportPoints={handleImportPois}
        />
      )}

      {/* SECTION 1: FLIGHT PLANNING / WAYPOINTS (Existing functionality preserved intact) */}
      {primarySection === 'flight-planning' && (
        <>
      {/* Notice Banner */}
      {notice && (
        <div
          role="status"
          className={`px-5 py-2 border-b text-xs flex items-center justify-between gap-3 shrink-0 ${
            notice.tone === 'error'
              ? 'bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-800/70 text-red-700 dark:text-red-400'
              : notice.tone === 'info'
              ? 'bg-blue-50 dark:bg-blue-950/40 border-blue-200 dark:border-blue-800/70 text-blue-700 dark:text-blue-400'
              : 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800/70 text-emerald-700 dark:text-emerald-400'
          }`}
        >
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>{notice.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="font-semibold hover:underline whitespace-nowrap"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* TAB 1: REAL INTERACTIVE GOOGLE MAP (Satellite default + Hybrid/Roadmap/Terrain + Aligned Map5d Sites) */}
      {activeTab === 'map' && (
        <div className="flex flex-col lg:flex-row lg:flex-1 lg:min-h-0 lg:overflow-hidden">
          {/* Main Google Map Column */}
          <div className="flex flex-col min-w-0 relative lg:flex-1 lg:min-h-0 lg:overflow-hidden">
            {/* Map Controls Toolbar */}
            <div className="bg-studio-muted/60 border-b border-studio-border px-3 sm:px-4 py-2 flex flex-wrap items-center justify-between gap-2 shrink-0 z-10">
              <div className="flex flex-wrap items-center gap-1.5 text-xs w-full lg:w-auto">
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Find site # (e.g. 214, 150B, ENT 4, Dump)…"
                  className="h-7 flex-1 min-w-[140px] lg:flex-none lg:w-56 px-2.5 rounded border border-studio-border bg-studio-surface text-xs text-studio-ink placeholder:text-studio-ink-muted focus:outline-none focus:border-studio-accent"
                />
                {/* Always-visible GPS Live Location & Follow Me buttons on mobile + desktop */}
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
                      ? `GPS active (±${Math.round(userLocation.accuracy)}m) — click to center`
                      : 'Show my live GPS location on the map'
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
                  title="Continuously follow your live GPS position on the map"
                >
                  <Crosshair className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{followUser ? 'Follow: ON' : 'Follow Me'}</span>
                </button>
                {/* Quick mobile Drop Waypoints button so it stays 1-tap reachable above the map */}
                <button
                  type="button"
                  onClick={() => {
                    setWaypointPickMode((prev) => {
                      const next = !prev;
                      if (next) {
                        setSelectedFeature(null);
                        setSelectedMapPoint(null);
                        setSelectedWaypointId(null);
                      }
                      return next;
                    });
                  }}
                  className={`lg:hidden h-7 px-2.5 rounded border text-[11px] font-semibold inline-flex items-center gap-1 transition-colors whitespace-nowrap shrink-0 ${
                    waypointPickMode
                      ? 'bg-[#0284C7] border-[#0284C7] text-white shadow-xs'
                      : 'bg-studio-surface border-[#0284C7] text-sky-700 dark:text-sky-400 hover:bg-sky-50 dark:hover:bg-sky-950/50'
                  }`}
                >
                  <MapPinPlus className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{waypointPickMode ? `Dropping (${draftWaypoints.length})` : 'Waypoints'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setMobileControlsOpen((v) => !v)}
                  className={`lg:hidden h-7 px-2.5 rounded border text-[11px] font-semibold inline-flex items-center gap-1 transition-colors whitespace-nowrap shrink-0 ${
                    mobileControlsOpen
                      ? 'bg-studio-accent border-studio-accent text-white'
                      : 'bg-studio-surface border-studio-border text-studio-ink hover:bg-studio-muted'
                  }`}
                >
                  <SlidersHorizontal className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{mobileControlsOpen ? 'Hide' : 'Controls'}</span>
                </button>
                <div
                  className={`${
                    mobileControlsOpen ? 'flex' : 'hidden'
                  } lg:flex flex-wrap items-center gap-1.5 w-full lg:w-auto`}
                >
                  <select
                    aria-label="Filter site category"
                    value={categoryFilter}
                    onChange={(e) => setCategoryFilter(e.target.value)}
                    className="h-7 px-2 rounded border border-studio-border bg-studio-surface text-xs text-studio-ink"
                  >
                    <option value="All">All Features ({counts.total})</option>
                    <option value="Entrance">Entrances 1–6 ({counts.entrances})</option>
                    <option value="Powered Site">Powered Sites ({counts.powered})</option>
                    <option value="Camp Site">Camp Sites ({counts.camp})</option>
                    <option value="Facilities & Cabin">Facilities &amp; Cabin ({counts.facilities})</option>
                  </select>
                  <select
                    aria-label="Filter park precinct"
                    value={precinctFilter}
                    onChange={(e) => setPrecinctFilter(e.target.value)}
                    className="h-7 px-2 rounded border border-studio-border bg-studio-surface text-xs text-studio-ink max-w-[200px]"
                  >
                    <option value="All">All Precincts</option>
                    {precinctOptions.map((p) => (
                      <option key={p} value={p}>
                        {p}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div
                className={`${
                  mobileControlsOpen ? 'flex' : 'hidden'
                } lg:flex flex-wrap items-center gap-1.5 text-xs w-full lg:w-auto`}
              >
                {/* Google Map Type Switcher */}
                <div
                  role="group"
                  aria-label="Google Maps view type"
                  className="inline-flex items-center p-0.5 rounded bg-studio-surface border border-studio-border"
                >
                  {(
                    [
                      { id: 'satellite', label: 'Satellite' },
                      { id: 'hybrid', label: 'Hybrid' },
                      { id: 'roadmap', label: 'Roadmap' },
                      { id: 'terrain', label: 'Terrain' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setMapTypeId(opt.id)}
                      className={`h-6 px-2.5 rounded text-[11px] font-semibold transition-colors ${
                        mapTypeId === opt.id
                          ? 'bg-studio-accent text-white'
                          : 'text-studio-ink-secondary hover:text-studio-ink'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>

                {/* Toggle Site Labels */}
                <button
                  type="button"
                  onClick={() => setShowAllSiteNumbers((v) => !v)}
                  className={`h-7 px-2.5 rounded border text-[11px] font-semibold inline-flex items-center gap-1 transition-colors ${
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
                  <span>Site Numbers</span>
                </button>

                {/* Aligned Map5d Graphic Overlay Toggle */}
                <button
                  type="button"
                  onClick={() => setShowGraphicOverlay((v) => !v)}
                  className={`h-7 px-2.5 rounded border text-[11px] font-semibold inline-flex items-center gap-1 transition-colors ${
                    showGraphicOverlay
                      ? 'bg-[#0F766E] border-[#0F766E] text-white'
                      : 'bg-studio-surface border-studio-border text-studio-ink hover:bg-studio-muted'
                  }`}
                >
                  <Layers className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Park Graphic Overlay</span>
                </button>

                {showGraphicOverlay && (
                  <label className="inline-flex items-center gap-1.5 px-2 h-7 rounded bg-studio-surface border border-studio-border text-[11px] text-studio-ink-secondary">
                    <span>Opacity</span>
                    <input
                      type="range"
                      min={15}
                      max={95}
                      value={Math.round(graphicOverlayOpacity * 100)}
                      onChange={(e) => setGraphicOverlayOpacity(Number(e.target.value) / 100)}
                      className="w-16 accent-[#0F766E]"
                    />
                  </label>
                )}

                {/* Drop Flight Waypoints Anywhere on Map Mode Toggle */}
                <button
                  type="button"
                  onClick={() => {
                    setWaypointPickMode((prev) => {
                      const next = !prev;
                      if (next) {
                        setSelectedFeature(null);
                        setSelectedMapPoint(null);
                        setSelectedWaypointId(null);
                      }
                      return next;
                    });
                  }}
                  className={`h-7 px-2.5 rounded border text-[11px] font-semibold inline-flex items-center gap-1 transition-colors ${
                    waypointPickMode
                      ? 'bg-[#0284C7] border-[#0284C7] text-white shadow-xs'
                      : 'bg-studio-surface border-[#0284C7] text-sky-700 dark:text-sky-400 hover:bg-sky-50 dark:hover:bg-sky-950/50'
                  }`}
                  title="Click anywhere on the map (or any feature) to drop GPS waypoints directly into your flight plan"
                >
                  <MapPinPlus className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>
                    {waypointPickMode
                      ? `Dropping Waypoints (${draftWaypoints.length})`
                      : draftWaypoints.length > 0
                      ? `Drop Waypoints (${draftWaypoints.length})`
                      : 'Drop Waypoints'}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => setFitParkSeq((s) => s + 1)}
                  className="h-7 px-2.5 rounded border border-studio-border bg-studio-surface hover:bg-studio-muted text-studio-ink text-[11px] font-semibold inline-flex items-center gap-1"
                  title="Fit entire Bridport Seaside Caravan Park (Entrances 1–6)"
                >
                  <Crosshair className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Fit Park</span>
                </button>
              </div>
            </div>

            {/* Active Waypoint Drop Mode Banner */}
            {waypointPickMode && (
              <div className="bg-sky-50 dark:bg-sky-950/40 border-b border-sky-200 dark:border-sky-800/70 px-4 py-2 flex flex-wrap items-center justify-between gap-2 text-xs text-sky-700 dark:text-sky-400 shrink-0 z-10">
                <div className="flex items-center gap-2 font-semibold">
                  <MapPinPlus className="w-4 h-4 shrink-0 text-sky-600 dark:text-sky-400" aria-hidden="true" />
                  <span>
                    Waypoint Mode Active — click anywhere on the map or any feature to add a GPS
                    waypoint ({draftWaypoints.length} added). Drag numbered pins to fine-tune.
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                  <label className="inline-flex items-center gap-1 px-2 h-6 rounded border border-sky-200 dark:border-sky-800/70 bg-studio-surface text-[11px] text-sky-700 dark:text-sky-400 font-semibold">
                    <span>Alt</span>
                    <input
                      type="number"
                      min={10}
                      max={120}
                      value={draftAltitude}
                      onChange={(e) =>
                        setDraftAltitude(Math.max(10, Math.min(120, Number(e.target.value) || 45)))
                      }
                      className="w-11 text-right font-mono tabular-nums text-studio-ink focus:outline-none"
                    />
                    <span>m</span>
                  </label>
                  <button
                    type="button"
                    disabled={draftWaypoints.length === 0}
                    onClick={() => setDraftWaypoints((prev) => prev.slice(0, -1))}
                    className="h-6 px-2 rounded border border-sky-300 dark:border-sky-700 bg-studio-surface hover:bg-sky-100 dark:hover:bg-sky-950/60 disabled:opacity-40 text-sky-700 dark:text-sky-400 text-[11px] font-semibold inline-flex items-center gap-1"
                  >
                    <Undo2 className="w-3 h-3" aria-hidden="true" />
                    <span>Undo</span>
                  </button>
                  {draftWaypoints.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setWaypointPickMode(false);
                        setActiveTab('missions');
                      }}
                      className="h-6 px-2.5 rounded bg-studio-accent hover:bg-studio-accent-hover text-white text-[11px] font-semibold inline-flex items-center gap-1"
                    >
                      <Route className="w-3 h-3" aria-hidden="true" />
                      <span>Review Plan ({draftWaypoints.length})</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setWaypointPickMode(false)}
                    className="h-6 px-2 rounded border border-[#0284C7] bg-[#0284C7] hover:bg-[#0369A1] text-white text-[11px] font-semibold"
                  >
                    Done
                  </button>
                </div>
              </div>
            )}

            {/* Google Map Viewport (Explicit height to prevent collapse on mobile & desktop) */}
            <div className="relative w-full h-[62dvh] min-h-[380px] max-h-[620px] lg:h-auto lg:max-h-none lg:flex-1 lg:min-h-[460px] bg-slate-900">
              {mapsApiKey ? (
                <APIProvider
                  apiKey={mapsApiKey}
                  libraries={['marker']}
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
                    clickableIcons={!waypointPickMode}
                    draggableCursor={waypointPickMode ? 'crosshair' : undefined}
                    internalUsageAttributionIds={GMP_ATTRIBUTION_IDS}
                    onClick={(ev) => {
                      const ll = ev.detail.latLng;
                      if (ll) {
                        handleMapClick(ll.lat, ll.lng);
                      }
                    }}
                    onCameraChanged={(ev) => {
                      if (typeof ev.detail.zoom === 'number') {
                        setMapZoom(ev.detail.zoom);
                      }
                    }}
                  >
                    <MapCameraController
                      focusTarget={focusTarget}
                      fitParkSeq={fitParkSeq}
                      waypoints={draftWaypoints}
                    />
                    <ParkGraphicMapOverlay
                      visible={showGraphicOverlay}
                      opacity={graphicOverlayOpacity}
                    />
                    <MapLocationController
                      userLocation={userLocation}
                      followUser={followUser}
                      centerSeq={locationCenterSeq}
                      onUserDragMap={() => setFollowUser(false)}
                    />
                    <UserLocationMarker location={userLocation} />

                    {/* Georeferenced Advanced Markers for Entrances 1–6, Sites & Facilities */}
                    {filteredFeatures.map((feature) => {
                      const isSelected = selectedFeature?.id === feature.id;
                      const isEntrance = feature.category === 'Entrance';
                      const isKeyFacility =
                        feature.category === 'Facility' || feature.category === 'Cabin';
                      const colors = markerColorsForCategory(feature.category, isSelected);
                      const showBadge =
                        isSelected || isEntrance || isKeyFacility || showDetailedSiteBadges;

                      return (
                        <AdvancedMarker
                          key={feature.id}
                          position={{ lat: feature.lat, lng: feature.lng }}
                          title={
                            waypointPickMode
                              ? `Click to add ${feature.label} as waypoint`
                              : `${feature.label} (${feature.category}) · ${feature.dms}`
                          }
                          zIndex={isSelected ? 500 : isEntrance ? 300 : isKeyFacility ? 200 : 100}
                          onClick={() => {
                            if (waypointPickMode) {
                              handleAddWaypoint(feature);
                              return;
                            }
                            handleSelectFeature(feature);
                          }}
                        >
                          {showBadge ? (
                            <div
                              style={{
                                backgroundColor: colors.bg,
                                borderColor: colors.border,
                                color: colors.text,
                              }}
                              className={`border font-mono font-bold shadow-md select-none cursor-pointer transition-transform ${
                                isSelected
                                  ? 'px-2 py-0.5 text-[11px] rounded scale-110 ring-2 ring-[#38BDF8]'
                                  : isEntrance
                                  ? 'px-2 py-0.5 text-[11px] rounded'
                                  : isKeyFacility
                                  ? 'px-1.5 py-0.5 text-[10px] rounded'
                                  : 'px-1 py-0 text-[10px] leading-4 rounded-xs'
                              }`}
                            >
                              {feature.code}
                            </div>
                          ) : (
                            <div
                              style={{
                                backgroundColor: colors.bg,
                                borderColor: colors.border,
                              }}
                              className="w-2.5 h-2.5 rounded-full border shadow-xs cursor-pointer hover:scale-150 transition-transform"
                            />
                          )}
                        </AdvancedMarker>
                      );
                    })}

                    {/* Numbered Draggable Flight Plan Waypoint Markers (supports features & arbitrary map points) */}
                    {draftWaypoints.map((wp, idx) => {
                      const isWpSelected = selectedWaypointId === wp.id;
                      return (
                        <AdvancedMarker
                          key={wp.id}
                          position={{ lat: wp.lat, lng: wp.lng }}
                          draggable={true}
                          zIndex={isWpSelected ? 700 : 620 + idx}
                          title={`WP #${idx + 1}: ${wp.label} (${wp.altitudeMeters}m AGL) — drag to reposition`}
                          onClick={() => {
                            if (waypointPickMode) return;
                            setSelectedFeature(null);
                            setSelectedMapPoint(null);
                            setSelectedWaypointId(wp.id);
                          }}
                          onDragEnd={(ev) => {
                            if (!ev.latLng) return;
                            handleMoveWaypoint(wp.id, ev.latLng.lat(), ev.latLng.lng());
                          }}
                        >
                          <div
                            className={`w-6 h-6 rounded-full border-2 border-white font-mono font-bold text-[11px] flex items-center justify-center shadow-lg select-none cursor-grab active:cursor-grabbing transition-transform ${
                              isWpSelected
                                ? 'bg-[#0369A1] text-white scale-115 ring-2 ring-[#38BDF8]'
                                : 'bg-[#0284C7] text-white ring-2 ring-[#7DD3FC]/80 hover:scale-110'
                            }`}
                          >
                            {idx + 1}
                          </div>
                        </AdvancedMarker>
                      );
                    })}

                    {/* Temporary Pin for Arbitrary Clicked Map Location */}
                    {selectedMapPoint && !waypointPickMode && (
                      <AdvancedMarker
                        position={{ lat: selectedMapPoint.lat, lng: selectedMapPoint.lng }}
                        zIndex={680}
                        title={`Selected Map Point · ${selectedMapPoint.dms}`}
                      >
                        <div className="px-2 py-0.5 rounded-full bg-[#EA580C] border-2 border-white text-white font-mono font-bold text-[10px] shadow-lg ring-2 ring-orange-300 dark:ring-orange-700 inline-flex items-center gap-1">
                          <MapPinPlus className="w-3 h-3" aria-hidden="true" />
                          <span>POINT</span>
                        </div>
                      </AdvancedMarker>
                    )}

                    {/* Anchored InfoWindow for Selected Feature */}
                    {selectedFeature && (
                      <InfoWindow
                        position={{ lat: selectedFeature.lat, lng: selectedFeature.lng }}
                        onCloseClick={() => setSelectedFeature(null)}
                        pixelOffset={[0, -18]}
                      >
                        <div className="min-w-[190px] max-w-[240px] text-studio-ink p-0.5 space-y-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-bold text-xs">{selectedFeature.label}</span>
                            <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-studio-accent-tint text-studio-accent-ink">
                              {selectedFeature.category}
                            </span>
                          </div>
                          <div className="text-[11px] text-studio-ink-muted">{selectedFeature.precinct}</div>
                          <div className="text-[10px] font-mono tabular-nums text-studio-ink">
                            {selectedFeature.dms}
                          </div>
                          <div className="text-[10px] font-mono tabular-nums text-studio-ink-muted">
                            {selectedFeature.lat.toFixed(6)}, {selectedFeature.lng.toFixed(6)}
                          </div>
                        </div>
                      </InfoWindow>
                    )}

                    {/* Anchored InfoWindow for Arbitrary Clicked Map Point */}
                    {selectedMapPoint && !waypointPickMode && (
                      <InfoWindow
                        position={{ lat: selectedMapPoint.lat, lng: selectedMapPoint.lng }}
                        onCloseClick={() => setSelectedMapPoint(null)}
                        pixelOffset={[0, -18]}
                      >
                        <div className="min-w-[205px] max-w-[250px] text-studio-ink p-0.5 space-y-1.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-bold text-xs">
                              {customPointLabel.trim() || 'Custom Map Point'}
                            </span>
                            <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-orange-50 dark:bg-orange-950/40 text-orange-700 dark:text-orange-400">
                              Any Point
                            </span>
                          </div>
                          <div className="text-[10px] font-mono tabular-nums text-studio-ink">
                            {selectedMapPoint.dms}
                          </div>
                          <div className="text-[10px] font-mono tabular-nums text-studio-ink-muted">
                            {selectedMapPoint.lat.toFixed(6)}, {selectedMapPoint.lng.toFixed(6)}
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              handleAddCustomWaypoint(
                                selectedMapPoint.lat,
                                selectedMapPoint.lng,
                                customPointLabel
                              );
                              setSelectedMapPoint(null);
                              setCustomPointLabel('');
                            }}
                            className="w-full h-7 px-2 rounded bg-[#0284C7] hover:bg-[#0369A1] text-white text-[11px] font-semibold inline-flex items-center justify-center gap-1"
                          >
                            <Plus className="w-3 h-3" aria-hidden="true" />
                            <span>Add Waypoint ({draftAltitude}m)</span>
                          </button>
                        </div>
                      </InfoWindow>
                    )}

                    {/* Anchored InfoWindow for Active Draft Waypoint */}
                    {selectedWaypoint && (
                      <InfoWindow
                        position={{ lat: selectedWaypoint.lat, lng: selectedWaypoint.lng }}
                        onCloseClick={() => setSelectedWaypointId(null)}
                        pixelOffset={[0, -18]}
                      >
                        <div className="min-w-[205px] max-w-[250px] text-studio-ink p-0.5 space-y-1.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-bold text-xs">
                              #{selectedWaypointIndex + 1} · {selectedWaypoint.label}
                            </span>
                            <span className="text-[10px] font-mono font-semibold px-1.5 py-0.5 rounded bg-sky-100 dark:bg-sky-950/60 text-sky-700 dark:text-sky-400">
                              {selectedWaypoint.altitudeMeters}m AGL
                            </span>
                          </div>
                          <div className="text-[10px] font-mono tabular-nums text-studio-ink">
                            {selectedWaypoint.dms}
                          </div>
                          <div className="text-[10px] font-mono tabular-nums text-studio-ink-muted">
                            {selectedWaypoint.lat.toFixed(6)}, {selectedWaypoint.lng.toFixed(6)}
                          </div>
                          <div className="text-[10px] text-studio-ink-muted">
                            Tip: Drag pin #{selectedWaypointIndex + 1} to adjust GPS position.
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              setDraftWaypoints((prev) =>
                                prev.filter((item) => item.id !== selectedWaypoint.id)
                              );
                              setSelectedWaypointId(null);
                            }}
                            className="w-full h-7 px-2 rounded border border-red-200 dark:border-red-800/70 bg-red-50 dark:bg-red-950/40 hover:bg-red-100 dark:hover:bg-red-950/60 text-red-700 dark:text-red-400 text-[11px] font-semibold inline-flex items-center justify-center gap-1"
                          >
                            <Trash2 className="w-3 h-3" aria-hidden="true" />
                            <span>Remove Waypoint</span>
                          </button>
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
                        ? 'Restart the app server or ensure VITE_GOOGLE_MAPS_API_KEY is available in your AI Studio environment.'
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
              <div className="flex flex-wrap items-center gap-3.5">
                <span className="inline-flex items-center gap-1.5 font-medium text-studio-ink">
                  <span className="w-2.5 h-2.5 rounded-xs bg-[#FACC15] border border-red-700 dark:border-red-500 inline-block" />
                  Entrances 1–6 (GCP)
                </span>
                <span className="inline-flex items-center gap-1.5 font-medium text-studio-ink">
                  <span className="w-2.5 h-2.5 rounded-full bg-[#0284C7] inline-block" />
                  Powered Sites
                </span>
                <span className="inline-flex items-center gap-1.5 font-medium text-studio-ink">
                  <span className="w-2.5 h-2.5 rounded-full bg-[#15803D] inline-block" />
                  Camp Sites
                </span>
                <span className="inline-flex items-center gap-1.5 font-medium text-studio-ink">
                  <span className="w-2.5 h-2.5 rounded-xs bg-[#6D28D9] inline-block" />
                  Cabin
                </span>
                <span className="inline-flex items-center gap-1.5 font-medium text-studio-ink">
                  <span className="w-2.5 h-2.5 rounded-xs bg-[#1E293B] inline-block" />
                  Facilities &amp; Amenities
                </span>
                <span className="inline-flex items-center gap-1.5 font-medium text-studio-ink">
                  <span className="w-3.5 h-3.5 rounded-full bg-[#0284C7] border border-white ring-1 ring-[#38BDF8] text-white font-mono text-[8px] font-bold inline-flex items-center justify-center">
                    1
                  </span>
                  Flight Waypoints
                </span>
              </div>
              <div className="flex items-center gap-2 font-mono tabular-nums">
                {draftWaypoints.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setWaypointPickMode(false);
                      setActiveTab('missions');
                    }}
                    className="font-sans font-semibold text-sky-600 dark:text-sky-400 hover:underline"
                  >
                    {draftWaypoints.length} wp in draft →
                  </button>
                )}
                <span>
                  Showing {filteredFeatures.length}/{counts.total} · Zoom {mapZoom.toFixed(1)}
                </span>
              </div>
            </div>
          </div>

          {/* Right Inspector & Quick Entrance/Site Directory Sidebar */}
          <div className="w-full lg:w-88 bg-studio-surface border-t lg:border-t-0 lg:border-l border-studio-border flex flex-col shrink-0 lg:overflow-hidden">
            {/* Selected Feature Detail Card */}
            <div className="p-4 border-b border-studio-border space-y-3 shrink-0">
              {selectedFeature ? (
                <>
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-[10px] font-mono uppercase tracking-wider text-studio-ink-muted truncate">
                        {selectedFeature.precinct}
                      </div>
                      <h2 className="text-base font-bold text-studio-ink flex items-center gap-2 mt-0.5">
                        <span className="truncate">{selectedFeature.label}</span>
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-studio-accent-tint text-studio-accent-ink font-semibold shrink-0">
                          {selectedFeature.category}
                        </span>
                      </h2>
                    </div>
                    <button
                      type="button"
                      onClick={() => setSelectedFeature(null)}
                      className="text-xs text-studio-ink-muted hover:text-studio-ink font-semibold shrink-0"
                    >
                      Clear
                    </button>
                  </div>

                  <div className="bg-studio-muted/60 border border-studio-border rounded p-3 space-y-2 text-xs">
                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-[11px] text-studio-ink-muted">
                        <span className="inline-flex items-center gap-1 font-semibold text-studio-accent-ink">
                          <Compass className="w-3.5 h-3.5" aria-hidden="true" />
                          {selectedFeature.isControlPoint
                            ? 'Verified GPS Control Point (GCP)'
                            : 'Georeferenced Site GPS (TPS)'}
                        </span>
                        <button
                          type="button"
                          onClick={() => handleCopyCoordinates(selectedFeature)}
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
                    </div>

                    <div className="flex justify-between text-[11px] text-studio-ink-muted pt-1 border-t border-studio-border">
                      <span>Map5d Graphic Position:</span>
                      <span className="font-mono tabular-nums text-studio-ink">
                        x {selectedFeature.graphicX.toFixed(1)}% · y {selectedFeature.graphicY.toFixed(1)}%
                      </span>
                    </div>

                    {selectedFeature.notes && (
                      <p className="text-[11px] text-studio-ink-secondary pt-1 border-t border-studio-border">
                        {selectedFeature.notes}
                      </p>
                    )}
                  </div>

                  <div className="space-y-1.5">
                    <button
                      type="button"
                      onClick={() => handleAddWaypoint(selectedFeature)}
                      className="w-full h-8 px-3 rounded bg-studio-accent hover:bg-studio-accent-hover text-white text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors"
                    >
                      <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Add to {selectedDrone} Waypoints</span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        onAskAssistant(
                          `Provide Bridport Seaside Caravan Park operational notes and drone inspection checklist for ${selectedFeature.label} (${selectedFeature.precinct}, GPS ${selectedFeature.dms}) using ${selectedDrone}.`
                        )
                      }
                      className="w-full h-8 px-3 rounded border border-studio-border-strong bg-studio-surface hover:bg-studio-surface-hover text-studio-accent-ink text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors"
                    >
                      <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Ask HBA AI about {selectedFeature.code}</span>
                    </button>
                  </div>
                </>
              ) : selectedMapPoint ? (
                <>
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-[10px] font-mono uppercase tracking-wider text-orange-700 dark:text-orange-400">
                        Custom Map Coordinate
                      </div>
                      <h2 className="text-base font-bold text-studio-ink flex items-center gap-2 mt-0.5">
                        <span className="truncate">
                          {customPointLabel.trim() || `Custom Point ${draftWaypoints.length + 1}`}
                        </span>
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-orange-50 dark:bg-orange-950/40 text-orange-700 dark:text-orange-400 font-semibold shrink-0">
                          Map Point
                        </span>
                      </h2>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedMapPoint(null);
                        setCustomPointLabel('');
                      }}
                      className="text-xs text-studio-ink-muted hover:text-studio-ink font-semibold shrink-0"
                    >
                      Clear
                    </button>
                  </div>

                  <div className="bg-studio-muted/60 border border-studio-border rounded p-3 space-y-2 text-xs">
                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-[11px] text-studio-ink-muted">
                        <span className="inline-flex items-center gap-1 font-semibold text-studio-accent-ink">
                          <Compass className="w-3.5 h-3.5" aria-hidden="true" />
                          Selected GPS Point
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            handleCopyCustomPoint(
                              selectedMapPoint.lat,
                              selectedMapPoint.lng,
                              selectedMapPoint.dms,
                              customPointLabel
                            )
                          }
                          className="inline-flex items-center gap-1 text-studio-accent-ink hover:underline font-semibold"
                        >
                          {copiedId === 'custom-map-point' ? (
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
                        {selectedMapPoint.dms}
                      </div>
                      <div className="font-mono tabular-nums text-[11px] text-studio-ink-muted flex justify-between">
                        <span>Lat: {selectedMapPoint.lat.toFixed(6)}</span>
                        <span>Lng: {selectedMapPoint.lng.toFixed(6)}</span>
                      </div>
                    </div>

                    <div className="grid grid-cols-3 gap-2 pt-1.5 border-t border-studio-border">
                      <label className="col-span-2 space-y-1">
                        <span className="text-[10px] font-semibold text-studio-ink-muted">
                          Waypoint Label (optional)
                        </span>
                        <input
                          type="text"
                          value={customPointLabel}
                          onChange={(e) => setCustomPointLabel(e.target.value)}
                          placeholder={`Custom Point ${draftWaypoints.length + 1}`}
                          className="w-full h-7 px-2 rounded border border-studio-border bg-studio-surface text-xs text-studio-ink"
                        />
                      </label>
                      <label className="space-y-1">
                        <span className="text-[10px] font-semibold text-studio-ink-muted">Alt (m)</span>
                        <input
                          type="number"
                          min={10}
                          max={120}
                          value={draftAltitude}
                          onChange={(e) =>
                            setDraftAltitude(
                              Math.max(10, Math.min(120, Number(e.target.value) || 45))
                            )
                          }
                          className="w-full h-7 px-2 rounded border border-studio-border bg-studio-surface font-mono tabular-nums text-xs text-studio-ink"
                        />
                      </label>
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        handleAddCustomWaypoint(
                          selectedMapPoint.lat,
                          selectedMapPoint.lng,
                          customPointLabel
                        );
                        setSelectedMapPoint(null);
                        setCustomPointLabel('');
                      }}
                      className="w-full h-8 px-3 rounded bg-[#0284C7] hover:bg-[#0369A1] text-white text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors"
                    >
                      <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Add Point to {selectedDrone} Waypoints</span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        onAskAssistant(
                          `Provide Bridport Seaside Caravan Park drone flight planning & safety notes for GPS point ${selectedMapPoint.lat.toFixed(6)}, ${selectedMapPoint.lng.toFixed(6)} (${selectedMapPoint.dms}) at ${draftAltitude}m AGL using ${selectedDrone}.`
                        )
                      }
                      className="w-full h-8 px-3 rounded border border-studio-border-strong bg-studio-surface hover:bg-studio-surface-hover text-studio-accent-ink text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors"
                    >
                      <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Ask HBA AI about this Point</span>
                    </button>
                  </div>
                </>
              ) : (
                <div className="py-4 text-center space-y-1.5">
                  <MapPin className="w-5 h-5 text-studio-accent-ink mx-auto" aria-hidden="true" />
                  <h3 className="text-xs font-bold text-studio-ink">
                    Click Anywhere on Map or Select a Feature
                  </h3>
                  <p className="text-[11px] text-studio-ink-muted">
                    Click any open spot on Google Maps to drop a custom GPS waypoint, toggle{' '}
                    <strong className="text-sky-700 dark:text-sky-400">Drop Waypoints</strong> for rapid plotting, or
                    pick a mapped site below.
                  </p>
                </div>
              )}
            </div>

            {/* Quick Entrances 1–6 Jump Bar */}
            <div className="px-4 py-2.5 bg-studio-muted/60 border-b border-studio-border shrink-0 space-y-1.5">
              <div className="text-[10px] font-bold uppercase tracking-wider text-studio-ink-muted">
                Jump to Entrance (Verified GPS GCPs)
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                {[...BRIDPORT_ENTRANCE_GCPS].reverse().map((ent) => {
                  const feature = BRIDPORT_PARK_FEATURES.find((f) => f.id === ent.id)!;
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
                      {ent.code}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Filtered Real Site List */}
            <div className="max-h-[420px] lg:max-h-none lg:flex-1 overflow-y-auto divide-y divide-studio-border">
              {filteredFeatures.length === 0 ? (
                <div className="p-6 text-center text-xs text-studio-ink-muted">
                  No park sites match "{searchQuery}".
                </div>
              ) : (
                filteredFeatures.map((feature) => {
                  const isSelected = selectedFeature?.id === feature.id;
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
                        <div className="text-xs font-semibold text-studio-ink truncate">
                          {feature.label}
                        </div>
                        <div className="text-[10px] font-mono tabular-nums text-studio-ink-muted">
                          {feature.lat.toFixed(5)}, {feature.lng.toFixed(5)}
                        </div>
                      </div>
                      <span
                        className={`text-[10px] font-semibold px-1.5 py-0.5 rounded shrink-0 ${
                          feature.category === 'Entrance'
                            ? 'bg-amber-100 dark:bg-amber-950/60 text-amber-900 dark:text-amber-300'
                            : feature.category === 'Powered Site'
                            ? 'bg-sky-100 dark:bg-sky-950/60 text-sky-900 dark:text-sky-300'
                            : feature.category === 'Camp Site'
                            ? 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-900 dark:text-emerald-300'
                            : 'bg-studio-muted text-studio-ink-secondary'
                        }`}
                      >
                        {feature.category}
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: OFFICIAL PARK MAP GRAPHIC REFERENCE (Map5d.png) */}
      {activeTab === 'graphic' && (
        <div className="flex flex-col min-h-[65dvh] lg:flex-1 lg:min-h-0 bg-[#0F172A] relative lg:overflow-hidden">
          <div className="bg-slate-900 border-b border-slate-800 px-5 py-3 flex flex-wrap items-center justify-between gap-3 shrink-0 z-10">
            <div>
              <h2 className="text-sm font-bold text-white flex items-center gap-2">
                <Layers className="w-4 h-4 text-cyan-400" aria-hidden="true" />
                <span>Bridport Seaside Caravan Park — Source Graphic (Map5d.png)</span>
              </h2>
              <p className="text-xs text-slate-400">
                Original park layout graphic georeferenced to Google Maps via {BRIDPORT_ALL_GCPS.length} verified GPS control points (2D Thin-Plate Spline fit: 0.0m at all {BRIDPORT_ALL_GCPS.length} control points; global overlay RMS: {MAP_GRAPHIC_GLOBAL_FIT.globalRmsMeters.toFixed(1)}m).
              </p>
            </div>
            <div className="flex items-center gap-1.5 bg-slate-800 p-1 rounded border border-slate-700">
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

          <div className="flex-1 overflow-auto p-6 flex items-center justify-center">
            <div
              style={{ transform: `scale(${graphicZoom})`, transformOrigin: 'center center' }}
              className="transition-transform duration-200 shadow-2xl rounded-lg overflow-hidden border border-slate-700 bg-black/40 max-w-6xl"
            >
              <img
                src="/assets/aistudio/Map5d_daddb236.webp"
                alt="Bridport Seaside Caravan Park Official Map Graphic"
                className="w-full h-auto object-contain max-h-[76vh]"
              />
            </div>
          </div>

          <div className="bg-slate-900 border-t border-slate-800 px-5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400 shrink-0">
            <span>
              Tip: Turn on <strong className="text-white">Park Graphic Overlay</strong> inside the Google Map tab to view Map5d.png aligned directly over Google Satellite imagery.
            </span>
            <button
              type="button"
              onClick={() => {
                setShowGraphicOverlay(true);
                setActiveTab('map');
              }}
              className="font-semibold text-cyan-400 hover:underline"
            >
              View Aligned Overlay on Google Maps →
            </button>
          </div>
        </div>
      )}

      {/* TAB 3: REAL FLIGHT PLANS & GPS WAYPOINT BUILDER (NO DEMO MISSIONS) */}
      {activeTab === 'missions' && (
        <div className="lg:flex-1 lg:overflow-y-auto p-3 sm:p-5">
          <div className="max-w-5xl mx-auto space-y-5">
            {/* Active Draft Waypoint Builder */}
            <div className="bg-studio-surface border border-studio-border rounded-md p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-sm font-bold text-studio-ink">
                    DJI Waypoint Flight Plan Builder — Bridport Seaside Caravan Park
                  </h2>
                  <p className="text-xs text-studio-ink-muted">
                    Click anywhere on the Google Map or select any Entrance, Site, or Facility to add
                    real GPS waypoints (drag numbered pins on the map to fine-tune positions), then
                    save or export KML / CSV for DJI Fly.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setActiveTab('map');
                    setWaypointPickMode(true);
                    setSelectedFeature(null);
                    setSelectedMapPoint(null);
                    setSelectedWaypointId(null);
                  }}
                  className="h-8 px-3 rounded bg-[#0284C7] hover:bg-[#0369A1] text-white text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <MapPinPlus className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Drop Waypoints on Map</span>
                </button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
                <label className="space-y-1">
                  <span className="font-semibold text-studio-ink-secondary">Flight Plan Title</span>
                  <input
                    type="text"
                    value={draftPlanTitle}
                    onChange={(e) => setDraftPlanTitle(e.target.value)}
                    placeholder="e.g. Foreshore Sites 1–53 Inspection"
                    className="w-full h-8 px-2.5 rounded border border-studio-border bg-studio-surface text-studio-ink"
                  />
                </label>
                <label className="space-y-1">
                  <span className="font-semibold text-studio-ink-secondary">Aircraft</span>
                  <select
                    value={selectedDrone}
                    onChange={(e) => setSelectedDrone(e.target.value)}
                    className="w-full h-8 px-2 rounded border border-studio-border bg-studio-surface text-studio-ink"
                  >
                    {USER_DJI_FLEET.map((d) => (
                      <option key={d.id} value={d.model}>
                        {d.model}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="space-y-1">
                  <span className="font-semibold text-studio-ink-secondary">Default Altitude (m AGL)</span>
                  <input
                    type="number"
                    min={10}
                    max={120}
                    value={draftAltitude}
                    onChange={(e) => setDraftAltitude(Math.max(10, Math.min(120, Number(e.target.value) || 45)))}
                    className="w-full h-8 px-2.5 rounded border border-studio-border bg-studio-surface text-studio-ink font-mono tabular-nums"
                  />
                </label>
              </div>

              <label className="block space-y-1 text-xs">
                <span className="font-semibold text-studio-ink-secondary">Flight Notes (optional)</span>
                <input
                  type="text"
                  value={draftNotes}
                  onChange={(e) => setDraftNotes(e.target.value)}
                  placeholder="Purpose, wind/CASA clearance checks, roof or foreshore notes…"
                  className="w-full h-8 px-2.5 rounded border border-studio-border bg-studio-surface text-studio-ink"
                />
              </label>

              {/* Quick Manual GPS Coordinate Entry */}
              <form
                onSubmit={handleAddManualWaypoint}
                className="bg-studio-muted/60 border border-studio-border rounded p-3 flex flex-wrap items-end gap-2 text-xs"
              >
                <label className="flex-1 min-w-[150px] space-y-1">
                  <span className="text-[11px] font-semibold text-studio-ink-secondary">
                    Add Point by GPS (Label)
                  </span>
                  <input
                    type="text"
                    value={manualWpLabel}
                    onChange={(e) => setManualWpLabel(e.target.value)}
                    placeholder={`Custom Point ${draftWaypoints.length + 1}`}
                    className="w-full h-7 px-2 rounded border border-studio-border bg-studio-surface text-studio-ink"
                  />
                </label>
                <label className="w-36 space-y-1">
                  <span className="text-[11px] font-semibold text-studio-ink-secondary">Latitude</span>
                  <input
                    type="number"
                    step="0.000001"
                    value={manualWpLat}
                    onChange={(e) => setManualWpLat(e.target.value)}
                    placeholder="-40.994500"
                    className="w-full h-7 px-2 rounded border border-studio-border bg-studio-surface font-mono tabular-nums text-studio-ink"
                  />
                </label>
                <label className="w-36 space-y-1">
                  <span className="text-[11px] font-semibold text-studio-ink-secondary">Longitude</span>
                  <input
                    type="number"
                    step="0.000001"
                    value={manualWpLng}
                    onChange={(e) => setManualWpLng(e.target.value)}
                    placeholder="147.390500"
                    className="w-full h-7 px-2 rounded border border-studio-border bg-studio-surface font-mono tabular-nums text-studio-ink"
                  />
                </label>
                <button
                  type="submit"
                  className="h-7 px-3 rounded border border-studio-border-strong bg-studio-surface hover:bg-studio-muted text-studio-accent-ink font-semibold inline-flex items-center gap-1"
                >
                  <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Add GPS Point</span>
                </button>
              </form>

              {draftWaypoints.length > 0 ? (
                <div className="border border-studio-border rounded overflow-hidden">
                  <div className="bg-studio-muted/60 px-3 py-2 border-b border-studio-border flex items-center justify-between text-xs">
                    <span className="font-semibold text-studio-ink">
                      Active Draft Waypoints ({draftWaypoints.length})
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setDraftWaypoints([]);
                        setSelectedWaypointId(null);
                      }}
                      className="text-red-700 dark:text-red-400 font-semibold hover:underline"
                    >
                      Clear Draft
                    </button>
                  </div>
                  <div className="divide-y divide-studio-border max-h-64 overflow-y-auto">
                    {draftWaypoints.map((wp, idx) => (
                      <div
                        key={wp.id}
                        className="px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs"
                      >
                        <div className="flex flex-wrap items-center gap-2 min-w-0 flex-1">
                          <span className="w-5 h-5 rounded-full bg-[#0284C7] text-white font-mono font-bold text-[11px] flex items-center justify-center shrink-0">
                            {idx + 1}
                          </span>
                          <input
                            type="text"
                            aria-label={`Label for waypoint ${idx + 1}`}
                            value={wp.label}
                            onChange={(e) =>
                              handleUpdateWaypoint(wp.id, { label: e.target.value })
                            }
                            className="h-7 px-2 rounded border border-studio-border bg-studio-surface font-semibold text-studio-ink min-w-[140px] max-w-[220px]"
                          />
                          {wp.isCustomPoint && (
                            <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-orange-50 dark:bg-orange-950/40 text-orange-700 dark:text-orange-400 border border-orange-200 dark:border-orange-800/70">
                              Custom Point
                            </span>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              setActiveTab('map');
                              setWaypointPickMode(false);
                              setSelectedFeature(null);
                              setSelectedMapPoint(null);
                              setSelectedWaypointId(wp.id);
                              setFocusTarget({ lat: wp.lat, lng: wp.lng, zoom: 19, seq: Date.now() });
                            }}
                            className="font-mono tabular-nums text-[11px] text-studio-ink-muted hover:text-sky-600 dark:hover:text-sky-400 hover:underline"
                            title="View waypoint on map"
                          >
                            {wp.lat.toFixed(6)}, {wp.lng.toFixed(6)}
                          </button>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <label className="inline-flex items-center gap-1 text-[11px] text-studio-ink-muted">
                            <input
                              type="number"
                              aria-label={`Altitude for waypoint ${idx + 1}`}
                              min={10}
                              max={120}
                              value={wp.altitudeMeters}
                              onChange={(e) =>
                                handleUpdateWaypoint(wp.id, {
                                  altitudeMeters: Math.max(
                                    10,
                                    Math.min(120, Number(e.target.value) || 45)
                                  ),
                                })
                              }
                              className="w-14 h-7 px-1.5 rounded border border-studio-border bg-studio-surface font-mono tabular-nums text-right text-studio-ink"
                            />
                            <span>m</span>
                          </label>
                          <button
                            type="button"
                            disabled={idx === 0}
                            onClick={() => handleReorderWaypoint(idx, -1)}
                            className="w-6 h-6 rounded border border-studio-border bg-studio-surface hover:bg-studio-surface-hover disabled:opacity-35 text-studio-ink-secondary inline-flex items-center justify-center"
                            title="Move waypoint up"
                          >
                            <ArrowUp className="w-3 h-3" aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            disabled={idx === draftWaypoints.length - 1}
                            onClick={() => handleReorderWaypoint(idx, 1)}
                            className="w-6 h-6 rounded border border-studio-border bg-studio-surface hover:bg-studio-surface-hover disabled:opacity-35 text-studio-ink-secondary inline-flex items-center justify-center"
                            title="Move waypoint down"
                          >
                            <ArrowDown className="w-3 h-3" aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setDraftWaypoints((prev) => prev.filter((item) => item.id !== wp.id));
                              if (selectedWaypointId === wp.id) setSelectedWaypointId(null);
                            }}
                            className="w-6 h-6 rounded text-studio-ink-muted hover:text-red-700 dark:hover:text-red-400 inline-flex items-center justify-center"
                            title="Remove waypoint"
                          >
                            <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="border border-dashed border-studio-border-strong rounded p-4 text-center text-xs text-studio-ink-muted">
                  No waypoints in draft yet. Click{' '}
                  <strong className="text-sky-700 dark:text-sky-400">Drop Waypoints on Map</strong> to click anywhere
                  on the satellite map, select any Entrance or Site, or enter GPS coordinates above.
                </div>
              )}

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleSaveFlightPlan}
                  disabled={draftWaypoints.length === 0}
                  className="h-8 px-3.5 rounded bg-studio-accent hover:bg-studio-accent-hover disabled:opacity-40 text-white text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Save Flight Plan</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    handleExportKml(
                      draftPlanTitle.trim() || `Bridport ${selectedDrone} Plan`,
                      draftWaypoints
                    )
                  }
                  disabled={draftWaypoints.length === 0}
                  className="h-8 px-3 rounded border border-studio-border-strong bg-studio-surface hover:bg-studio-surface-hover disabled:opacity-40 text-studio-accent-ink text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <Download className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Export KML</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    handleExportCsv(
                      draftPlanTitle.trim() || `Bridport ${selectedDrone} Plan`,
                      draftWaypoints
                    )
                  }
                  disabled={draftWaypoints.length === 0}
                  className="h-8 px-3 rounded border border-studio-border-strong bg-studio-surface hover:bg-studio-surface-hover disabled:opacity-40 text-studio-accent-ink text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <Download className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Export CSV</span>
                </button>
              </div>
            </div>

            {/* Saved Flight Plans List */}
            <div className="space-y-3">
              <h3 className="text-xs font-bold uppercase tracking-wider text-studio-ink-muted">
                Saved Flight Plans ({savedPlans.length})
              </h3>
              {savedPlans.length === 0 ? (
                <div className="bg-studio-surface border border-studio-border rounded-md p-6 text-center text-xs text-studio-ink-muted">
                  No flight plans saved yet. Create your first real Bridport waypoint flight plan above.
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {savedPlans.map((plan) => (
                    <div
                      key={plan.id}
                      className="bg-studio-surface border border-studio-border rounded-md p-4 space-y-3 flex flex-col justify-between"
                    >
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-mono text-studio-accent-ink font-semibold">
                            {plan.droneModel}
                          </span>
                          <span className="text-[11px] font-mono tabular-nums text-studio-ink-muted">
                            {new Date(plan.createdAt).toLocaleDateString()}
                          </span>
                        </div>
                        <h4 className="text-sm font-bold text-studio-ink">{plan.title}</h4>
                        {plan.notes && <p className="text-xs text-studio-ink-secondary">{plan.notes}</p>}
                        <div className="text-[11px] font-mono tabular-nums text-studio-ink-muted">
                          {plan.waypoints.length} waypoint(s) · {plan.altitudeMeters}m AGL ·{' '}
                          {plan.waypoints.map((w) => w.code).join(' → ')}
                        </div>
                      </div>

                      <div className="pt-2.5 border-t border-studio-border flex flex-wrap items-center justify-between gap-2 text-xs">
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              setDraftWaypoints(plan.waypoints);
                              setSelectedDrone(plan.droneModel);
                              setActiveTab('map');
                            }}
                            className="font-semibold text-studio-accent-ink hover:underline inline-flex items-center gap-1"
                          >
                            <Navigation className="w-3 h-3" aria-hidden="true" />
                            <span>Show on Map</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleExportKml(plan.title, plan.waypoints)}
                            className="font-semibold text-studio-accent-ink hover:underline"
                          >
                            KML
                          </button>
                          <button
                            type="button"
                            onClick={() => handleExportCsv(plan.title, plan.waypoints)}
                            className="font-semibold text-studio-accent-ink hover:underline"
                          >
                            CSV
                          </button>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleDeletePlan(plan.id)}
                          className="text-red-700 dark:text-red-400 hover:underline font-semibold"
                        >
                          Delete
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: ACTUAL DJI DRONE FLEET (NO FAKE TELEMETRY) */}
      {activeTab === 'fleet' && (
        <div className="lg:flex-1 lg:overflow-y-auto p-3 sm:p-5">
          <div className="max-w-5xl mx-auto space-y-5">
            <div className="bg-studio-surface border border-studio-border rounded-md p-5 space-y-3">
              <div>
                <h2 className="text-sm font-bold text-studio-ink">
                  Registered DJI Fleet — Bridport Seaside Caravan Park
                </h2>
                <p className="text-xs text-studio-ink-muted">
                  Select your active aircraft for waypoint planning and AI pre-flight checklists. Live telemetry is not simulated when no aircraft controller is connected.
                </p>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                {USER_DJI_FLEET.map((drone) => {
                  const isActive = selectedDrone === drone.model;
                  return (
                    <button
                      key={drone.id}
                      type="button"
                      onClick={() => {
                        setSelectedDrone(drone.model);
                        setNotice({
                          tone: 'info',
                          text: `Active aircraft set to ${drone.model}.`,
                        });
                      }}
                      className={`p-4 rounded-md border text-left space-y-2 transition-colors ${
                        isActive
                          ? 'border-studio-accent bg-studio-accent text-white'
                          : 'border-studio-border bg-studio-muted/60 text-studio-ink hover:bg-studio-muted'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-bold">{drone.model}</span>
                        <span
                          className={`text-[10px] font-semibold px-1.5 py-0.5 rounded ${
                            isActive
                              ? 'bg-studio-surface/20 text-white'
                              : 'bg-studio-surface border border-studio-border text-studio-accent-ink'
                          }`}
                        >
                          {isActive ? 'Active' : drone.weightClass}
                        </span>
                      </div>
                      <div
                        className={`text-[11px] font-mono ${
                          isActive ? 'text-slate-200' : 'text-studio-ink-muted'
                        }`}
                      >
                        {drone.cameraSpec}
                      </div>
                      <p
                        className={`text-xs leading-relaxed ${
                          isActive ? 'text-slate-100' : 'text-studio-ink-secondary'
                        }`}
                      >
                        {drone.recommendedRole}
                      </p>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Verified Ground Control Point Reference Table (13 GCPs) */}
            <div className="bg-studio-surface border border-studio-border rounded-md overflow-hidden">
              <div className="px-5 py-3 border-b border-studio-border bg-studio-muted/60">
                <h3 className="text-xs font-bold uppercase tracking-wider text-studio-ink">
                  Bridport Park Georeferencing Control Points ({BRIDPORT_ALL_GCPS.length} Verified GPS GCPs · 2D TPS)
                </h3>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-studio-muted/60 border-b border-studio-border text-studio-ink-muted">
                    <tr>
                      <th className="px-4 py-2 font-semibold">Control Point</th>
                      <th className="px-4 py-2 font-semibold">DMS Coordinates</th>
                      <th className="px-4 py-2 font-semibold">Decimal Lat / Lng</th>
                      <th className="px-4 py-2 font-semibold">Map5d Anchor</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-studio-border">
                    {BRIDPORT_ALL_GCPS.map((gcp) => (
                      <tr key={gcp.id} className="hover:bg-studio-surface-hover">
                        <td className="px-4 py-2 font-semibold text-studio-ink">{gcp.label}</td>
                        <td className="px-4 py-2 font-mono tabular-nums text-studio-ink">{gcp.dms}</td>
                        <td className="px-4 py-2 font-mono tabular-nums text-studio-ink-secondary">
                          {gcp.lat.toFixed(6)}, {gcp.lng.toFixed(6)}
                        </td>
                        <td className="px-4 py-2 font-mono tabular-nums text-studio-ink-muted">
                          x {gcp.graphicX.toFixed(1)}%, y {gcp.graphicY.toFixed(1)}%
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
        </>
      )}
    </div>
  );
};
