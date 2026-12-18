import React, { useEffect, useRef } from 'react';
import { AdvancedMarker, useMap } from '@vis.gl/react-google-maps';
import type { LatLngPoint, ParkWorksPriority } from '../services/parkPlanningService';
import type { UnifiedParkFeature } from './ParkFeatureListPanel';

function areaPolygonPalette(
  featureType: string,
  status: string,
  priority: ParkWorksPriority,
  isSelected: boolean
): { stroke: string; fill: string } {
  if (status === 'Completed') {
    return { stroke: '#15803D', fill: '#22C55E' };
  }
  if (priority === 'Urgent') {
    return { stroke: '#B91C1C', fill: '#EF4444' };
  }
  if (isSelected) {
    return { stroke: '#0284C7', fill: '#38BDF8' };
  }
  switch (featureType) {
    case 'Hazard / Tree':
      return { stroke: '#DC2626', fill: '#F87171' };
    case 'Utility / Service':
      return { stroke: '#0F766E', fill: '#14B8A6' };
    case 'Infrastructure':
      return { stroke: '#7E22CE', fill: '#A855F7' };
    case 'Upgrade Plan':
      return { stroke: '#1D4ED8', fill: '#3B82F6' };
    case 'Signage / Access':
      return { stroke: '#334155', fill: '#64748B' };
    case 'Works Zone':
    default:
      return { stroke: '#D97706', fill: '#F59E0B' };
  }
}

interface ParkAreaPolygonOverlayProps {
  feature: UnifiedParkFeature;
  isSelected: boolean;
  isDimmedOutsideDate?: boolean;
  onSelect: (feature: UnifiedParkFeature) => void;
  onMapPlacementClick?: (lat: number, lng: number) => void;
  isPlacementActive: boolean;
}

export const ParkAreaPolygonOverlay: React.FC<ParkAreaPolygonOverlayProps> = ({
  feature,
  isSelected,
  isDimmedOutsideDate = false,
  onSelect,
  onMapPlacementClick,
  isPlacementActive,
}) => {
  const map = useMap();
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;
  const onPlacementRef = useRef(onMapPlacementClick);
  onPlacementRef.current = onMapPlacementClick;
  const featureRef = useRef(feature);
  featureRef.current = feature;
  const placementActiveRef = useRef(isPlacementActive);
  placementActiveRef.current = isPlacementActive;

  useEffect(() => {
    if (
      !map ||
      feature.geometryType !== 'area' ||
      feature.polygon.length < 3 ||
      typeof google === 'undefined' ||
      !google.maps?.Polygon
    ) {
      return;
    }

    const palette = areaPolygonPalette(
      feature.categoryOrType,
      feature.status,
      feature.priority,
      isSelected
    );

    const polygon = new google.maps.Polygon({
      paths: feature.polygon,
      strokeColor: palette.stroke,
      strokeOpacity: isDimmedOutsideDate ? 0.45 : isSelected ? 1 : 0.9,
      strokeWeight: isSelected ? 3.5 : 2.5,
      fillColor: palette.fill,
      fillOpacity: isDimmedOutsideDate ? 0.1 : isSelected ? 0.34 : 0.22,
      clickable: true,
      zIndex: isSelected ? 220 : 120,
      map,
    });

    const clickListener = polygon.addListener('click', (ev: google.maps.MapMouseEvent) => {
      if (placementActiveRef.current && ev.latLng && onPlacementRef.current) {
        onPlacementRef.current(ev.latLng.lat(), ev.latLng.lng());
        return;
      }
      onSelectRef.current(featureRef.current);
    });

    return () => {
      google.maps.event.removeListener(clickListener);
      polygon.setMap(null);
    };
  }, [
    map,
    feature.geometryType,
    feature.polygon,
    feature.categoryOrType,
    feature.status,
    feature.priority,
    isSelected,
    isDimmedOutsideDate,
  ]);

  return null;
};

interface DraftAreaDrawingOverlayProps {
  points: LatLngPoint[];
  isDrawingMode: boolean;
  isEditable: boolean;
  onVerticesChange: (nextPoints: LatLngPoint[]) => void;
  onFinishArea: () => void;
}

export const DraftAreaDrawingOverlay: React.FC<DraftAreaDrawingOverlayProps> = ({
  points,
  isDrawingMode,
  isEditable,
  onVerticesChange,
  onFinishArea,
}) => {
  const map = useMap();
  const onChangeRef = useRef(onVerticesChange);
  onChangeRef.current = onVerticesChange;

  useEffect(() => {
    if (!map || points.length < 2 || typeof google === 'undefined' || !google.maps) {
      return;
    }

    if (points.length >= 3) {
      const polygon = new google.maps.Polygon({
        paths: points,
        strokeColor: '#0F766E',
        strokeOpacity: 0.95,
        strokeWeight: 3,
        fillColor: '#14B8A6',
        fillOpacity: 0.28,
        editable: isEditable && !isDrawingMode,
        clickable: false,
        zIndex: 400,
        map,
      });

      const listeners: google.maps.MapsEventListener[] = [];
      if (isEditable && !isDrawingMode) {
        const path = polygon.getPath();
        const syncPath = () => {
          const updated: LatLngPoint[] = [];
          for (let i = 0; i < path.getLength(); i++) {
            const pt = path.getAt(i);
            updated.push({
              lat: Number(pt.lat().toFixed(6)),
              lng: Number(pt.lng().toFixed(6)),
            });
          }
          onChangeRef.current(updated);
        };
        listeners.push(path.addListener('set_at', syncPath));
        listeners.push(path.addListener('insert_at', syncPath));
        listeners.push(path.addListener('remove_at', syncPath));
      }

      return () => {
        for (const l of listeners) google.maps.event.removeListener(l);
        polygon.setMap(null);
      };
    }

    const polyline = new google.maps.Polyline({
      path: points,
      strokeColor: '#0F766E',
      strokeOpacity: 0.95,
      strokeWeight: 3,
      clickable: false,
      zIndex: 400,
      map,
    });

    return () => {
      polyline.setMap(null);
    };
  }, [map, points, isDrawingMode, isEditable]);

  if (!isDrawingMode || points.length === 0) {
    return null;
  }

  return (
    <>
      {points.map((pt, index) => {
        const canClose = index === 0 && points.length >= 3;
        return (
          <AdvancedMarker
            key={`draft-vtx-${index}-${pt.lat}-${pt.lng}`}
            position={pt}
            zIndex={720 + index}
            title={
              canClose
                ? 'Click point 1 to close and finish this area'
                : `Area corner ${index + 1}`
            }
            onClick={() => {
              if (canClose) {
                onFinishArea();
              }
            }}
          >
            <div
              className={`w-5 h-5 rounded-full border-2 font-mono text-[10px] font-bold flex items-center justify-center shadow-md select-none ${
                canClose
                  ? 'bg-[#15803D] border-white text-white ring-2 ring-[#86EFAC] cursor-pointer scale-110'
                  : 'bg-[#0F766E] border-white text-white'
              }`}
            >
              {index + 1}
            </div>
          </AdvancedMarker>
        );
      })}
    </>
  );
};

interface ParkLinePolylineOverlayProps {
  feature: UnifiedParkFeature;
  isSelected: boolean;
  isDimmedOutsideDate?: boolean;
  onSelect: (feature: UnifiedParkFeature) => void;
  onMapPlacementClick?: (lat: number, lng: number) => void;
  isPlacementActive: boolean;
}

export const ParkLinePolylineOverlay: React.FC<ParkLinePolylineOverlayProps> = ({
  feature,
  isSelected,
  isDimmedOutsideDate = false,
  onSelect,
  onMapPlacementClick,
  isPlacementActive,
}) => {
  const map = useMap();
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;
  const onPlacementRef = useRef(onMapPlacementClick);
  onPlacementRef.current = onMapPlacementClick;
  const featureRef = useRef(feature);
  featureRef.current = feature;
  const placementActiveRef = useRef(isPlacementActive);
  placementActiveRef.current = isPlacementActive;

  useEffect(() => {
    if (
      !map ||
      feature.geometryType !== 'line' ||
      feature.polygon.length < 2 ||
      typeof google === 'undefined' ||
      !google.maps?.Polyline
    ) {
      return;
    }

    const palette = areaPolygonPalette(
      feature.categoryOrType,
      feature.status,
      feature.priority,
      isSelected
    );

    const polyline = new google.maps.Polyline({
      path: feature.polygon,
      strokeColor: palette.stroke,
      strokeOpacity: isDimmedOutsideDate ? 0.45 : isSelected ? 1 : 0.88,
      strokeWeight: isSelected ? 5 : 3.5,
      clickable: true,
      zIndex: isSelected ? 220 : 120,
      map,
    });

    const clickListener = polyline.addListener('click', (ev: google.maps.MapMouseEvent) => {
      if (placementActiveRef.current && ev.latLng && onPlacementRef.current) {
        onPlacementRef.current(ev.latLng.lat(), ev.latLng.lng());
        return;
      }
      onSelectRef.current(featureRef.current);
    });

    return () => {
      google.maps.event.removeListener(clickListener);
      polyline.setMap(null);
    };
  }, [
    map,
    feature.geometryType,
    feature.polygon,
    feature.categoryOrType,
    feature.status,
    feature.priority,
    isSelected,
    isDimmedOutsideDate,
  ]);

  return null;
};

interface DraftLineDrawingOverlayProps {
  points: LatLngPoint[];
  isDrawingMode: boolean;
  isEditable: boolean;
  onVerticesChange: (nextPoints: LatLngPoint[]) => void;
}

export const DraftLineDrawingOverlay: React.FC<DraftLineDrawingOverlayProps> = ({
  points,
  isDrawingMode,
  isEditable,
  onVerticesChange,
}) => {
  const map = useMap();
  const onChangeRef = useRef(onVerticesChange);
  onChangeRef.current = onVerticesChange;

  useEffect(() => {
    if (!map || points.length < 2 || typeof google === 'undefined' || !google.maps) {
      return;
    }

    const polyline = new google.maps.Polyline({
      path: points,
      strokeColor: '#0284C7',
      strokeOpacity: 0.95,
      strokeWeight: 4,
      editable: isEditable && !isDrawingMode,
      clickable: false,
      zIndex: 400,
      map,
    });

    const listeners: google.maps.MapsEventListener[] = [];
    if (isEditable && !isDrawingMode) {
      const path = polyline.getPath();
      const syncPath = () => {
        const updated: LatLngPoint[] = [];
        for (let i = 0; i < path.getLength(); i++) {
          const pt = path.getAt(i);
          updated.push({
            lat: Number(pt.lat().toFixed(6)),
            lng: Number(pt.lng().toFixed(6)),
          });
        }
        onChangeRef.current(updated);
      };
      listeners.push(path.addListener('set_at', syncPath));
      listeners.push(path.addListener('insert_at', syncPath));
      listeners.push(path.addListener('remove_at', syncPath));
    }

    return () => {
      for (const l of listeners) google.maps.event.removeListener(l);
      polyline.setMap(null);
    };
  }, [map, points, isDrawingMode, isEditable]);

  if (!isDrawingMode || points.length === 0) {
    return null;
  }

  return (
    <>
      {points.map((pt, index) => (
        <AdvancedMarker
          key={`draft-line-vtx-${index}-${pt.lat}-${pt.lng}`}
          position={pt}
          zIndex={720 + index}
          title={`Line vertex ${index + 1}`}
        >
          <div className="w-5 h-5 rounded-full bg-[#0284C7] border-2 border-white text-white font-mono text-[10px] font-bold flex items-center justify-center shadow-md select-none">
            {index + 1}
          </div>
        </AdvancedMarker>
      ))}
    </>
  );
};

export const UserLocationMarker: React.FC<{
  location: { lat: number; lng: number; accuracy: number } | null;
}> = ({ location }) => {
  if (!location) return null;

  return (
    <AdvancedMarker position={location} zIndex={900} title="Your Current Location">
      <div className="relative flex items-center justify-center">
        <span className="absolute w-10 h-10 rounded-full bg-blue-500 opacity-40 animate-ping" />
        <div className="w-5 h-5 rounded-full bg-blue-600 border-2 border-white shadow-lg flex items-center justify-center">
          <div className="w-2 h-2 rounded-full bg-white" />
        </div>
      </div>
    </AdvancedMarker>
  );
};
