import { buildAuthHeaders } from './authHeaders';
import type {
  LatLngPoint,
  ParkFeatureGeometryType,
  ParkWorksFeatureStatus,
  ParkWorksFeatureType,
  ParkWorksNoteStatus,
  ParkWorksNoteType,
  ParkWorksPriority,
} from './parkPlanningService';

export interface AiMapProposedAction {
  id: string;
  actionType: 'create_feature' | 'create_note' | 'focus_feature';
  rationale: string;
  occupancyWarning: string;
  // create_feature fields
  code: string;
  label: string;
  featureType: ParkWorksFeatureType;
  geometryType: ParkFeatureGeometryType;
  status: ParkWorksFeatureStatus;
  priority: ParkWorksPriority;
  startDate: string;
  endDate: string;
  lat?: number;
  lng?: number;
  precinct: string;
  notes: string;
  polygon: LatLngPoint[];
  // create_note / focus_feature fields
  featureId: string;
  featureCode: string;
  featureLabel: string;
  noteTitle: string;
  noteBody: string;
  workType: ParkWorksNoteType;
  noteStatus: ParkWorksNoteStatus;
  targetDate: string;
}

export interface AiMapPlanResponse {
  reply: string;
  planTitle: string;
  planSummary: string;
  proposedActions: AiMapProposedAction[];
  model: string;
}

export interface AiMapPlanRequest {
  userId: string;
  propertyId: string;
  propertyName: string;
  todayIso: string;
  prompt: string;
  conversationHistory: Array<{ role: 'user' | 'assistant'; text: string }>;
  selectedFeature: {
    id: string;
    code: string;
    label: string;
    categoryOrType: string;
    precinct: string;
    lat: number;
    lng: number;
    status: string;
    occupancySummary: string;
  } | null;
  existingWorks: Array<{
    id: string;
    code: string;
    label: string;
    featureType: string;
    geometryType: string;
    status: string;
    priority: string;
    startDate: string;
    endDate: string;
    precinct: string;
    notes: string;
  }>;
  existingNotes: Array<{
    featureCode: string;
    featureLabel: string;
    title: string;
    workType: string;
    status: string;
    priority: string;
    targetDate: string;
    body: string;
  }>;
  parkSites: Array<{
    id: string;
    code: string;
    label: string;
    category: string;
    precinct: string;
    lat: number;
    lng: number;
    occ?: string;
  }>;
  plumbingSummary?: string;
}

export const parkMapAiService = {
  async requestPlan(payload: AiMapPlanRequest): Promise<AiMapPlanResponse> {
    const headers = await buildAuthHeaders({ 'Content-Type': 'application/json' });
    const res = await fetch('/api/planning-map/ai-plan', {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
    });
    const data = (await res.json()) as Partial<AiMapPlanResponse> & { error?: string };
    if (!res.ok) {
      throw new Error(data.error ?? 'Unable to generate planning map response.');
    }
    return {
      reply: data.reply ?? '',
      planTitle: data.planTitle ?? '',
      planSummary: data.planSummary ?? '',
      proposedActions: Array.isArray(data.proposedActions) ? data.proposedActions : [],
      model: data.model ?? 'gemini-4-hydrogen',
    };
  },

  async fetchStaticSatelliteBlobUrl(params: {
    userId: string;
    propertyId: string;
    lat: number;
    lng: number;
    zoom: number;
    width?: number;
    height?: number;
    maptype?: 'satellite' | 'hybrid' | 'roadmap' | 'terrain';
  }): Promise<string> {
    const qs = new URLSearchParams({
      userId: params.userId,
      propertyId: params.propertyId,
      lat: params.lat.toFixed(6),
      lng: params.lng.toFixed(6),
      zoom: String(params.zoom),
      width: String(params.width ?? 640),
      height: String(params.height ?? 380),
      maptype: params.maptype ?? 'satellite',
    });
    const headers = await buildAuthHeaders();
    const res = await fetch(`/api/planning-map/static-map?${qs.toString()}`, { headers });
    if (!res.ok) {
      let msg = 'Satellite map imagery is unavailable.';
      try {
        const err = (await res.json()) as { error?: string };
        if (err.error) msg = err.error;
      } catch {
        // Ignore parse error
      }
      throw new Error(msg);
    }
    const blob = await res.blob();
    return URL.createObjectURL(blob);
  },
};
