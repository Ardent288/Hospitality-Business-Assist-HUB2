import React from 'react';

export interface StudioCardProps extends React.HTMLAttributes<HTMLDivElement> {
  padding?: 'none' | 'sm' | 'md' | 'lg';
  muted?: boolean;
}

const PADDING_MAP: Record<NonNullable<StudioCardProps['padding']>, string> = {
  none: '',
  sm: 'p-3.5',
  md: 'p-4 sm:p-5',
  lg: 'p-5 sm:p-6',
};

export const StudioCard: React.FC<StudioCardProps> = ({
  padding = 'none',
  muted = false,
  className = '',
  children,
  ...rest
}) => {
  return (
    <div
      className={`rounded-lg border border-studio-border ${
        muted ? 'bg-studio-muted' : 'bg-studio-surface'
      } ${PADDING_MAP[padding]} ${className}`}
      {...rest}
    >
      {children}
    </div>
  );
};

export interface StudioCardHeaderProps {
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  actions?: React.ReactNode;
  className?: string;
}

export const StudioCardHeader: React.FC<StudioCardHeaderProps> = ({
  title,
  subtitle,
  actions,
  className = '',
}) => {
  return (
    <div
      className={`flex flex-wrap items-center justify-between gap-3 px-4 sm:px-5 py-3.5 border-b border-studio-border ${className}`}
    >
      <div className="min-w-0">
        <h2 className="text-sm font-semibold text-studio-ink leading-snug">{title}</h2>
        {subtitle && (
          <p className="text-xs text-studio-ink-muted mt-0.5 leading-snug">{subtitle}</p>
        )}
      </div>
      {actions && <div className="flex items-center gap-2 shrink-0">{actions}</div>}
    </div>
  );
};

export const StudioCardBody: React.FC<React.HTMLAttributes<HTMLDivElement>> = ({
  className = '',
  children,
  ...rest
}) => (
  <div className={`p-4 sm:p-5 ${className}`} {...rest}>
    {children}
  </div>
);

export const StudioCardFooter: React.FC<React.HTMLAttributes<HTMLDivElement>> = ({
  className = '',
  children,
  ...rest
}) => (
  <div
    className={`px-4 sm:px-5 py-3 border-t border-studio-border bg-studio-muted/50 rounded-b-lg flex flex-wrap items-center justify-between gap-2 ${className}`}
    {...rest}
  >
    {children}
  </div>
);
