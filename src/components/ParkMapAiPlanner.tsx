import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ClipboardList,
  Crosshair,
  FileText,
  Loader2,
  MapPin,
  Pentagon,
  Printer,
  Route,
  Send,
  Sparkles,
  Trash2,
  Wrench,
  X,
} from 'lucide-react';
import {
  parkMapAiService,
  type AiMapProposedAction,
} from '../services/parkMapAiService';
import type {
  ParkWorksFeature,
  ParkWorksNote,
} from '../services/parkPlanningService';
import type { UnifiedParkFeature } from './ParkFeatureListPanel';
import type { SiteOperationalStatus } from '../utils/parkOccupancyMatcher';
import { buildPlumbingAiSummary } from '../data/bridportPlumbingMains';

interface ChatTurn {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  planTitle?: string;
  planSummary?: string;
  proposedActions?: AiMapProposedAction[];
  error?: boolean;
}

export interface ParkMapAiPlannerProps {
  open: boolean;
  onClose: () => void;
  userId: string;
  propertyId: string;
  propertyName: string;
  todayIso: string;
  selectedFeature: UnifiedParkFeature | null;
  allParkFeatures: UnifiedParkFeature[];
  customFeatures: ParkWorksFeature[];
  notes: ParkWorksNote[];
  occupancyByFeatureId: Map<string, SiteOperationalStatus>;
  plumbingSummary?: string;
  onApplyAction: (action: AiMapProposedAction) => Promise<void>;
  onPreviewLocation: (lat: number, lng: number, featureId?: string) => void;
  onSendPlanToPdf: (planTitle: string, planNotes: string) => void;
}

export const ParkMapAiPlanner: React.FC<ParkMapAiPlannerProps> = ({
  open,
  onClose,
  userId,
  propertyId,
  propertyName,
  todayIso,
  selectedFeature,
  allParkFeatures,
  customFeatures,
  notes,
  occupancyByFeatureId,
  plumbingSummary,
  onApplyAction,
  onPreviewLocation,
  onSendPlanToPdf,
}) => {
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [applyingIds, setApplyingIds] = useState<Record<string, boolean>>({});
  const [appliedIds, setAppliedIds] = useState<Record<string, boolean>>({});
  const [applyErrors, setApplyErrors] = useState<Record<string, string>>({});
  const [turns, setTurns] = useState<ChatTurn[]>([]);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  const selectedOccupancyText = useMemo(() => {
    if (!selectedFeature) return '';
    const occ = occupancyByFeatureId.get(selectedFeature.id);
    if (!occ) return 'Vacant / No short-stay conflict today';
    const parts: string[] = [];
    if (occ.isShortStayOccupied) parts.push('Occupied');
    if (occ.hasPendingArrival || occ.hasCheckedInArrival) parts.push('Arriving today');
    if (occ.hasDueDeparture || occ.hasCheckedOutDeparture) parts.push('Departing today');
    if (occ.isTurnover) parts.push('Same-day turnover');
    return parts.join(' · ') || 'Active stay';
  }, [selectedFeature, occupancyByFeatureId]);

  const starterPrompts = useMemo(() => {
    const selLabel = selectedFeature ? `${selectedFeature.label} (${selectedFeature.code})` : 'Site 149';
    return [
      `Add a maintenance job at ${selLabel} for a damaged power pedestal (High priority, scheduled tomorrow).`,
      'Plan a new underground water pipe line from Entrance 4 to Camp Kitchen & Dump Point with safety notes.',
      'Review our current open works and build a sequenced works plan avoiding today’s occupied sites.',
      'Create a tree-lopping Works Zone around Sites 12–15 with a contractor safety brief ready to print.',
    ];
  }, [selectedFeature]);

  if (!open) return null;

  const submitPrompt = async (overrideText?: string) => {
    const promptText = (overrideText ?? input).trim();
    if (!promptText || busy) return;

    const userTurn: ChatTurn = {
      id: `u_${Date.now()}`,
      role: 'user',
      text: promptText,
    };
    const nextHistory = [...turns, userTurn];
    setTurns(nextHistory);
    if (!overrideText) setInput('');
    setBusy(true);

    window.setTimeout(() => {
      scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' });
    }, 30);

    try {
      const parkSites = allParkFeatures.map((f) => {
        const occ = occupancyByFeatureId.get(f.id);
        const occStr = occ
          ? [
              occ.isTurnover ? 'Turnover' : '',
              occ.isShortStayOccupied ? 'Occupied' : '',
              occ.hasPendingArrival || occ.hasCheckedInArrival ? 'Arriving' : '',
              occ.hasDueDeparture ? 'Departing' : '',
            ]
              .filter(Boolean)
              .join('/')
          : undefined;
        return {
          id: f.id,
          code: f.code,
          label: f.label,
          category: f.categoryOrType,
          precinct: f.precinct,
          lat: f.lat,
          lng: f.lng,
          occ: occStr,
        };
      });

      const res = await parkMapAiService.requestPlan({
        userId,
        propertyId,
        propertyName,
        todayIso,
        prompt: promptText,
        conversationHistory: turns.slice(-6).map((t) => ({ role: t.role, text: t.text })),
        selectedFeature: selectedFeature
          ? {
              id: selectedFeature.id,
              code: selectedFeature.code,
              label: selectedFeature.label,
              categoryOrType: selectedFeature.categoryOrType,
              precinct: selectedFeature.precinct,
              lat: selectedFeature.lat,
              lng: selectedFeature.lng,
              status: selectedFeature.status,
              occupancySummary: selectedOccupancyText,
            }
          : null,
        existingWorks: customFeatures.map((cf) => ({
          id: cf.id,
          code: cf.code,
          label: cf.label,
          featureType: cf.featureType,
          geometryType: cf.geometryType,
          status: cf.status,
          priority: cf.priority,
          startDate: cf.startDate,
          endDate: cf.endDate,
          precinct: cf.precinct,
          notes: cf.notes,
        })),
        existingNotes: notes.slice(0, 40).map((n) => ({
          featureCode: n.featureCode,
          featureLabel: n.featureLabel,
          title: n.title,
          workType: n.workType,
          status: n.status,
          priority: n.priority,
          targetDate: n.targetDate,
          body: n.body,
        })),
        parkSites,
        plumbingSummary: plumbingSummary || buildPlumbingAiSummary(),
      });

      setTurns((prev) => [
        ...prev,
        {
          id: `a_${Date.now()}`,
          role: 'assistant',
          text: res.reply,
          planTitle: res.planTitle,
          planSummary: res.planSummary,
          proposedActions: res.proposedActions,
        },
      ]);
    } catch (err) {
      setTurns((prev) => [
        ...prev,
        {
          id: `e_${Date.now()}`,
          role: 'assistant',
          text:
            err instanceof Error
              ? err.message
              : 'Unable to reach the Planning Map AI service right now.',
          error: true,
        },
      ]);
    } finally {
      setBusy(false);
      window.setTimeout(() => {
        scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' });
      }, 60);
    }
  };

  const handleApplySingle = async (action: AiMapProposedAction) => {
    if (applyingIds[action.id] || appliedIds[action.id]) return;
    setApplyingIds((prev) => ({ ...prev, [action.id]: true }));
    setApplyErrors((prev) => {
      const next = { ...prev };
      delete next[action.id];
      return next;
    });
    try {
      await onApplyAction(action);
      setAppliedIds((prev) => ({ ...prev, [action.id]: true }));
    } catch (err) {
      setApplyErrors((prev) => ({
        ...prev,
        [action.id]: err instanceof Error ? err.message : 'Unable to save to map.',
      }));
    } finally {
      setApplyingIds((prev) => ({ ...prev, [action.id]: false }));
    }
  };

  const handleApplyAll = async (actions: AiMapProposedAction[]) => {
    for (const act of actions) {
      if (act.actionType === 'focus_feature') continue;
      if (appliedIds[act.id]) continue;
      await handleApplySingle(act);
    }
  };

  const renderActionBadge = (act: AiMapProposedAction) => {
    if (act.actionType === 'create_note') {
      return (
        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#EEF2FF] text-[#3730A3] text-[10px] font-bold">
          <ClipboardList className="w-3 h-3" aria-hidden="true" />
          Works Note
        </span>
      );
    }
    if (act.actionType === 'focus_feature') {
      return (
        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#F1F5F9] text-[#334155] text-[10px] font-bold">
          <Crosshair className="w-3 h-3" aria-hidden="true" />
          Locate Site
        </span>
      );
    }
    if (act.geometryType === 'area') {
      return (
        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#CCFBF1] text-[#0F766E] text-[10px] font-bold">
          <Pentagon className="w-3 h-3" aria-hidden="true" />
          Area Zone ({act.polygon.length} pts)
        </span>
      );
    }
    if (act.geometryType === 'line') {
      return (
        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#E0F2FE] text-[#0369A1] text-[10px] font-bold">
          <Route className="w-3 h-3" aria-hidden="true" />
          Line / Path ({act.polygon.length} pts)
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#FEF3C7] text-[#B45309] text-[10px] font-bold">
        <MapPin className="w-3 h-3" aria-hidden="true" />
        Job Pin
      </span>
    );
  };

  return (
    <aside
      aria-label="AI Works Planner"
      className="w-full lg:w-[400px] xl:w-[430px] shrink-0 bg-white border-t lg:border-t-0 lg:border-l border-[#D9DDEC] flex flex-col min-h-[460px] lg:min-h-0 lg:h-full z-20 shadow-sm"
    >
      {/* Panel Header */}
      <div className="px-3.5 py-2.5 bg-[#1B2340] text-white flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <Sparkles className="w-4 h-4 text-[#FBBF24] shrink-0" aria-hidden="true" />
          <div className="min-w-0">
            <h2 className="text-xs font-bold tracking-tight truncate">
              AI Park Works Planner
            </h2>
            <p className="text-[10px] text-[#C2C8DF] truncate">
              Add mapped jobs, trench lines, zones &amp; printable plans
            </p>
          </div>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          {turns.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setTurns([]);
                setAppliedIds({});
                setApplyErrors({});
              }}
              title="Clear planner conversation"
              className="p-1.5 rounded text-[#C2C8DF] hover:text-white hover:bg-white/10 transition-colors"
            >
              <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="Close AI Works Planner"
            className="p-1.5 rounded text-[#C2C8DF] hover:text-white hover:bg-white/10 transition-colors"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Selected Site Context Bar */}
      <div className="px-3.5 py-2 bg-[#F8F9FC] border-b border-[#E5E8F3] text-[11px] flex items-center justify-between gap-2 shrink-0">
        <div className="min-w-0 flex items-center gap-1.5">
          <Wrench className="w-3.5 h-3.5 text-[#2F3B69] shrink-0" aria-hidden="true" />
          {selectedFeature ? (
            <span className="truncate text-[#1B2340]">
              <strong className="font-semibold">Selected:</strong> {selectedFeature.code} ·{' '}
              {selectedFeature.label}
            </span>
          ) : (
            <span className="text-[#5E698E] truncate">
              Park-wide context · Click any site on the map to target it
            </span>
          )}
        </div>
        <span className="text-[10px] font-mono text-[#5E698E] shrink-0">
          {customFeatures.length} jobs · {notes.length} notes
        </span>
      </div>

      {/* Conversation & Proposed Actions Feed */}
      <div
        ref={scrollRef}
        className="flex-1 overflow-y-auto px-3.5 py-3 space-y-3 bg-[#FAFBFD]"
      >
        {turns.length === 0 && (
          <div className="space-y-3">
            <div className="bg-white border border-[#D9DDEC] rounded-md p-3 space-y-1.5">
              <div className="text-xs font-semibold text-[#1B2340]">
                Plan works directly onto the Bridport map
              </div>
              <p className="text-[11px] text-[#434E72] leading-relaxed">
                Describe maintenance jobs, utility lines, exclusion zones, or multi-day schedules.
                I ground every job to real Bridport site coordinates, flag today’s guest occupancy
                conflicts, add approved items to the map, and prepare plans for PDF &amp; printing.
              </p>
            </div>

            <div className="space-y-1.5">
              <div className="text-[10px] font-bold uppercase tracking-wider text-[#5E698E]">
                Quick Planning Prompts
              </div>
              {starterPrompts.map((p, i) => (
                <button
                  key={i}
                  type="button"
                  onClick={() => void submitPrompt(p)}
                  className="w-full text-left px-2.5 py-2 rounded border border-[#D9DDEC] bg-white hover:border-[#2F3B69] hover:bg-[#F4F6FC] text-[11px] text-[#1B2340] leading-snug transition-colors"
                >
                  {p}
                </button>
              ))}
            </div>
          </div>
        )}

        {turns.map((turn) => {
          if (turn.role === 'user') {
            return (
              <div key={turn.id} className="flex justify-end">
                <div className="max-w-[88%] rounded-md px-3 py-2 bg-[#2F3B69] text-white text-xs leading-relaxed whitespace-pre-wrap">
                  {turn.text}
                </div>
              </div>
            );
          }

          const writableActions = (turn.proposedActions ?? []).filter(
            (a) => a.actionType !== 'focus_feature'
          );
          const unappliedWritable = writableActions.filter((a) => !appliedIds[a.id]);

          return (
            <div key={turn.id} className="space-y-2">
              <div
                className={`rounded-md border px-3 py-2.5 text-xs leading-relaxed whitespace-pre-wrap ${
                  turn.error
                    ? 'bg-[#FEF2F2] border-[#FECACA] text-[#B91C1C]'
                    : 'bg-white border-[#D9DDEC] text-[#1B2340]'
                }`}
              >
                {turn.text}
              </div>

              {/* Printable Plan Summary Card */}
              {turn.planSummary && (
                <div className="rounded-md border border-[#C7D2FE] bg-[#EEF2FF]/70 p-2.5 space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-1.5 text-xs font-bold text-[#1E3A8A]">
                      <FileText className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      <span>{turn.planTitle || 'Prepared Work Plan'}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        onSendPlanToPdf(
                          turn.planTitle || 'Bridport Park Works Plan',
                          turn.planSummary || ''
                        )
                      }
                      className="h-6 px-2 rounded bg-[#2F3B69] hover:bg-[#1B2340] text-white text-[10px] font-semibold inline-flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors"
                    >
                      <Printer className="w-3 h-3" aria-hidden="true" />
                      <span>Send to PDF / Print</span>
                    </button>
                  </div>
                  <p className="text-[11px] text-[#1E293B] leading-relaxed whitespace-pre-wrap">
                    {turn.planSummary}
                  </p>
                </div>
              )}

              {/* Proposed Map Actions */}
              {turn.proposedActions && turn.proposedActions.length > 0 && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-[#5E698E]">
                      Proposed Map Actions ({turn.proposedActions.length})
                    </span>
                    {unappliedWritable.length > 1 && (
                      <button
                        type="button"
                        onClick={() => void handleApplyAll(writableActions)}
                        className="h-6 px-2 rounded bg-[#0F766E] hover:bg-[#0D625B] text-white text-[10px] font-semibold inline-flex items-center gap-1 transition-colors"
                      >
                        <CheckCircle2 className="w-3 h-3" aria-hidden="true" />
                        <span>Add All ({unappliedWritable.length}) to Map</span>
                      </button>
                    )}
                  </div>

                  {turn.proposedActions.map((act) => {
                    const isApplying = Boolean(applyingIds[act.id]);
                    const isApplied = Boolean(appliedIds[act.id]);
                    const errMsg = applyErrors[act.id];
                    const titleText =
                      act.actionType === 'create_note'
                        ? `${act.featureCode || act.featureLabel || 'Site'}: ${act.noteTitle}`
                        : act.actionType === 'focus_feature'
                        ? `${act.featureCode || ''} ${act.featureLabel || act.label}`.trim()
                        : `${act.code ? `${act.code} — ` : ''}${act.label}`;

                    return (
                      <div
                        key={act.id}
                        className={`rounded-md border p-2.5 space-y-1.5 text-xs ${
                          isApplied
                            ? 'bg-[#ECFDF5] border-[#A7F3D0]'
                            : 'bg-white border-[#D9DDEC]'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-1.5">
                            {renderActionBadge(act)}
                            <span
                              className={`text-[10px] font-bold ${
                                act.priority === 'Urgent'
                                  ? 'text-[#B91C1C]'
                                  : act.priority === 'High'
                                  ? 'text-[#C2410C]'
                                  : 'text-[#434E72]'
                              }`}
                            >
                              {act.priority}
                            </span>
                            {act.actionType === 'create_feature' && act.startDate && (
                              <span className="text-[10px] font-mono text-[#5E698E]">
                                {act.startDate}
                                {act.endDate && act.endDate !== act.startDate
                                  ? ` → ${act.endDate}`
                                  : ''}
                              </span>
                            )}
                            {act.actionType === 'create_note' && act.targetDate && (
                              <span className="text-[10px] font-mono text-[#5E698E]">
                                Target {act.targetDate}
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="font-semibold text-[#1B2340] leading-snug">
                          {titleText || 'Planned Map Item'}
                        </div>

                        {(act.notes || act.noteBody) && (
                          <p className="text-[11px] text-[#434E72] leading-snug">
                            {act.actionType === 'create_note' ? act.noteBody : act.notes}
                          </p>
                        )}

                        {act.rationale && (
                          <div className="text-[10px] text-[#5E698E] italic">{act.rationale}</div>
                        )}

                        {act.occupancyWarning && (
                          <div className="flex items-start gap-1.5 px-2 py-1 rounded bg-[#FFF7ED] border border-[#FED7AA] text-[10px] text-[#9A3412]">
                            <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
                            <span>{act.occupancyWarning}</span>
                          </div>
                        )}

                        {errMsg && (
                          <div className="text-[10px] text-[#B91C1C] font-medium">{errMsg}</div>
                        )}

                        <div className="pt-1 flex flex-wrap items-center gap-1.5">
                          {(typeof act.lat === 'number' && typeof act.lng === 'number') ||
                          act.featureId ? (
                            <button
                              type="button"
                              onClick={() =>
                                onPreviewLocation(
                                  act.lat ?? selectedFeature?.lat ?? -40.9963,
                                  act.lng ?? selectedFeature?.lng ?? 147.3912,
                                  act.featureId || undefined
                                )
                              }
                              className="h-6 px-2 rounded border border-[#C2C8DF] bg-white hover:bg-[#F4F5FA] text-[#1B2340] text-[10px] font-semibold inline-flex items-center gap-1 transition-colors"
                            >
                              <Crosshair className="w-3 h-3" aria-hidden="true" />
                              <span>Show on Map</span>
                            </button>
                          ) : null}

                          {act.actionType !== 'focus_feature' && (
                            <button
                              type="button"
                              disabled={isApplying || isApplied}
                              onClick={() => void handleApplySingle(act)}
                              className={`h-6 px-2.5 rounded text-[10px] font-semibold inline-flex items-center gap-1 transition-colors ${
                                isApplied
                                  ? 'bg-[#15803D] text-white cursor-default'
                                  : 'bg-[#2F3B69] hover:bg-[#1B2340] text-white disabled:opacity-60'
                              }`}
                            >
                              {isApplying ? (
                                <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />
                              ) : isApplied ? (
                                <Check className="w-3 h-3" aria-hidden="true" />
                              ) : (
                                <MapPin className="w-3 h-3" aria-hidden="true" />
                              )}
                              <span>
                                {isApplied
                                  ? 'Added to Map'
                                  : isApplying
                                  ? 'Saving…'
                                  : act.actionType === 'create_note'
                                  ? 'Attach Note'
                                  : 'Add to Map'}
                              </span>
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}

        {busy && (
          <div className="flex items-center gap-2 text-xs text-[#434E72] px-2 py-1.5">
            <Loader2 className="w-3.5 h-3.5 animate-spin text-[#2F3B69]" aria-hidden="true" />
            <span>Planning works against Bridport site coordinates &amp; occupancy…</span>
          </div>
        )}
      </div>

      {/* Prompt Input Bar */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void submitPrompt();
        }}
        className="p-3 border-t border-[#D9DDEC] bg-white space-y-2 shrink-0"
      >
        <textarea
          rows={2}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              void submitPrompt();
            }
          }}
          placeholder="Describe a job, trench line, works zone, or schedule (e.g. 'Add urgent plumbing job at Site 74 tomorrow')…"
          className="w-full px-2.5 py-2 rounded border border-[#C2C8DF] text-xs text-[#1B2340] placeholder:text-[#7B84A6] focus:outline-none focus:border-[#2F3B69] resize-none"
        />
        <div className="flex items-center justify-between gap-2">
          <span className="text-[10px] text-[#5E698E]">
            Press Enter to plan · Shift+Enter for new line
          </span>
          <button
            type="submit"
            disabled={busy || !input.trim()}
            className="h-7 px-3 rounded bg-[#2F3B69] hover:bg-[#1B2340] disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors"
          >
            {busy ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Send className="w-3.5 h-3.5" aria-hidden="true" />
            )}
            <span>Plan Works</span>
          </button>
        </div>
      </form>
    </aside>
  );
};
