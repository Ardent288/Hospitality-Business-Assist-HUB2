import React, { useEffect, useMemo, useRef, useState } from 'react';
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
  Building2,
  Camera,
  ClipboardCheck,
  Compass,
  Crosshair,
  ExternalLink,
  Eye,
  EyeOff,
  Globe,
  MapPin,
  MapPinPlus,
  Navigation,
  Pencil,
  Target,
  Triangle,
} from 'lucide-react';
import { BRIDPORT_PARK_CENTER, formatLatLngDms } from '../data/bridportParkGeoref';
import {
  DEFAULT_POI_CATEGORIES,
  type GcpVerificationStatus,
  type PointOfInterest,
} from '../services/poiSystemService';

type GoogleMapTypeId = 'satellite' | 'hybrid' | 'roadmap' | 'terrain';
const GMP_ATTRIBUTION_IDS = ['gmp_mcp_codeassist_v1_aistudio'];

export const POI_CATEGORY_STYLES: Record<
  string,
  { color: string; bg: string; border: string; shortLabel: string }
> = {
  'Ground Control Point': {
    color: '#B91C1C',
    bg: '#FEF2F2',
    border: '#FCA5A5',
    shortLabel: 'GCP',
  },
  '360 Photo Location': {
    color: '#7C3AED',
    bg: '#F5F3FF',
    border: '#C4B5FD',
    shortLabel: '360°',
  },
  'Street View Photo Location': {
    color: '#0284C7',
    bg: '#F0F9FF',
    border: '#7DD3FC',
    shortLabel: 'SV',
  },
  'Drone Photo Location': {
    color: '#0D9488',
    bg: '#F0FDFA',
    border: '#5EEAD4',
    shortLabel: 'DRONE',
  },
  'Survey Reference Point': {
    color: '#D97706',
    bg: '#FFFBEB',
    border: '#FCD34D',
    shortLabel: 'REF',
  },
  'Site Photograph': {
    color: '#15803D',
    bg: '#F0FDF4',
    border: '#86EFAC',
    shortLabel: 'PHOTO',
  },
  Infrastructure: {
    color: '#4338CA',
    bg: '#EEF2FF',
    border: '#A5B4FC',
    shortLabel: 'INFRA',
  },
  'Inspection Location': {
    color: '#BE185D',
    bg: '#FDF2F8',
    border: '#F9A8D4',
    shortLabel: 'INSP',
  },
  Other: {
    color: '#475569',
    bg: '#F8FAFC',
    border: '#CBD5E1',
    shortLabel: 'POI',
  },
};

export function getPoiCategoryStyle(category: string) {
  return (
    POI_CATEGORY_STYLES[category] ?? {
      color: '#475569',
      bg: '#F8FAFC',
      border: '#CBD5E1',
      shortLabel: 'POI',
    }
  );
}

export function getGcpStatusRingColor(status?: GcpVerificationStatus): string {
  switch (status) {
    case 'Verified':
      return '#16A34A';
    case 'Measured':
      return '#2563EB';
    case 'Retired':
      return '#64748B';
    case 'Proposed':
    default:
      return '#D97706';
  }
}

const PoiMapCameraController: React.FC<{
  focusTarget: { lat: number; lng: number; zoom?: number; seq: number } | null;
  fitPointsSeq: number;
  points: PointOfInterest[];
}> = ({ focusTarget, fitPointsSeq, points }) => {
  const map = useMap();

  useEffect(() => {
    if (!map || !focusTarget) return;
    map.panTo({ lat: focusTarget.lat, lng: focusTarget.lng });
    if (focusTarget.zoom !== undefined) {
      map.setZoom(focusTarget.zoom);
    }
  }, [map, focusTarget]);

  useEffect(() => {
    if (!map || fitPointsSeq === 0 || typeof google === 'undefined') return;
    if (points.length === 0) {
      map.panTo(BRIDPORT_PARK_CENTER);
      map.setZoom(17);
      return;
    }
    if (points.length === 1) {
      map.panTo({ lat: points[0].lat, lng: points[0].lng });
      map.setZoom(19);
      return;
    }
    const bounds = new google.maps.LatLngBounds();
    for (const p of points) {
      bounds.extend({ lat: p.lat, lng: p.lng });
    }
    map.fitBounds(bounds, 56);
  }, [map, fitPointsSeq, points]);

  return null;
};

const PoiMapStatusOverlay: React.FC = () => {
  const isLoaded = useApiIsLoaded();
  const status = useApiLoadingStatus();

  if (status === APILoadingStatus.FAILED || status === APILoadingStatus.AUTH_FAILURE) {
    return (
      <div className="absolute inset-0 z-20 flex items-center justify-center bg-slate-950/85 p-6 text-center">
        <div className="max-w-md bg-white border border-[#FECACA] rounded-md p-4 space-y-1.5">
          <p className="text-xs font-bold text-[#B91C1C]">Google Maps failed to load</p>
          <p className="text-[11px] text-[#434E72]">
            Verify your Google Maps Platform API key or network connection. Your POI/GCP records remain safely editable in the list.
          </p>
        </div>
      </div>
    );
  }

  if (!isLoaded) {
    return (
      <div className="absolute inset-0 z-20 flex items-center justify-center bg-slate-900/75 text-white text-xs font-medium">
        Loading interactive satellite map…
      </div>
    );
  }
  return null;
};

const PoiMarkerGlyph: React.FC<{
  point: PointOfInterest;
  isSelected: boolean;
}> = ({ point, isSelected }) => {
  const isGcp = point.category === 'Ground Control Point';

  if (isGcp) {
    const status = point.surveyControl?.verificationStatus ?? 'Proposed';
    const ringColor = getGcpStatusRingColor(status);
    const label = point.surveyControl?.gcpId || point.referenceNumber || 'GCP';
    return (
      <div
        className={`flex flex-col items-center select-none cursor-pointer transition-transform ${
          isSelected ? 'scale-115' : 'hover:scale-110'
        }`}
      >
        {/* Classic Photogrammetry Quartered Survey Control Target */}
        <div
          className="relative w-7 h-7 rounded-full flex items-center justify-center shadow-lg bg-white"
          style={{
            border: `2.5px solid ${ringColor}`,
            boxShadow: isSelected ? `0 0 0 3px rgba(255,255,255,0.9), 0 0 0 5px ${ringColor}` : undefined,
          }}
        >
          <svg viewBox="0 0 24 24" className="w-5 h-5" aria-hidden="true">
            <circle cx="12" cy="12" r="10" fill="#FEF08A" stroke="#1E293B" strokeWidth="1.5" />
            <path d="M12 2 A10 10 0 0 1 22 12 L12 12 Z" fill="#1E293B" />
            <path d="M12 22 A10 10 0 0 1 2 12 L12 12 Z" fill="#1E293B" />
            <line x1="12" y1="0" x2="12" y2="24" stroke="#DC2626" strokeWidth="1.4" />
            <line x1="0" y1="12" x2="24" y2="12" stroke="#DC2626" strokeWidth="1.4" />
            <circle cx="12" cy="12" r="2.2" fill="#DC2626" stroke="#FFFFFF" strokeWidth="0.9" />
          </svg>
        </div>
        <span
          className="mt-0.5 px-1.5 py-0.2 rounded text-[9px] font-mono font-bold text-white shadow-md whitespace-nowrap border border-white/80"
          style={{ backgroundColor: status === 'Retired' ? '#475569' : '#991B1B' }}
        >
          {label}
        </span>
      </div>
    );
  }

  const style = getPoiCategoryStyle(point.category);
  const renderIcon = () => {
    switch (point.category) {
      case '360 Photo Location':
        return <Globe className="w-3.5 h-3.5 text-white" aria-hidden="true" />;
      case 'Street View Photo Location':
        return <Compass className="w-3.5 h-3.5 text-white" aria-hidden="true" />;
      case 'Drone Photo Location':
        return <Camera className="w-3.5 h-3.5 text-white" aria-hidden="true" />;
      case 'Site Photograph':
        return <Camera className="w-3.5 h-3.5 text-white" aria-hidden="true" />;
      case 'Infrastructure':
        return <Building2 className="w-3.5 h-3.5 text-white" aria-hidden="true" />;
      case 'Inspection Location':
        return <ClipboardCheck className="w-3.5 h-3.5 text-white" aria-hidden="true" />;
      case 'Survey Reference Point':
        return <Triangle className="w-3.5 h-3.5 text-white" aria-hidden="true" />;
      default:
        return <MapPin className="w-3.5 h-3.5 text-white" aria-hidden="true" />;
    }
  };

  return (
    <div
      className={`flex flex-col items-center select-none cursor-pointer transition-transform ${
        isSelected ? 'scale-115' : 'hover:scale-110'
      }`}
    >
      <div
        className={`h-7 px-2 rounded-md border-2 border-white shadow-lg inline-flex items-center gap-1 ${
          isSelected ? 'ring-2 ring-[#FACC15]' : ''
        }`}
        style={{ backgroundColor: style.color }}
      >
        {renderIcon()}
        <span className="text-[10px] font-bold text-white tracking-tight whitespace-nowrap">
          {point.category === '360 Photo Location'
            ? '360°'
            : point.referenceNumber
            ? point.referenceNumber.slice(0, 10)
            : style.shortLabel}
        </span>
      </div>
      <div
        className="w-0 h-0 border-l-[5px] border-l-transparent border-r-[5px] border-r-transparent border-t-[6px]"
        style={{ borderTopColor: style.color }}
      />
    </div>
  );
};

interface PoiInteractiveMapProps {
  mode: 'poi' | 'gcp';
  mapsApiKey: string;
  points: PointOfInterest[];
  selectedPointId: string | null;
  focusTarget: { lat: number; lng: number; zoom?: number; seq: number } | null;
  pickMode: boolean;
  onCancelPickMode: () => void;
  onPickCoordinates: (lat: number, lng: number) => void;
  onSelectPoint: (point: PointOfInterest | null) => void;
  onEditPoint: (point: PointOfInterest) => void;
  hiddenCategories?: Set<string>;
  onToggleCategoryVisibility?: (category: string) => void;
  availableCategories?: string[];
}

export const PoiInteractiveMap: React.FC<PoiInteractiveMapProps> = ({
  mode,
  mapsApiKey,
  points,
  selectedPointId,
  focusTarget,
  pickMode,
  onCancelPickMode,
  onPickCoordinates,
  onSelectPoint,
  onEditPoint,
  hiddenCategories,
  onToggleCategoryVisibility,
  availableCategories = DEFAULT_POI_CATEGORIES,
}) => {
  const [mapTypeId, setMapTypeId] = useState<GoogleMapTypeId>('satellite');
  const [fitPointsSeq, setFitPointsSeq] = useState<number>(0);
  const [showLayerControls, setShowLayerControls] = useState<boolean>(false);
  const [isCompact, setIsCompact] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.matchMedia('(max-width: 1023px)').matches : false
  );
  const lastCenteredParkRef = useRef<number>(0);
  const [internalFocus, setInternalFocus] = useState<{
    lat: number;
    lng: number;
    zoom?: number;
    seq: number;
  } | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const mq = window.matchMedia('(max-width: 1023px)');
    const update = () => setIsCompact(mq.matches);
    update();
    mq.addEventListener('change', update);
    return () => mq.removeEventListener('change', update);
  }, []);

  const visiblePoints = useMemo(() => {
    if (!hiddenCategories || hiddenCategories.size === 0) return points;
    return points.filter((p) => !hiddenCategories.has(p.category));
  }, [points, hiddenCategories]);

  const selectedPoint = useMemo(
    () => visiblePoints.find((p) => p.id === selectedPointId) ?? null,
    [visiblePoints, selectedPointId]
  );

  const effectiveFocus = useMemo(() => {
    if (!focusTarget) return internalFocus;
    if (!internalFocus) return focusTarget;
    return focusTarget.seq >= internalFocus.seq ? focusTarget : internalFocus;
  }, [focusTarget, internalFocus]);

  const handleCenterPark = () => {
    lastCenteredParkRef.current = Date.now();
    setInternalFocus({
      lat: BRIDPORT_PARK_CENTER.lat,
      lng: BRIDPORT_PARK_CENTER.lng,
      zoom: 17,
      seq: Date.now(),
    });
  };

  return (
    <div className="flex flex-col bg-white border border-[#D9DDEC] rounded-md overflow-hidden shadow-xs">
      {/* Map Toolbar */}
      <div className="bg-[#F8F9FC] border-b border-[#D9DDEC] px-3 py-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-xs font-bold text-[#1B2340] inline-flex items-center gap-1.5 mr-1">
            {mode === 'gcp' ? (
              <Target className="w-3.5 h-3.5 text-[#B91C1C]" aria-hidden="true" />
            ) : (
              <MapPin className="w-3.5 h-3.5 text-[#2F3B69]" aria-hidden="true" />
            )}
            <span>
              {mode === 'gcp'
                ? `Survey Control Map (${visiblePoints.length} GCP${visiblePoints.length === 1 ? '' : 's'})`
                : `POI Map (${visiblePoints.length} visible)`}
            </span>
          </span>

          <div className="inline-flex rounded border border-[#D9DDEC] bg-white overflow-hidden">
            {(['satellite', 'hybrid', 'roadmap', 'terrain'] as GoogleMapTypeId[]).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setMapTypeId(t)}
                className={`h-6 px-2 text-[10px] font-semibold capitalize transition-colors ${
                  mapTypeId === t
                    ? 'bg-[#2F3B69] text-white'
                    : 'text-[#434E72] hover:bg-[#ECEDF7]'
                }`}
              >
                {t}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {mode === 'poi' && onToggleCategoryVisibility && (
            <button
              type="button"
              onClick={() => setShowLayerControls((v) => !v)}
              className={`h-6 px-2 rounded border text-[11px] font-semibold inline-flex items-center gap-1 ${
                showLayerControls || (hiddenCategories && hiddenCategories.size > 0)
                  ? 'bg-[#ECEDF7] border-[#2F3B69] text-[#1B2340]'
                  : 'bg-white border-[#D9DDEC] text-[#434E72] hover:bg-[#ECEDF7]'
              }`}
            >
              {hiddenCategories && hiddenCategories.size > 0 ? (
                <EyeOff className="w-3 h-3" aria-hidden="true" />
              ) : (
                <Eye className="w-3 h-3" aria-hidden="true" />
              )}
              <span>
                Categories
                {hiddenCategories && hiddenCategories.size > 0
                  ? ` (${hiddenCategories.size} hidden)`
                  : ''}
              </span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setFitPointsSeq((s) => s + 1)}
            className="h-6 px-2 rounded border border-[#D9DDEC] bg-white hover:bg-[#ECEDF7] text-[#1B2340] text-[11px] font-semibold inline-flex items-center gap-1"
            title="Fit all visible points"
          >
            <Crosshair className="w-3 h-3" aria-hidden="true" />
            <span>Fit Points</span>
          </button>
          <button
            type="button"
            onClick={handleCenterPark}
            className="h-6 px-2 rounded border border-[#D9DDEC] bg-white hover:bg-[#ECEDF7] text-[#1B2340] text-[11px] font-semibold inline-flex items-center gap-1"
            title="Centre on Bridport Seaside Caravan Park"
          >
            <Navigation className="w-3 h-3" aria-hidden="true" />
            <span>Park</span>
          </button>
        </div>
      </div>

      {/* Category Visibility Bar (POI Mode) */}
      {mode === 'poi' && showLayerControls && onToggleCategoryVisibility && (
        <div className="bg-white border-b border-[#D9DDEC] px-3 py-2 flex flex-wrap items-center gap-1.5">
          <span className="text-[10px] font-bold uppercase tracking-wider text-[#5E698E] mr-1">
            Show / Hide Marker Categories:
          </span>
          {availableCategories.map((cat) => {
            const isHidden = hiddenCategories?.has(cat) ?? false;
            const style = getPoiCategoryStyle(cat);
            return (
              <button
                key={cat}
                type="button"
                onClick={() => onToggleCategoryVisibility(cat)}
                className={`h-6 px-2 rounded border text-[10px] font-semibold inline-flex items-center gap-1.5 transition-opacity ${
                  isHidden
                    ? 'bg-[#F8F9FC] border-[#E2E8F0] text-[#94A3B8] line-through opacity-65'
                    : 'bg-white border-[#D9DDEC] text-[#1B2340]'
                }`}
              >
                <span
                  className="w-2 h-2 rounded-full shrink-0"
                  style={{ backgroundColor: isHidden ? '#94A3B8' : style.color }}
                />
                <span>{cat}</span>
              </button>
            );
          })}
        </div>
      )}

      {/* Map Pick Mode Banner */}
      {pickMode && (
        <div className="bg-[#FFF7ED] border-b border-[#FDBA74] px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs text-[#9A3412]">
          <div className="flex items-center gap-2 font-semibold">
            <MapPinPlus className="w-4 h-4 text-[#EA580C] shrink-0" aria-hidden="true" />
            <span>
              Click anywhere on the map to set the {mode === 'gcp' ? 'Ground Control Point' : 'Point of Interest'} location.
            </span>
          </div>
          <button
            type="button"
            onClick={onCancelPickMode}
            className="h-6 px-2.5 rounded border border-[#FB923C] bg-white hover:bg-[#FFEDD5] text-[#9A3412] text-[11px] font-semibold"
          >
            Cancel Pick
          </button>
        </div>
      )}

      {/* Interactive Google Map Canvas */}
      <div className="relative w-full h-[360px] sm:h-[420px] lg:h-[480px] bg-slate-900">
        {mapsApiKey ? (
          <APIProvider apiKey={mapsApiKey} libraries={['marker']} language="en" region="AU">
            <PoiMapStatusOverlay />
            <GoogleMap
              style={{ width: '100%', height: '100%' }}
              defaultCenter={
                visiblePoints.length > 0
                  ? { lat: visiblePoints[0].lat, lng: visiblePoints[0].lng }
                  : BRIDPORT_PARK_CENTER
              }
              defaultZoom={17}
              mapId="DEMO_MAP_ID"
              mapTypeId={mapTypeId}
              gestureHandling={isCompact ? 'cooperative' : 'greedy'}
              disableDefaultUI={false}
              mapTypeControl={false}
              streetViewControl={true}
              fullscreenControl={true}
              scaleControl={true}
              tilt={0}
              clickableIcons={!pickMode}
              draggableCursor={pickMode ? 'crosshair' : undefined}
              internalUsageAttributionIds={GMP_ATTRIBUTION_IDS}
              onClick={(ev) => {
                const ll = ev.detail.latLng;
                if (pickMode && ll) {
                  onPickCoordinates(Number(ll.lat.toFixed(7)), Number(ll.lng.toFixed(7)));
                }
              }}
            >
              <PoiMapCameraController
                focusTarget={effectiveFocus}
                fitPointsSeq={fitPointsSeq}
                points={visiblePoints}
              />

              {visiblePoints.map((point) => {
                const isSelected = point.id === selectedPointId;
                const isGcp = point.category === 'Ground Control Point';
                return (
                  <AdvancedMarker
                    key={point.id}
                    position={{ lat: point.lat, lng: point.lng }}
                    zIndex={isSelected ? 600 : isGcp ? 400 : 250}
                    title={`${point.name} (${point.category})`}
                    onClick={() => {
                      if (pickMode) {
                        onPickCoordinates(point.lat, point.lng);
                        return;
                      }
                      onSelectPoint(point);
                    }}
                  >
                    <PoiMarkerGlyph point={point} isSelected={isSelected} />
                  </AdvancedMarker>
                );
              })}

              {selectedPoint && !pickMode && (
                <InfoWindow
                  position={{ lat: selectedPoint.lat, lng: selectedPoint.lng }}
                  onCloseClick={() => onSelectPoint(null)}
                  pixelOffset={[0, -28]}
                >
                  <div className="min-w-[220px] max-w-[270px] text-studio-ink p-0.5 space-y-1.5">
                    <div className="flex items-start justify-between gap-2">
                      <span className="font-bold text-xs leading-tight">{selectedPoint.name}</span>
                      <span
                        className="text-[9px] font-bold px-1.5 py-0.5 rounded shrink-0"
                        style={{
                          backgroundColor: getPoiCategoryStyle(selectedPoint.category).bg,
                          color: getPoiCategoryStyle(selectedPoint.category).color,
                        }}
                      >
                        {selectedPoint.category}
                      </span>
                    </div>

                    {selectedPoint.surveyControl && (
                      <div className="text-[10px] font-mono bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800/70 rounded px-1.5 py-1 space-y-0.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-bold text-red-700 dark:text-red-400">
                            {selectedPoint.surveyControl.gcpId}
                          </span>
                          <span className="font-bold uppercase text-studio-ink">
                            {selectedPoint.surveyControl.verificationStatus}
                          </span>
                        </div>
                        {(selectedPoint.surveyControl.easting || selectedPoint.surveyControl.northing) && (
                          <div className="text-studio-ink-secondary">
                            E {selectedPoint.surveyControl.easting || '—'} · N{' '}
                            {selectedPoint.surveyControl.northing || '—'}
                          </div>
                        )}
                        {selectedPoint.surveyControl.horizontalCrs && (
                          <div className="text-studio-ink-muted">
                            {selectedPoint.surveyControl.horizontalCrs}{' '}
                            {selectedPoint.surveyControl.epsgCode}
                          </div>
                        )}
                      </div>
                    )}

                    <div className="text-[10px] font-mono tabular-nums text-studio-ink">
                      {selectedPoint.rawLatitude ?? selectedPoint.lat.toFixed(6)},{' '}
                      {selectedPoint.rawLongitude ?? selectedPoint.lng.toFixed(6)}
                    </div>
                    <div className="text-[10px] font-mono tabular-nums text-studio-ink-muted">
                      {formatLatLngDms(selectedPoint.lat, selectedPoint.lng)}
                    </div>
                    <div className="text-[10px] text-studio-ink-muted">
                      Source: <strong className="text-studio-ink">{selectedPoint.coordinateSource}</strong>
                      {selectedPoint.coordinateAccuracy !== undefined
                        ? ` (±${selectedPoint.coordinateAccuracy}m)`
                        : ''}
                      {selectedPoint.crs ? ` · ${selectedPoint.crs}` : ''}
                    </div>

                    {selectedPoint.description && (
                      <p className="text-[11px] text-studio-ink-secondary line-clamp-2">
                        {selectedPoint.description}
                      </p>
                    )}

                    {selectedPoint.photoUrl && (
                      <img
                        src={selectedPoint.photoUrl}
                        alt={selectedPoint.name}
                        className="w-full h-24 object-cover rounded border border-studio-border"
                      />
                    )}

                    <div className="flex flex-wrap items-center gap-1.5 pt-1">
                      <button
                        type="button"
                        onClick={() => onEditPoint(selectedPoint)}
                        className="h-6 px-2 rounded bg-[#2F3B69] hover:bg-[#232D54] text-white text-[10px] font-semibold inline-flex items-center gap-1"
                      >
                        <Pencil className="w-2.5 h-2.5" aria-hidden="true" />
                        <span>Edit</span>
                      </button>
                      {(selectedPoint.pano360Url || selectedPoint.webUrl) && (
                        <a
                          href={selectedPoint.pano360Url || selectedPoint.webUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="h-6 px-2 rounded bg-[#7C3AED] hover:bg-[#6D28D9] text-white text-[10px] font-semibold inline-flex items-center gap-1"
                        >
                          <ExternalLink className="w-2.5 h-2.5" aria-hidden="true" />
                          <span>Open 360°</span>
                        </a>
                      )}
                      {selectedPoint.streetViewUrl && (
                        <a
                          href={selectedPoint.streetViewUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="h-6 px-2 rounded bg-[#0284C7] hover:bg-[#0369A1] text-white text-[10px] font-semibold inline-flex items-center gap-1"
                        >
                          <ExternalLink className="w-2.5 h-2.5" aria-hidden="true" />
                          <span>Street View</span>
                        </a>
                      )}
                    </div>
                  </div>
                </InfoWindow>
              )}
            </GoogleMap>
          </APIProvider>
        ) : (
          <div className="absolute inset-0 flex items-center justify-center p-6 text-center bg-slate-900 text-slate-200">
            <div className="max-w-sm space-y-2">
              <p className="text-xs font-bold">Google Maps API Key Not Configured</p>
              <p className="text-[11px] text-slate-400">
                Points of Interest and Ground Control Points remain fully usable in the register below, including GPS capture, manual precision coordinates, EXIF photo import, and GIS exports.
              </p>
            </div>
          </div>
        )}
      </div>

      {/* Distinct Marker Legend Footer */}
      <div className="bg-[#F8F9FC] border-t border-[#D9DDEC] px-3 py-1.5 flex flex-wrap items-center justify-between gap-2 text-[10px] text-[#5E698E]">
        <div className="flex flex-wrap items-center gap-3">
          {mode === 'gcp' ? (
            <>
              <span className="inline-flex items-center gap-1 font-semibold text-[#1B2340]">
                <span className="w-2.5 h-2.5 rounded-full bg-[#16A34A]" /> Verified
              </span>
              <span className="inline-flex items-center gap-1 font-semibold text-[#1B2340]">
                <span className="w-2.5 h-2.5 rounded-full bg-[#2563EB]" /> Measured
              </span>
              <span className="inline-flex items-center gap-1 font-semibold text-[#1B2340]">
                <span className="w-2.5 h-2.5 rounded-full bg-[#D97706]" /> Proposed
              </span>
              <span className="inline-flex items-center gap-1 font-semibold text-[#1B2340]">
                <span className="w-2.5 h-2.5 rounded-full bg-[#64748B]" /> Retired
              </span>
            </>
          ) : (
            <>
              <span className="inline-flex items-center gap-1">
                <span className="w-2 h-2 rounded-full bg-[#7C3AED]" /> 360° Photo
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-2 h-2 rounded-full bg-[#0284C7]" /> Street View
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-2 h-2 rounded-full bg-[#15803D]" /> Site Photo
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-2 h-2 rounded-full bg-[#4338CA]" /> Infrastructure
              </span>
              <span className="inline-flex items-center gap-1 font-semibold text-[#991B1B]">
                <span className="w-2.5 h-2.5 rounded-full border-2 border-[#DC2626] bg-[#FEF08A]" /> Survey GCP
              </span>
            </>
          )}
        </div>
        <span>Independent of drone flight waypoints</span>
      </div>
    </div>
  );
};
