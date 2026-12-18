import React from 'react';
import {
  Building2,
  ChevronLeft,
  ChevronRight,
  Cloud,
  ExternalLink,
  Globe,
  LogIn,
  LogOut,
  Menu,
  MessageSquare,
  PanelRight,
  ShieldAlert,
  Square,
  UserCheck,
  Volume2,
} from 'lucide-react';
import { useRecording, formatElapsed } from '../context/RecordingContextProvider';
import { useSecurityContext } from '../context/SecurityContextProvider';
import { getConnectionStatusTone } from '../theme/hbaTheme';
import type { ActiveWorkspaceView, AssistantAgentId } from '../types/hba';
import { DesktopInstallButton } from './DesktopInstallButton';
import { HbaBrandMark } from './HbaBrandMark';
import { ModelUsageGauge } from './ModelUsageGauge';

interface HbaHeaderProps {
  activeView: ActiveWorkspaceView;
  selectedAgentId?: AssistantAgentId;
  canGoBack: boolean;
  canGoForward: boolean;
  onGoBack: () => void;
  onGoForward: () => void;
  voiceResponseEnabled: boolean;
  onOpenNavDrawer: () => void;
  onOpenSourcesDrawer: () => void;
  sourcesCount: number;
}

export const HbaHeader: React.FC<HbaHeaderProps> = ({
  activeView,
  selectedAgentId,
  canGoBack,
  canGoForward,
  onGoBack,
  onGoForward,
  voiceResponseEnabled,
  onOpenNavDrawer,
  onOpenSourcesDrawer,
  sourcesCount,
}) => {
  const {
    properties,
    activeIdentity,
    activePropertyId,
    authorized,
    connectionState,
    firebaseUser,
    authBusy,
    cloudSyncState,
    selectProperty,
    signInWithGoogle,
    signOutGoogle,
  } = useSecurityContext();

  const { isRecording, isRecordingPaused, recordingSeconds, stopRecording } = useRecording();

  const aiTone = getConnectionStatusTone(connectionState.aiService);
  const cloudTone = getConnectionStatusTone(connectionState.firestoreDb ?? 'Not configured');

  const visibleProperties =
    authorized && activeIdentity.assignedProperties.length > 0
      ? properties.filter((p) => activeIdentity.assignedProperties.includes(p.id))
      : properties;

  const roleBadge =
    activeIdentity.role === 'admin'
      ? 'Admin'
      : activeIdentity.role === 'manager'
      ? 'Manager'
      : activeIdentity.role === 'viewer'
      ? 'Viewer'
      : '';

  return (
    <header className="bg-white border-b border-[#D9DDEC] px-3 sm:px-5 py-2.5 shrink-0">
      <div className="flex items-center justify-between gap-2 sm:gap-4 min-w-0">
        {/* Left: Mobile nav toggle + Brand */}
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            type="button"
            onClick={onOpenNavDrawer}
            aria-label="Open HBA navigation menu"
            className="lg:hidden inline-flex items-center justify-center w-9 h-9 rounded border border-[#D9DDEC] text-[#1B2340] hover:bg-[#F4F5FA] shrink-0"
          >
            <Menu className="w-4 h-4" aria-hidden="true" />
          </button>
          <HbaBrandMark compact />
          <div className="hidden sm:flex items-center gap-1 pl-2 border-l border-[#D9DDEC]">
            <button
              type="button"
              disabled={!canGoBack}
              onClick={onGoBack}
              aria-label="Go back to previous view"
              title="Back"
              className="w-7 h-7 inline-flex items-center justify-center rounded border border-[#D9DDEC] bg-[#F8F9FC] text-[#1B2340] hover:bg-[#ECEDF7] disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
            >
              <ChevronLeft className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
            <button
              type="button"
              disabled={!canGoForward}
              onClick={onGoForward}
              aria-label="Go forward to next view"
              title="Forward"
              className="w-7 h-7 inline-flex items-center justify-center rounded border border-[#D9DDEC] bg-[#F8F9FC] text-[#1B2340] hover:bg-[#ECEDF7] disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
            >
              <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Persistent Recording Indicator & Control */}
        {isRecording && (
          <div className="flex items-center gap-2 bg-[#FEF2F2] border border-[#FECACA] rounded-full px-3 py-1 text-xs text-[#991B1B] animate-pulse shrink-0">
            <span className="w-2.5 h-2.5 rounded-full bg-[#DC2626] animate-ping shrink-0" />
            <span className="font-bold whitespace-nowrap font-mono">
              {isRecordingPaused ? 'PAUSED' : 'REC'} {formatElapsed(recordingSeconds)}
            </span>
            <span className="hidden md:inline font-medium text-[11px]">Meeting Active</span>
            <button
              type="button"
              onClick={stopRecording}
              className="h-5 px-2 rounded bg-[#DC2626] hover:bg-[#B91C1C] text-white text-[11px] font-semibold inline-flex items-center gap-1 ml-1 whitespace-nowrap transition-colors"
              title="Stop meeting recording"
            >
              <Square className="w-2.5 h-2.5 fill-current" aria-hidden="true" />
              <span>Stop</span>
            </button>
          </div>
        )}

        {/* Centre / Right Controls: Property, Verified Identity Badge, Auth, Desktop Install, Truthful States */}
        <div className="flex items-center gap-2 sm:gap-2.5 min-w-0 flex-wrap justify-end">
          <ModelUsageGauge variant="header" selectedAgentId={selectedAgentId} />
          <DesktopInstallButton />

          {/* Direct Access External Links */}
          <div className="hidden md:flex items-center gap-1.5">
            <a
              href="https://appau.newbook.cloud/front_desk"
              target="_blank"
              rel="noopener noreferrer"
              title="Open NewBook Front Desk in new tab"
              className="h-8 px-2.5 rounded border border-[#C2C8DF] bg-white hover:bg-[#F8F9FC] text-xs font-semibold text-[#1B2340] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
            >
              <ExternalLink className="w-3.5 h-3.5 text-[#2F3B69]" aria-hidden="true" />
              <span>NewBook</span>
            </a>
            <a
              href="https://bscp-navigator.ai.studio/"
              target="_blank"
              rel="noopener noreferrer"
              title="Open BSCP Navigator in new tab"
              className="h-8 px-2.5 rounded border border-[#C2C8DF] bg-white hover:bg-[#F8F9FC] text-xs font-semibold text-[#1B2340] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
            >
              <Globe className="w-3.5 h-3.5 text-[#15803D]" aria-hidden="true" />
              <span>BSCP Navigator</span>
            </a>
          </div>

          {/* Property Context Selector */}
          {visibleProperties.length > 0 && (
            <div className="flex items-center gap-1.5 min-w-0">
              <Building2 className="w-3.5 h-3.5 text-[#5E698E] hidden sm:block shrink-0" aria-hidden="true" />
              <label htmlFor="hba-property-select" className="sr-only">
                Active HBA Property
              </label>
              <select
                id="hba-property-select"
                value={activePropertyId}
                onChange={(e) => selectProperty(e.target.value)}
                className="h-8 max-w-[135px] sm:max-w-[205px] text-xs font-medium text-[#1B2340] bg-[#F8F9FC] border border-[#D9DDEC] rounded px-2 truncate"
              >
                {visibleProperties.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          {/* Live Signed-In Account Badge (no synthetic demo switcher) */}
          {firebaseUser && (
            <div
              className="hidden sm:inline-flex items-center gap-1.5 h-8 px-2.5 rounded border border-[#D9DDEC] bg-[#F8F9FC] text-xs text-[#1B2340] max-w-[220px]"
              title={`${activeIdentity.name} (${firebaseUser.email ?? ''})`}
            >
              {authorized ? (
                <UserCheck className="w-3.5 h-3.5 text-[#15803D] shrink-0" aria-hidden="true" />
              ) : (
                <ShieldAlert className="w-3.5 h-3.5 text-[#B91C1C] shrink-0" aria-hidden="true" />
              )}
              <span className="font-medium truncate">{activeIdentity.name}</span>
              {authorized && roleBadge && (
                <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-[#ECEDF7] text-[#2F3B69] shrink-0">
                  {roleBadge}
                </span>
              )}
            </div>
          )}

          {/* Firebase Google Sign-In / Sign-Out */}
          {firebaseUser ? (
            <button
              type="button"
              disabled={authBusy}
              onClick={() => void signOutGoogle()}
              title={`Signed in as ${firebaseUser.email ?? firebaseUser.displayName ?? 'Google User'} — Click to sign out`}
              className="h-8 px-2.5 rounded border border-[#C2C8DF] bg-[#ECEDF7] hover:bg-[#DEE2F2] text-[#2F3B69] text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors disabled:opacity-50"
            >
              <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
              <span className="hidden md:inline">Sign out</span>
            </button>
          ) : (
            <button
              type="button"
              disabled={authBusy}
              onClick={() => void signInWithGoogle()}
              title="Sign in with Google for live access & Cloud Sync"
              className="h-8 px-2.5 rounded bg-[#2F3B69] hover:bg-[#232D54] text-[#FAFAFF] text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors disabled:opacity-50"
            >
              <LogIn className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{authBusy ? 'Signing in...' : 'Sign in with Google'}</span>
            </button>
          )}

          {/* Truthful Status Readouts (Desktop) */}
          <div className="hidden xl:flex items-center gap-2 text-xs text-[#5E698E] pl-2 border-l border-[#D9DDEC] whitespace-nowrap">
            <span className={`font-medium ${aiTone.textClass}`}>
              AI: {aiTone.label}
            </span>
            <span aria-hidden="true">·</span>
            <span
              className={`inline-flex items-center gap-1 font-medium ${
                firebaseUser && cloudSyncState === 'synced'
                  ? 'text-[#15803D]'
                  : cloudTone.textClass
              }`}
            >
              <Cloud className="w-3.5 h-3.5" aria-hidden="true" />
              {firebaseUser
                ? cloudSyncState === 'synced'
                  ? 'Cloud Synced'
                  : cloudSyncState === 'syncing'
                  ? 'Syncing...'
                  : 'Cloud Ready'
                : `Cloud: ${cloudTone.label}`}
            </span>
            <span aria-hidden="true">·</span>
            <span className="inline-flex items-center gap-1 text-[#1B2340] font-medium">
              {voiceResponseEnabled ? (
                <Volume2 className="w-3.5 h-3.5 text-[#2F3B69]" aria-hidden="true" />
              ) : (
                <MessageSquare className="w-3.5 h-3.5 text-[#5E698E]" aria-hidden="true" />
              )}
              {voiceResponseEnabled ? 'Text + Voice' : 'Text only'}
            </span>
          </div>

          {/* Mobile/Tablet Right Sources Drawer Toggle (AI Assistant only) */}
          {activeView === 'assistant' && (
            <button
              type="button"
              onClick={onOpenSourcesDrawer}
              aria-label="Open Sources and Context panel"
              className="xl:hidden inline-flex items-center gap-1.5 h-8 px-2.5 rounded border border-[#D9DDEC] bg-[#F8F9FC] text-xs font-medium text-[#1B2340] hover:bg-[#ECEDF7] whitespace-nowrap shrink-0"
            >
              <PanelRight className="w-3.5 h-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">Sources</span>
              {sourcesCount > 0 && (
                <span className="font-mono text-[11px] text-[#2F3B69] tabular-nums">
                  ({sourcesCount})
                </span>
              )}
            </button>
          )}
        </div>
      </div>
    </header>
  );
};
