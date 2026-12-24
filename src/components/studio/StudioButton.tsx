import React from 'react';

export type StudioButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'subtle';
export type StudioButtonSize = 'sm' | 'md' | 'lg';

export interface StudioButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: StudioButtonVariant;
  size?: StudioButtonSize;
  icon?: React.ReactNode;
  fullWidth?: boolean;
}

const VARIANT_CLASSES: Record<StudioButtonVariant, string> = {
  primary:
    'bg-studio-accent hover:bg-studio-accent-hover text-white border border-transparent',
  secondary:
    'bg-studio-surface hover:bg-studio-surface-hover text-studio-ink border border-studio-border-strong',
  subtle:
    'bg-studio-accent-tint hover:bg-studio-muted text-studio-accent-ink border border-studio-border',
  ghost:
    'bg-transparent hover:bg-studio-muted text-studio-ink-secondary hover:text-studio-ink border border-transparent',
  danger:
    'bg-rose-600 hover:bg-rose-700 text-white border border-transparent',
};

const SIZE_CLASSES: Record<StudioButtonSize, string> = {
  sm: 'h-8 px-3 text-xs gap-1.5',
  md: 'min-h-[38px] sm:h-9 px-3.5 text-xs gap-2',
  lg: 'min-h-[44px] px-4 text-sm gap-2',
};

export const StudioButton: React.FC<StudioButtonProps> = ({
  variant = 'secondary',
  size = 'md',
  icon,
  fullWidth = false,
  className = '',
  type = 'button',
  children,
  ...rest
}) => {
  return (
    <button
      type={type}
      className={`inline-flex items-center justify-center rounded-md font-semibold whitespace-nowrap shrink-0 transition-colors duration-150 disabled:opacity-50 disabled:cursor-not-allowed ${
        VARIANT_CLASSES[variant]
      } ${SIZE_CLASSES[size]} ${fullWidth ? 'w-full' : ''} ${className}`}
      {...rest}
    >
      {icon && <span className="shrink-0 inline-flex items-center">{icon}</span>}
      {children && <span>{children}</span>}
    </button>
  );
};
