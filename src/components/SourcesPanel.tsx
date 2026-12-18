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
    <div className="flex flex-col h-full bg-white border-l border-[#D9DDEC] w-[320px] max-w-full shrink-0 overflow-y-auto">
      <div className="flex items-center justify-between px-4 py-3 border-b border-[#D9DDEC]">
        <h2 className="text-xs font-bold text-[#1B2340]">
          Sources & Context
        </h2>
        {mobileOpen && (
          <button
            type="button"
            onClick={onCloseMobile}
            aria-label="Close sources panel"
            className="w-8 h-8 inline-flex items-center justify-center rounded border border-[#D9DDEC] text-[#434E72] xl:hidden"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        )}
      </div>

      {/* Active AI Agent & Cost Tier */}
      <div className="p-4 border-b border-[#D9DDEC] space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-semibold text-[#5E698E] inline-flex items-center gap-1.5">
            <Bot className="w-3.5 h-3.5 text-[#2F3B69]" aria-hidden="true" />
            <span>Active AI Agent</span>
          </span>
          <span
            className={`font-mono text-xs font-bold tabular-nums ${
              activeAgent.rank <= 2
                ? 'text-[#15803D]'
                : activeAgent.rank <= 4
                ? 'text-[#2F3B69]'
                : 'text-[#B45309]'
            }`}
          >
            {activeAgent.costTier}
          </span>
        </div>
        <div className="text-xs font-semibold text-[#1B2340]">{activeAgent.name}</div>
        <div className="text-[11px] text-[#5E698E] flex flex-wrap items-center gap-1.5">
          <span className="font-mono">{activeAgent.modelId}</span>
          <span aria-hidden="true">·</span>
          <span>{activeAgent.costLabel}</span>
        </div>
      </div>

      {/* Active Answer Evidence Classification */}
      <div className="p-4 border-b border-[#D9DDEC] space-y-2">
        <div className="text-[11px] font-semibold text-[#5E698E]">
          Answer Evidence Classification
        </div>
        {activeClassification ? (
          <div className="text-xs font-semibold text-[#2F3B69]">
            {activeClassification}
          </div>
        ) : (
          <div className="text-xs text-[#5E698E]">
            Send a message or speak to inspect evidence classification and citations.
          </div>
        )}

        {activeOperationalModules.length > 0 && (
          <div className="text-xs text-[#434E72]">
            <span className="font-medium text-[#1B2340]">Operational modules: </span>
            {activeOperationalModules.join(', ')} (Live Daily Reports)
          </div>
        )}
      </div>

      {/* Approved HBA Knowledge Citations */}
      <div className="p-4 border-b border-[#D9DDEC] space-y-2.5">
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-semibold text-[#5E698E]">
            Approved Knowledge Citations
          </span>
          <span className="font-mono text-[11px] text-[#434E72] tabular-nums">
            {activeCitations.length}
          </span>
        </div>

        {activeCitations.length === 0 ? (
          <p className="text-xs text-[#5E698E] leading-relaxed">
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
                      ? 'bg-[#ECEDF7] border-[#2F3B69] text-[#1B2340]'
                      : 'bg-[#F8F9FC] border-[#D9DDEC] text-[#434E72] hover:bg-[#EEF0F7]'
                  }`}
                >
                  <div className="font-semibold text-[#1B2340] leading-snug">
                    {cit.title}
                  </div>
                  <div className="mt-1 text-[11px] text-[#5E698E]">
                    {cit.authority} · {cit.version} · {cit.propertyScope}
                  </div>
                </button>
              );
            })}
          </div>
        )}

        {/* Selected Citation Metadata Inspector */}
        {selectedCitation && (
          <div className="mt-3 p-3 rounded border border-[#C2C8DF] bg-[#F8F9FC] space-y-2 text-xs">
            <div className="flex items-center gap-1.5 font-semibold text-[#15803D]">
              <BookCheck className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>Citation Detail ({selectedCitation.citationId})</span>
            </div>
            <dl className="space-y-1 text-[11px]">
              <div>
                <dt className="text-[#5E698E]">Source Title</dt>
                <dd className="font-semibold text-[#1B2340]">{selectedCitation.title}</dd>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <dt className="text-[#5E698E]">Authority</dt>
                  <dd className="text-[#1B2340]">{selectedCitation.authority}</dd>
                </div>
                <div>
                  <dt className="text-[#5E698E]">Version</dt>
                  <dd className="font-mono text-[#1B2340]">{selectedCitation.version}</dd>
                </div>
              </div>
              <div>
                <dt className="text-[#5E698E]">Property Scope</dt>
                <dd className="text-[#1B2340]">{selectedCitation.propertyScope}</dd>
              </div>
              <div>
                <dt className="text-[#5E698E]">Retrieval Method</dt>
                <dd className="text-[#1B2340]">{selectedCitation.retrievalMethod}</dd>
              </div>
              <div>
                <dt className="text-[#5E698E]">Relevance</dt>
                <dd className="text-[#434E72]">{selectedCitation.whyRelevant}</dd>
              </div>
              <div>
                <dt className="text-[#5E698E]">Extract</dt>
                <dd className="text-[#273257] leading-relaxed mt-0.5 bg-white border border-[#D9DDEC] rounded p-2 max-h-48 overflow-y-auto whitespace-pre-wrap">
                  {selectedCitation.extract}
                </dd>
              </div>
            </dl>
            {selectedCitation.sourceId.startsWith('KB-') && onOpenKnowledgeLibrary && (
              <div className="pt-1.5 border-t border-[#E5E8F3] flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => onOpenKnowledgeLibrary(selectedCitation.sourceId)}
                  className="text-[11px] font-semibold text-[#2F3B69] hover:underline whitespace-nowrap shrink-0"
                >
                  Open in Knowledge Library
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* External Web Sources (Google Search Grounding) */}
      <div className="p-4 border-b border-[#D9DDEC] space-y-2.5">
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-semibold text-[#5E698E] inline-flex items-center gap-1.5">
            <Globe className="w-3.5 h-3.5 text-[#2F3B69]" aria-hidden="true" />
            <span>External Web Sources</span>
          </span>
          <span className="font-mono text-[11px] text-[#434E72] tabular-nums">
            {activeWebSources.length}
          </span>
        </div>

        {activeWebQueries.length > 0 && (
          <div className="text-[11px] text-[#5E698E] leading-snug">
            <span className="font-medium text-[#1B2340]">Web queries: </span>
            {activeWebQueries.join(' · ')}
          </div>
        )}

        {activeWebSources.length === 0 ? (
          <p className="text-xs text-[#5E698E] leading-relaxed">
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
                className="block w-full text-left p-2.5 rounded border border-[#D9DDEC] bg-[#F8F9FC] hover:bg-[#ECEDF7] hover:border-[#BFC6E3] text-xs transition-colors"
              >
                <div className="flex items-start justify-between gap-2">
                  <span className="font-semibold text-[#1B2340] leading-snug">
                    {src.title}
                  </span>
                  <ExternalLink
                    className="w-3.5 h-3.5 text-[#2F3B69] shrink-0 mt-0.5"
                    aria-hidden="true"
                  />
                </div>
                <div className="mt-1 text-[11px] text-[#5E698E] truncate">
                  {src.id} · {src.domain} · Public web source
                </div>
              </a>
            ))}
          </div>
        )}
      </div>

      {/* Permitted HBA Scope & External Connections Truthfulness */}
      <div className="p-4 space-y-3 text-xs">
        <div className="flex items-center gap-1.5 font-semibold text-[#1B2340]">
          {authorized ? (
            <Info className="w-3.5 h-3.5 text-[#2F3B69]" aria-hidden="true" />
          ) : (
            <Lock className="w-3.5 h-3.5 text-[#B91C1C]" aria-hidden="true" />
          )}
          <span>Active HBA Security Scope</span>
        </div>

        <div className="space-y-1 text-[11px] text-[#434E72]">
          <div>
            <span className="text-[#5E698E]">User: </span>
            <span className="font-medium text-[#1B2340]">{activeIdentity.name}</span>
          </div>
          <div>
            <span className="text-[#5E698E]">Property: </span>
            <span className="font-medium text-[#1B2340]">
              {authorized && activeProperty ? activeProperty.name : 'Denied / Unassigned'}
            </span>
          </div>
          {operationalContext && operationalContext.deniedModules.length > 0 && (
            <div className="text-[#B45309]">
              Excluded modules: {operationalContext.deniedModules.join(', ')}
            </div>
          )}
        </div>

        <div className="pt-2 border-t border-[#E5E8F3] space-y-1 text-[11px] text-[#434E72]">
          <div className="font-semibold text-[#1B2340]">Disconnected External Systems</div>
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
            className="fixed inset-0 bg-[#1B2340]/35"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <div className="relative z-50 h-full">{panelBody}</div>
        </div>
      )}
    </>
  );
};
