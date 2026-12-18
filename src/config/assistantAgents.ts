import type { AssistantAgentDefinition, AssistantAgentId } from '../types/hba.ts';

/**
 * Authoritative HBA AI Assistant agent catalogue ordered strictly from
 * cheapest (rank 1, $) to most expensive (rank 6, $$$$$$).
 * Shared between server allowlist validation and client selection UI.
 */
export const ASSISTANT_AGENTS: readonly AssistantAgentDefinition[] = [
  {
    id: 'quick-lite',
    rank: 1,
    name: 'Quick Ops (Flash Lite)',
    shortName: 'Quick Ops',
    costTier: '$',
    costLabel: 'Lowest cost',
    modelId: 'gemini-3.1-flash-lite',
    executionMode: 'model',
    speedLabel: 'Fastest',
    description:
      'Ultra-low-cost lookups, shift checklists, quick guest replies, and simple summaries.',
  },
  {
    id: 'standard-hydrogen',
    rank: 2,
    name: 'Everyday Ops (Hydrogen)',
    shortName: 'Everyday Ops',
    costTier: '$$',
    costLabel: 'Low cost',
    modelId: 'gemini-4-hydrogen',
    executionMode: 'model',
    speedLabel: 'Fast',
    description:
      'Balanced daily administration across HBA Knowledge, Saved Reports, and live Web grounding.',
    recommended: true,
  },
  {
    id: 'analyst-neon',
    rank: 3,
    name: 'Operations Analyst (Neon)',
    shortName: 'Ops Analyst',
    costTier: '$$$',
    costLabel: 'Moderate cost',
    modelId: 'gemini-4-neon',
    executionMode: 'model',
    speedLabel: 'Balanced',
    description:
      'Complex multi-document synthesis, NewBook financial/occupancy analysis, and policy drafting.',
  },
  {
    id: 'deep-carbon',
    rank: 4,
    name: 'Deep Strategist (Carbon)',
    shortName: 'Deep Strategist',
    costTier: '$$$$',
    costLabel: 'High cost',
    modelId: 'gemini-4-carbon',
    executionMode: 'model',
    speedLabel: 'Deliberate',
    description:
      'Maximum reasoning depth for WHS root-cause analysis, governance audits, and lease reviews.',
  },
  {
    id: 'deep-research',
    rank: 5,
    name: 'Deep Research Agent',
    shortName: 'Deep Research',
    costTier: '$$$$$',
    costLabel: 'Premium agent',
    modelId: 'deep-research-preview-04-2026',
    executionMode: 'agent',
    speedLabel: 'Multi-step (1–4 min)',
    description:
      'Autonomous multi-step research agent for council regulations, tourism benchmarks, and supplier comparisons.',
  },
  {
    id: 'deep-research-max',
    rank: 6,
    name: 'Deep Research Max Agent',
    shortName: 'Deep Research Max',
    costTier: '$$$$$$',
    costLabel: 'Highest cost',
    modelId: 'deep-research-max-preview-04-2026',
    executionMode: 'agent',
    speedLabel: 'Exhaustive (3–8 min)',
    description:
      'Maximum exhaustiveness autonomous research for comprehensive strategic plans and regulatory dossiers.',
  },
] as const;

export const DEFAULT_ASSISTANT_AGENT_ID: AssistantAgentId = 'standard-hydrogen';

export function resolveAssistantAgent(rawId: unknown): AssistantAgentDefinition {
  if (typeof rawId === 'string') {
    const matched = ASSISTANT_AGENTS.find((a) => a.id === rawId);
    if (matched) return matched;
  }
  return (
    ASSISTANT_AGENTS.find((a) => a.id === DEFAULT_ASSISTANT_AGENT_ID) ??
    ASSISTANT_AGENTS[0]
  );
}
