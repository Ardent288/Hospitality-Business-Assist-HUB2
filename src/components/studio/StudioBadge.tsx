import React from 'react';

export type StudioStatusTone = 'neutral' | 'accent' | 'success' | 'warning' | 'danger';

export interface StudioStatusBadgeProps {
  tone?: StudioStatusTone;
  icon?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}

const TONE_CLASSES: Record<StudioStatusTone, string> = {
  neutral: 'text-studio-ink-secondary bg-studio-muted border-studio-border',
  accent: 'text-studio-accent-ink bg-studio-accent-tint border-blue-200 dark:border-blue-800/70',
  success: 'text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/50 border-emerald-200 dark:border-emerald-800/70',
  warning: 'text-amber-700 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/50 border-amber-200 dark:border-amber-800/70',
  danger: 'text-rose-700 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/50 border-rose-200 dark:border-rose-800/70',
};

export const StudioStatusBadge: React.FC<StudioStatusBadgeProps> = ({
  tone = 'neutral',
  icon,
  children,
  className = '',
}) => (
  <span
    className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded border text-[11px] font-semibold whitespace-nowrap shrink-0 ${TONE_CLASSES[tone]} ${className}`}
  >
    {icon && <span className="shrink-0 inline-flex items-center">{icon}</span>}
    <span>{children}</span>
  </span>
);
