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
        {
          id: 'communications',
          label: 'Office Communication',
          icon: <MessagesSquare className="w-4 h-4 shrink-0" aria-hidden="true" />,
          capability: 'today.view',
        },
        {
          id: 'maintenance',
          label: 'Maintenance Communication',
          icon: <Wrench className="w-4 h-4 shrink-0" aria-hidden="true" />,
          capability: 'tasks.view',
        },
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
          id: 'bscp-navigator',
          label: 'BSCP Navigator (Full App)',
          icon: <Globe className="w-4 h-4 shrink-0" aria-hidden="true" />,
          capability: 'today.view',
        },
        {
          id: 'surveys',
          label: 'Survey Results List',
          icon: <ThumbsUp className="w-4 h-4 shrink-0" aria-hidden="true" />,
          capability: 'reports.view',
        },
        {
          id: 'budget-recommendations',
          label: 'Budget Recommendations',
          icon: <ReceiptText className="w-4 h-4 shrink-0" aria-hidden="true" />,
          capability: 'reports.view',
        },
      ],
    },
    {
      label: 'BUSINESS & AI',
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
      label: 'HBA SERVICES',
      items: [
        {
          id: 'mapping',
          label: 'Drone & Mapping',
          icon: <Map className="w-4 h-4 shrink-0" aria-hidden="true" />,
          capability: 'mapping.view',
          badge: 'Future',
        },
        {
          id: 'capture',
          label: 'HBA Capture',
          icon: <Camera className="w-4 h-4 shrink-0" aria-hidden="true" />,
          capability: 'capture.view',
          badge: 'Development',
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

  const railContent = (
    <div className="flex flex-col h-full bg-white border-r border-[#D9DDEC] w-[260px] shrink-0 overflow-y-auto">
      {mobileOpen && (
        <div className="flex items-center justify-between px-4 py-3 border-b border-[#D9DDEC] lg:hidden">
          <span className="text-sm font-bold text-[#1B2340]">HBA Admin Hub</span>
          <button
            type="button"
            onClick={onCloseMobile}
            aria-label="Close navigation menu"
            className="w-8 h-8 inline-flex items-center justify-center rounded border border-[#D9DDEC] text-[#434E72]"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
      )}

      {/* Quick Action: New AI Conversation */}
      <div className="p-3 border-b border-[#D9DDEC]">
        <button
          type="button"
          onClick={() => {
            onNewConversation();
            onSelectView('assistant');
            onCloseMobile?.();
          }}
          className="w-full h-9 px-3 rounded bg-[#2F3B69] hover:bg-[#232D54] text-[#FAFAFF] text-xs font-semibold inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap shrink-0"
        >
          <Plus className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>New AI conversation</span>
        </button>
      </div>

      {/* Unified HBA Admin Hub Grouped Navigation */}
      <nav aria-label="HBA Admin Hub workspace sections" className="p-3 border-b border-[#D9DDEC] space-y-3">
        {navGroups.map((group) => (
          <div key={group.label} className="space-y-0.5">
            <div className="px-2 pb-1 text-[10px] font-bold tracking-wider text-[#5E698E] uppercase">
              {group.label}
            </div>
            {group.items.map((item) => {
              const isActive = activeView === item.id;
              const allowed = canUseNavItem(item);
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    onSelectView(item.id);
                    onCloseMobile?.();
                  }}
                  aria-current={isActive ? 'page' : undefined}
                  className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded text-xs font-medium transition-colors ${
                    isActive
                      ? 'bg-[#ECEDF7] text-[#2F3B69] font-semibold'
                      : 'text-[#434E72] hover:bg-[#F4F5FA] hover:text-[#1B2340]'
                  }`}
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    {item.icon}
                    <span className="truncate">{item.label}</span>
                  </span>
                  {!allowed ? (
                    <span className="text-[10px] text-[#5E698E] shrink-0">Restricted</span>
                  ) : item.badge ? (
                    <span
                      className={`text-[10px] font-semibold shrink-0 ${
                        item.badge === 'Live' ? 'text-[#15803D]' : 'text-[#5E698E]'
                      }`}
                    >
                      {item.badge}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>
        ))}
      </nav>

      {/* AI Assistant Controls (always visible when in AI Assistant, compact otherwise) */}
      {activeView === 'assistant' && (
        <>
          <div className="p-3 border-b border-[#D9DDEC] space-y-3">
            <div>
              <div className="px-1 pb-1.5 flex items-center justify-between gap-1 text-[11px] font-semibold text-[#5E698E]">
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
                      className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded text-xs transition-colors ${
                        isSelected
                          ? 'bg-[#ECEDF7] text-[#2F3B69] font-semibold'
                          : 'text-[#434E72] hover:bg-[#F4F5FA] hover:text-[#1B2340]'
                      }`}
                    >
                      <span className="truncate">
                        {agent.rank}. {agent.shortName}
                      </span>
                      <span
                        className={`font-mono text-[10px] font-bold shrink-0 tabular-nums ${
                          agent.rank <= 2
                            ? 'text-[#15803D]'
                            : agent.rank <= 4
                            ? 'text-[#2F3B69]'
                            : 'text-[#B45309]'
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
              <div className="px-1 pb-1.5 text-[11px] font-semibold text-[#5E698E]">
                Response speed &amp; depth
              </div>
              {activeAgent.executionMode === 'agent' ? (
                <div className="px-2.5 py-1.5 rounded bg-[#F8F9FC] border border-[#E5E8F3] text-[11px] text-[#434E72] leading-snug">
                  Autonomous multi-step depth ({activeAgent.speedLabel}).
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-1 p-1 bg-[#EEF0F7] rounded">
                  <button
                    type="button"
                    onClick={() => onSelectReasoningMode('fast')}
                    aria-pressed={reasoningMode === 'fast'}
                    className={`px-2 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                      reasoningMode === 'fast'
                        ? 'bg-white text-[#2F3B69] shadow-xs font-semibold'
                        : 'text-[#434E72] hover:text-[#1B2340]'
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
                        ? 'bg-white text-[#2F3B69] shadow-xs font-semibold'
                        : 'text-[#434E72] hover:text-[#1B2340]'
                    }`}
                  >
                    Deep
                  </button>
                </div>
              )}
            </div>

            <div>
              <div className="px-1 pb-1.5 text-[11px] font-semibold text-[#5E698E]">
                Information sources
              </div>
              <div className="grid grid-cols-2 gap-1 p-1 bg-[#EEF0F7] rounded">
                <button
                  type="button"
                  onClick={() => onToggleWebSearch(true)}
                  aria-pressed={webSearchEnabled}
                  className={`px-2 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                    webSearchEnabled
                      ? 'bg-white text-[#2F3B69] shadow-xs font-semibold'
                      : 'text-[#434E72] hover:text-[#1B2340]'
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
                      ? 'bg-white text-[#2F3B69] shadow-xs font-semibold'
                      : 'text-[#434E72] hover:text-[#1B2340]'
                  }`}
                >
                  HBA only
                </button>
              </div>
              <p className="mt-1.5 px-1 text-[11px] text-[#5E698E] leading-snug">
                {webSearchEnabled
                  ? 'Authorised HBA data + live Google Search grounding.'
                  : 'Restricted strictly to internal HBA data & Knowledge.'}
              </p>
            </div>
          </div>

          <div className="p-3 border-b border-[#D9DDEC]">
            <div className="px-1 pb-1.5 text-[11px] font-semibold text-[#5E698E]">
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
                  className="w-full text-left px-2.5 py-1.5 rounded text-xs text-[#434E72] hover:bg-[#ECEDF7] hover:text-[#2F3B69] transition-colors leading-snug"
                >
                  {prompt}
                </button>
              ))}
            </div>
          </div>
        </>
      )}

      {/* Live Model & API Quota Usage Gauge + Reset Countdowns */}
      <div className="mt-auto">
        <ModelUsageGauge variant="sidebar" selectedAgentId={selectedAgentId} />
      </div>

      {/* Compact Truthful Status Summary */}
      <div className="p-3 bg-[#F8F9FC] text-[11px] text-[#434E72] space-y-1.5 border-t border-[#D9DDEC]">
        <div className="flex items-center gap-1.5 font-semibold text-[#1B2340]">
          <Activity className="w-3.5 h-3.5 text-[#2F3B69]" aria-hidden="true" />
          <span>Context &amp; Connections</span>
        </div>
        <div className="space-y-0.5 tabular-nums">
          <div className="flex justify-between gap-2">
            <span>Identity</span>
            <span className="font-medium text-[#1B2340] truncate">
              {activeIdentity.name}
            </span>
          </div>
          <div className="flex justify-between gap-2">
            <span>Property</span>
            <span className="font-medium text-[#1B2340] truncate">
              {authorized && activeProperty ? activeProperty.shortCode : 'Denied / None'}
            </span>
          </div>
          <div className="flex justify-between gap-2">
            <span>AI Service</span>
            <span className={`font-medium ${aiTone.textClass}`}>{aiTone.label}</span>
          </div>
          <div className="flex justify-between gap-2">
            <span>Web Grounding</span>
            <span
              className={`font-medium ${
                webSearchEnabled ? webTone.textClass : 'text-[#5E698E]'
              }`}
            >
              {webSearchEnabled ? webTone.label : 'Paused'}
            </span>
          </div>
          <div className="flex justify-between gap-2">
            <span>Voice Live</span>
            <span className={`font-medium ${voiceTone.textClass}`}>{voiceTone.label}</span>
          </div>
          <div className="flex justify-between gap-2">
            <span>Gmail &amp; Drive</span>
            <span
              className={`font-medium ${
                workspaceConnected ? 'text-[#15803D]' : 'text-[#5E698E]'
              }`}
            >
              {workspaceConnected ? 'Connected' : 'Sign in'}
            </span>
          </div>
          <div className="flex justify-between gap-2">
            <span>Operational Data</span>
            <span className={`font-medium ${opDataTone.textClass}`}>
              {opDataTone.label}
            </span>
          </div>
        </div>
      </div>
    </div>
  );

  return (
    <>
      <aside className="hidden lg:flex h-full shrink-0" aria-label="Primary navigation">
        {railContent}
      </aside>

      {mobileOpen && (
        <div className="fixed inset-0 z-40 lg:hidden flex">
          <div
            className="fixed inset-0 bg-[#1B2340]/35"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <div className="relative z-50 h-full">{railContent}</div>
        </div>
      )}
    </>
  );
};
