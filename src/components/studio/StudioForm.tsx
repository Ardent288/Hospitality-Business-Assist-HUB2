import React from 'react';

export interface StudioFieldProps {
  label: string;
  htmlFor?: string;
  hint?: string;
  error?: string;
  required?: boolean;
  children: React.ReactNode;
  className?: string;
}

export const StudioField: React.FC<StudioFieldProps> = ({
  label,
  htmlFor,
  hint,
  error,
  required,
  children,
  className = '',
}) => (
  <div className={`space-y-1.5 ${className}`}>
    <label
      htmlFor={htmlFor}
      className="block text-xs font-semibold text-studio-ink-secondary"
    >
      {label}
      {required && <span className="text-rose-500 ml-0.5">*</span>}
    </label>
    {children}
    {error ? (
      <p role="alert" className="text-xs text-rose-600 dark:text-rose-400">
        {error}
      </p>
    ) : hint ? (
      <p className="text-[11px] text-studio-ink-muted">{hint}</p>
    ) : null}
  </div>
);

const BASE_CONTROL_CLASSES =
  'w-full rounded-md border border-studio-border-strong bg-studio-muted/70 dark:bg-studio-canvas/70 text-studio-ink placeholder:text-studio-ink-muted text-xs sm:text-sm px-3 py-2 transition-colors focus:border-studio-accent disabled:opacity-50 disabled:cursor-not-allowed';

export const StudioInput: React.FC<React.InputHTMLAttributes<HTMLInputElement>> = ({
  className = '',
  ...rest
}) => <input className={`${BASE_CONTROL_CLASSES} min-h-[38px] ${className}`} {...rest} />;

export const StudioSelect: React.FC<React.SelectHTMLAttributes<HTMLSelectElement>> = ({
  className = '',
  children,
  ...rest
}) => (
  <select className={`${BASE_CONTROL_CLASSES} min-h-[38px] ${className}`} {...rest}>
    {children}
  </select>
);

export const StudioTextarea: React.FC<React.TextareaHTMLAttributes<HTMLTextAreaElement>> = ({
  className = '',
  ...rest
}) => <textarea className={`${BASE_CONTROL_CLASSES} leading-relaxed ${className}`} {...rest} />;
