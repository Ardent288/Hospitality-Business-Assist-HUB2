import React from 'react';
import { CheckCircle2, Clock, FileText } from 'lucide-react';
import { getKnowledgeFormatInfo } from '../services/knowledgeService';
import { getApprovalTone } from '../theme/hbaTheme';
import type { KnowledgeSource } from '../types/hba';

interface KnowledgeSourceListProps {
  sources: KnowledgeSource[];
  selectedId: string | null;
  onSelect: (source: KnowledgeSource) => void;
  canBulkSelect?: boolean;
  checkedIds?: Set<string>;
  onToggleChecked?: (sourceId: string) => void;
  onSelectAllVisible?: () => void;
  onClearChecked?: () => void;
}

export const KnowledgeSourceList: React.FC<KnowledgeSourceListProps> = ({
  sources,
  selectedId,
  onSelect,
  canBulkSelect = false,
  checkedIds,
  onToggleChecked,
  onSelectAllVisible,
  onClearChecked,
}) => {
  if (sources.length === 0) {
    return (
      <div className="bg-studio-surface border border-studio-border rounded-md p-6 text-center space-y-1.5">
        <p className="text-sm font-semibold text-studio-ink">
          No live Knowledge sources found yet.
        </p>
        <p className="text-xs text-studio-ink-muted">
          Use &ldquo;Sync from Google Drive&rdquo; above to pull documents, spreadsheets, or images
          from Google Drive, or click &ldquo;Add Knowledge&rdquo; to upload Word, Excel, PDF, text,
          or image files.
        </p>
      </div>
    );
  }

  const selectedCount = checkedIds
    ? sources.filter((src) => checkedIds.has(src.id)).length
    : 0;
  const allVisibleSelected = sources.length > 0 && selectedCount === sources.length;

  return (
    <div className="bg-studio-surface border border-studio-border rounded-md divide-y divide-studio-border">
      {canBulkSelect && onToggleChecked && (
        <div className="px-4 py-2.5 bg-studio-muted/60 flex flex-wrap items-center justify-between gap-2 text-xs">
          <label className="inline-flex items-center gap-2 cursor-pointer select-none text-studio-ink font-medium">
            <input
              type="checkbox"
              checked={allVisibleSelected}
              onChange={() => {
                if (allVisibleSelected) {
                  onClearChecked?.();
                } else {
                  onSelectAllVisible?.();
                }
              }}
              className="w-3.5 h-3.5 rounded border-studio-border-strong text-studio-accent-ink focus:ring-studio-accent"
            />
            <span>
              {selectedCount > 0
                ? `${selectedCount} of ${sources.length} selected for bulk governance`
                : `Select all visible (${sources.length})`}
            </span>
          </label>
          {selectedCount > 0 && (
            <button
              type="button"
              onClick={() => onClearChecked?.()}
              className="text-[11px] font-semibold text-studio-accent-ink hover:underline"
            >
              Clear selection
            </button>
          )}
        </div>
      )}

      {sources.map((src) => {
        const isSelected = src.id === selectedId;
        const isChecked = checkedIds?.has(src.id) ?? false;
        const tone = getApprovalTone(src.approvalStatus, src.groundingEligible);
        const fmt = getKnowledgeFormatInfo(src);

        return (
          <div
            key={src.id}
            className={`px-4 py-3 transition-colors flex items-start gap-3 ${
              isSelected ? 'bg-studio-accent-tint' : 'hover:bg-studio-surface-hover'
            }`}
          >
            {canBulkSelect && onToggleChecked && (
              <input
                type="checkbox"
                checked={isChecked}
                onChange={() => onToggleChecked(src.id)}
                aria-label={`Select ${src.title} for bulk governance`}
                className="mt-1 w-3.5 h-3.5 rounded border-studio-border-strong text-studio-accent-ink focus:ring-studio-accent shrink-0 cursor-pointer"
              />
            )}

            <button
              type="button"
              onClick={() => onSelect(src)}
              aria-current={isSelected ? 'true' : undefined}
              className="w-full text-left block min-w-0"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-studio-ink leading-snug">
                    {src.title}
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-studio-ink-secondary">
                    <span className="font-mono text-[11px]">{src.id}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono text-[11px] font-semibold text-studio-accent-ink">
                      {fmt.badge}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>{src.category}</span>
                    <span aria-hidden="true">·</span>
                    <span>{src.propertyScope}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono">{src.version}</span>
                  </div>
                </div>

                <div className="shrink-0 text-right">
                  <div
                    className={`inline-flex items-center gap-1 text-xs font-semibold ${tone.textClass}`}
                  >
                    {src.approvalStatus === 'Approved' && src.groundingEligible ? (
                      <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    ) : src.approvalStatus === 'Review due' ? (
                      <Clock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    ) : (
                      <FileText className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    )}
                    <span>{tone.summary}</span>
                  </div>
                  <div className="mt-0.5 text-[11px] text-studio-ink-muted">
                    Review: {src.reviewStatus} · {src.retrievalStatus}
                  </div>
                </div>
              </div>
            </button>
          </div>
        );
      })}
    </div>
  );
};
