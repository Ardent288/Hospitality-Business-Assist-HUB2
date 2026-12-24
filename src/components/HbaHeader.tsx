import React, { useEffect, useRef, useState } from 'react';
import {
  Activity,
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
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRight,
  ShieldAlert,
  Square,
  Sun,
  UserCheck,
  Volume2,
} from 'lucide-react';
import { useRecording, formatElapsed } from '../context/RecordingContextProvider';
import { useSecurityContext } from '../context/SecurityContextProvider';
import { useStudioTheme } from '../context/ThemeContextProvider';
import { getConnectionStatusTone } from '../theme/hbaTheme';
import { STUDIO_VIEW_METADATA } from '../theme/studioTokens';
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
  navCollapsed: boolean;
  onToggleNavCollapsed: () => void;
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
  navCollapsed,
  onToggleNavCollapsed,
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

  const { theme, toggleTheme } = useStudioTheme();
  const { isRecording, isRecordingPaused, recordingSeconds, stopRecording } = useRecording();
  const [statusMenuOpen, setStatusMenuOpen] = useState(false);
  const statusMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!statusMenuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (statusMenuRef.current && !statusMenuRef.current.contains(e.target as Node)) {
        setStatusMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setStatusMenuOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [statusMenuOpen]);

  const aiTone = getConnectionStatusTone(connectionState.aiService);
  const cloudTone = getConnectionStatusTone(connectionState.firestoreDb ?? 'Not configured');
  const viewMeta = STUDIO_VIEW_METADATA[activeView];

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
    <header className="bg-studio-shell border-b border-studio-border px-3 sm:px-4 min-h-14 py-2 shrink-0 z-30">
      <div className="flex items-center justify-between gap-2 sm:gap-3 min-w-0">
        {/* Left: Mobile drawer toggle, Desktop nav collapse, Brand, History & Module Breadcrumb */}
        <div className="flex items-center gap-2 sm:gap-2.5 min-w-0">
          <button
            type="button"
            onClick={onOpenNavDrawer}
            aria-label="Open HBA navigation menu"
            className="lg:hidden inline-flex items-center justify-center min-w-[44px] min-h-[44px] -ml-1 rounded-md border border-studio-border bg-studio-surface text-studio-ink hover:bg-studio-muted transition-colors shrink-0"
          >
            <Menu className="w-4 h-4" aria-hidden="true" />
          </button>

          <button
            type="button"
            onClick={onToggleNavCollapsed}
            aria-label={navCollapsed ? 'Expand navigation sidebar' : 'Collapse navigation sidebar'}
            title={navCollapsed ? 'Expand navigation' : 'Collapse navigation'}
            className="hidden lg:inline-flex items-center justify-center w-8 h-8 rounded-md border border-studio-border bg-studio-surface text-studio-ink-secondary hover:text-studio-ink hover:bg-studio-muted transition-colors shrink-0"
          >
            {navCollapsed ? (
              <PanelLeftOpen className="w-4 h-4" aria-hidden="true" />
            ) : (
              <PanelLeftClose className="w-4 h-4" aria-hidden="true" />
            )}
          </button>

          <HbaBrandMark compact />

          <div className="hidden sm:flex items-center gap-1 pl-2 border-l border-studio-border">
            <button
              type="button"
              disabled={!canGoBack}
              onClick={onGoBack}
              aria-label="Go back to previous view"
              title="Back"
              className="w-7 h-7 inline-flex items-center justify-center rounded-md border border-studio-border bg-studio-surface text-studio-ink-secondary hover:text-studio-ink hover:bg-studio-muted disabled:opacity-35 disabled:cursor-not-allowed transition-colors"
            >
              <ChevronLeft className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
            <button
              type="button"
              disabled={!canGoForward}
              onClick={onGoForward}
              aria-label="Go forward to next view"
              title="Forward"
              className="w-7 h-7 inline-flex items-center justify-center rounded-md border border-studio-border bg-studio-surface text-studio-ink-secondary hover:text-studio-ink hover:bg-studio-muted disabled:opacity-35 disabled:cursor-not-allowed transition-colors"
            >
              <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>

          {viewMeta && (
            <div className="hidden xl:flex items-center gap-1.5 pl-2 border-l border-studio-border min-w-0">
              <span className="text-[11px] font-medium text-studio-ink-muted whitespace-nowrap">
                {viewMeta.group}
              </span>
              <span className="text-studio-ink-muted/60" aria-hidden="true">
                /
              </span>
              <span className="text-xs font-semibold text-studio-ink truncate">
                {viewMeta.title}
              </span>
            </div>
          )}
        </div>

        {/* Persistent Recording Indicator & Control */}
        {isRecording && (
          <div className="flex items-center gap-2 bg-red-50 dark:bg-red-950/60 border border-red-200 dark:border-red-800 rounded-md px-2.5 py-1 text-xs text-red-700 dark:text-red-300 shrink-0">
            <span className="w-2 h-2 rounded-full bg-red-600 dark:bg-red-400 shrink-0" />
            <span className="font-bold whitespace-nowrap font-mono tabular-nums">
              {isRecordingPaused ? 'PAUSED' : 'REC'} {formatElapsed(recordingSeconds)}
            </span>
            <span className="hidden md:inline font-medium text-[11px]">Meeting Active</span>
            <button
              type="button"
              onClick={stopRecording}
              className="h-6 px-2 rounded bg-red-600 hover:bg-red-700 text-white text-[11px] font-semibold inline-flex items-center gap-1 ml-1 whitespace-nowrap transition-colors"
              title="Stop meeting recording"
            >
              <Square className="w-2.5 h-2.5 fill-current" aria-hidden="true" />
              <span>Stop</span>
            </button>
          </div>
        )}

        {/* Right Controls: Property, Usage Gauge, Theme Toggle, Status/Links Popover, User Account */}
        <div className="flex items-center gap-1.5 sm:gap-2 min-w-0 justify-end">
          {/* Property Context Selector */}
          {visibleProperties.length > 0 && (
            <div className="flex items-center gap-1.5 min-w-0">
              <Building2
                className="w-3.5 h-3.5 text-studio-ink-muted hidden md:block shrink-0"
                aria-hidden="true"
              />
              <label htmlFor="hba-property-select" className="sr-only">
                Active HBA Property
              </label>
              <select
                id="hba-property-select"
                value={activePropertyId}
                onChange={(e) => selectProperty(e.target.value)}
                className="h-8 max-w-[130px] sm:max-w-[190px] text-xs font-medium text-studio-ink bg-studio-surface border border-studio-border rounded-md px-2 truncate focus:outline-none focus:ring-2 focus:ring-studio-accent/30"
              >
                {visibleProperties.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="hidden sm:block">
            <ModelUsageGauge variant="header" selectedAgentId={selectedAgentId} />
          </div>

          {/* Light / Dark Studio Theme Toggle */}
          <button
            type="button"
            onClick={toggleTheme}
            aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
            title={theme === 'dark' ? 'Switch to Light theme' : 'Switch to Dark Navy theme'}
            className="h-8 w-8 inline-flex items-center justify-center rounded-md border border-studio-border bg-studio-surface hover:bg-studio-muted text-studio-ink-secondary hover:text-studio-ink transition-colors shrink-0"
          >
            {theme === 'dark' ? (
              <Sun className="w-3.5 h-3.5 text-amber-400" aria-hidden="true" />
            ) : (
              <Moon className="w-3.5 h-3.5 text-studio-accent-ink" aria-hidden="true" />
            )}
          </button>

          {/* Status & External Links Popover */}
          <div ref={statusMenuRef} className="relative shrink-0">
            <button
              type="button"
              onClick={() => setStatusMenuOpen((prev) => !prev)}
              aria-expanded={statusMenuOpen}
              aria-haspopup="dialog"
              aria-label="System status and external workspace links"
              title="System status, sync & quick external links"
              className="h-8 px-2 rounded-md border border-studio-border bg-studio-surface hover:bg-studio-muted text-studio-ink-secondary hover:text-studio-ink text-xs font-medium inline-flex items-center gap-1.5 transition-colors shrink-0"
            >
              <Activity className="w-3.5 h-3.5 text-studio-accent-ink" aria-hidden="true" />
              <span className="hidden 2xl:inline">Status</span>
            </button>

            {statusMenuOpen && (
              <div
                role="dialog"
                aria-label="System status and quick links"
                className="absolute right-0 mt-1.5 w-72 max-w-[calc(100vw-1.5rem)] z-50 rounded-lg border border-studio-border-strong bg-studio-surface text-studio-ink shadow-xl p-3.5 space-y-3"
              >
                <div className="text-[11px] font-semibold uppercase tracking-wider text-studio-ink-muted">
                  Live Service Status
                </div>
                <div className="space-y-1.5 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-studio-ink-secondary">AI Service</span>
                    <span className={`font-semibold ${aiTone.textClass}`}>{aiTone.label}</span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-studio-ink-secondary">Cloud Sync</span>
                    <span
                      className={`inline-flex items-center gap-1 font-semibold ${
                        firebaseUser && cloudSyncState === 'synced'
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : cloudTone.textClass
                      }`}
                    >
                      <Cloud className="w-3.5 h-3.5" aria-hidden="true" />
                      {firebaseUser
                        ? cloudSyncState === 'synced'
                          ? 'Synced'
                          : cloudSyncState === 'syncing'
                          ? 'Syncing...'
                          : 'Ready'
                        : cloudTone.label}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-studio-ink-secondary">Voice Output</span>
                    <span className="inline-flex items-center gap-1 font-medium text-studio-ink">
                      {voiceResponseEnabled ? (
                        <Volume2 className="w-3.5 h-3.5 text-studio-accent-ink" aria-hidden="true" />
                      ) : (
                        <MessageSquare className="w-3.5 h-3.5 text-studio-ink-muted" aria-hidden="true" />
                      )}
                      {voiceResponseEnabled ? 'Text + Voice' : 'Text only'}
                    </span>
                  </div>
                </div>

                <div className="pt-2.5 border-t border-studio-border space-y-1.5">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-studio-ink-muted">
                    External Applications
                  </div>
                  <div className="grid grid-cols-1 gap-1.5">
                    <a
                      href="https://appau.newbook.cloud/front_desk"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="h-8 px-2.5 rounded-md border border-studio-border bg-studio-muted/50 hover:bg-studio-muted text-xs font-semibold text-studio-ink inline-flex items-center justify-between transition-colors"
                    >
                      <span>NewBook Front Desk</span>
                      <ExternalLink className="w-3.5 h-3.5 text-studio-accent-ink" aria-hidden="true" />
                    </a>
                    <a
                      href="https://bscp-navigator.ai.studio/"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="h-8 px-2.5 rounded-md border border-studio-border bg-studio-muted/50 hover:bg-studio-muted text-xs font-semibold text-studio-ink inline-flex items-center justify-between transition-colors"
                    >
                      <span>BSCP Navigator</span>
                      <Globe className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                    </a>
                  </div>
                </div>

                <div className="pt-2 border-t border-studio-border">
                  <DesktopInstallButton />
                </div>
              </div>
            )}
          </div>

          {/* Live Signed-In Account Badge */}
          {firebaseUser && (
            <div
              className="hidden md:inline-flex items-center gap-1.5 h-8 px-2.5 rounded-md border border-studio-border bg-studio-surface text-xs text-studio-ink max-w-[200px]"
              title={`${activeIdentity.name} (${firebaseUser.email ?? ''})`}
            >
              {authorized ? (
                <UserCheck className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" aria-hidden="true" />
              ) : (
                <ShieldAlert className="w-3.5 h-3.5 text-red-600 dark:text-red-400 shrink-0" aria-hidden="true" />
              )}
              <span className="font-medium truncate">{activeIdentity.name}</span>
              {authorized && roleBadge && (
                <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-studio-accent-tint text-studio-accent-ink shrink-0">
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
              className="h-8 px-2.5 rounded-md border border-studio-border bg-studio-surface hover:bg-studio-muted text-studio-ink-secondary hover:text-studio-ink text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors disabled:opacity-50"
            >
              <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
              <span className="hidden lg:inline">Sign out</span>
            </button>
          ) : (
            <button
              type="button"
              disabled={authBusy}
              onClick={() => void signInWithGoogle()}
              title="Sign in with Google for live access & Cloud Sync"
              className="h-8 px-2.5 rounded-md bg-studio-accent hover:bg-studio-accent-hover text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors disabled:opacity-50"
            >
              <LogIn className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{authBusy ? 'Signing in...' : 'Sign in'}</span>
            </button>
          )}

          {/* Mobile/Tablet Right Sources Drawer Toggle (AI Assistant only) */}
          {activeView === 'assistant' && (
            <button
              type="button"
              onClick={onOpenSourcesDrawer}
              aria-label="Open Sources and Context panel"
              className="xl:hidden inline-flex items-center gap-1.5 h-8 px-2.5 rounded-md border border-studio-border bg-studio-surface text-xs font-medium text-studio-ink hover:bg-studio-muted whitespace-nowrap shrink-0"
            >
              <PanelRight className="w-3.5 h-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">Sources</span>
              {sourcesCount > 0 && (
                <span className="font-mono text-[11px] text-studio-accent-ink tabular-nums">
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
