import React, { useMemo } from 'react';
import { Lock, Megaphone, Sparkles } from 'lucide-react';
import { useSecurityContext } from '../context/SecurityContextProvider';
import { getEnvironmentName, getProviderName } from './domain/parks.js';
import { getHubPropertyForCanonical } from './hubContextAdapter';
import { DroneMappingView } from '../components/DroneMappingView';

interface HubModulePlaceholderProps {
  moduleType: 'marketing' | 'mapping';
  onAskAssistant: (prompt: string) => void;
}

export const HubModulePlaceholder: React.FC<HubModulePlaceholderProps> = ({
  moduleType,
  onAskAssistant,
}) => {
  const { activeIdentity, activePropertyId, authorized, denialReason, hasCapability } =
    useSecurityContext();

  const hubProperty = useMemo(
    () => getHubPropertyForCanonical(activePropertyId),
    [activePropertyId]
  );

  const isAdmin =
    activeIdentity.role === 'admin' ||
    activeIdentity.capabilities.includes('knowledge.manage');
  const requiredCap = moduleType === 'mapping' ? 'mapping.view' : 'marketing.view';
  const permitted = authorized && (isAdmin || hasCapability(requiredCap));

  if (!permitted || !hubProperty) {
    return (
      <div className="flex-1 overflow-y-auto p-4 sm:p-6 bg-studio-canvas">
        <div className="max-w-2xl mx-auto bg-studio-surface border border-red-200 dark:border-red-800/70 rounded-md p-6">
          <div className="flex items-center gap-2 text-red-700 dark:text-red-400 font-bold text-base">
            <Lock className="w-5 h-5 shrink-0" aria-hidden="true" />
            <span>
              {moduleType === 'mapping' ? 'Drone & Mapping Restricted' : 'Marketing Restricted'}
            </span>
          </div>
          <p className="mt-2 text-sm text-studio-ink-secondary">
            {denialReason ??
              `Identity "${activeIdentity.name}" does not hold ${requiredCap} permission for this property.`}
          </p>
        </div>
      </div>
    );
  }

  if (moduleType === 'mapping') {
    return (
      <DroneMappingView
        onNavigateView={() => {}}
        onAskAssistant={onAskAssistant}
      />
    );
  }

  return (
    <div className="flex-1 overflow-y-auto p-4 sm:p-6 bg-studio-canvas">
      <div className="max-w-3xl mx-auto bg-studio-surface border border-studio-border rounded-md p-6 text-center space-y-3">
        <div className="w-12 h-12 rounded-md bg-studio-accent-tint text-studio-accent-ink flex items-center justify-center mx-auto">
          <Megaphone className="w-6 h-6" aria-hidden="true" />
        </div>
        <span className="inline-block px-2.5 py-0.5 rounded bg-studio-accent-tint text-studio-accent-ink text-[11px] font-bold">
          HBA Marketing Workspace
        </span>
        <h1 className="text-lg font-bold text-studio-ink">Marketing</h1>
        <p className="text-xs text-studio-ink-secondary">
          <strong>{hubProperty.name}</strong> · PMS: {getProviderName(hubProperty.pmsProvider)} ·
          Environment: {getEnvironmentName(hubProperty.connectionEnvironment)}
        </p>
        <p className="text-xs text-studio-ink-muted max-w-xl mx-auto leading-relaxed">
          No external social media or email marketing platform is connected yet. You can use HBA AI
          right now to draft seasonal social posts, guest newsletters, or local event announcements
          for human review.
        </p>
        {hasCapability('assistant.view') && (
          <div className="flex flex-wrap items-center justify-center gap-2 pt-2">
            <button
              type="button"
              onClick={() =>
                onAskAssistant(
                  `Draft a warm, practical social media post for ${hubProperty.name} highlighting upcoming weekend stays and coastal relaxation tips (for human review, no fictional discounts).`
                )
              }
              className="h-9 px-3.5 rounded bg-studio-accent hover:bg-studio-accent-hover text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors"
            >
              <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Draft Social Post with HBA AI</span>
            </button>
            <button
              type="button"
              onClick={() =>
                onAskAssistant(
                  `Draft a seasonal guest newsletter outline for ${hubProperty.name} covering check-in reminders, local weather tips, and family-friendly coastal activities.`
                )
              }
              className="h-9 px-3.5 rounded border border-studio-border-strong bg-studio-muted/60 hover:bg-studio-muted text-studio-accent-ink text-xs font-semibold inline-flex items-center gap-1.5 transition-colors"
            >
              <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Draft Guest Newsletter</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
