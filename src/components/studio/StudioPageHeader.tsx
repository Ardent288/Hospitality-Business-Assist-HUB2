import React from 'react';

export interface StudioPageHeaderProps {
  eyebrow?: string;
  title: string;
  description?: string;
  metadata?: React.ReactNode;
  actions?: React.ReactNode;
  className?: string;
}

export const StudioPageHeader: React.FC<StudioPageHeaderProps> = ({
  eyebrow,
  title,
  description,
  metadata,
  actions,
  className = '',
}) => {
  return (
    <div
      className={`flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between border-b border-studio-border pb-4 ${className}`}
    >
      <div className="min-w-0 space-y-1">
        {eyebrow && (
          <div className="text-xs font-medium text-studio-accent-ink">
            {eyebrow}
          </div>
        )}
        <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-studio-ink text-balance">
          {title}
        </h1>
        {description && (
          <p className="text-xs sm:text-sm text-studio-ink-muted max-w-3xl leading-relaxed">
            {description}
          </p>
        )}
        {metadata && (
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-studio-ink-muted pt-0.5 tabular-nums">
            {metadata}
          </div>
        )}
      </div>
      {actions && (
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {actions}
        </div>
      )}
    </div>
  );
};
