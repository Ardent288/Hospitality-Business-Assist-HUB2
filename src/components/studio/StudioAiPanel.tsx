import React from 'react';
import { MessageSquareText } from 'lucide-react';

export interface StudioAiPanelProps {
  title: string;
  subtitle?: string;
  actions?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}

export const StudioAiPanel: React.FC<StudioAiPanelProps> = ({
  title,
  subtitle,
  actions,
  children,
  className = '',
}) => (
  <section
    className={`rounded-lg border border-studio-border bg-studio-surface overflow-hidden ${className}`}
  >
    <div className="px-4 py-3 border-b border-studio-border bg-studio-muted/60 flex flex-wrap items-center justify-between gap-2">
      <div className="flex items-center gap-2.5 min-w-0">
        <div className="w-7 h-7 rounded-md bg-studio-accent-tint text-studio-accent-ink flex items-center justify-center shrink-0">
          <MessageSquareText className="w-4 h-4" aria-hidden="true" />
        </div>
        <div className="min-w-0">
          <h3 className="text-xs sm:text-sm font-semibold text-studio-ink truncate">{title}</h3>
          {subtitle && (
            <p className="text-[11px] text-studio-ink-muted truncate">{subtitle}</p>
          )}
        </div>
      </div>
      {actions && <div className="flex items-center gap-2 shrink-0">{actions}</div>}
    </div>
    <div className="p-4">{children}</div>
  </section>
);
