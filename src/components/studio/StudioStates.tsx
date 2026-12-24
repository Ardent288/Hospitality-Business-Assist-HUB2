import React from 'react';
import { AlertTriangle, Inbox } from 'lucide-react';

export interface StudioLoadingStateProps {
  title?: string;
  detail?: string;
  compact?: boolean;
}

export const StudioLoadingState: React.FC<StudioLoadingStateProps> = ({
  title = 'Loading workspace data…',
  detail,
  compact = false,
}) => (
  <div
    role="status"
    aria-live="polite"
    className={`flex items-center justify-center ${compact ? 'py-6 px-4' : 'py-12 px-6'}`}
  >
    <div className="rounded-lg border border-studio-border bg-studio-surface px-5 py-4 flex items-center gap-3.5 text-xs text-studio-ink-secondary">
      <div
        className="w-5 h-5 rounded-full border-2 border-studio-accent border-t-transparent animate-spin shrink-0"
        aria-hidden="true"
      />
      <div className="min-w-0">
        <div className="font-semibold text-studio-ink">{title}</div>
        {detail && <div className="text-[11px] text-studio-ink-muted mt-0.5">{detail}</div>}
      </div>
    </div>
  </div>
);

export interface StudioEmptyStateProps {
  icon?: React.ReactNode;
  title: string;
  description: string;
  action?: React.ReactNode;
  className?: string;
}

export const StudioEmptyState: React.FC<StudioEmptyStateProps> = ({
  icon,
  title,
  description,
  action,
  className = '',
}) => (
  <div
    className={`rounded-lg border border-studio-border bg-studio-surface p-8 text-center flex flex-col items-center gap-2.5 ${className}`}
  >
    <div className="w-10 h-10 rounded-lg bg-studio-muted border border-studio-border flex items-center justify-center text-studio-ink-muted">
      {icon ?? <Inbox className="w-5 h-5" aria-hidden="true" />}
    </div>
    <h3 className="text-sm font-semibold text-studio-ink">{title}</h3>
    <p className="text-xs text-studio-ink-muted max-w-md leading-relaxed">{description}</p>
    {action && <div className="pt-1">{action}</div>}
  </div>
);

export interface StudioErrorBannerProps {
  title?: string;
  message: string;
  action?: React.ReactNode;
  className?: string;
}

export const StudioErrorBanner: React.FC<StudioErrorBannerProps> = ({
  title = 'Unable to complete request',
  message,
  action,
  className = '',
}) => (
  <div
    role="alert"
    className={`rounded-lg border border-rose-200 dark:border-rose-800/70 bg-rose-50 dark:bg-rose-950/40 px-4 py-3 text-xs text-rose-800 dark:text-rose-200 flex flex-wrap items-start justify-between gap-3 ${className}`}
  >
    <div className="flex items-start gap-2.5 min-w-0">
      <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" aria-hidden="true" />
      <div className="min-w-0">
        <div className="font-semibold">{title}</div>
        <p className="mt-0.5 leading-relaxed opacity-90">{message}</p>
      </div>
    </div>
    {action && <div className="shrink-0">{action}</div>}
  </div>
);
