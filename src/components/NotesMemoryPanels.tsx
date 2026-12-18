import React, { useMemo, useState } from 'react';
import {
  ArrowUpRight,
  Bell,
  CalendarPlus,
  Check,
  CheckCircle2,
  Clock,
  ClipboardCopy,
  FileText,
  MapPin,
  MessageSquare,
  Pencil,
  Plus,
  RefreshCw,
  Send,
  Sparkles,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import {
  addDaysToIsoDate,
  downloadReminderIcs,
  matchParkFeatureFromSiteRef,
  type FieldNote,
  type NoteDigestResult,
  type NoteMemories,
  type NoteReminder,
  type NoteReminderPriority,
  type NoteSpeakerSegment,
} from '../services/fieldNotesService';
import { getHobartTodayIso } from '../services/parkPlanningService';

// =============================================================================
// 1. Speaker Diarization & Timestamped Dialogue Panel
// =============================================================================

const SPEAKER_TEXT_COLORS = [
  'text-[#2F3B69]',
  'text-[#0F766E]',
  'text-[#B45309]',
  'text-[#6D28D9]',
  'text-[#0369A1]',
  'text-[#BE123C]',
];

interface SpeakerTranscriptPanelProps {
  transcript: string;
  segments: NoteSpeakerSegment[];
  onRenameSpeaker: (oldName: string, newName: string) => void;
  onChangeRawTranscript: (nextText: string) => void;
  onCopyTranscript: () => void;
  copied: boolean;
}

export const SpeakerTranscriptPanel: React.FC<SpeakerTranscriptPanelProps> = ({
  transcript,
  segments,
  onRenameSpeaker,
  onChangeRawTranscript,
  onCopyTranscript,
  copied,
}) => {
  const [viewMode, setViewMode] = useState<'timeline' | 'raw'>(
    segments.length > 0 ? 'timeline' : 'raw'
  );
  const [editingSpeaker, setEditingSpeaker] = useState<string | null>(null);
  const [speakerRenameInput, setSpeakerRenameInput] = useState<string>('');

  const uniqueSpeakers = useMemo(() => {
    const seen = new Map<string, number>();
    for (const seg of segments) {
      if (!seen.has(seg.speaker)) {
        seen.set(seg.speaker, seen.size);
      }
    }
    return seen;
  }, [segments]);

  const startEditingSpeaker = (name: string) => {
    setEditingSpeaker(name);
    setSpeakerRenameInput(name);
  };

  const commitRename = () => {
    if (!editingSpeaker) return;
    const trimmed = speakerRenameInput.trim();
    if (trimmed && trimmed !== editingSpeaker) {
      onRenameSpeaker(editingSpeaker, trimmed);
    }
    setEditingSpeaker(null);
    setSpeakerRenameInput('');
  };

  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs">
          <span className="font-bold text-[#1B2340]">Transcript</span>
          {segments.length > 0 && (
            <span className="text-[11px] text-[#5E698E] tabular-nums">
              {uniqueSpeakers.size} {uniqueSpeakers.size === 1 ? 'speaker' : 'speakers'} ·{' '}
              {segments.length} turns
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          {segments.length > 0 && (
            <div className="inline-flex items-center p-0.5 rounded bg-[#ECEDF7] border border-[#D9DDEC]">
              <button
                type="button"
                onClick={() => setViewMode('timeline')}
                className={`h-6 px-2 rounded text-[11px] font-semibold transition-colors ${
                  viewMode === 'timeline'
                    ? 'bg-white text-[#1B2340] shadow-xs'
                    : 'text-[#434E72] hover:text-[#1B2340]'
                }`}
              >
                Dialogue
              </button>
              <button
                type="button"
                onClick={() => setViewMode('raw')}
                className={`h-6 px-2 rounded text-[11px] font-semibold transition-colors ${
                  viewMode === 'raw'
                    ? 'bg-white text-[#1B2340] shadow-xs'
                    : 'text-[#434E72] hover:text-[#1B2340]'
                }`}
              >
                Edit Text
              </button>
            </div>
          )}

          {transcript.trim() && (
            <button
              type="button"
              onClick={onCopyTranscript}
              className="h-7 px-2 rounded border border-[#D9DDEC] bg-white hover:bg-[#F8F9FC] text-[11px] font-semibold text-[#1B2340] inline-flex items-center gap-1"
            >
              {copied ? (
                <Check className="w-3 h-3 text-[#15803D]" aria-hidden="true" />
              ) : (
                <ClipboardCopy className="w-3 h-3" aria-hidden="true" />
              )}
              <span>{copied ? 'Copied' : 'Copy'}</span>
            </button>
          )}
        </div>
      </div>

      {/* Tap-to-rename Speaker Bar */}
      {viewMode === 'timeline' && uniqueSpeakers.size > 0 && (
        <div className="flex flex-wrap items-center gap-2 text-[11px] text-[#5E698E] pb-1 border-b border-[#E5E8F3]">
          <span className="inline-flex items-center gap-1 font-medium text-[#434E72]">
            <Users className="w-3.5 h-3.5" aria-hidden="true" />
            Rename speakers:
          </span>
          {Array.from(uniqueSpeakers.entries()).map(([name, idx]) => {
            const colorClass = SPEAKER_TEXT_COLORS[idx % SPEAKER_TEXT_COLORS.length];
            if (editingSpeaker === name) {
              return (
                <form
                  key={name}
                  onSubmit={(e) => {
                    e.preventDefault();
                    commitRename();
                  }}
                  className="inline-flex items-center gap-1"
                >
                  <input
                    type="text"
                    value={speakerRenameInput}
                    onChange={(e) => setSpeakerRenameInput(e.target.value)}
                    maxLength={48}
                    autoFocus
                    placeholder="e.g. Dave (Plumber)"
                    className="h-6 px-2 rounded border border-[#2F3B69] bg-white text-xs text-[#1B2340] w-36 focus:outline-none"
                  />
                  <button
                    type="submit"
                    className="h-6 px-2 rounded bg-[#2F3B69] text-white text-[11px] font-semibold"
                  >
                    Apply
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditingSpeaker(null)}
                    className="h-6 px-1.5 rounded border border-[#D9DDEC] text-[#434E72] text-[11px]"
                    aria-label="Cancel rename"
                  >
                    <X className="w-3 h-3" aria-hidden="true" />
                  </button>
                </form>
              );
            }
            return (
              <button
                key={name}
                type="button"
                onClick={() => startEditingSpeaker(name)}
                title={`Rename "${name}" across the full transcript`}
                className={`inline-flex items-center gap-1 font-semibold hover:underline ${colorClass}`}
              >
                <span>{name}</span>
                <Pencil className="w-2.5 h-2.5 opacity-70" aria-hidden="true" />
              </button>
            );
          })}
        </div>
      )}

      {viewMode === 'timeline' && segments.length > 0 ? (
        <div className="max-h-[300px] overflow-y-auto divide-y divide-[#E5E8F3] border border-[#D9DDEC] rounded bg-[#FCFDFF]">
          {segments.map((seg) => {
            const idx = uniqueSpeakers.get(seg.speaker) ?? 0;
            const colorClass = SPEAKER_TEXT_COLORS[idx % SPEAKER_TEXT_COLORS.length];
            return (
              <div key={seg.id} className="px-3 py-2.5 text-xs space-y-0.5">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => startEditingSpeaker(seg.speaker)}
                    className={`font-bold hover:underline ${colorClass}`}
                    title="Click to rename this speaker everywhere"
                  >
                    {seg.speaker}
                  </button>
                  <span className="text-[10px] font-mono tabular-nums text-[#7B84A6]">
                    {seg.timestamp}
                  </span>
                </div>
                <p className="text-[#1B2340] leading-relaxed whitespace-pre-wrap">{seg.text}</p>
              </div>
            );
          })}
        </div>
      ) : (
        <textarea
          aria-label="Voice transcript"
          value={transcript}
          onChange={(e) => onChangeRawTranscript(e.target.value)}
          rows={7}
          placeholder="Record a conversation or upload audio above—speaker-labeled transcripts appear here automatically, or paste/edit text directly."
          className="w-full p-3 rounded border border-[#D9DDEC] bg-[#FCFDFF] text-xs text-[#1B2340] leading-relaxed focus:outline-none focus:border-[#2F3B69] resize-y"
        />
      )}
    </div>
  );
};

// =============================================================================
// 2. Automatic Reminders & Follow-Ups Queue ("Stay Ahead")
// =============================================================================

export interface FlattenedReminder {
  noteId: string;
  noteTitle: string;
  noteCategory: string;
  reminder: NoteReminder;
}

interface RemindersQueuePanelProps {
  notes: FieldNote[];
  activeNote: FieldNote | null;
  onToggleReminder: (noteId: string, reminderId: string) => Promise<void>;
  onSnoozeReminder: (noteId: string, reminderId: string, newDueDate: string) => Promise<void>;
  onDeleteReminder: (noteId: string, reminderId: string) => Promise<void>;
  onAddManualReminder: (input: {
    text: string;
    dueDate: string;
    priority: NoteReminderPriority;
    siteRef: string;
    assignee: string;
  }) => Promise<void>;
  onPushReminderToMap: (noteId: string, reminder: NoteReminder, noteTitle: string) => Promise<void>;
  onOpenSourceNote: (noteId: string) => void;
  pushingReminderId: string | null;
}

export const RemindersQueuePanel: React.FC<RemindersQueuePanelProps> = ({
  notes,
  activeNote,
  onToggleReminder,
  onSnoozeReminder,
  onDeleteReminder,
  onAddManualReminder,
  onPushReminderToMap,
  onOpenSourceNote,
  pushingReminderId,
}) => {
  const [scope, setScope] = useState<'all' | 'current'>('all');
  const [showCompleted, setShowCompleted] = useState<boolean>(false);
  const [showAddForm, setShowAddForm] = useState<boolean>(false);
  const [newText, setNewText] = useState<string>('');
  const [newDueDate, setNewDueDate] = useState<string>(getHobartTodayIso());
  const [newPriority, setNewPriority] = useState<NoteReminderPriority>('Medium');
  const [newSiteRef, setNewSiteRef] = useState<string>(activeNote?.siteRef ?? '');
  const [newAssignee, setNewAssignee] = useState<string>('');
  const [adding, setAdding] = useState<boolean>(false);

  const todayIso = getHobartTodayIso();

  const allReminders = useMemo<FlattenedReminder[]>(() => {
    const sourceNotes = scope === 'current' && activeNote ? [activeNote] : notes;
    const flat: FlattenedReminder[] = [];
    for (const note of sourceNotes) {
      for (const rem of note.reminders) {
        flat.push({
          noteId: note.id,
          noteTitle: note.title,
          noteCategory: note.category,
          reminder: rem,
        });
      }
    }
    return flat;
  }, [notes, activeNote, scope]);

  const buckets = useMemo(() => {
    const overdue: FlattenedReminder[] = [];
    const dueToday: FlattenedReminder[] = [];
    const upcoming: FlattenedReminder[] = [];
    const unscheduled: FlattenedReminder[] = [];
    const completed: FlattenedReminder[] = [];

    for (const item of allReminders) {
      if (item.reminder.completed) {
        completed.push(item);
        continue;
      }
      const effectiveDate = item.reminder.snoozedUntil || item.reminder.dueDate;
      if (!effectiveDate) {
        unscheduled.push(item);
      } else if (effectiveDate < todayIso) {
        overdue.push(item);
      } else if (effectiveDate === todayIso) {
        dueToday.push(item);
      } else {
        upcoming.push(item);
      }
    }

    const sortByDate = (a: FlattenedReminder, b: FlattenedReminder) =>
      (a.reminder.snoozedUntil || a.reminder.dueDate || '9999-99-99').localeCompare(
        b.reminder.snoozedUntil || b.reminder.dueDate || '9999-99-99'
      );

    overdue.sort(sortByDate);
    upcoming.sort(sortByDate);
    return { overdue, dueToday, upcoming, unscheduled, completed };
  }, [allReminders, todayIso]);

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newText.trim()) return;
    setAdding(true);
    try {
      await onAddManualReminder({
        text: newText.trim(),
        dueDate: newDueDate,
        priority: newPriority,
        siteRef: newSiteRef.trim(),
        assignee: newAssignee.trim(),
      });
      setNewText('');
      setNewAssignee('');
      setShowAddForm(false);
    } finally {
      setAdding(false);
    }
  };

  const renderGroup = (
    heading: string,
    items: FlattenedReminder[],
    accentTextClass: string
  ) => {
    if (items.length === 0) return null;
    return (
      <section className="space-y-2">
        <div className="flex items-center justify-between border-b border-[#E5E8F3] pb-1.5">
          <h3 className={`text-xs font-bold ${accentTextClass}`}>
            {heading}{' '}
            <span className="font-mono tabular-nums font-normal text-[#5E698E]">
              ({items.length})
            </span>
          </h3>
        </div>
        <div className="divide-y divide-[#E5E8F3] bg-white border border-[#D9DDEC] rounded-md">
          {items.map(({ noteId, noteTitle, reminder }) => {
            const effectiveDate = reminder.snoozedUntil || reminder.dueDate;
            const matchedFeature = reminder.siteRef
              ? matchParkFeatureFromSiteRef(reminder.siteRef)
              : null;
            const isPushing = pushingReminderId === reminder.id;
            const prioTextClass =
              reminder.priority === 'Urgent'
                ? 'text-[#B91C1C] font-bold'
                : reminder.priority === 'High'
                ? 'text-[#C2410C] font-semibold'
                : 'text-[#5E698E]';

            return (
              <div
                key={`${noteId}-${reminder.id}`}
                className="p-3.5 flex flex-col sm:flex-row sm:items-start justify-between gap-3"
              >
                <div className="flex items-start gap-2.5 min-w-0 flex-1">
                  <button
                    type="button"
                    onClick={() => void onToggleReminder(noteId, reminder.id)}
                    aria-label={
                      reminder.completed ? 'Mark reminder open' : 'Mark reminder complete'
                    }
                    className={`mt-0.5 w-5 h-5 rounded border shrink-0 inline-flex items-center justify-center transition-colors ${
                      reminder.completed
                        ? 'bg-[#15803D] border-[#15803D] text-white'
                        : 'bg-white border-[#9AA4C4] hover:border-[#2F3B69] text-transparent'
                    }`}
                  >
                    <Check className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>

                  <div className="min-w-0 space-y-1">
                    <p
                      className={`text-sm leading-snug ${
                        reminder.completed
                          ? 'line-through text-[#7B84A6]'
                          : 'text-[#1B2340] font-medium'
                      }`}
                    >
                      {reminder.text}
                    </p>
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-[#5E698E] tabular-nums">
                      <span className={prioTextClass}>{reminder.priority} priority</span>
                      {effectiveDate && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono">
                            {reminder.snoozedUntil ? `Snoozed to ${effectiveDate}` : `Due ${effectiveDate}`}
                          </span>
                        </>
                      )}
                      {reminder.siteRef && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono text-[#0F766E] font-semibold">
                            {reminder.siteRef}
                            {matchedFeature ? ` (${matchedFeature.code})` : ''}
                          </span>
                        </>
                      )}
                      {reminder.assignee && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>Owner: {reminder.assignee}</span>
                        </>
                      )}
                      <span aria-hidden="true">·</span>
                      <button
                        type="button"
                        onClick={() => onOpenSourceNote(noteId)}
                        className="text-[#2F3B69] hover:underline inline-flex items-center gap-0.5 font-medium"
                      >
                        <span className="truncate max-w-[180px]">{noteTitle}</span>
                        <ArrowUpRight className="w-3 h-3 shrink-0" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                </div>

                {/* Action buttons */}
                <div className="flex flex-wrap items-center gap-1.5 pl-7 sm:pl-0 shrink-0">
                  {!reminder.completed && (
                    <>
                      <button
                        type="button"
                        onClick={() =>
                          void onSnoozeReminder(
                            noteId,
                            reminder.id,
                            addDaysToIsoDate(effectiveDate || todayIso, 1)
                          )
                        }
                        title="Snooze by 1 day"
                        className="h-7 px-2 rounded border border-[#D9DDEC] bg-[#F8F9FC] hover:bg-[#ECEDF7] text-[11px] font-semibold text-[#1B2340] inline-flex items-center gap-1"
                      >
                        <Clock className="w-3 h-3 text-[#5E698E]" aria-hidden="true" />
                        <span>+1d</span>
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          void onSnoozeReminder(
                            noteId,
                            reminder.id,
                            addDaysToIsoDate(effectiveDate || todayIso, 3)
                          )
                        }
                        title="Snooze by 3 days"
                        className="h-7 px-2 rounded border border-[#D9DDEC] bg-[#F8F9FC] hover:bg-[#ECEDF7] text-[11px] font-semibold text-[#1B2340]"
                      >
                        +3d
                      </button>
                    </>
                  )}

                  <button
                    type="button"
                    onClick={() => downloadReminderIcs(reminder, noteTitle)}
                    title="Download calendar reminder (.ics) for Apple Calendar, Google Calendar, or Outlook"
                    className="h-7 px-2 rounded border border-[#D9DDEC] bg-white hover:bg-[#F8F9FC] text-[11px] font-semibold text-[#1B2340] inline-flex items-center gap-1"
                  >
                    <CalendarPlus className="w-3 h-3 text-[#0284C7]" aria-hidden="true" />
                    <span>Calendar</span>
                  </button>

                  {reminder.pushedToMapNoteId ? (
                    <span className="h-7 px-2 text-[11px] font-semibold text-[#15803D] inline-flex items-center gap-1">
                      <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>On Park Map</span>
                    </span>
                  ) : (
                    <button
                      type="button"
                      disabled={isPushing}
                      onClick={() => void onPushReminderToMap(noteId, reminder, noteTitle)}
                      title={
                        matchedFeature
                          ? `Attach as a works note on ${matchedFeature.label} in Park Planning Map`
                          : 'Attach as a works note in Park Planning Map'
                      }
                      className="h-7 px-2 rounded border border-[#C2C8DF] bg-[#F8F9FC] hover:bg-[#ECEDF7] disabled:opacity-50 text-[11px] font-semibold text-[#2F3B69] inline-flex items-center gap-1"
                    >
                      <MapPin className="w-3 h-3" aria-hidden="true" />
                      <span>{isPushing ? 'Sending…' : 'To Park Map'}</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => void onDeleteReminder(noteId, reminder.id)}
                    title="Remove reminder"
                    aria-label="Remove reminder"
                    className="h-7 w-7 rounded border border-[#D9DDEC] bg-white hover:bg-[#FEF2F2] hover:border-[#FECACA] text-[#5E698E] hover:text-[#B91C1C] inline-flex items-center justify-center"
                  >
                    <Trash2 className="w-3 h-3" aria-hidden="true" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </section>
    );
  };

  const openCount =
    buckets.overdue.length +
    buckets.dueToday.length +
    buckets.upcoming.length +
    buckets.unscheduled.length;

  return (
    <div className="max-w-5xl mx-auto space-y-5">
      <div className="bg-white border border-[#D9DDEC] rounded-md p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-0.5">
          <div className="flex items-center gap-2">
            <Bell className="w-4 h-4 text-[#2F3B69]" aria-hidden="true" />
            <h2 className="text-sm font-bold text-[#1B2340]">Stay Ahead · Follow-Up Reminders</h2>
          </div>
          <p className="text-xs text-[#5E698E] tabular-nums">
            {openCount} open · {buckets.overdue.length} overdue · {buckets.dueToday.length} due
            today · {buckets.completed.length} completed
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center p-0.5 rounded bg-[#ECEDF7] border border-[#D9DDEC]">
            <button
              type="button"
              onClick={() => setScope('all')}
              className={`h-7 px-2.5 rounded text-xs font-semibold transition-colors ${
                scope === 'all'
                  ? 'bg-white text-[#1B2340] shadow-xs'
                  : 'text-[#434E72] hover:text-[#1B2340]'
              }`}
            >
              All Notes
            </button>
            <button
              type="button"
              disabled={!activeNote}
              onClick={() => setScope('current')}
              className={`h-7 px-2.5 rounded text-xs font-semibold transition-colors disabled:opacity-40 ${
                scope === 'current'
                  ? 'bg-white text-[#1B2340] shadow-xs'
                  : 'text-[#434E72] hover:text-[#1B2340]'
              }`}
            >
              Current Note
            </button>
          </div>

          <button
            type="button"
            onClick={() => setShowAddForm((v) => !v)}
            disabled={!activeNote}
            className="h-8 px-3 rounded bg-[#2F3B69] hover:bg-[#232D54] disabled:opacity-40 text-white text-xs font-semibold inline-flex items-center gap-1.5"
          >
            <Plus className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Add Reminder</span>
          </button>
        </div>
      </div>

      {showAddForm && activeNote && (
        <form
          onSubmit={(e) => void handleCreateSubmit(e)}
          className="bg-white border border-[#D9DDEC] rounded-md p-4 space-y-3"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-[#1B2340]">
              New Reminder on “{activeNote.title}”
            </span>
            <button
              type="button"
              onClick={() => setShowAddForm(false)}
              className="text-xs text-[#5E698E] hover:text-[#1B2340]"
            >
              Cancel
            </button>
          </div>
          <input
            type="text"
            required
            maxLength={260}
            value={newText}
            onChange={(e) => setNewText(e.target.value)}
            placeholder="e.g. Confirm plumber arrival for Site 24 water tap repair…"
            className="w-full h-9 px-3 rounded border border-[#D9DDEC] text-xs text-[#1B2340] focus:outline-none focus:border-[#2F3B69]"
          />
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
            <input
              type="date"
              aria-label="Due date"
              value={newDueDate}
              onChange={(e) => setNewDueDate(e.target.value)}
              className="h-8 px-2.5 rounded border border-[#D9DDEC] text-xs text-[#1B2340]"
            />
            <select
              aria-label="Priority"
              value={newPriority}
              onChange={(e) => setNewPriority(e.target.value as NoteReminderPriority)}
              className="h-8 px-2 rounded border border-[#D9DDEC] text-xs text-[#1B2340] bg-white"
            >
              <option value="Low">Low priority</option>
              <option value="Medium">Medium priority</option>
              <option value="High">High priority</option>
              <option value="Urgent">Urgent priority</option>
            </select>
            <input
              type="text"
              maxLength={60}
              value={newSiteRef}
              onChange={(e) => setNewSiteRef(e.target.value)}
              placeholder="Site / Cabin (e.g. Site 24)"
              className="h-8 px-2.5 rounded border border-[#D9DDEC] text-xs text-[#1B2340]"
            />
            <input
              type="text"
              maxLength={80}
              value={newAssignee}
              onChange={(e) => setNewAssignee(e.target.value)}
              placeholder="Owner / Contractor"
              className="h-8 px-2.5 rounded border border-[#D9DDEC] text-xs text-[#1B2340]"
            />
          </div>
          <div className="flex justify-end">
            <button
              type="submit"
              disabled={adding || !newText.trim()}
              className="h-8 px-4 rounded bg-[#2F3B69] hover:bg-[#232D54] disabled:opacity-45 text-white text-xs font-semibold"
            >
              {adding ? 'Saving…' : 'Save Reminder'}
            </button>
          </div>
        </form>
      )}

      {openCount === 0 && buckets.completed.length === 0 ? (
        <div className="bg-white border border-[#D9DDEC] rounded-md p-8 text-center space-y-2">
          <p className="text-sm font-bold text-[#1B2340]">No reminders extracted yet</p>
          <p className="text-xs text-[#5E698E] max-w-md mx-auto">
            Record a conversation or run <strong>Analyze &amp; Extract Memories</strong> on any
            note—commitments, follow-ups, and dates will appear here automatically ready to check
            off, snooze, add to calendar, or send to the Park Planning Map.
          </p>
        </div>
      ) : (
        <div className="space-y-5">
          {renderGroup('Overdue', buckets.overdue, 'text-[#B91C1C]')}
          {renderGroup('Due Today', buckets.dueToday, 'text-[#B45309]')}
          {renderGroup('Upcoming', buckets.upcoming, 'text-[#1B2340]')}
          {renderGroup('Unscheduled Follow-Ups', buckets.unscheduled, 'text-[#434E72]')}

          {buckets.completed.length > 0 && (
            <div className="pt-2">
              <button
                type="button"
                onClick={() => setShowCompleted((v) => !v)}
                className="text-xs font-semibold text-[#434E72] hover:text-[#1B2340]"
              >
                {showCompleted
                  ? `Hide Completed (${buckets.completed.length})`
                  : `Show Completed (${buckets.completed.length})`}
              </button>
              {showCompleted && (
                <div className="mt-2">
                  {renderGroup('Completed', buckets.completed, 'text-[#15803D]')}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};

// =============================================================================
// 3. Structured Memories & Daily / Weekly Operational Digest Panel
// =============================================================================

interface MemoriesAndDigestPanelProps {
  notes: FieldNote[];
  activeNote: FieldNote | null;
  activeMemories: NoteMemories;
  analyzing: boolean;
  onRunFullAnalysis: () => void;
  digest: NoteDigestResult | null;
  digestLoading: boolean;
  digestRange: 'today' | 'week' | 'month' | 'all';
  onChangeDigestRange: (range: 'today' | 'week' | 'month' | 'all') => void;
  onGenerateDigest: () => void;
  onSaveDigestAsNote: () => void;
  onCopyDigest: () => void;
  copiedDigest: boolean;
  onSelectNote: (noteId: string) => void;
}

export const MemoriesAndDigestPanel: React.FC<MemoriesAndDigestPanelProps> = ({
  notes,
  activeNote,
  activeMemories,
  analyzing,
  onRunFullAnalysis,
  digest,
  digestLoading,
  digestRange,
  onChangeDigestRange,
  onGenerateDigest,
  onSaveDigestAsNote,
  onCopyDigest,
  copiedDigest,
  onSelectNote,
}) => {
  const hasMemories =
    activeMemories.keyDecisions.length > 0 ||
    activeMemories.peopleMentioned.length > 0 ||
    activeMemories.sitesMentioned.length > 0 ||
    activeMemories.highlights.length > 0;

  const recentMemoryFeed = useMemo(() => {
    return notes
      .filter(
        (n) =>
          n.memories.keyDecisions.length > 0 ||
          n.memories.highlights.length > 0 ||
          n.memories.sitesMentioned.length > 0
      )
      .slice(0, 8);
  }, [notes]);

  return (
    <div className="max-w-6xl mx-auto space-y-5">
      {/* Daily / Weekly Operational Digest */}
      <section className="bg-white border border-[#D9DDEC] rounded-md p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-0.5">
            <h2 className="text-sm font-bold text-[#1B2340]">
              Daily &amp; Weekly Operational Digest
            </h2>
            <p className="text-xs text-[#5E698E]">
              Roll up everything captured across voice memos, typed notes, and sketches into one
              handover brief.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center p-0.5 rounded bg-[#ECEDF7] border border-[#D9DDEC]">
              {(
                [
                  { id: 'today', label: 'Today' },
                  { id: 'week', label: '7 Days' },
                  { id: 'month', label: '30 Days' },
                  { id: 'all', label: 'All' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => onChangeDigestRange(opt.id)}
                  className={`h-7 px-2.5 rounded text-xs font-semibold transition-colors ${
                    digestRange === opt.id
                      ? 'bg-white text-[#1B2340] shadow-xs'
                      : 'text-[#434E72] hover:text-[#1B2340]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              disabled={digestLoading || notes.length === 0}
              onClick={onGenerateDigest}
              className="h-8 px-3.5 rounded bg-[#2F3B69] hover:bg-[#232D54] disabled:opacity-45 text-white text-xs font-semibold inline-flex items-center gap-1.5"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${digestLoading ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              <span>{digestLoading ? 'Building Digest…' : 'Generate Digest'}</span>
            </button>
          </div>
        </div>

        {digest ? (
          <div className="border-t border-[#E5E8F3] pt-4 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="space-y-1">
                <p className="text-[11px] font-semibold text-[#5E698E] tabular-nums">
                  {digest.rangeLabel} · Synthesised from {digest.noteCount}{' '}
                  {digest.noteCount === 1 ? 'note' : 'notes'}
                </p>
                <h3 className="text-base font-bold text-[#1B2340]">{digest.headline}</h3>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={onCopyDigest}
                  className="h-7 px-2.5 rounded border border-[#D9DDEC] bg-white hover:bg-[#F8F9FC] text-xs font-semibold text-[#1B2340] inline-flex items-center gap-1"
                >
                  {copiedDigest ? (
                    <Check className="w-3.5 h-3.5 text-[#15803D]" aria-hidden="true" />
                  ) : (
                    <ClipboardCopy className="w-3.5 h-3.5" aria-hidden="true" />
                  )}
                  <span>{copiedDigest ? 'Copied' : 'Copy Brief'}</span>
                </button>
                <button
                  type="button"
                  onClick={onSaveDigestAsNote}
                  className="h-7 px-2.5 rounded border border-[#C2C8DF] bg-[#F8F9FC] hover:bg-[#ECEDF7] text-xs font-semibold text-[#2F3B69] inline-flex items-center gap-1"
                >
                  <FileText className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Save as Note</span>
                </button>
              </div>
            </div>

            <p className="text-sm text-[#1B2340] leading-relaxed">{digest.executiveBrief}</p>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-1">
              {digest.topDecisions.length > 0 && (
                <div className="space-y-1.5">
                  <h4 className="text-xs font-bold text-[#1B2340]">Key Decisions</h4>
                  <ul className="space-y-1 text-xs text-[#303B5E] list-disc pl-4">
                    {digest.topDecisions.map((d, i) => (
                      <li key={i}>{d}</li>
                    ))}
                  </ul>
                </div>
              )}
              {digest.openFollowUps.length > 0 && (
                <div className="space-y-1.5">
                  <h4 className="text-xs font-bold text-[#1B2340]">Open Follow-Ups</h4>
                  <ul className="space-y-1 text-xs text-[#303B5E] list-disc pl-4">
                    {digest.openFollowUps.map((f, i) => (
                      <li key={i}>{f}</li>
                    ))}
                  </ul>
                </div>
              )}
              {digest.activeSites.length > 0 && (
                <div className="space-y-1.5">
                  <h4 className="text-xs font-bold text-[#1B2340]">Sites &amp; Areas Mentioned</h4>
                  <p className="text-xs text-[#303B5E] font-mono leading-relaxed">
                    {digest.activeSites.join(' · ')}
                  </p>
                </div>
              )}
              {digest.patterns.length > 0 && (
                <div className="space-y-1.5">
                  <h4 className="text-xs font-bold text-[#1B2340]">Patterns &amp; Watch-Items</h4>
                  <ul className="space-y-1 text-xs text-[#303B5E] list-disc pl-4">
                    {digest.patterns.map((p, i) => (
                      <li key={i}>{p}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          </div>
        ) : (
          <p className="text-xs text-[#5E698E] border-t border-[#E5E8F3] pt-3">
            Choose a timeframe above and click <strong>Generate Digest</strong> to build an
            end-of-day or weekly handover brief from your notes.
          </p>
        )}
      </section>

      {/* Active Note Structured Memory Cards */}
      {activeNote && (
        <section className="bg-white border border-[#D9DDEC] rounded-md p-4 sm:p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-[#1B2340]">
                Memories from “{activeNote.title}”
              </h2>
              <p className="text-xs text-[#5E698E]">
                Decisions, people, sites, and key details extracted automatically.
              </p>
            </div>
            <button
              type="button"
              disabled={analyzing}
              onClick={onRunFullAnalysis}
              className="h-8 px-3 rounded border border-[#C2C8DF] bg-[#F8F9FC] hover:bg-[#ECEDF7] disabled:opacity-45 text-xs font-semibold text-[#2F3B69] inline-flex items-center gap-1.5"
            >
              <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{analyzing ? 'Extracting…' : 'Refresh Memories'}</span>
            </button>
          </div>

          {hasMemories ? (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 border-t border-[#E5E8F3] pt-3">
              <div className="space-y-1">
                <h3 className="text-xs font-bold text-[#1B2340]">Key Decisions</h3>
                {activeMemories.keyDecisions.length > 0 ? (
                  <ul className="space-y-1 text-xs text-[#303B5E] list-disc pl-4">
                    {activeMemories.keyDecisions.map((item, i) => (
                      <li key={i}>{item}</li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-xs text-[#7B84A6]">None recorded in this note.</p>
                )}
              </div>

              <div className="space-y-1">
                <h3 className="text-xs font-bold text-[#1B2340]">Highlights &amp; Key Facts</h3>
                {activeMemories.highlights.length > 0 ? (
                  <ul className="space-y-1 text-xs text-[#303B5E] list-disc pl-4">
                    {activeMemories.highlights.map((item, i) => (
                      <li key={i}>{item}</li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-xs text-[#7B84A6]">None recorded in this note.</p>
                )}
              </div>

              <div className="space-y-1">
                <h3 className="text-xs font-bold text-[#1B2340]">People &amp; Contractors</h3>
                <p className="text-xs text-[#303B5E]">
                  {activeMemories.peopleMentioned.length > 0
                    ? activeMemories.peopleMentioned.join(' · ')
                    : 'None detected.'}
                </p>
              </div>

              <div className="space-y-1">
                <h3 className="text-xs font-bold text-[#1B2340]">Sites &amp; Locations</h3>
                <p className="text-xs font-mono text-[#0F766E]">
                  {activeMemories.sitesMentioned.length > 0
                    ? activeMemories.sitesMentioned.join(' · ')
                    : 'None detected.'}
                </p>
              </div>
            </div>
          ) : (
            <p className="text-xs text-[#5E698E] border-t border-[#E5E8F3] pt-3">
              No structured memories extracted yet for this note. Click{' '}
              <strong>Refresh Memories</strong> to extract decisions, people, sites, and reminders.
            </p>
          )}
        </section>
      )}

      {/* Property-Wide Recent Memory Feed */}
      {recentMemoryFeed.length > 0 && (
        <section className="bg-white border border-[#D9DDEC] rounded-md p-4 sm:p-5 space-y-3">
          <h2 className="text-sm font-bold text-[#1B2340]">Recent Memory Feed</h2>
          <div className="divide-y divide-[#E5E8F3]">
            {recentMemoryFeed.map((note) => (
              <div
                key={note.id}
                className="py-3 first:pt-0 last:pb-0 flex flex-col sm:flex-row sm:items-start justify-between gap-2"
              >
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-x-2 text-xs">
                    <button
                      type="button"
                      onClick={() => onSelectNote(note.id)}
                      className="font-bold text-[#2F3B69] hover:underline text-left"
                    >
                      {note.title}
                    </button>
                    <span className="text-[11px] text-[#5E698E]">
                      {note.category}
                      {note.memories.sitesMentioned.length > 0
                        ? ` · ${note.memories.sitesMentioned.slice(0, 3).join(', ')}`
                        : ''}
                    </span>
                  </div>
                  <p className="text-xs text-[#303B5E] leading-relaxed">
                    {[...note.memories.keyDecisions, ...note.memories.highlights]
                      .slice(0, 2)
                      .join(' · ')}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onSelectNote(note.id)}
                  className="text-xs font-semibold text-[#2F3B69] hover:underline shrink-0 inline-flex items-center gap-0.5 self-start"
                >
                  <span>Open</span>
                  <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
};

// =============================================================================
// 4. "Ask My Notes" Conversational Memory Search
// =============================================================================

export interface AskNotesTurn {
  id: string;
  question: string;
  answer: string;
  citedNoteIds: string[];
  followUpSuggestions: string[];
  timestampLabel: string;
}

interface AskNotesPanelProps {
  notes: FieldNote[];
  history: AskNotesTurn[];
  asking: boolean;
  onAskQuestion: (question: string) => Promise<void>;
  onOpenNote: (noteId: string) => void;
}

const STARTER_QUESTIONS = [
  'What follow-ups or contractor commitments are still open?',
  'Summarize recent notes mentioning specific sites or cabins.',
  'What decisions were agreed in our latest meetings?',
  'Are there any urgent maintenance or safety items mentioned?',
];

export const AskNotesPanel: React.FC<AskNotesPanelProps> = ({
  notes,
  history,
  asking,
  onAskQuestion,
  onOpenNote,
}) => {
  const [queryInput, setQueryInput] = useState<string>('');

  const noteLookup = useMemo(() => {
    const map = new Map<string, FieldNote>();
    for (const n of notes) map.set(n.id, n);
    return map;
  }, [notes]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = queryInput.trim();
    if (!q || asking) return;
    setQueryInput('');
    await onAskQuestion(q);
  };

  return (
    <div className="max-w-4xl mx-auto space-y-4">
      <div className="bg-white border border-[#D9DDEC] rounded-md p-4 sm:p-5 space-y-3">
        <div className="flex items-center gap-2">
          <MessageSquare className="w-4 h-4 text-[#2F3B69]" aria-hidden="true" />
          <h2 className="text-sm font-bold text-[#1B2340]">Ask My Notes</h2>
          <span className="text-xs text-[#5E698E] tabular-nums">
            · Searching {notes.length} {notes.length === 1 ? 'saved note' : 'saved notes'}
          </span>
        </div>
        <p className="text-xs text-[#5E698E]">
          Ask plain-English questions across your typed notes, voice transcripts, OCR&apos;d
          handwriting, memories, and reminders. Answers link directly back to the source notes.
        </p>

        <form onSubmit={(e) => void handleSubmit(e)} className="flex flex-col sm:flex-row gap-2">
          <input
            type="text"
            value={queryInput}
            onChange={(e) => setQueryInput(e.target.value)}
            maxLength={600}
            placeholder="e.g. What did the electrician quote for Cabin 4 or Site 24?"
            className="flex-1 h-10 px-3 rounded border border-[#D9DDEC] bg-[#F8F9FC] focus:bg-white focus:border-[#2F3B69] focus:outline-none text-sm text-[#1B2340]"
          />
          <button
            type="submit"
            disabled={asking || !queryInput.trim() || notes.length === 0}
            className="h-10 px-4 rounded bg-[#2F3B69] hover:bg-[#232D54] disabled:opacity-45 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 shrink-0"
          >
            <Send className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{asking ? 'Searching…' : 'Ask Notes'}</span>
          </button>
        </form>

        {history.length === 0 && (
          <div className="flex flex-wrap gap-2 pt-1">
            {STARTER_QUESTIONS.map((q) => (
              <button
                key={q}
                type="button"
                disabled={asking || notes.length === 0}
                onClick={() => void onAskQuestion(q)}
                className="text-left text-xs text-[#2F3B69] bg-[#F8F9FC] hover:bg-[#ECEDF7] border border-[#D9DDEC] rounded px-2.5 py-1.5 transition-colors disabled:opacity-45"
              >
                {q}
              </button>
            ))}
          </div>
        )}
      </div>

      {history.length > 0 && (
        <div className="space-y-3">
          {history.map((turn) => (
            <div
              key={turn.id}
              className="bg-white border border-[#D9DDEC] rounded-md p-4 space-y-3"
            >
              <div className="flex items-baseline justify-between gap-2 border-b border-[#E5E8F3] pb-2">
                <p className="text-sm font-bold text-[#1B2340]">{turn.question}</p>
                <span className="text-[11px] font-mono tabular-nums text-[#7B84A6] shrink-0">
                  {turn.timestampLabel}
                </span>
              </div>

              <div className="text-sm text-[#1B2340] leading-relaxed whitespace-pre-wrap">
                {turn.answer}
              </div>

              {turn.citedNoteIds.length > 0 && (
                <div className="pt-1 border-t border-[#E5E8F3] flex flex-wrap items-center gap-2 text-xs">
                  <span className="font-semibold text-[#5E698E]">Sources:</span>
                  {turn.citedNoteIds.map((id) => {
                    const matched = noteLookup.get(id);
                    if (!matched) return null;
                    return (
                      <button
                        key={id}
                        type="button"
                        onClick={() => onOpenNote(id)}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded border border-[#C2C8DF] bg-[#F8F9FC] hover:bg-[#ECEDF7] text-[#2F3B69] font-semibold"
                      >
                        <span>{matched.title}</span>
                        <ArrowUpRight className="w-3 h-3" aria-hidden="true" />
                      </button>
                    );
                  })}
                </div>
              )}

              {turn.followUpSuggestions.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 pt-1">
                  <span className="text-[11px] text-[#5E698E] mr-1">Follow up:</span>
                  {turn.followUpSuggestions.map((s) => (
                    <button
                      key={s}
                      type="button"
                      disabled={asking}
                      onClick={() => void onAskQuestion(s)}
                      className="text-[11px] text-[#2F3B69] hover:underline font-medium"
                    >
                      {s}
                    </button>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
