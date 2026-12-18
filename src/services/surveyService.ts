import { buildAuthHeaders } from './authHeaders';
import type {
  OperationalResolutionStatus,
  SurveyAnalysisSummary,
  SurveyIssueItem,
} from '../types/hba';

export const surveyService = {
  async fetchSurveySummary(params: {
    userId: string;
    propertyId: string;
  }): Promise<SurveyAnalysisSummary> {
    const qs = new URLSearchParams({
      userId: params.userId,
      propertyId: params.propertyId,
    });
    const headers = await buildAuthHeaders();
    const res = await fetch(`/api/surveys?${qs.toString()}`, { headers });
    const data = (await res.json()) as {
      summary?: SurveyAnalysisSummary;
      error?: string;
    };
    if (!res.ok || !data.summary) {
      throw new Error(data.error ?? 'Unable to load Survey Results List.');
    }
    return data.summary;
  },

  async runAiDeepAnalysis(params: {
    userId: string;
    propertyId: string;
  }): Promise<SurveyAnalysisSummary> {
    const headers = await buildAuthHeaders({ 'Content-Type': 'application/json' });
    const res = await fetch('/api/surveys/analyze', {
      method: 'POST',
      headers,
      body: JSON.stringify(params),
    });
    const data = (await res.json()) as {
      summary?: SurveyAnalysisSummary;
      error?: string;
    };
    if (!res.ok || !data.summary) {
      throw new Error(data.error ?? 'Unable to run AI survey analysis.');
    }
    return data.summary;
  },

  async updateIssueStatus(params: {
    userId: string;
    propertyId: string;
    issueId: string;
    resolutionStatus?: OperationalResolutionStatus;
    resolutionNotes?: string;
  }): Promise<{ item: SurveyIssueItem; summary: SurveyAnalysisSummary }> {
    const headers = await buildAuthHeaders({ 'Content-Type': 'application/json' });
    const res = await fetch(`/api/surveys/issues/${encodeURIComponent(params.issueId)}`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({
        userId: params.userId,
        propertyId: params.propertyId,
        resolutionStatus: params.resolutionStatus,
        resolutionNotes: params.resolutionNotes,
      }),
    });
    const data = (await res.json()) as {
      item?: SurveyIssueItem;
      summary?: SurveyAnalysisSummary;
      error?: string;
    };
    if (!res.ok || !data.item || !data.summary) {
      throw new Error(data.error ?? 'Unable to update survey issue.');
    }
    return { item: data.item, summary: data.summary };
  },
};
