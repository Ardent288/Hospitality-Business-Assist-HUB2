import React from 'react';

export interface StudioNavItemProps {
  label: string;
  icon: React.ReactNode;
  active: boolean;
  collapsed?: boolean;
  restricted?: boolean;
  statusLabel?: string;
  statusTone?: 'live' | 'neutral';
  onClick: () => void;
}

export const StudioNavItem: React.FC<StudioNavItemProps> = ({
  label,
  icon,
  active,
  collapsed = false,
  restricted = false,
  statusLabel,
  statusTone = 'neutral',
  onClick,
}) => {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-current={active ? 'page' : undefined}
      title={collapsed ? label : undefined}
      className={`w-full flex items-center ${
        collapsed ? 'justify-center px-2' : 'justify-between px-2.5'
      } gap-2.5 min-h-[40px] lg:min-h-[34px] py-1.5 rounded-md text-xs font-medium transition-colors duration-150 ${
        active
          ? 'bg-studio-accent-tint text-studio-accent-ink font-semibold'
          : 'text-studio-ink-secondary hover:bg-studio-muted hover:text-studio-ink'
      }`}
    >
      <span className="flex items-center gap-2.5 min-w-0">
        <span className={active ? 'text-studio-accent-ink' : 'text-studio-ink-muted'}>
          {icon}
        </span>
        {!collapsed && <span className="truncate">{label}</span>}
      </span>
      {!collapsed && (
        restricted ? (
          <span className="text-[10px] text-studio-ink-muted shrink-0">Restricted</span>
        ) : statusLabel ? (
          <span
            className={`text-[10px] font-semibold shrink-0 ${
              statusTone === 'live'
                ? 'text-emerald-600 dark:text-emerald-400'
                : 'text-studio-ink-muted'
            }`}
          >
            {statusLabel}
          </span>
        ) : null
      )}
    </button>
  );
};
