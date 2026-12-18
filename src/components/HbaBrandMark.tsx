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
      alt="Hospitality Business Assist — Resort & Park Professionals emblem"
      referrerPolicy="no-referrer"
      onError={() => setImgFailed(true)}
      className={`${dimensionClass} rounded-full object-contain select-none shrink-0`}
    />
  ) : (
    <div
      className={`${dimensionClass} rounded-full bg-[#2F3B69] text-[#FAFAFF] border border-[#FAFAFF]/30 flex items-center justify-center font-bold text-xs tracking-wider select-none shrink-0`}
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
        <div className="text-sm font-bold tracking-tight text-[#1B2340] leading-tight whitespace-nowrap">
          {HBA_BRAND.productName}
        </div>
        {!compact && (
          <div className="text-[11px] font-medium text-[#5E698E] leading-tight whitespace-nowrap">
            {HBA_BRAND.subtitle}
          </div>
        )}
      </div>
    </div>
  );
};
