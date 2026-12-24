import React, { useState } from 'react';
import { HBA_BRAND } from '../theme/hbaTheme';

interface HbaBrandMarkProps {
  compact?: boolean;
  emblemOnly?: boolean;
  size?: 'sm' | 'lg';
}

export const HbaBrandMark: React.FC<HbaBrandMarkProps> = ({
  compact = false,
  emblemOnly = false,
  size = 'sm',
}) => {
  const [imgFailed, setImgFailed] = useState(false);
  const dimensionClass = size === 'lg' ? 'w-14 h-14' : 'w-9 h-9';

  const emblem = !imgFailed ? (
    <img
      src={HBA_BRAND.logoSrc}
      alt="Hospitality Business Assist — HBA Hub emblem"
      referrerPolicy="no-referrer"
      onError={() => setImgFailed(true)}
      className={`${dimensionClass} rounded-lg object-contain bg-white/95 p-0.5 border border-studio-border select-none shrink-0`}
    />
  ) : (
    <div
      className={`${dimensionClass} rounded-lg bg-studio-accent text-white border border-white/15 flex items-center justify-center font-bold text-xs tracking-wider select-none shrink-0`}
      aria-hidden="true"
    >
      {HBA_BRAND.shortName}
    </div>
  );

  if (emblemOnly) {
    return emblem;
  }

  return (
    <div className="flex items-center gap-2.5 shrink-0">
      {emblem}
      <div className="min-w-0">
        <div className="text-sm font-bold tracking-tight text-studio-ink leading-tight whitespace-nowrap">
          {HBA_BRAND.productName}
        </div>
        {!compact && (
          <div className="text-[11px] font-medium text-studio-ink-muted leading-tight whitespace-nowrap">
            {HBA_BRAND.subtitle}
          </div>
        )}
      </div>
    </div>
  );
};
