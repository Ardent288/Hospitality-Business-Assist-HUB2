import React, { useEffect, useRef } from 'react';
import { AdvancedMarker, useMap } from '@vis.gl/react-google-maps';
import type {
  PlumbingPipeLine,
  PlumbingShutoffZone,
  PlumbingValveNode,
  PlumbingValveType,
} from '../data/bridportPlumbingMains';
import type { LatLngPoint } from '../services/parkPlanningService';

export type SelectedPlumbingItem =
  | { kind: 'valve'; valve: PlumbingValveNode }
  | { kind: 'pipe'; pipe: PlumbingPipeLine }
  | { kind: 'zone'; zone: PlumbingShutoffZone };

export interface ParkPlumbingMapOverlayProps {
  visible: boolean;
  pipes: PlumbingPipeLine[];
  valves: PlumbingValveNode[];
  zones: PlumbingShutoffZone[];
  showMain100mm: boolean;
  showBranches: boolean;
  showValves: boolean;
  showFire: boolean;
  showZones: boolean;
  canEdit?: boolean;
  selectedItem: SelectedPlumbingItem | null;
  highlightedZoneId: string | null;
  isPlacementActive: boolean;
  editingPipeId?: string | null;
  editingValveId?: string | null;
  repositioningValveId?: string | null;
  optimisticValveCoords?: Record<string, LatLngPoint>;
  draftPipePoints?: LatLngPoint[];
  draftPipeColor?: string;
  isDrawingOrEditingPipe?: boolean;
  onDraftPipeVerticesChange?: (points: LatLngPoint[]) => void;
  draftValveCoords?: LatLngPoint | null;
  draftValveCode?: string;
  draftValveType?: PlumbingValveType;
  onDraftValveMoved?: (lat: number, lng: number) => void;
  onValveDragged?: (valve: PlumbingValveNode, lat: number, lng: number) => void;
  onSelectItem: (item: SelectedPlumbingItem) => void;
  onMapPlacementClick?: (lat: number, lng: number) => void;
}

const PlumbingPolylineItem: React.FC<{
  pipe: PlumbingPipeLine;
  isSelected: boolean;
  isPlacementActive: boolean;
  onSelect: (pipe: PlumbingPipeLine) => void;
  onMapPlacementClick?: (lat: number, lng: number) => void;
}> = ({ pipe, isSelected, isPlacementActive, onSelect, onMapPlacementClick }) => {
  const map = useMap();
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;
  const onPlacementRef = useRef(onMapPlacementClick);
  onPlacementRef.current = onMapPlacementClick;
  const placementActiveRef = useRef(isPlacementActive);
  placementActiveRef.current = isPlacementActive;
  const pipeRef = useRef(pipe);
  pipeRef.current = pipe;

  useEffect(() => {
    if (!map || pipe.points.length < 2 || typeof google === 'undefined' || !google.maps?.Polyline) {
      return;
    }

    const path = pipe.points.map((p) => ({ lat: p.lat, lng: p.lng }));
    const isMain = pipe.kind === 'main-100mm';

    // Crisp white casing underneath for high contrast on both Satellite & Roadmap imagery
    const casing = new google.maps.Polyline({
      path,
      strokeColor: '#FFFFFF',
      strokeOpacity: isMain ? 0.92 : 0.72,
      strokeWeight: isMain ? (isSelected ? 10 : 8) : isSelected ? 7 : 5,
      clickable: false,
      zIndex: isMain ? (isSelected ? 260 : 210) : isSelected ? 240 : 170,
      map,
    });

    const dashSymbol: google.maps.Symbol = {
      path: 'M 0,-1 0,1',
      strokeOpacity: 1,
      scale: isSelected ? 3.2 : 2.6,
    };

    const line = new google.maps.Polyline({
      path,
      strokeColor: isSelected ? '#0284C7' : pipe.color,
      strokeOpacity: isMain ? 1 : 0,
      strokeWeight: isMain ? (isSelected ? 5.5 : 4.2) : isSelected ? 4 : 3,
      icons: isMain
        ? undefined
        : [
            {
              icon: dashSymbol,
              offset: '0',
              repeat: '12px',
            },
          ],
      clickable: true,
      zIndex: isMain ? (isSelected ? 265 : 215) : isSelected ? 245 : 175,
      map,
    });

    const clickListener = line.addListener('click', (ev: google.maps.MapMouseEvent) => {
      if (placementActiveRef.current && ev.latLng && onPlacementRef.current) {
        onPlacementRef.current(ev.latLng.lat(), ev.latLng.lng());
        return;
      }
      onSelectRef.current(pipeRef.current);
    });

    return () => {
      google.maps.event.removeListener(clickListener);
      line.setMap(null);
      casing.setMap(null);
    };
  }, [map, pipe, isSelected]);

  return null;
};

/**
 * Editable Google Maps Polyline overlay for drawing a new plumbing pipe or reshaping
 * an existing pipe's vertices directly on the satellite map.
 */
const DraftPlumbingPipeOverlay: React.FC<{
  points: LatLngPoint[];
  color: string;
  isActive: boolean;
  onVerticesChange?: (points: LatLngPoint[]) => void;
}> = ({ points, color, isActive, onVerticesChange }) => {
  const map = useMap();
  const onChangeRef = useRef(onVerticesChange);
  onChangeRef.current = onVerticesChange;

  useEffect(() => {
    if (!map || !isActive || points.length === 0 || typeof google === 'undefined' || !google.maps?.Polyline) {
      return;
    }

    const line = new google.maps.Polyline({
      path: points.map((p) => ({ lat: p.lat, lng: p.lng })),
      strokeColor: color || '#0284C7',
      strokeOpacity: 0.96,
      strokeWeight: 5,
      editable: true,
      draggable: false,
      clickable: false,
      zIndex: 420,
      map,
    });

    const syncVertices = () => {
      if (!onChangeRef.current) return;
      const mvcPath = line.getPath();
      const updated: LatLngPoint[] = [];
      for (let i = 0; i < mvcPath.getLength(); i++) {
        const pt = mvcPath.getAt(i);
        updated.push({
          lat: Number(pt.lat().toFixed(6)),
          lng: Number(pt.lng().toFixed(6)),
        });
      }
      onChangeRef.current(updated);
    };

    const mvcPath = line.getPath();
    const l1 = mvcPath.addListener('set_at', syncVertices);
    const l2 = mvcPath.addListener('insert_at', syncVertices);
    const l3 = mvcPath.addListener('remove_at', syncVertices);

    return () => {
      google.maps.event.removeListener(l1);
      google.maps.event.removeListener(l2);
      google.maps.event.removeListener(l3);
      line.setMap(null);
    };
  }, [map, isActive, points, color]);

  if (!isActive || points.length === 0) return null;

  return (
    <>
      {points.map((pt, idx) => (
        <AdvancedMarker
          key={`draft-plumb-pt-${idx}-${pt.lat}-${pt.lng}`}
          position={{ lat: pt.lat, lng: pt.lng }}
          zIndex={660}
        >
          <div className="w-4 h-4 rounded-full bg-[#0284C7] border-2 border-white text-white text-[8px] font-bold flex items-center justify-center shadow pointer-events-none">
            {idx + 1}
          </div>
        </AdvancedMarker>
      ))}
    </>
  );
};

const PlumbingShutoffZoneOverlay: React.FC<{
  zone: PlumbingShutoffZone;
  isHighlighted: boolean;
  isPlacementActive: boolean;
  onSelect: (zone: PlumbingShutoffZone) => void;
  onMapPlacementClick?: (lat: number, lng: number) => void;
}> = ({ zone, isHighlighted, isPlacementActive, onSelect, onMapPlacementClick }) => {
  const map = useMap();
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;
  const onPlacementRef = useRef(onMapPlacementClick);
  onPlacementRef.current = onMapPlacementClick;
  const placementActiveRef = useRef(isPlacementActive);
  placementActiveRef.current = isPlacementActive;
  const zoneRef = useRef(zone);
  zoneRef.current = zone;

  useEffect(() => {
    if (!map || zone.polygon.length < 3 || typeof google === 'undefined' || !google.maps?.Polygon) {
      return;
    }

    const poly = new google.maps.Polygon({
      paths: zone.polygon.map((p) => ({ lat: p.lat, lng: p.lng })),
      strokeColor: zone.color,
      strokeOpacity: isHighlighted ? 0.98 : 0.72,
      strokeWeight: isHighlighted ? 3.5 : 2,
      fillColor: zone.color,
      fillOpacity: isHighlighted ? 0.34 : 0.16,
      clickable: true,
      zIndex: isHighlighted ? 195 : 140,
      map,
    });

    const listener = poly.addListener('click', (ev: google.maps.MapMouseEvent) => {
      if (placementActiveRef.current && ev.latLng && onPlacementRef.current) {
        onPlacementRef.current(ev.latLng.lat(), ev.latLng.lng());
        return;
      }
      onSelectRef.current(zoneRef.current);
    });

    return () => {
      google.maps.event.removeListener(listener);
      poly.setMap(null);
    };
  }, [map, zone, isHighlighted]);

  return null;
};

export const ParkPlumbingMapOverlay: React.FC<ParkPlumbingMapOverlayProps> = ({
  visible,
  pipes,
  valves,
  zones,
  showMain100mm,
  showBranches,
  showValves,
  showFire,
  showZones,
  canEdit = false,
  selectedItem,
  highlightedZoneId,
  isPlacementActive,
  editingPipeId,
  editingValveId,
  repositioningValveId,
  optimisticValveCoords = {},
  draftPipePoints = [],
  draftPipeColor = '#0284C7',
  isDrawingOrEditingPipe = false,
  onDraftPipeVerticesChange,
  draftValveCoords,
  draftValveCode,
  draftValveType,
  onDraftValveMoved,
  onValveDragged,
  onSelectItem,
  onMapPlacementClick,
}) => {
  if (!visible && !isDrawingOrEditingPipe && !draftValveCoords) return null;

  const visiblePipes = visible
    ? pipes.filter(
        (p) =>
          p.id !== editingPipeId &&
          (p.kind === 'main-100mm' ? showMain100mm : showBranches)
      )
    : [];

  const visibleValves = visible
    ? valves.filter((v) => {
        if (editingValveId && v.id === editingValveId) return false;
        if (v.valveType === 'FH' || v.valveType === 'FHR') return showFire;
        return showValves;
      })
    : [];

  const visibleZones = visible
    ? zones.filter((z) => showZones || z.id === highlightedZoneId)
    : [];

  return (
    <>
      {/* Color-Coded Shutoff Isolation Zones */}
      {visibleZones.map((zone) => (
        <PlumbingShutoffZoneOverlay
          key={`plumb-zone-${zone.id}`}
          zone={zone}
          isHighlighted={
            zone.id === highlightedZoneId ||
            (selectedItem?.kind === 'zone' && selectedItem.zone.id === zone.id)
          }
          isPlacementActive={isPlacementActive}
          onSelect={(z) => onSelectItem({ kind: 'zone', zone: z })}
          onMapPlacementClick={onMapPlacementClick}
        />
      ))}

      {/* 100mm Water Main & Reticulation Branch Pipes */}
      {visiblePipes.map((pipe) => (
        <PlumbingPolylineItem
          key={`plumb-pipe-${pipe.id}`}
          pipe={pipe}
          isSelected={selectedItem?.kind === 'pipe' && selectedItem.pipe.id === pipe.id}
          isPlacementActive={isPlacementActive}
          onSelect={(p) => onSelectItem({ kind: 'pipe', pipe: p })}
          onMapPlacementClick={onMapPlacementClick}
        />
      ))}

      {/* Draft / Editable Pipe Polyline */}
      <DraftPlumbingPipeOverlay
        points={draftPipePoints}
        color={draftPipeColor}
        isActive={isDrawingOrEditingPipe}
        onVerticesChange={onDraftPipeVerticesChange}
      />

      {/* Interactive Valves & Fire Assets (Draggable when highlighted or in Move mode) */}
      {visibleValves.map((valve) => {
        const isSelected = selectedItem?.kind === 'valve' && selectedItem.valve.id === valve.id;
        const isRepositioningThis = repositioningValveId === valve.id;
        const isDraggable = canEdit && (isSelected || isRepositioningThis);
        const isSv = valve.valveType === 'SV';
        const isFire = valve.valveType === 'FH' || valve.valveType === 'FHR';
        const pos = optimisticValveCoords[valve.id] ?? { lat: valve.lat, lng: valve.lng };

        return (
          <AdvancedMarker
            key={`plumb-valve-${valve.id}`}
            position={pos}
            anchorLeft="-50%"
            anchorTop="-50%"
            draggable={isDraggable}
            zIndex={isRepositioningThis ? 690 : isSelected ? 640 : isSv ? 540 : isFire ? 420 : 480}
            title={
              isDraggable
                ? `${valve.code} — Drag directly on map to reposition (or click a new location)`
                : `${valve.code} — ${valve.label}${valve.isCustom ? ' [Custom]' : valve.isModified ? ' [Edited]' : ''} (${valve.isolationProcedure || valve.notes})`
            }
            onClick={() => {
              // Do not snap back to old coords if user clicked the valve currently being repositioned
              if (isRepositioningThis) return;
              if (isPlacementActive && onMapPlacementClick) {
                onMapPlacementClick(pos.lat, pos.lng);
                return;
              }
              onSelectItem({ kind: 'valve', valve });
            }}
            onDragEnd={(ev) => {
              const ll = ev.latLng;
              if (ll && onValveDragged) {
                onValveDragged(valve, ll.lat(), ll.lng());
              }
            }}
          >
            <div className="relative flex flex-col items-center">
              {isRepositioningThis && (
                <div className="mb-1 px-1.5 py-0.5 rounded bg-[#0369A1] text-white text-[9px] font-bold whitespace-nowrap shadow-md border border-white/80 pointer-events-none">
                  Drag me or click map
                </div>
              )}
              {isSv ? (
                <div
                  className={`px-1.5 py-0.5 rounded-full border-2 font-mono text-[10px] font-black tracking-tight shadow-lg select-none transition-transform ${
                    isDraggable ? 'cursor-grab active:cursor-grabbing' : 'cursor-pointer'
                  } ${
                    isRepositioningThis
                      ? 'bg-white text-[#0369A1] border-[#0284C7] scale-125 ring-4 ring-[#38BDF8]/70'
                      : isSelected
                      ? 'bg-white text-[#0369A1] border-[#F59E0B] scale-125 ring-2 ring-[#38BDF8]'
                      : 'bg-[#0369A1] text-white border-[#FDE047] hover:scale-110'
                  }`}
                >
                  {valve.code}
                </div>
              ) : isFire ? (
                <div
                  className={`px-1 py-0.5 rounded border font-mono text-[9px] font-bold shadow select-none transition-transform ${
                    isDraggable ? 'cursor-grab active:cursor-grabbing' : 'cursor-pointer'
                  } ${
                    isRepositioningThis
                      ? 'bg-white text-[#B91C1C] border-[#DC2626] scale-125 ring-4 ring-[#FCA5A5]/80'
                      : isSelected
                      ? 'bg-white text-[#B91C1C] border-[#DC2626] scale-125 ring-2 ring-[#FCA5A5]'
                      : 'bg-[#DC2626] text-white border-white/90 hover:scale-110'
                  }`}
                >
                  {valve.valveType}
                </div>
              ) : (
                <div
                  className={`px-1.5 py-0.5 rounded border-[1.5px] font-mono text-[9px] font-extrabold shadow-md select-none transition-transform ${
                    isDraggable ? 'cursor-grab active:cursor-grabbing' : 'cursor-pointer'
                  } ${
                    isRepositioningThis
                      ? 'bg-white text-[#0369A1] border-[#0284C7] scale-125 ring-4 ring-[#38BDF8]/70'
                      : isSelected
                      ? 'bg-white text-[#1B2340] border-[#0284C7] scale-125 ring-2 ring-[#38BDF8]'
                      : valve.isCustom
                      ? 'bg-[#BAE6FD] text-[#0C4A6E] border-[#0284C7] hover:scale-110'
                      : 'bg-[#FEF08A] text-[#1B2340] border-[#CA8A04] hover:scale-110'
                  }`}
                >
                  {valve.valveType}
                </div>
              )}
            </div>
          </AdvancedMarker>
        );
      })}

      {/* Draggable Draft Valve Placement / Edit Marker */}
      {draftValveCoords && (
        <AdvancedMarker
          position={{ lat: draftValveCoords.lat, lng: draftValveCoords.lng }}
          anchorLeft="-50%"
          anchorTop="-50%"
          draggable={true}
          zIndex={700}
          title="Drag valve pin directly on the map to adjust position"
          onDrag={(ev) => {
            const ll = ev.latLng;
            if (ll && onDraftValveMoved) {
              onDraftValveMoved(ll.lat(), ll.lng());
            }
          }}
          onDragEnd={(ev) => {
            const ll = ev.latLng;
            if (ll && onDraftValveMoved) {
              onDraftValveMoved(ll.lat(), ll.lng());
            }
          }}
        >
          <div className="relative flex flex-col items-center cursor-grab active:cursor-grabbing">
            <div className="mb-1 px-1.5 py-0.5 rounded bg-[#1B2340] text-white text-[9px] font-bold whitespace-nowrap shadow border border-white/70 pointer-events-none">
              Drag to move
            </div>
            <div className="px-2 py-0.5 rounded-full bg-[#0284C7] text-white border-2 border-white ring-4 ring-[#38BDF8]/70 font-mono text-[10px] font-black shadow-lg select-none">
              {draftValveCode || draftValveType || 'NEW VALVE'}
            </div>
          </div>
        </AdvancedMarker>
      )}
    </>
  );
};
