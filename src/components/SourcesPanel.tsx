import React from 'react';
import { BookCheck, Bot, ExternalLink, Globe, Info, Lock, X } from 'lucide-react';
import { resolveAssistantAgent } from '../config/assistantAgents';
import { useSecurityContext } from '../context/SecurityContextProvider';
import type {
  AnswerSourceClassification,
  AssistantAgentId,
  CitationReference,
  WebSourceReference,
} from '../types/hba';

interface SourcesPanelProps {
  selectedAgentId: AssistantAgentId;
  activeClassification: AnswerSourceClassification | null;
  activeOperationalModules: string[];
  activeCitations: CitationReference[];
  selectedCitation: CitationReference | null;
  onSelectCitation: (citation: CitationReference) => void;
  activeWebSources: WebSourceReference[];
  activeWebQueries: string[];
  webSearchEnabled: boolean;
  mobileOpen?: boolean;
  onCloseMobile?: () => void;
  onOpenKnowledgeLibrary?: (sourceId?: string) => void;
}

export const SourcesPanel: React.FC<SourcesPanelProps> = ({
  selectedAgentId,
  activeClassification,
  activeOperationalModules,
  activeCitations,
  selectedCitation,
  onSelectCitation,
  activeWebSources,
  activeWebQueries,
  webSearchEnabled,
  mobileOpen = false,
  onCloseMobile,
  onOpenKnowledgeLibrary,
}) => {
  const {
    activeIdentity,
    activeProperty,
    authorized,
    operationalContext,
    connectionState,
  } = useSecurityContext();
  const activeAgent = resolveAssistantAgent(selectedAgentId);

  const panelBody = (
    <div className="flex flex-col h-full bg-studio-surface border-l border-studio-border w-[320px] max-w-full shrink-0 overflow-y-auto">
      <div className="flex items-center justify-between px-4 py-3 border-b border-studio-border">
        <h2 className="text-xs font-bold text-studio-ink">
          Sources & Context
        </h2>
        {mobileOpen && (
          <button
            type="button"
            onClick={onCloseMobile}
            aria-label="Close sources panel"
            className="w-8 h-8 inline-flex items-center justify-center rounded border border-studio-border text-studio-ink-secondary xl:hidden"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        )}
      </div>

      {/* Active AI Agent & Cost Tier */}
      <div className="p-4 border-b border-studio-border space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-semibold text-studio-ink-muted inline-flex items-center gap-1.5">
            <Bot className="w-3.5 h-3.5 text-studio-accent-ink" aria-hidden="true" />
            <span>Active AI Agent</span>
          </span>
          <span
            className={`font-mono text-xs font-bold tabular-nums ${
              activeAgent.rank <= 2
                ? 'text-emerald-700 dark:text-emerald-400'
                : activeAgent.rank <= 4
                ? 'text-studio-accent-ink'
                : 'text-amber-700 dark:text-amber-400'
            }`}
          >
            {activeAgent.costTier}
          </span>
        </div>
        <div className="text-xs font-semibold text-studio-ink">{activeAgent.name}</div>
        <div className="text-[11px] text-studio-ink-muted flex flex-wrap items-center gap-1.5">
          <span className="font-mono">{activeAgent.modelId}</span>
          <span aria-hidden="true">·</span>
          <span>{activeAgent.costLabel}</span>
        </div>
      </div>

      {/* Active Answer Evidence Classification */}
      <div className="p-4 border-b border-studio-border space-y-2">
        <div className="text-[11px] font-semibold text-studio-ink-muted">
          Answer Evidence Classification
        </div>
        {activeClassification ? (
          <div className="text-xs font-semibold text-studio-accent-ink">
            {activeClassification}
          </div>
        ) : (
          <div className="text-xs text-studio-ink-muted">
            Send a message or speak to inspect evidence classification and citations.
          </div>
        )}

        {activeOperationalModules.length > 0 && (
          <div className="text-xs text-studio-ink-secondary">
            <span className="font-medium text-studio-ink">Operational modules: </span>
            {activeOperationalModules.join(', ')} (Live Daily Reports)
          </div>
        )}
      </div>

      {/* Approved HBA Knowledge Citations */}
      <div className="p-4 border-b border-studio-border space-y-2.5">
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-semibold text-studio-ink-muted">
            Approved Knowledge Citations
          </span>
          <span className="font-mono text-[11px] text-studio-ink-secondary tabular-nums">
            {activeCitations.length}
          </span>
        </div>

        {activeCitations.length === 0 ? (
          <p className="text-xs text-studio-ink-muted leading-relaxed">
            No approved Knowledge sources were cited in the active response.
          </p>
        ) : (
          <div className="space-y-1.5">
            {activeCitations.map((cit) => {
              const isSelected = selectedCitation?.citationId === cit.citationId;
              return (
                <button
                  key={cit.citationId}
                  type="button"
                  onClick={() => onSelectCitation(cit)}
                  className={`w-full text-left p-2.5 rounded border text-xs transition-colors ${
                    isSelected
                      ? 'bg-studio-accent-tint border-studio-accent text-studio-ink'
                      : 'bg-studio-muted/60 border-studio-border text-studio-ink-secondary hover:bg-studio-surface-hover'
                  }`}
                >
                  <div className="font-semibold text-studio-ink leading-snug">
                    {cit.title}
                  </div>
                  <div className="mt-1 text-[11px] text-studio-ink-muted">
                    {cit.authority} · {cit.version} · {cit.propertyScope}
                  </div>
                </button>
              );
            })}
          </div>
        )}

        {/* Selected Citation Metadata Inspector */}
        {selectedCitation && (
          <div className="mt-3 p-3 rounded border border-studio-border-strong bg-studio-muted/60 space-y-2 text-xs">
            <div className="flex items-center gap-1.5 font-semibold text-emerald-700 dark:text-emerald-400">
              <BookCheck className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>Citation Detail ({selectedCitation.citationId})</span>
            </div>
            <dl className="space-y-1 text-[11px]">
              <div>
                <dt className="text-studio-ink-muted">Source Title</dt>
                <dd className="font-semibold text-studio-ink">{selectedCitation.title}</dd>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <dt className="text-studio-ink-muted">Authority</dt>
                  <dd className="text-studio-ink">{selectedCitation.authority}</dd>
                </div>
                <div>
                  <dt className="text-studio-ink-muted">Version</dt>
                  <dd className="font-mono text-studio-ink">{selectedCitation.version}</dd>
                </div>
              </div>
              <div>
                <dt className="text-studio-ink-muted">Property Scope</dt>
                <dd className="text-studio-ink">{selectedCitation.propertyScope}</dd>
              </div>
              <div>
                <dt className="text-studio-ink-muted">Retrieval Method</dt>
                <dd className="text-studio-ink">{selectedCitation.retrievalMethod}</dd>
              </div>
              <div>
                <dt className="text-studio-ink-muted">Relevance</dt>
                <dd className="text-studio-ink-secondary">{selectedCitation.whyRelevant}</dd>
              </div>
              <div>
                <dt className="text-studio-ink-muted">Extract</dt>
                <dd className="text-studio-ink leading-relaxed mt-0.5 bg-studio-surface border border-studio-border rounded p-2 max-h-48 overflow-y-auto whitespace-pre-wrap">
                  {selectedCitation.extract}
                </dd>
              </div>
            </dl>
            {selectedCitation.sourceId.startsWith('KB-') && onOpenKnowledgeLibrary && (
              <div className="pt-1.5 border-t border-studio-border flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => onOpenKnowledgeLibrary(selectedCitation.sourceId)}
                  className="text-[11px] font-semibold text-studio-accent-ink hover:underline whitespace-nowrap shrink-0"
                >
                  Open in Knowledge Library
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* External Web Sources (Google Search Grounding) */}
      <div className="p-4 border-b border-studio-border space-y-2.5">
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-semibold text-studio-ink-muted inline-flex items-center gap-1.5">
            <Globe className="w-3.5 h-3.5 text-studio-accent-ink" aria-hidden="true" />
            <span>External Web Sources</span>
          </span>
          <span className="font-mono text-[11px] text-studio-ink-secondary tabular-nums">
            {activeWebSources.length}
          </span>
        </div>

        {activeWebQueries.length > 0 && (
          <div className="text-[11px] text-studio-ink-muted leading-snug">
            <span className="font-medium text-studio-ink">Web queries: </span>
            {activeWebQueries.join(' · ')}
          </div>
        )}

        {activeWebSources.length === 0 ? (
          <p className="text-xs text-studio-ink-muted leading-relaxed">
            {webSearchEnabled
              ? 'No external web sources were cited in the active response. Ask about weather, regional events, regulations, or external URLs to ground with Google Search.'
              : 'External Web access is currently turned off (HBA only mode).'}
          </p>
        ) : (
          <div className="space-y-1.5">
            {activeWebSources.map((src) => (
              <a
                key={src.id}
                href={src.uri}
                target="_blank"
                rel="noopener noreferrer"
                className="block w-full text-left p-2.5 rounded border border-studio-border bg-studio-muted/60 hover:bg-studio-muted hover:border-studio-border-strong text-xs transition-colors"
              >
                <div className="flex items-start justify-between gap-2">
                  <span className="font-semibold text-studio-ink leading-snug">
                    {src.title}
                  </span>
                  <ExternalLink
                    className="w-3.5 h-3.5 text-studio-accent-ink shrink-0 mt-0.5"
                    aria-hidden="true"
                  />
                </div>
                <div className="mt-1 text-[11px] text-studio-ink-muted truncate">
                  {src.id} · {src.domain} · Public web source
                </div>
              </a>
            ))}
          </div>
        )}
      </div>

      {/* Permitted HBA Scope & External Connections Truthfulness */}
      <div className="p-4 space-y-3 text-xs">
        <div className="flex items-center gap-1.5 font-semibold text-studio-ink">
          {authorized ? (
            <Info className="w-3.5 h-3.5 text-studio-accent-ink" aria-hidden="true" />
          ) : (
            <Lock className="w-3.5 h-3.5 text-red-700 dark:text-red-400" aria-hidden="true" />
          )}
          <span>Active HBA Security Scope</span>
        </div>

        <div className="space-y-1 text-[11px] text-studio-ink-secondary">
          <div>
            <span className="text-studio-ink-muted">User: </span>
            <span className="font-medium text-studio-ink">{activeIdentity.name}</span>
          </div>
          <div>
            <span className="text-studio-ink-muted">Property: </span>
            <span className="font-medium text-studio-ink">
              {authorized && activeProperty ? activeProperty.name : 'Denied / Unassigned'}
            </span>
          </div>
          {operationalContext && operationalContext.deniedModules.length > 0 && (
            <div className="text-amber-700 dark:text-amber-400">
              Excluded modules: {operationalContext.deniedModules.join(', ')}
            </div>
          )}
        </div>

        <div className="pt-2 border-t border-studio-border space-y-1 text-[11px] text-studio-ink-secondary">
          <div className="font-semibold text-studio-ink">Disconnected External Systems</div>
          <div>HBA Backend: {connectionState.hbaBackend}</div>
          <div>NewBook / RMS PMS: {connectionState.pmsIntegration}</div>
          <div>Microsoft 365 / Graph: {connectionState.microsoftAuth}</div>
        </div>
      </div>
    </div>
  );

  return (
    <>
      <aside className="hidden xl:flex h-full shrink-0" aria-label="Sources and context">
        {panelBody}
      </aside>

      {mobileOpen && (
        <div className="fixed inset-0 z-40 xl:hidden flex justify-end">
          <div
            className="fixed inset-0 bg-slate-950/55"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <div className="relative z-50 h-full">{panelBody}</div>
        </div>
      )}
    </>
  );
};
