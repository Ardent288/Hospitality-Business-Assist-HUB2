import React from 'react';
import {
  Activity,
  BookOpen,
  CalendarClock,
  CalendarDays,
  Camera,
  ChartNoAxesCombined,
  ClipboardList,
  Globe,
  House,
  Inbox,
  Mail,
  Map,
  MapPin,
  Megaphone,
  MessagesSquare,
  MessageSquareText,
  NotebookPen,
  Plus,
  ReceiptText,
  Settings,
  ThumbsUp,
  Users,
  Workflow,
  Wrench,
  X,
} from 'lucide-react';
import { ASSISTANT_AGENTS, resolveAssistantAgent } from '../config/assistantAgents';
import { useSecurityContext } from '../context/SecurityContextProvider';
import { HBA_STARTER_PROMPTS, getConnectionStatusTone } from '../theme/hbaTheme';
import type {
  ActiveWorkspaceView,
  AssistantAgentId,
  HbaCapability,
  ReasoningMode,
} from '../types/hba';
import { ModelUsageGauge } from './ModelUsageGauge';
import { StudioNavItem } from './studio';

interface NavRailProps {
  activeView: ActiveWorkspaceView;
  onSelectView: (view: ActiveWorkspaceView) => void;
  selectedAgentId: AssistantAgentId;
  onSelectAgent: (agentId: AssistantAgentId) => void;
  reasoningMode: ReasoningMode;
  onSelectReasoningMode: (mode: ReasoningMode) => void;
  webSearchEnabled: boolean;
  onToggleWebSearch: (enabled: boolean) => void;
  onSelectStarterPrompt: (prompt: string) => void;
  onNewConversation: () => void;
  collapsed?: boolean;
  mobileOpen?: boolean;
  onCloseMobile?: () => void;
}

interface NavItemConfig {
  id: ActiveWorkspaceView;
  label: string;
  icon: React.ReactNode;
  capability?: HbaCapability;
  badge?: string;
}

export const NavRail: React.FC<NavRailProps> = ({
  activeView,
  onSelectView,
  selectedAgentId,
  onSelectAgent,
  reasoningMode,
  onSelectReasoningMode,
  webSearchEnabled,
  onToggleWebSearch,
  onSelectStarterPrompt,
  onNewConversation,
  collapsed = false,
  mobileOpen = false,
  onCloseMobile,
}) => {
  const activeAgent = resolveAssistantAgent(selectedAgentId);
  const {
    activeIdentity,
    activeProperty,
    authorized,
    connectionState,
    workspaceConnected,
    hasCapability,
  } = useSecurityContext();

  const isAdmin =
    activeIdentity.role === 'admin' ||
    activeIdentity.capabilities.includes('knowledge.manage');

  const canUseNavItem = (item: NavItemConfig): boolean => {
    if (!item.capability) return true;
    if (item.capability === 'mapping.view' || item.capability === 'marketing.view') {
      return authorized && (isAdmin || hasCapability(item.capability));
    }
    return hasCapability(item.capability);
  };

  const navGroups: Array<{ label: string; items: NavItemConfig[] }> = [
    {
      label: 'OPERATIONS',
      items: [
        {
          id: 'dashboard',
          label: 'Dashboard',
          icon: <House className="w-4 h-4 shrink-0" aria-hidden="true" />,
          capability: 'dashboard.view',
        },
        {
          id: 'today',
          label: 'Today',
          icon: <CalendarDays className="w-4 h-4 shrink-0" aria-hidden="true" />,
          capability: 'today.view',
        },
        {
          id: 'history',
          label: 'History & Comparison',
          icon: <CalendarClock className="w-4 h-4 shrink-0" aria-hidden="true" />,
          capability: 'dashboard.view',
        },
        {
          id: 'enquiries',
          label: 'Enquiries',
          icon: <Inbox className="w-4 h-4 shrink-0" aria-hidden="true" />,
          capability: 'enquiries.view',
        },
        {
          id: 'guests',
          label: 'Guests',
          icon: <Users className="w-4 h-4 shrink-0" aria-hidden="true" />,
          capability: 'guests.view',
        },
        {
          id: 'tasks',
          label: 'Tasks',
          icon: <ClipboardList className="w-4 h-4 shrink-0" aria-hidden="true" />,
          capability: 'tasks.view',
        },
      ],
    },
    {
      label: 'PARK & FIELD',
      items: [
        {
          id: 'park-map',
          label: 'Park Planning Map',
          icon: <MapPin className="w-4 h-4 shrink-0" aria-hidden="true" />,
          capability: 'today.view',
        },
        {
          id: 'notes',
          label: 'Notes & Voice Pad',
          icon: <NotebookPen className="w-4 h-4 shrink-0" aria-hidden="true" />,
          capability: 'today.view',
        },
        {
          id: 'capture',
          label: 'HBA Capture',
          icon: <Camera className="w-4 h-4 shrink-0" aria-hidden="true" />,
          capability: 'capture.view',
          badge: 'Dev',
        },
        {
          id: 'mapping',
          label: 'Drone & Mapping',
          icon: <Map className="w-4 h-4 shrink-0" aria-hidden="true" />,
          capability: 'mapping.view',
          badge: 'Future',
        },
      ],
    },
    {
      label: 'COMMUNICATIONS',
      items: [
        {
          id: 'communications',
          label: 'Office Communication',
          icon: <MessagesSquare className="w-4 h-4 shrink-0" aria-hidden="true" />,
          capability: 'today.view',
        },
        {
          id: 'maintenance',
          label: 'Maintenance Comms',
          icon: <Wrench className="w-4 h-4 shrink-0" aria-hidden="true" />,
          capability: 'tasks.view',
        },
        {
          id: 'bscp-navigator',
          label: 'BSCP Navigator',
          icon: <Globe className="w-4 h-4 shrink-0" aria-hidden="true" />,
          capability: 'today.view',
        },
        {
          id: 'surveys',
          label: 'Survey Results',
          icon: <ThumbsUp className="w-4 h-4 shrink-0" aria-hidden="true" />,
          capability: 'reports.view',
        },
      ],
    },
    {
      label: 'INTELLIGENCE & BUSINESS',
      items: [
        {
          id: 'assistant',
          label: 'AI Assistant',
          icon: <MessageSquareText className="w-4 h-4 shrink-0" aria-hidden="true" />,
          capability: 'assistant.view',
          badge: 'Live',
        },
        {
          id: 'workspace',
          label: 'Gmail & Drive',
          icon: <Mail className="w-4 h-4 shrink-0" aria-hidden="true" />,
          badge: workspaceConnected ? 'Live' : 'Connect',
        },
        {
          id: 'knowledge',
          label: 'Knowledge Library',
          icon: <BookOpen className="w-4 h-4 shrink-0" aria-hidden="true" />,
          capability: 'knowledge.view',
        },
        {
          id: 'reports',
          label: 'Reports & NewBook',
          icon: <ChartNoAxesCombined className="w-4 h-4 shrink-0" aria-hidden="true" />,
          capability: 'reports.view',
        },
        {
          id: 'budget-recommendations',
          label: 'Budget Recommendations',
          icon: <ReceiptText className="w-4 h-4 shrink-0" aria-hidden="true" />,
          capability: 'reports.view',
        },
        {
          id: 'automations',
          label: 'Automations',
          icon: <Workflow className="w-4 h-4 shrink-0" aria-hidden="true" />,
          capability: 'automations.view',
        },
        {
          id: 'marketing',
          label: 'Marketing',
          icon: <Megaphone className="w-4 h-4 shrink-0" aria-hidden="true" />,
          capability: 'marketing.view',
        },
      ],
    },
    {
      label: 'ADMINISTRATION',
      items: [
        {
          id: 'status',
          label: 'Settings & Status',
          icon: <Settings className="w-4 h-4 shrink-0" aria-hidden="true" />,
        },
      ],
    },
  ];

  const aiTone = getConnectionStatusTone(connectionState.aiService);
  const voiceTone = getConnectionStatusTone(connectionState.voiceService);
  const webTone = getConnectionStatusTone(connectionState.webSearch);
  const opDataTone = getConnectionStatusTone(connectionState.operationalData);

  const renderRailContent = (isMobileDrawer: boolean) => {
    const effectiveCollapsed = !isMobileDrawer && collapsed;
    return (
      <div
        className={`flex flex-col h-full bg-studio-shell border-r border-studio-border shrink-0 overflow-y-auto transition-[width] duration-150 ${
          isMobileDrawer ? 'w-[280px]' : effectiveCollapsed ? 'w-[68px]' : 'w-[256px]'
        }`}
      >
        {isMobileDrawer && (
          <div className="flex items-center justify-between px-4 py-3 border-b border-studio-border lg:hidden">
            <span className="text-sm font-bold text-studio-ink">HBA Hub Navigation</span>
            <button
              type="button"
              onClick={onCloseMobile}
              aria-label="Close navigation menu"
              className="min-w-[40px] min-h-[40px] inline-flex items-center justify-center rounded-md border border-studio-border text-studio-ink-secondary hover:bg-studio-muted"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
        )}

        {/* Quick Action: New AI Conversation */}
        <div className="p-2.5 border-b border-studio-border">
          <button
            type="button"
            onClick={() => {
              onNewConversation();
              onSelectView('assistant');
              onCloseMobile?.();
            }}
            title="New AI conversation"
            className={`w-full min-h-[38px] ${
              effectiveCollapsed ? 'px-0 justify-center' : 'px-3 justify-center'
            } rounded-md bg-studio-accent hover:bg-studio-accent-hover text-white text-xs font-semibold inline-flex items-center gap-2 transition-colors whitespace-nowrap shrink-0`}
          >
            <Plus className="w-4 h-4 shrink-0" aria-hidden="true" />
            {!effectiveCollapsed && <span>New AI conversation</span>}
          </button>
        </div>

        {/* Grouped Navigation */}
        <nav
          aria-label="HBA Hub workspace sections"
          className="p-2.5 border-b border-studio-border space-y-3"
        >
          {navGroups.map((group) => (
            <div key={group.label} className="space-y-0.5">
              {!effectiveCollapsed ? (
                <div className="px-2.5 pt-1 pb-1 text-[10px] font-semibold tracking-wider text-studio-ink-muted uppercase">
                  {group.label}
                </div>
              ) : (
                <div
                  className="mx-2 my-1.5 border-t border-studio-border first:hidden"
                  aria-hidden="true"
                />
              )}
              {group.items.map((item) => {
                const isActive = activeView === item.id;
                const allowed = canUseNavItem(item);
                return (
                  <StudioNavItem
                    key={item.id}
                    label={item.label}
                    icon={item.icon}
                    active={isActive}
                    collapsed={effectiveCollapsed}
                    restricted={!allowed}
                    statusLabel={item.badge}
                    statusTone={item.badge === 'Live' ? 'live' : 'neutral'}
                    onClick={() => {
                      onSelectView(item.id);
                      onCloseMobile?.();
                    }}
                  />
                );
              })}
            </div>
          ))}
        </nav>

        {/* AI Assistant Controls (visible when in AI Assistant & expanded) */}
        {activeView === 'assistant' && !effectiveCollapsed && (
          <>
            <div className="p-3 border-b border-studio-border space-y-3">
              <div>
                <div className="px-1 pb-1.5 flex items-center justify-between gap-1 text-[11px] font-semibold text-studio-ink-muted">
                  <span>AI Agent</span>
                  <span className="text-[10px] font-normal">Cheapest → Priciest</span>
                </div>
                <div className="space-y-1">
                  {ASSISTANT_AGENTS.map((agent) => {
                    const isSelected = agent.id === activeAgent.id;
                    return (
                      <button
                        key={agent.id}
                        type="button"
                        onClick={() => onSelectAgent(agent.id)}
                        aria-pressed={isSelected}
                        title={`${agent.name} (${agent.costLabel} · ${agent.modelId}) — ${agent.description}`}
                        className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-md text-xs transition-colors ${
                          isSelected
                            ? 'bg-studio-accent-tint text-studio-accent-ink font-semibold'
                            : 'text-studio-ink-secondary hover:bg-studio-muted hover:text-studio-ink'
                        }`}
                      >
                        <span className="truncate">
                          {agent.rank}. {agent.shortName}
                        </span>
                        <span
                          className={`font-mono text-[10px] font-bold shrink-0 tabular-nums ${
                            agent.rank <= 2
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : agent.rank <= 4
                              ? 'text-studio-accent-ink'
                              : 'text-amber-600 dark:text-amber-400'
                          }`}
                        >
                          {agent.costTier}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <div className="px-1 pb-1.5 text-[11px] font-semibold text-studio-ink-muted">
                  Response speed &amp; depth
                </div>
                {activeAgent.executionMode === 'agent' ? (
                  <div className="px-2.5 py-1.5 rounded-md bg-studio-surface border border-studio-border text-[11px] text-studio-ink-secondary leading-snug">
                    Autonomous multi-step depth ({activeAgent.speedLabel}).
                  </div>
                ) : (
                  <div className="grid grid-cols-2 gap-1 p-1 bg-studio-muted rounded-md">
                    <button
                      type="button"
                      onClick={() => onSelectReasoningMode('fast')}
                      aria-pressed={reasoningMode === 'fast'}
                      className={`px-2 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                        reasoningMode === 'fast'
                          ? 'bg-studio-surface text-studio-accent-ink font-semibold shadow-2xs'
                          : 'text-studio-ink-secondary hover:text-studio-ink'
                      }`}
                    >
                      Fast
                    </button>
                    <button
                      type="button"
                      onClick={() => onSelectReasoningMode('deep')}
                      aria-pressed={reasoningMode === 'deep'}
                      className={`px-2 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                        reasoningMode === 'deep'
                          ? 'bg-studio-surface text-studio-accent-ink font-semibold shadow-2xs'
                          : 'text-studio-ink-secondary hover:text-studio-ink'
                      }`}
                    >
                      Deep
                    </button>
                  </div>
                )}
              </div>

              <div>
                <div className="px-1 pb-1.5 text-[11px] font-semibold text-studio-ink-muted">
                  Information sources
                </div>
                <div className="grid grid-cols-2 gap-1 p-1 bg-studio-muted rounded-md">
                  <button
                    type="button"
                    onClick={() => onToggleWebSearch(true)}
                    aria-pressed={webSearchEnabled}
                    className={`px-2 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                      webSearchEnabled
                        ? 'bg-studio-surface text-studio-accent-ink font-semibold shadow-2xs'
                        : 'text-studio-ink-secondary hover:text-studio-ink'
                    }`}
                  >
                    HBA + Web
                  </button>
                  <button
                    type="button"
                    onClick={() => onToggleWebSearch(false)}
                    aria-pressed={!webSearchEnabled}
                    className={`px-2 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                      !webSearchEnabled
                        ? 'bg-studio-surface text-studio-accent-ink font-semibold shadow-2xs'
                        : 'text-studio-ink-secondary hover:text-studio-ink'
                    }`}
                  >
                    HBA only
                  </button>
                </div>
                <p className="mt-1.5 px-1 text-[11px] text-studio-ink-muted leading-snug">
                  {webSearchEnabled
                    ? 'Authorised HBA data + live Google Search grounding.'
                    : 'Restricted strictly to internal HBA data & Knowledge.'}
                </p>
              </div>
            </div>

            <div className="p-3 border-b border-studio-border">
              <div className="px-1 pb-1.5 text-[11px] font-semibold text-studio-ink-muted">
                Operational queries
              </div>
              <div className="space-y-1">
                {HBA_STARTER_PROMPTS.map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    onClick={() => {
                      onSelectStarterPrompt(prompt);
                      onSelectView('assistant');
                      onCloseMobile?.();
                    }}
                    className="w-full text-left px-2.5 py-1.5 rounded-md text-xs text-studio-ink-secondary hover:bg-studio-muted hover:text-studio-ink transition-colors leading-snug"
                  >
                    {prompt}
                  </button>
                ))}
              </div>
            </div>
          </>
        )}

        {/* Live Model & API Quota Usage Gauge + Context Summary (expanded rail only) */}
        {!effectiveCollapsed && (
          <>
            <div className="mt-auto">
              <ModelUsageGauge variant="sidebar" selectedAgentId={selectedAgentId} />
            </div>

            <div className="p-3 bg-studio-surface/70 text-[11px] text-studio-ink-secondary space-y-1.5 border-t border-studio-border">
              <div className="flex items-center gap-1.5 font-semibold text-studio-ink">
                <Activity className="w-3.5 h-3.5 text-studio-accent-ink" aria-hidden="true" />
                <span>Context &amp; Connections</span>
              </div>
              <div className="space-y-0.5 tabular-nums">
                <div className="flex justify-between gap-2">
                  <span className="text-studio-ink-muted">Identity</span>
                  <span className="font-medium text-studio-ink truncate">
                    {activeIdentity.name}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-studio-ink-muted">Property</span>
                  <span className="font-medium text-studio-ink truncate">
                    {authorized && activeProperty ? activeProperty.shortCode : 'Denied / None'}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-studio-ink-muted">AI Service</span>
                  <span className={`font-medium ${aiTone.textClass}`}>{aiTone.label}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-studio-ink-muted">Web Grounding</span>
                  <span
                    className={`font-medium ${
                      webSearchEnabled ? webTone.textClass : 'text-studio-ink-muted'
                    }`}
                  >
                    {webSearchEnabled ? webTone.label : 'Paused'}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-studio-ink-muted">Voice Live</span>
                  <span className={`font-medium ${voiceTone.textClass}`}>{voiceTone.label}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-studio-ink-muted">Gmail &amp; Drive</span>
                  <span
                    className={`font-medium ${
                      workspaceConnected
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : 'text-studio-ink-muted'
                    }`}
                  >
                    {workspaceConnected ? 'Connected' : 'Sign in'}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-studio-ink-muted">Operational Data</span>
                  <span className={`font-medium ${opDataTone.textClass}`}>
                    {opDataTone.label}
                  </span>
                </div>
              </div>
            </div>
          </>
        )}
      </div>
    );
  };

  return (
    <>
      <aside className="hidden lg:flex h-full shrink-0" aria-label="Primary navigation">
        {renderRailContent(false)}
      </aside>

      {mobileOpen && (
        <div className="fixed inset-0 z-40 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-950/60"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <div className="relative z-50 h-full">{renderRailContent(true)}</div>
        </div>
      )}
    </>
  );
};
