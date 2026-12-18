import { getFirebaseIdToken } from '../firebase';
import { notifyModelUsageUpdated } from './modelUsageService';
import type {
  BriefingScheduleStatus,
  DailyBriefingArrivalItem,
  DailyBriefingAttentionItem,
  DailyBriefingAutomationItem,
  DailyBriefingDepartureItem,
  DailyBriefingTaskItem,
  DailyReportBriefing,
  HbaCapability,
  OperationalResolutionStatus,
  OperationalSummary,
  SurveyIssueItem,
} from '../types/hba';

async function authHeaders(extra?: Record<string, string>): Promise<Record<string, string>> {
  const token = await getFirebaseIdToken();
  return {
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(extra ?? {}),
  };
}

export const dailyBriefingService = {
  async fetchLatest(params: {
    userId: string;
    propertyId: string;
  }): Promise<{
    briefing: DailyReportBriefing | null;
    activeReportsCount: number;
    briefingSchedule: BriefingScheduleStatus | null;
    scheduleLabel: string;
  }> {
    const qs = new URLSearchParams({
      userId: params.userId,
      propertyId: params.propertyId,
    });
    const res = await fetch(`/api/briefing/latest?${qs.toString()}`, {
      headers: await authHeaders(),
    });
    const data = (await res.json()) as {
      briefing?: DailyReportBriefing | null;
      activeReportsCount?: number;
      briefingSchedule?: BriefingScheduleStatus | null;
      scheduleLabel?: string;
      error?: string;
    };
    if (!res.ok) {
      throw new Error(data.error ?? 'Unable to load Daily Report Briefing.');
    }
    return {
      briefing: data.briefing ?? null,
      activeReportsCount: data.activeReportsCount ?? 0,
      briefingSchedule: data.briefingSchedule ?? null,
      scheduleLabel:
        data.scheduleLabel ??
        'Emailed reports at 07:00, 12:00 & 16:00 → Auto-Briefing at 07:15, 12:15 & 16:15 (+15m)',
    };
  },

  async generateBriefing(params: {
    userId: string;
    propertyId: string;
    triggerSlot?: string;
  }): Promise<{
    briefing: DailyReportBriefing;
    operational: OperationalSummary | null;
  }> {
    const res = await fetch('/api/briefing/generate', {
      method: 'POST',
      headers: await authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(params),
    });
    const data = (await res.json()) as {
      briefing?: DailyReportBriefing;
      operational?: OperationalSummary | null;
      error?: string;
    };
    notifyModelUsageUpdated();
    if (!res.ok || !data.briefing) {
      throw new Error(data.error ?? 'Unable to generate Daily Report Briefing.');
    }
    return {
      briefing: data.briefing,
      operational: data.operational ?? null,
    };
  },

  async updateAttentionItem(params: {
    userId: string;
    propertyId: string;
    itemId: string;
    resolutionStatus?: OperationalResolutionStatus;
    resolutionNotes?: string;
    receivedDate?: string;
  }): Promise<{
    item: DailyBriefingAttentionItem;
    operational: OperationalSummary | null;
  }> {
    const res = await fetch(`/api/briefing/attention/${encodeURIComponent(params.itemId)}`, {
      method: 'PATCH',
      headers: await authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        userId: params.userId,
        propertyId: params.propertyId,
        resolutionStatus: params.resolutionStatus,
        resolutionNotes: params.resolutionNotes,
        receivedDate: params.receivedDate,
      }),
    });
    const data = (await res.json()) as {
      item?: DailyBriefingAttentionItem;
      operational?: OperationalSummary | null;
      error?: string;
    };
    if (!res.ok || !data.item) {
      throw new Error(data.error ?? 'Unable to update attention item.');
    }
    return {
      item: data.item,
      operational: data.operational ?? null,
    };
  },

  async updateSurveyIssue(params: {
    userId: string;
    propertyId: string;
    itemId: string;
    resolutionStatus?: OperationalResolutionStatus;
    resolutionNotes?: string;
    receivedDate?: string;
  }): Promise<{
    item: SurveyIssueItem;
    operational: OperationalSummary | null;
  }> {
    const res = await fetch(`/api/briefing/survey-issues/${encodeURIComponent(params.itemId)}`, {
      method: 'PATCH',
      headers: await authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        userId: params.userId,
        propertyId: params.propertyId,
        resolutionStatus: params.resolutionStatus,
        resolutionNotes: params.resolutionNotes,
        receivedDate: params.receivedDate,
      }),
    });
    const data = (await res.json()) as {
      item?: SurveyIssueItem;
      operational?: OperationalSummary | null;
      error?: string;
    };
    if (!res.ok || !data.item) {
      throw new Error(data.error ?? 'Unable to update survey issue.');
    }
    return {
      item: data.item,
      operational: data.operational ?? null,
    };
  },

  async updateTaskItem(params: {
    userId: string;
    propertyId: string;
    taskId: string;
    resolutionStatus?: OperationalResolutionStatus;
    notes?: string;
    receivedDate?: string;
  }): Promise<{
    task: DailyBriefingTaskItem;
    operational: OperationalSummary | null;
  }> {
    const res = await fetch(`/api/briefing/tasks/${encodeURIComponent(params.taskId)}`, {
      method: 'PATCH',
      headers: await authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        userId: params.userId,
        propertyId: params.propertyId,
        resolutionStatus: params.resolutionStatus,
        notes: params.notes,
        receivedDate: params.receivedDate,
      }),
    });
    const data = (await res.json()) as {
      task?: DailyBriefingTaskItem;
      operational?: OperationalSummary | null;
      error?: string;
    };
    if (!res.ok || !data.task) {
      throw new Error(data.error ?? 'Unable to update task.');
    }
    return {
      task: data.task,
      operational: data.operational ?? null,
    };
  },

  async addManualAutomation(params: {
    userId: string;
    propertyId: string;
    title: string;
    currentBehaviour: string;
    proposedBehaviour: string;
    requiredModule?: HbaCapability;
    evidenceNote?: string;
    status?: 'Proposed' | 'Active' | 'Paused';
  }): Promise<{
    automation: DailyBriefingAutomationItem;
    operational: OperationalSummary | null;
  }> {
    const res = await fetch('/api/briefing/automations', {
      method: 'POST',
      headers: await authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(params),
    });
    const data = (await res.json()) as {
      automation?: DailyBriefingAutomationItem;
      operational?: OperationalSummary | null;
      error?: string;
    };
    if (!res.ok || !data.automation) {
      throw new Error(data.error ?? 'Unable to add automation.');
    }
    return {
      automation: data.automation,
      operational: data.operational ?? null,
    };
  },

  async deleteManualAutomation(params: {
    userId: string;
    propertyId: string;
    automationId: string;
  }): Promise<{
    deletedId: string;
    operational: OperationalSummary | null;
  }> {
    const qs = new URLSearchParams({
      userId: params.userId,
      propertyId: params.propertyId,
    });
    const res = await fetch(
      `/api/briefing/automations/${encodeURIComponent(params.automationId)}?${qs.toString()}`,
      {
        method: 'DELETE',
        headers: await authHeaders(),
      }
    );
    const data = (await res.json()) as {
      deletedId?: string;
      operational?: OperationalSummary | null;
      error?: string;
    };
    if (!res.ok || !data.deletedId) {
      throw new Error(data.error ?? 'Unable to delete automation.');
    }
    return {
      deletedId: data.deletedId,
      operational: data.operational ?? null,
    };
  },

  async updateFullParkSites(params: {
    userId: string;
    propertyId: string;
    totalParkSites: number;
  }): Promise<{
    fullParkSiteCount: number;
    operational: OperationalSummary | null;
  }> {
    const res = await fetch('/api/briefing/park-sites', {
      method: 'PATCH',
      headers: await authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(params),
    });
    const data = (await res.json()) as {
      fullParkSiteCount?: number;
      operational?: OperationalSummary | null;
      error?: string;
    };
    if (!res.ok || typeof data.fullParkSiteCount !== 'number') {
      throw new Error(data.error ?? 'Unable to update full park site count.');
    }
    return {
      fullParkSiteCount: data.fullParkSiteCount,
      operational: data.operational ?? null,
    };
  },

  async updateSchedule(params: {
    userId: string;
    propertyId: string;
    enabled?: boolean;
    emailTimes?: string[];
    offsetMinutes?: number;
  }): Promise<{
    schedule: BriefingScheduleStatus;
    operational: OperationalSummary | null;
  }> {
    const res = await fetch('/api/briefing/schedule', {
      method: 'PATCH',
      headers: await authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(params),
    });
    const data = (await res.json()) as {
      schedule?: BriefingScheduleStatus;
      operational?: OperationalSummary | null;
      error?: string;
    };
    if (!res.ok || !data.schedule) {
      throw new Error(data.error ?? 'Unable to update automatic briefing schedule.');
    }
    return {
      schedule: data.schedule,
      operational: data.operational ?? null,
    };
  },

  async updateArrivalCheckIn(params: {
    userId: string;
    propertyId: string;
    arrivalId: string;
    checkedIn: boolean;
  }): Promise<{
    arrival: DailyBriefingArrivalItem;
    operational: OperationalSummary | null;
  }> {
    const res = await fetch(
      `/api/briefing/arrivals/${encodeURIComponent(params.arrivalId)}/check-in`,
      {
        method: 'PATCH',
        headers: await authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          userId: params.userId,
          propertyId: params.propertyId,
          checkedIn: params.checkedIn,
        }),
      }
    );
    const data = (await res.json()) as {
      arrival?: DailyBriefingArrivalItem;
      operational?: OperationalSummary | null;
      error?: string;
    };
    if (!res.ok || !data.arrival) {
      throw new Error(data.error ?? 'Unable to update arrival check-in status.');
    }
    return {
      arrival: data.arrival,
      operational: data.operational ?? null,
    };
  },

  async updateDepartureCheckOut(params: {
    userId: string;
    propertyId: string;
    departureId: string;
    checkedOut: boolean;
  }): Promise<{
    departure: DailyBriefingDepartureItem;
    operational: OperationalSummary | null;
  }> {
    const res = await fetch(
      `/api/briefing/departures/${encodeURIComponent(params.departureId)}/check-out`,
      {
        method: 'PATCH',
        headers: await authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          userId: params.userId,
          propertyId: params.propertyId,
          checkedOut: params.checkedOut,
        }),
      }
    );
    const data = (await res.json()) as {
      departure?: DailyBriefingDepartureItem;
      operational?: OperationalSummary | null;
      error?: string;
    };
    if (!res.ok || !data.departure) {
      throw new Error(data.error ?? 'Unable to update departure check-out status.');
    }
    return {
      departure: data.departure,
      operational: data.operational ?? null,
    };
  },
};
