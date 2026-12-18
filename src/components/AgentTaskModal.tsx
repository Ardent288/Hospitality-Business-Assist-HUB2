import React from 'react';
import { Bot, Check, Sparkles, X, Zap } from 'lucide-react';
import { ASSISTANT_AGENTS } from '../config/assistantAgents';
import type { AssistantAgentDefinition, AssistantAgentId } from '../types/hba';

interface AgentTaskModalProps {
  isOpen: boolean;
  onClose: () => void;
  selectedAgentId: AssistantAgentId;
  onSelectAgent: (agentId: AssistantAgentId) => void;
}

export const AgentTaskModal: React.FC<AgentTaskModalProps> = ({
  isOpen,
  onClose,
  selectedAgentId,
  onSelectAgent,
}) => {
  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6 bg-[#1B2340]/45 backdrop-blur-xs">
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Choose AI Agent for Task"
        className="relative w-full max-w-2xl max-h-[90vh] bg-white border border-[#C2C8DF] rounded-lg shadow-2xl overflow-hidden flex flex-col"
      >
        {/* Header */}
        <div className="px-5 py-4 bg-[#F8F9FC] border-b border-[#D9DDEC] flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded bg-[#2F3B69] text-[#FAFAFF] flex items-center justify-center shrink-0">
              <Bot className="w-5 h-5" aria-hidden="true" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-[#1B2340]">
                Choose AI Agent for Your Task
              </h2>
              <p className="text-xs text-[#5E698E]">
                Select the specialised HBA assistant optimized for your current hospitality workflow.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close agent selector"
            className="w-8 h-8 inline-flex items-center justify-center rounded border border-[#D9DDEC] bg-white hover:bg-[#ECEDF7] text-[#434E72] transition-colors"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        {/* Agent List */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-3">
          {ASSISTANT_AGENTS.map((agent: AssistantAgentDefinition) => {
            const isSelected = agent.id === selectedAgentId;
            return (
              <button
                key={agent.id}
                type="button"
                onClick={() => {
                  onSelectAgent(agent.id);
                  onClose();
                }}
                className={`w-full text-left p-4 rounded-md border transition-all flex items-start justify-between gap-3.5 ${
                  isSelected
                    ? 'border-[#2F3B69] bg-[#ECEDF7]/60 shadow-xs ring-1 ring-[#2F3B69]'
                    : 'border-[#D9DDEC] bg-white hover:border-[#C2C8DF] hover:bg-[#F8F9FC]'
                }`}
              >
                <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-bold font-mono px-2 py-0.5 rounded bg-[#2F3B69] text-[#FAFAFF]">
                      Rank {agent.rank}
                    </span>
                    <h3 className="text-sm font-bold text-[#1B2340]">
                      {agent.name}
                    </h3>
                    {agent.recommended && (
                      <span className="text-[11px] font-semibold px-2 py-0.5 rounded bg-[#DCFCE7] text-[#15803D]">
                        Recommended Default
                      </span>
                    )}
                  </div>

                  <p className="text-xs text-[#434E72] leading-relaxed">
                    {agent.description}
                  </p>

                  <div className="flex flex-wrap items-center gap-3 pt-1 text-[11px] text-[#5E698E]">
                    <span className="font-mono bg-[#EEF0F7] px-1.5 py-0.5 rounded">
                      {agent.modelId}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="font-medium text-[#1B2340]">Speed: {agent.speedLabel}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-medium text-[#1B2340]">Cost: {agent.costLabel}</span>
                  </div>
                </div>

                <div className="flex flex-col items-end gap-2 shrink-0 pt-0.5">
                  <span
                    className={`font-mono text-xs font-bold px-2 py-1 rounded tabular-nums ${
                      agent.rank <= 2
                        ? 'bg-[#DCFCE7] text-[#15803D]'
                        : agent.rank <= 4
                        ? 'bg-[#ECEDF7] text-[#2F3B69]'
                        : 'bg-[#FEF3C7] text-[#B45309]'
                    }`}
                  >
                    {agent.costTier}
                  </span>
                  {isSelected && (
                    <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#2F3B69]">
                      <Check className="w-3.5 h-3.5" aria-hidden="true" />
                      Active
                    </span>
                  )}
                </div>
              </button>
            );
          })}
        </div>

        {/* Footer */}
        <div className="px-5 py-3 bg-[#F8F9FC] border-t border-[#D9DDEC] flex items-center justify-between text-xs text-[#5E698E] shrink-0">
          <span>You can switch agents at any time from this list or the composer bar.</span>
          <button
            type="button"
            onClick={onClose}
            className="h-8 px-4 rounded bg-[#2F3B69] hover:bg-[#232D54] text-[#FAFAFF] font-semibold transition-colors"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
};
