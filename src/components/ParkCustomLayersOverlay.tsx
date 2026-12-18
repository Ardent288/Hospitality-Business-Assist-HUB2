import React, { useEffect, useMemo, useRef } from 'react';
import { AdvancedMarker, useMap } from '@vis.gl/react-google-maps';
import { Maximize2, Move } from 'lucide-react';
import type {
  ParkMapLayer,
  ParkMapLayerBounds,
  ParkMapLayerImagePlacement,
  ParkMapLayerVectorItem,
} from '../services/parkMapLayerService';
import type { LatLngPoint } from '../services/parkPlanningService';

export interface SelectedCustomLayerFeature {
  layerId: string;
  layerName: string;
  sourceFormat: string;
  item: ParkMapLayerVectorItem;
}

export interface VectorFeatureEditorDraft {
  mode: 'create' | 'edit';
  layerId: string;
  layerName: string;
  itemId: string | null;
  kind: 'point' | 'line' | 'polygon';
  name: string;
  description: string;
  color: string;
  strokeWidth: number;
  fillOpacity: number;
  points: LatLngPoint[];
}

/** Converts local east/north meter offsets from a geographic origin to lat/lng. */
function offsetLatLngMeters(
  originLat: number,
  originLng: number,
  eastMeters: number,
  northMeters: number
): LatLngPoint {
  const metersPerDegLat = 111132;
  const metersPerDegLng = Math.max(1000, 111320 * Math.cos((originLat * Math.PI) / 180));
  return {
    lat: Number((originLat + northMeters / metersPerDegLat).toFixed(6)),
    lng: Number((originLng + eastMeters / metersPerDegLng).toFixed(6)),
  };
}

/** Converts a lat/lng point into east/north meter offsets relative to an origin. */
function latLngToLocalMeters(
  originLat: number,
  originLng: number,
  targetLat: number,
  targetLng: number
): { east: number; north: number } {
  const metersPerDegLat = 111132;
  const metersPerDegLng = Math.max(1000, 111320 * Math.cos((originLat * Math.PI) / 180));
  return {
    east: (targetLng - originLng) * metersPerDegLng,
    north: (targetLat - originLat) * metersPerDegLat,
  };
}

/** Computes the 4 rotated corner lat/lng points of an image overlay (TL, TR, BR, BL). */
export function computeImageCorners(
  placement: ParkMapLayerImagePlacement
): [LatLngPoint, LatLngPoint, LatLngPoint, LatLngPoint] {
  const halfW = Math.max(2, placement.widthMeters) / 2;
  const halfH = Math.max(2, placement.heightMeters) / 2;
  // CSS rotate(deg) rotates clockwise on screen (east = +x, north = +y -> screen y is -north)
  const rad = (placement.rotationDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);

  const rotateLocal = (x: number, yNorth: number): LatLngPoint => {
    // Screen coords: sx = x, sy = -yNorth
    // Clockwise rotation: sx' = sx*cos - sy*sin, sy' = sx*sin + sy*cos
    const sy = -yNorth;
    const sxPrime = x * cos - sy * sin;
    const syPrime = x * sin + sy * cos;
    return offsetLatLngMeters(placement.centerLat, placement.centerLng, sxPrime, -syPrime);
  };

  return [
    rotateLocal(-halfW, halfH), // Top-Left
    rotateLocal(halfW, halfH), // Top-Right
    rotateLocal(halfW, -halfH), // Bottom-Right
    rotateLocal(-halfW, -halfH), // Bottom-Left
  ];
}

/** Camera controller that fits the map cleanly to a custom layer's geographic bounds. */
export const CustomLayerBoundsController: React.FC<{
  targetBounds: { bounds: ParkMapLayerBounds; seq: number } | null;
}> = ({ targetBounds }) => {
  const map = useMap();

  useEffect(() => {
    if (!map || !targetBounds || typeof google === 'undefined') return;
    const { north, south, east, west } = targetBounds.bounds;
    const bounds = new google.maps.LatLngBounds(
      { lat: south, lng: west },
      { lat: north, lng: east }
    );
    map.fitBounds(bounds, 56);
  }, [map, targetBounds]);

  return null;
};

/** Renders a single georeferenced uploaded image overlay onto Google Maps via OverlayView. */
const CustomImageLayerOverlayView: React.FC<{
  imageDataUrl: string;
  layerName: string;
  placement: ParkMapLayerImagePlacement;
  opacity: number;
  isAligning: boolean;
}> = ({ imageDataUrl, layerName, placement, opacity, isAligning }) => {
  const map = useMap();
  const overlayRef = useRef<google.maps.OverlayView | null>(null);
  const stateRef = useRef({ placement, opacity, isAligning });
  stateRef.current = { placement, opacity, isAligning };

  useEffect(() => {
    if (
      !map ||
      !imageDataUrl ||
      placement.widthMeters <= 0 ||
      placement.heightMeters <= 0 ||
      typeof google === 'undefined' ||
      !google.maps?.OverlayView
    ) {
      return;
    }

    class GeoreferencedImageOverlay extends google.maps.OverlayView {
      private container: HTMLDivElement | null = null;
      private img: HTMLImageElement | null = null;

      onAdd(): void {
        const div = document.createElement('div');
        div.style.position = 'absolute';
        div.style.pointerEvents = 'none';
        div.style.transformOrigin = '50% 50%';
        div.style.boxSizing = 'border-box';

        const img = document.createElement('img');
        img.src = imageDataUrl;
        img.alt = layerName;
        img.style.width = '100%';
        img.style.height = '100%';
        img.style.display = 'block';
        img.style.objectFit = 'fill';
        img.style.opacity = String(stateRef.current.opacity);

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

        const { placement: pl, opacity: op, isAligning: aligning } = stateRef.current;
        const centerPt = projection.fromLatLngToDivPixel(
          new google.maps.LatLng(pl.centerLat, pl.centerLng)
        );
        const northPt = projection.fromLatLngToDivPixel(
          new google.maps.LatLng(pl.centerLat + 100 / 111132.0, pl.centerLng)
        );
        if (!centerPt || !northPt) return;

        const screenPxPerMeter = Math.abs(centerPt.y - northPt.y) / 100;
        const renderedW = Math.max(4, pl.widthMeters * screenPxPerMeter);
        const renderedH = Math.max(4, pl.heightMeters * screenPxPerMeter);

        this.container.style.width = `${renderedW}px`;
        this.container.style.height = `${renderedH}px`;
        this.container.style.left = `${centerPt.x - renderedW / 2}px`;
        this.container.style.top = `${centerPt.y - renderedH / 2}px`;
        this.container.style.transform = `rotate(${pl.rotationDeg}deg)`;
        this.container.style.outline = aligning ? '2px dashed #0284C7' : 'none';
        if (this.img) {
          this.img.style.opacity = String(op);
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

    const overlay = new GeoreferencedImageOverlay();
    overlay.setMap(map);
    overlayRef.current = overlay;

    return () => {
      overlay.setMap(null);
      overlayRef.current = null;
    };
  }, [map, imageDataUrl, layerName]);

  // Redraw immediately on every placement/opacity/aligning change without recreating the DOM node
  useEffect(() => {
    overlayRef.current?.draw();
  }, [placement, opacity, isAligning]);

  return null;
};

/** Interactive draggable Center & Corner Resize/Rotate handles for aligning an image overlay. */
const ImageAlignmentHandles: React.FC<{
  placement: ParkMapLayerImagePlacement;
  onLiveChange: (next: ParkMapLayerImagePlacement) => void;
  onCommitChange: (next: ParkMapLayerImagePlacement) => void;
}> = ({ placement, onLiveChange, onCommitChange }) => {
  const map = useMap();
  const placementRef = useRef(placement);
  placementRef.current = placement;

  const corners = useMemo(() => computeImageCorners(placement), [placement]);
  const topRightCorner = corners[1];

  // Subtle footprint outline polygon during align mode
  useEffect(() => {
    if (!map || typeof google === 'undefined' || !google.maps?.Polygon) return;
    const poly = new google.maps.Polygon({
      paths: corners,
      strokeColor: '#0284C7',
      strokeOpacity: 0.9,
      strokeWeight: 2,
      fillColor: '#38BDF8',
      fillOpacity: 0.05,
      clickable: false,
      zIndex: 410,
      map,
    });
    return () => {
      poly.setMap(null);
    };
  }, [map, corners]);

  const computeResizedPlacement = (
    cornerLat: number,
    cornerLng: number
  ): ParkMapLayerImagePlacement => {
    const cur = placementRef.current;
    const { east, north } = latLngToLocalMeters(
      cur.centerLat,
      cur.centerLng,
      cornerLat,
      cornerLng
    );
    const distFromCenter = Math.max(8, Math.hypot(east, north));
    const aspect =
      cur.naturalWidth > 0 && cur.naturalHeight > 0
        ? cur.naturalWidth / cur.naturalHeight
        : cur.widthMeters / Math.max(1, cur.heightMeters);

    // Base angle of top-right corner when rotationDeg === 0 (in screen coords: sx = +halfW, sy = -halfH)
    const baseAngleRad = Math.atan2(-1, aspect);
    const draggedScreenAngleRad = Math.atan2(-north, east);
    let rotDeg = ((draggedScreenAngleRad - baseAngleRad) * 180) / Math.PI;
    while (rotDeg > 180) rotDeg -= 360;
    while (rotDeg < -180) rotDeg += 360;

    // Half-diagonal = sqrt((W/2)^2 + (H/2)^2) = (H/2) * sqrt(aspect^2 + 1)
    const newHalfH = distFromCenter / Math.sqrt(aspect * aspect + 1);
    const newHeight = Math.max(10, Math.min(25000, newHalfH * 2));
    const newWidth = Math.max(10, Math.min(25000, newHeight * aspect));

    return {
      ...cur,
      widthMeters: Number(newWidth.toFixed(1)),
      heightMeters: Number(newHeight.toFixed(1)),
      rotationDeg: Number(rotDeg.toFixed(1)),
    };
  };

  return (
    <>
      {/* Center Drag Handle */}
      <AdvancedMarker
        position={{ lat: placement.centerLat, lng: placement.centerLng }}
        zIndex={840}
        draggable={true}
        anchorLeft="-50%"
        anchorTop="-50%"
        title="Drag to move image overlay"
        onDrag={(ev) => {
          if (!ev.latLng) return;
          const next: ParkMapLayerImagePlacement = {
            ...placementRef.current,
            centerLat: Number(ev.latLng.lat().toFixed(6)),
            centerLng: Number(ev.latLng.lng().toFixed(6)),
          };
          onLiveChange(next);
        }}
        onDragEnd={(ev) => {
          if (!ev.latLng) return;
          const next: ParkMapLayerImagePlacement = {
            ...placementRef.current,
            centerLat: Number(ev.latLng.lat().toFixed(6)),
            centerLng: Number(ev.latLng.lng().toFixed(6)),
          };
          onCommitChange(next);
        }}
      >
        <div className="flex flex-col items-center cursor-grab active:cursor-grabbing select-none">
          <div className="px-2 py-0.5 mb-1 rounded bg-[#0284C7] text-white text-[10px] font-bold shadow whitespace-nowrap">
            Drag to Move
          </div>
          <div className="w-8 h-8 rounded-full bg-[#0284C7] border-2 border-white text-white shadow-lg flex items-center justify-center">
            <Move className="w-4 h-4" aria-hidden="true" />
          </div>
        </div>
      </AdvancedMarker>

      {/* Top-Right Corner Scale & Rotate Handle */}
      <AdvancedMarker
        position={topRightCorner}
        zIndex={845}
        draggable={true}
        anchorLeft="-50%"
        anchorTop="-50%"
        title="Drag corner to scale and rotate image overlay"
        onDrag={(ev) => {
          if (!ev.latLng) return;
          onLiveChange(computeResizedPlacement(ev.latLng.lat(), ev.latLng.lng()));
        }}
        onDragEnd={(ev) => {
          if (!ev.latLng) return;
          onCommitChange(computeResizedPlacement(ev.latLng.lat(), ev.latLng.lng()));
        }}
      >
        <div className="flex flex-col items-center cursor-nwse-resize select-none">
          <div className="px-2 py-0.5 mb-1 rounded bg-[#0F766E] text-white text-[10px] font-bold shadow whitespace-nowrap">
            Scale / Rotate
          </div>
          <div className="w-7 h-7 rounded-full bg-[#0F766E] border-2 border-white text-white shadow-lg flex items-center justify-center">
            <Maximize2 className="w-3.5 h-3.5" aria-hidden="true" />
          </div>
        </div>
      </AdvancedMarker>
    </>
  );
};

/** Renders all Polylines & Polygons for a single vector layer using native Google Maps overlays. */
const CustomVectorShapesLayer: React.FC<{
  layer: ParkMapLayer;
  selectedFeature: SelectedCustomLayerFeature | null;
  editingItemId: string | null;
  isPlacementActive: boolean;
  onSelectFeature: (selection: SelectedCustomLayerFeature) => void;
  onMapPlacementClick: (lat: number, lng: number) => void;
}> = ({
  layer,
  selectedFeature,
  editingItemId,
  isPlacementActive,
  onSelectFeature,
  onMapPlacementClick,
}) => {
  const map = useMap();
  const onSelectRef = useRef(onSelectFeature);
  onSelectRef.current = onSelectFeature;
  const onPlacementRef = useRef(onMapPlacementClick);
  onPlacementRef.current = onMapPlacementClick;
  const placementActiveRef = useRef(isPlacementActive);
  placementActiveRef.current = isPlacementActive;

  useEffect(() => {
    if (!map || !layer.visible || layer.vectorItems.length === 0 || typeof google === 'undefined') {
      return;
    }

    const shapes: Array<google.maps.Polyline | google.maps.Polygon> = [];
    const listeners: google.maps.MapsEventListener[] = [];

    for (const item of layer.vectorItems) {
      if (editingItemId && item.id === editingItemId) continue;
      const isSelected =
        selectedFeature?.layerId === layer.id && selectedFeature?.item.id === item.id;
      const strokeColor = item.color || layer.color || '#2563EB';

      if (item.kind === 'polygon' && item.points.length >= 3) {
        const polygon = new google.maps.Polygon({
          paths: item.points,
          strokeColor: isSelected ? '#1B2340' : strokeColor,
          strokeOpacity: Math.min(1, Math.max(0.15, layer.opacity)),
          strokeWeight: isSelected ? Math.max(3.5, item.strokeWidth + 1.5) : item.strokeWidth,
          fillColor: strokeColor,
          fillOpacity: Number(
            Math.min(0.85, (item.fillOpacity || 0.25) * layer.opacity).toFixed(2)
          ),
          clickable: true,
          zIndex: isSelected ? 240 : 135,
          map,
        });
        listeners.push(
          polygon.addListener('click', (ev: google.maps.MapMouseEvent) => {
            if (placementActiveRef.current && ev.latLng) {
              onPlacementRef.current(ev.latLng.lat(), ev.latLng.lng());
              return;
            }
            onSelectRef.current({
              layerId: layer.id,
              layerName: layer.name,
              sourceFormat: layer.sourceFormat,
              item,
            });
          })
        );
        shapes.push(polygon);
      } else if (item.kind === 'line' && item.points.length >= 2) {
        const polyline = new google.maps.Polyline({
          path: item.points,
          strokeColor: isSelected ? '#1B2340' : strokeColor,
          strokeOpacity: Math.min(1, Math.max(0.15, layer.opacity)),
          strokeWeight: isSelected ? Math.max(4.5, item.strokeWidth + 1.5) : item.strokeWidth,
          clickable: true,
          zIndex: isSelected ? 245 : 140,
          map,
        });
        listeners.push(
          polyline.addListener('click', (ev: google.maps.MapMouseEvent) => {
            if (placementActiveRef.current && ev.latLng) {
              onPlacementRef.current(ev.latLng.lat(), ev.latLng.lng());
              return;
            }
            onSelectRef.current({
              layerId: layer.id,
              layerName: layer.name,
              sourceFormat: layer.sourceFormat,
              item,
            });
          })
        );
        shapes.push(polyline);
      }
    }

    return () => {
      for (const l of listeners) google.maps.event.removeListener(l);
      for (const s of shapes) s.setMap(null);
    };
  }, [map, layer, selectedFeature, editingItemId]);

  return null;
};

/** Interactive live overlay for creating or editing a KML Point, Line, or Polygon feature. */
const EditableVectorDraftOverlay: React.FC<{
  draft: VectorFeatureEditorDraft;
  onPointsChange: (nextPoints: LatLngPoint[]) => void;
}> = ({ draft, onPointsChange }) => {
  const map = useMap();
  const pointsRef = useRef(draft.points);
  pointsRef.current = draft.points;

  useEffect(() => {
    if (!map || typeof google === 'undefined') return;
    if (draft.kind === 'point' || draft.points.length < 2) return;

    if (draft.kind === 'polygon' && draft.points.length >= 3) {
      const poly = new google.maps.Polygon({
        paths: draft.points,
        strokeColor: draft.color || '#2563EB',
        strokeOpacity: 1,
        strokeWeight: Math.max(3, draft.strokeWidth || 2.5),
        fillColor: draft.color || '#2563EB',
        fillOpacity: Math.min(0.8, Math.max(0.08, draft.fillOpacity || 0.25)),
        clickable: false,
        zIndex: 760,
        map,
      });
      return () => {
        poly.setMap(null);
      };
    }

    const line = new google.maps.Polyline({
      path: draft.points,
      strokeColor: draft.color || '#2563EB',
      strokeOpacity: 1,
      strokeWeight: Math.max(3.5, draft.strokeWidth || 3),
      clickable: false,
      zIndex: 760,
      map,
    });
    return () => {
      line.setMap(null);
    };
  }, [map, draft.kind, draft.points, draft.color, draft.strokeWidth, draft.fillOpacity]);

  const updateVertex = (index: number, lat: number, lng: number) => {
    const next = pointsRef.current.map((pt, i) =>
      i === index
        ? { lat: Number(lat.toFixed(6)), lng: Number(lng.toFixed(6)) }
        : pt
    );
    onPointsChange(next);
  };

  const insertMidpoint = (afterIndex: number, lat: number, lng: number) => {
    if (pointsRef.current.length >= 120) return;
    const next = [...pointsRef.current];
    next.splice(afterIndex + 1, 0, {
      lat: Number(lat.toFixed(6)),
      lng: Number(lng.toFixed(6)),
    });
    onPointsChange(next);
  };

  const removeVertex = (index: number) => {
    const minPts = draft.kind === 'polygon' ? 3 : draft.kind === 'line' ? 2 : 1;
    if (pointsRef.current.length <= minPts) return;
    onPointsChange(pointsRef.current.filter((_, i) => i !== index));
  };

  if (draft.kind === 'point') {
    const pt = draft.points[0];
    if (!pt) return null;
    const pinColor = draft.color || '#2563EB';
    return (
      <AdvancedMarker
        position={pt}
        zIndex={860}
        draggable={true}
        anchorLeft="-50%"
        anchorTop="-50%"
        title="Drag to move KML point"
        onDrag={(ev) => {
          if (!ev.latLng) return;
          updateVertex(0, ev.latLng.lat(), ev.latLng.lng());
        }}
        onDragEnd={(ev) => {
          if (!ev.latLng) return;
          updateVertex(0, ev.latLng.lat(), ev.latLng.lng());
        }}
      >
        <div className="flex flex-col items-center cursor-grab active:cursor-grabbing select-none">
          <div
            style={{ backgroundColor: pinColor }}
            className="px-2 py-0.5 mb-1 rounded border border-white text-white text-[10px] font-bold shadow-md whitespace-nowrap max-w-[160px] truncate"
          >
            {draft.name.trim() || 'New KML Pin'} · Drag
          </div>
          <div
            style={{ backgroundColor: pinColor }}
            className="w-7 h-7 rounded-full border-2 border-white text-white shadow-lg ring-4 ring-[#38BDF8]/50 flex items-center justify-center"
          >
            <Move className="w-3.5 h-3.5" aria-hidden="true" />
          </div>
        </div>
      </AdvancedMarker>
    );
  }

  // Midpoint insertion handles for lines & polygons
  const midpoints: Array<{ afterIndex: number; lat: number; lng: number }> = [];
  if (draft.points.length >= 2 && draft.points.length < 120) {
    const segmentCount =
      draft.kind === 'polygon' && draft.points.length >= 3
        ? draft.points.length
        : draft.points.length - 1;
    for (let i = 0; i < segmentCount; i++) {
      const a = draft.points[i];
      const b = draft.points[(i + 1) % draft.points.length];
      midpoints.push({
        afterIndex: i,
        lat: Number(((a.lat + b.lat) / 2).toFixed(6)),
        lng: Number(((a.lng + b.lng) / 2).toFixed(6)),
      });
    }
  }

  const canDeleteVertices =
    draft.points.length > (draft.kind === 'polygon' ? 3 : 2);

  return (
    <>
      {midpoints.map((mp) => (
        <AdvancedMarker
          key={`kml-mid-${mp.afterIndex}`}
          position={{ lat: mp.lat, lng: mp.lng }}
          zIndex={840}
          anchorLeft="-50%"
          anchorTop="-50%"
          title="Click to insert a new vertex here"
          onClick={() => insertMidpoint(mp.afterIndex, mp.lat, mp.lng)}
        >
          <div className="w-4 h-4 rounded-full bg-white/90 border border-[#3730A3] text-[#3730A3] text-[10px] font-bold leading-none flex items-center justify-center shadow hover:scale-125 hover:bg-[#3730A3] hover:text-white transition-transform cursor-pointer select-none">
            +
          </div>
        </AdvancedMarker>
      ))}

      {draft.points.map((pt, idx) => (
        <AdvancedMarker
          key={`kml-vtx-${idx}`}
          position={pt}
          zIndex={855}
          draggable={true}
          anchorLeft="-50%"
          anchorTop="-50%"
          title={
            canDeleteVertices
              ? `Vertex ${idx + 1} — drag to move, double-click to remove`
              : `Vertex ${idx + 1} — drag to move`
          }
          onDrag={(ev) => {
            if (!ev.latLng) return;
            updateVertex(idx, ev.latLng.lat(), ev.latLng.lng());
          }}
          onDragEnd={(ev) => {
            if (!ev.latLng) return;
            updateVertex(idx, ev.latLng.lat(), ev.latLng.lng());
          }}
        >
          <div
            onDoubleClick={(e) => {
              e.stopPropagation();
              removeVertex(idx);
            }}
            style={{
              borderColor: idx === 0 ? '#0F766E' : draft.color || '#2563EB',
            }}
            className="w-5 h-5 rounded-full bg-white border-2 text-[#1B2340] text-[9px] font-bold flex items-center justify-center shadow-md cursor-grab active:cursor-grabbing select-none hover:scale-110 transition-transform"
          >
            {idx + 1}
          </div>
        </AdvancedMarker>
      ))}
    </>
  );
};

interface ParkCustomLayersOverlayProps {
  layers: ParkMapLayer[];
  aligningLayerId: string | null;
  draftImagePlacement: ParkMapLayerImagePlacement | null;
  selectedFeature: SelectedCustomLayerFeature | null;
  vectorDraft?: VectorFeatureEditorDraft | null;
  isPlacementActive: boolean;
  onLiveImagePlacementChange: (next: ParkMapLayerImagePlacement) => void;
  onCommitImagePlacementChange: (layerId: string, next: ParkMapLayerImagePlacement) => void;
  onSelectVectorFeature: (selection: SelectedCustomLayerFeature) => void;
  onVectorDraftPointsChange?: (nextPoints: LatLngPoint[]) => void;
  onMapPlacementClick: (lat: number, lng: number) => void;
}

export const ParkCustomLayersOverlay: React.FC<ParkCustomLayersOverlayProps> = ({
  layers,
  aligningLayerId,
  draftImagePlacement,
  selectedFeature,
  vectorDraft = null,
  isPlacementActive,
  onLiveImagePlacementChange,
  onCommitImagePlacementChange,
  onSelectVectorFeature,
  onVectorDraftPointsChange,
  onMapPlacementClick,
}) => {
  const visibleLayers = useMemo(() => layers.filter((l) => l.visible), [layers]);

  return (
    <>
      {visibleLayers.map((layer) => {
        const isAligningThis = aligningLayerId === layer.id;
        const activePlacement =
          isAligningThis && draftImagePlacement ? draftImagePlacement : layer.imagePlacement;
        const hasImage =
          Boolean(layer.imageDataUrl) &&
          activePlacement.widthMeters > 0 &&
          activePlacement.heightMeters > 0;
        const editingItemIdForLayer =
          vectorDraft && vectorDraft.mode === 'edit' && vectorDraft.layerId === layer.id
            ? vectorDraft.itemId
            : null;
        const pointItems = layer.vectorItems.filter(
          (item) =>
            item.kind === 'point' &&
            item.points.length > 0 &&
            item.id !== editingItemIdForLayer
        );

        return (
          <React.Fragment key={layer.id}>
            {/* Georeferenced Image Overlay (PNG/JPEG/WebP/GIF/SVG or KMZ GroundOverlay) */}
            {hasImage && (
              <CustomImageLayerOverlayView
                imageDataUrl={layer.imageDataUrl}
                layerName={layer.name}
                placement={activePlacement}
                opacity={layer.opacity}
                isAligning={isAligningThis}
              />
            )}

            {/* Interactive Move + Scale/Rotate Handles when Aligning Image Overlay */}
            {hasImage && isAligningThis && (
              <ImageAlignmentHandles
                placement={activePlacement}
                onLiveChange={onLiveImagePlacementChange}
                onCommitChange={(next) => onCommitImagePlacementChange(layer.id, next)}
              />
            )}

            {/* Vector Polylines & Polygons */}
            {layer.vectorItems.length > 0 && (
              <CustomVectorShapesLayer
                layer={layer}
                selectedFeature={selectedFeature}
                editingItemId={editingItemIdForLayer}
                isPlacementActive={isPlacementActive}
                onSelectFeature={onSelectVectorFeature}
                onMapPlacementClick={onMapPlacementClick}
              />
            )}

            {/* Vector Point Placemarks via modern AdvancedMarker */}
            {pointItems.map((item) => {
              const pt = item.points[0];
              const isSelected =
                selectedFeature?.layerId === layer.id && selectedFeature?.item.id === item.id;
              const markerColor = item.color || layer.color || '#2563EB';
              return (
                <AdvancedMarker
                  key={`${layer.id}-${item.id}`}
                  position={pt}
                  zIndex={isSelected ? 660 : 320}
                  title={`${item.name} (${layer.name})`}
                  onClick={() => {
                    if (isPlacementActive) {
                      onMapPlacementClick(pt.lat, pt.lng);
                      return;
                    }
                    onSelectVectorFeature({
                      layerId: layer.id,
                      layerName: layer.name,
                      sourceFormat: layer.sourceFormat,
                      item,
                    });
                  }}
                >
                  <div
                    style={{ opacity: Math.max(0.25, layer.opacity) }}
                    className="flex flex-col items-center select-none cursor-pointer group"
                  >
                    <div
                      style={{
                        backgroundColor: isSelected ? '#FFFFFF' : markerColor,
                        borderColor: isSelected ? '#1B2340' : '#FFFFFF',
                        color: isSelected ? '#1B2340' : '#FFFFFF',
                      }}
                      className={`px-1.5 py-0.5 rounded border text-[10px] font-bold shadow-md leading-tight max-w-[140px] truncate transition-transform ${
                        isSelected ? 'scale-110 ring-2 ring-[#38BDF8]' : 'group-hover:scale-105'
                      }`}
                    >
                      {item.name}
                    </div>
                    <div
                      style={{
                        backgroundColor: isSelected ? '#1B2340' : markerColor,
                      }}
                      className="w-2.5 h-2.5 rounded-full border-2 border-white shadow -mt-0.5"
                    />
                  </div>
                </AdvancedMarker>
              );
            })}
          </React.Fragment>
        );
      })}

      {/* Live Interactive Draft / Editing Overlay for KML Point, Line, or Polygon */}
      {vectorDraft && onVectorDraftPointsChange && (
        <EditableVectorDraftOverlay
          draft={vectorDraft}
          onPointsChange={onVectorDraftPointsChange}
        />
      )}
    </>
  );
};
