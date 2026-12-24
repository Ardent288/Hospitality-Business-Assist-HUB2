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
  'text-studio-accent-ink',
  'text-teal-700 dark:text-teal-400',
  'text-amber-700 dark:text-amber-400',
  'text-violet-700 dark:text-violet-400',
  'text-sky-700 dark:text-sky-400',
  'text-rose-700 dark:text-rose-400',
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
          <span className="font-bold text-studio-ink">Transcript</span>
          {segments.length > 0 && (
            <span className="text-[11px] text-studio-ink-muted tabular-nums">
              {uniqueSpeakers.size} {uniqueSpeakers.size === 1 ? 'speaker' : 'speakers'} ·{' '}
              {segments.length} turns
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          {segments.length > 0 && (
            <div className="inline-flex items-center p-0.5 rounded bg-studio-accent-tint border border-studio-border">
              <button
                type="button"
                onClick={() => setViewMode('timeline')}
                className={`h-6 px-2 rounded text-[11px] font-semibold transition-colors ${
                  viewMode === 'timeline'
                    ? 'bg-studio-surface text-studio-ink shadow-xs'
                    : 'text-studio-ink-secondary hover:text-studio-ink'
                }`}
              >
                Dialogue
              </button>
              <button
                type="button"
                onClick={() => setViewMode('raw')}
                className={`h-6 px-2 rounded text-[11px] font-semibold transition-colors ${
                  viewMode === 'raw'
                    ? 'bg-studio-surface text-studio-ink shadow-xs'
                    : 'text-studio-ink-secondary hover:text-studio-ink'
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
              className="h-7 px-2 rounded border border-studio-border bg-studio-surface hover:bg-studio-surface-hover text-[11px] font-semibold text-studio-ink inline-flex items-center gap-1"
            >
              {copied ? (
                <Check className="w-3 h-3 text-emerald-700 dark:text-emerald-400" aria-hidden="true" />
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
        <div className="flex flex-wrap items-center gap-2 text-[11px] text-studio-ink-muted pb-1 border-b border-studio-border">
          <span className="inline-flex items-center gap-1 font-medium text-studio-ink-secondary">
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
                    className="h-6 px-2 rounded border border-studio-accent bg-studio-surface text-xs text-studio-ink w-36 focus:outline-none"
                  />
                  <button
                    type="submit"
                    className="h-6 px-2 rounded bg-studio-accent text-white text-[11px] font-semibold"
                  >
                    Apply
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditingSpeaker(null)}
                    className="h-6 px-1.5 rounded border border-studio-border text-studio-ink-secondary text-[11px]"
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
        <div className="max-h-[300px] overflow-y-auto divide-y divide-studio-border border border-studio-border rounded bg-studio-surface">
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
                  <span className="text-[10px] font-mono tabular-nums text-studio-ink-muted">
                    {seg.timestamp}
                  </span>
                </div>
                <p className="text-studio-ink leading-relaxed whitespace-pre-wrap">{seg.text}</p>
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
          className="w-full p-3 rounded border border-studio-border bg-studio-surface text-xs text-studio-ink leading-relaxed focus:outline-none focus:border-studio-accent resize-y"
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
        <div className="flex items-center justify-between border-b border-studio-border pb-1.5">
          <h3 className={`text-xs font-bold ${accentTextClass}`}>
            {heading}{' '}
            <span className="font-mono tabular-nums font-normal text-studio-ink-muted">
              ({items.length})
            </span>
          </h3>
        </div>
        <div className="divide-y divide-studio-border bg-studio-surface border border-studio-border rounded-md">
          {items.map(({ noteId, noteTitle, reminder }) => {
            const effectiveDate = reminder.snoozedUntil || reminder.dueDate;
            const matchedFeature = reminder.siteRef
              ? matchParkFeatureFromSiteRef(reminder.siteRef)
              : null;
            const isPushing = pushingReminderId === reminder.id;
            const prioTextClass =
              reminder.priority === 'Urgent'
                ? 'text-red-700 dark:text-red-400 font-bold'
                : reminder.priority === 'High'
                ? 'text-orange-700 dark:text-orange-400 font-semibold'
                : 'text-studio-ink-muted';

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
                        ? 'bg-[#15803D] border-emerald-600 dark:border-emerald-500 text-white'
                        : 'bg-studio-surface border-studio-border-strong hover:border-studio-accent text-transparent'
                    }`}
                  >
                    <Check className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>

                  <div className="min-w-0 space-y-1">
                    <p
                      className={`text-sm leading-snug ${
                        reminder.completed
                          ? 'line-through text-studio-ink-muted'
                          : 'text-studio-ink font-medium'
                      }`}
                    >
                      {reminder.text}
                    </p>
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-studio-ink-muted tabular-nums">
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
                          <span className="font-mono text-teal-700 dark:text-teal-400 font-semibold">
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
                        className="text-studio-accent-ink hover:underline inline-flex items-center gap-0.5 font-medium"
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
                        className="h-7 px-2 rounded border border-studio-border bg-studio-muted/60 hover:bg-studio-muted text-[11px] font-semibold text-studio-ink inline-flex items-center gap-1"
                      >
                        <Clock className="w-3 h-3 text-studio-ink-muted" aria-hidden="true" />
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
                        className="h-7 px-2 rounded border border-studio-border bg-studio-muted/60 hover:bg-studio-muted text-[11px] font-semibold text-studio-ink"
                      >
                        +3d
                      </button>
                    </>
                  )}

                  <button
                    type="button"
                    onClick={() => downloadReminderIcs(reminder, noteTitle)}
                    title="Download calendar reminder (.ics) for Apple Calendar, Google Calendar, or Outlook"
                    className="h-7 px-2 rounded border border-studio-border bg-studio-surface hover:bg-studio-surface-hover text-[11px] font-semibold text-studio-ink inline-flex items-center gap-1"
                  >
                    <CalendarPlus className="w-3 h-3 text-sky-600 dark:text-sky-400" aria-hidden="true" />
                    <span>Calendar</span>
                  </button>

                  {reminder.pushedToMapNoteId ? (
                    <span className="h-7 px-2 text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 inline-flex items-center gap-1">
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
                      className="h-7 px-2 rounded border border-studio-border-strong bg-studio-muted/60 hover:bg-studio-muted disabled:opacity-50 text-[11px] font-semibold text-studio-accent-ink inline-flex items-center gap-1"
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
                    className="h-7 w-7 rounded border border-studio-border bg-studio-surface hover:bg-red-50 dark:hover:bg-red-950/50 hover:border-red-300 dark:hover:border-red-700 text-studio-ink-muted hover:text-red-700 dark:hover:text-red-400 inline-flex items-center justify-center"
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
      <div className="bg-studio-surface border border-studio-border rounded-md p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-0.5">
          <div className="flex items-center gap-2">
            <Bell className="w-4 h-4 text-studio-accent-ink" aria-hidden="true" />
            <h2 className="text-sm font-bold text-studio-ink">Stay Ahead · Follow-Up Reminders</h2>
          </div>
          <p className="text-xs text-studio-ink-muted tabular-nums">
            {openCount} open · {buckets.overdue.length} overdue · {buckets.dueToday.length} due
            today · {buckets.completed.length} completed
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center p-0.5 rounded bg-studio-accent-tint border border-studio-border">
            <button
              type="button"
              onClick={() => setScope('all')}
              className={`h-7 px-2.5 rounded text-xs font-semibold transition-colors ${
                scope === 'all'
                  ? 'bg-studio-surface text-studio-ink shadow-xs'
                  : 'text-studio-ink-secondary hover:text-studio-ink'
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
                  ? 'bg-studio-surface text-studio-ink shadow-xs'
                  : 'text-studio-ink-secondary hover:text-studio-ink'
              }`}
            >
              Current Note
            </button>
          </div>

          <button
            type="button"
            onClick={() => setShowAddForm((v) => !v)}
            disabled={!activeNote}
            className="h-8 px-3 rounded bg-studio-accent hover:bg-studio-accent-hover disabled:opacity-40 text-white text-xs font-semibold inline-flex items-center gap-1.5"
          >
            <Plus className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Add Reminder</span>
          </button>
        </div>
      </div>

      {showAddForm && activeNote && (
        <form
          onSubmit={(e) => void handleCreateSubmit(e)}
          className="bg-studio-surface border border-studio-border rounded-md p-4 space-y-3"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-studio-ink">
              New Reminder on “{activeNote.title}”
            </span>
            <button
              type="button"
              onClick={() => setShowAddForm(false)}
              className="text-xs text-studio-ink-muted hover:text-studio-ink"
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
            className="w-full h-9 px-3 rounded border border-studio-border text-xs text-studio-ink focus:outline-none focus:border-studio-accent"
          />
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
            <input
              type="date"
              aria-label="Due date"
              value={newDueDate}
              onChange={(e) => setNewDueDate(e.target.value)}
              className="h-8 px-2.5 rounded border border-studio-border text-xs text-studio-ink"
            />
            <select
              aria-label="Priority"
              value={newPriority}
              onChange={(e) => setNewPriority(e.target.value as NoteReminderPriority)}
              className="h-8 px-2 rounded border border-studio-border text-xs text-studio-ink bg-studio-surface"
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
              className="h-8 px-2.5 rounded border border-studio-border text-xs text-studio-ink"
            />
            <input
              type="text"
              maxLength={80}
              value={newAssignee}
              onChange={(e) => setNewAssignee(e.target.value)}
              placeholder="Owner / Contractor"
              className="h-8 px-2.5 rounded border border-studio-border text-xs text-studio-ink"
            />
          </div>
          <div className="flex justify-end">
            <button
              type="submit"
              disabled={adding || !newText.trim()}
              className="h-8 px-4 rounded bg-studio-accent hover:bg-studio-accent-hover disabled:opacity-45 text-white text-xs font-semibold"
            >
              {adding ? 'Saving…' : 'Save Reminder'}
            </button>
          </div>
        </form>
      )}

      {openCount === 0 && buckets.completed.length === 0 ? (
        <div className="bg-studio-surface border border-studio-border rounded-md p-8 text-center space-y-2">
          <p className="text-sm font-bold text-studio-ink">No reminders extracted yet</p>
          <p className="text-xs text-studio-ink-muted max-w-md mx-auto">
            Record a conversation or run <strong>Analyze &amp; Extract Memories</strong> on any
            note—commitments, follow-ups, and dates will appear here automatically ready to check
            off, snooze, add to calendar, or send to the Park Planning Map.
          </p>
        </div>
      ) : (
        <div className="space-y-5">
          {renderGroup('Overdue', buckets.overdue, 'text-red-700 dark:text-red-400')}
          {renderGroup('Due Today', buckets.dueToday, 'text-amber-700 dark:text-amber-400')}
          {renderGroup('Upcoming', buckets.upcoming, 'text-studio-ink')}
          {renderGroup('Unscheduled Follow-Ups', buckets.unscheduled, 'text-studio-ink-secondary')}

          {buckets.completed.length > 0 && (
            <div className="pt-2">
              <button
                type="button"
                onClick={() => setShowCompleted((v) => !v)}
                className="text-xs font-semibold text-studio-ink-secondary hover:text-studio-ink"
              >
                {showCompleted
                  ? `Hide Completed (${buckets.completed.length})`
                  : `Show Completed (${buckets.completed.length})`}
              </button>
              {showCompleted && (
                <div className="mt-2">
                  {renderGroup('Completed', buckets.completed, 'text-emerald-700 dark:text-emerald-400')}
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
      <section className="bg-studio-surface border border-studio-border rounded-md p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-0.5">
            <h2 className="text-sm font-bold text-studio-ink">
              Daily &amp; Weekly Operational Digest
            </h2>
            <p className="text-xs text-studio-ink-muted">
              Roll up everything captured across voice memos, typed notes, and sketches into one
              handover brief.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center p-0.5 rounded bg-studio-accent-tint border border-studio-border">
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
                      ? 'bg-studio-surface text-studio-ink shadow-xs'
                      : 'text-studio-ink-secondary hover:text-studio-ink'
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
              className="h-8 px-3.5 rounded bg-studio-accent hover:bg-studio-accent-hover disabled:opacity-45 text-white text-xs font-semibold inline-flex items-center gap-1.5"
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
          <div className="border-t border-studio-border pt-4 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="space-y-1">
                <p className="text-[11px] font-semibold text-studio-ink-muted tabular-nums">
                  {digest.rangeLabel} · Synthesised from {digest.noteCount}{' '}
                  {digest.noteCount === 1 ? 'note' : 'notes'}
                </p>
                <h3 className="text-base font-bold text-studio-ink">{digest.headline}</h3>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={onCopyDigest}
                  className="h-7 px-2.5 rounded border border-studio-border bg-studio-surface hover:bg-studio-surface-hover text-xs font-semibold text-studio-ink inline-flex items-center gap-1"
                >
                  {copiedDigest ? (
                    <Check className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" aria-hidden="true" />
                  ) : (
                    <ClipboardCopy className="w-3.5 h-3.5" aria-hidden="true" />
                  )}
                  <span>{copiedDigest ? 'Copied' : 'Copy Brief'}</span>
                </button>
                <button
                  type="button"
                  onClick={onSaveDigestAsNote}
                  className="h-7 px-2.5 rounded border border-studio-border-strong bg-studio-muted/60 hover:bg-studio-muted text-xs font-semibold text-studio-accent-ink inline-flex items-center gap-1"
                >
                  <FileText className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Save as Note</span>
                </button>
              </div>
            </div>

            <p className="text-sm text-studio-ink leading-relaxed">{digest.executiveBrief}</p>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-1">
              {digest.topDecisions.length > 0 && (
                <div className="space-y-1.5">
                  <h4 className="text-xs font-bold text-studio-ink">Key Decisions</h4>
                  <ul className="space-y-1 text-xs text-studio-ink-secondary list-disc pl-4">
                    {digest.topDecisions.map((d, i) => (
                      <li key={i}>{d}</li>
                    ))}
                  </ul>
                </div>
              )}
              {digest.openFollowUps.length > 0 && (
                <div className="space-y-1.5">
                  <h4 className="text-xs font-bold text-studio-ink">Open Follow-Ups</h4>
                  <ul className="space-y-1 text-xs text-studio-ink-secondary list-disc pl-4">
                    {digest.openFollowUps.map((f, i) => (
                      <li key={i}>{f}</li>
                    ))}
                  </ul>
                </div>
              )}
              {digest.activeSites.length > 0 && (
                <div className="space-y-1.5">
                  <h4 className="text-xs font-bold text-studio-ink">Sites &amp; Areas Mentioned</h4>
                  <p className="text-xs text-studio-ink-secondary font-mono leading-relaxed">
                    {digest.activeSites.join(' · ')}
                  </p>
                </div>
              )}
              {digest.patterns.length > 0 && (
                <div className="space-y-1.5">
                  <h4 className="text-xs font-bold text-studio-ink">Patterns &amp; Watch-Items</h4>
                  <ul className="space-y-1 text-xs text-studio-ink-secondary list-disc pl-4">
                    {digest.patterns.map((p, i) => (
                      <li key={i}>{p}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          </div>
        ) : (
          <p className="text-xs text-studio-ink-muted border-t border-studio-border pt-3">
            Choose a timeframe above and click <strong>Generate Digest</strong> to build an
            end-of-day or weekly handover brief from your notes.
          </p>
        )}
      </section>

      {/* Active Note Structured Memory Cards */}
      {activeNote && (
        <section className="bg-studio-surface border border-studio-border rounded-md p-4 sm:p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-studio-ink">
                Memories from “{activeNote.title}”
              </h2>
              <p className="text-xs text-studio-ink-muted">
                Decisions, people, sites, and key details extracted automatically.
              </p>
            </div>
            <button
              type="button"
              disabled={analyzing}
              onClick={onRunFullAnalysis}
              className="h-8 px-3 rounded border border-studio-border-strong bg-studio-muted/60 hover:bg-studio-muted disabled:opacity-45 text-xs font-semibold text-studio-accent-ink inline-flex items-center gap-1.5"
            >
              <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{analyzing ? 'Extracting…' : 'Refresh Memories'}</span>
            </button>
          </div>

          {hasMemories ? (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 border-t border-studio-border pt-3">
              <div className="space-y-1">
                <h3 className="text-xs font-bold text-studio-ink">Key Decisions</h3>
                {activeMemories.keyDecisions.length > 0 ? (
                  <ul className="space-y-1 text-xs text-studio-ink-secondary list-disc pl-4">
                    {activeMemories.keyDecisions.map((item, i) => (
                      <li key={i}>{item}</li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-xs text-studio-ink-muted">None recorded in this note.</p>
                )}
              </div>

              <div className="space-y-1">
                <h3 className="text-xs font-bold text-studio-ink">Highlights &amp; Key Facts</h3>
                {activeMemories.highlights.length > 0 ? (
                  <ul className="space-y-1 text-xs text-studio-ink-secondary list-disc pl-4">
                    {activeMemories.highlights.map((item, i) => (
                      <li key={i}>{item}</li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-xs text-studio-ink-muted">None recorded in this note.</p>
                )}
              </div>

              <div className="space-y-1">
                <h3 className="text-xs font-bold text-studio-ink">People &amp; Contractors</h3>
                <p className="text-xs text-studio-ink-secondary">
                  {activeMemories.peopleMentioned.length > 0
                    ? activeMemories.peopleMentioned.join(' · ')
                    : 'None detected.'}
                </p>
              </div>

              <div className="space-y-1">
                <h3 className="text-xs font-bold text-studio-ink">Sites &amp; Locations</h3>
                <p className="text-xs font-mono text-teal-700 dark:text-teal-400">
                  {activeMemories.sitesMentioned.length > 0
                    ? activeMemories.sitesMentioned.join(' · ')
                    : 'None detected.'}
                </p>
              </div>
            </div>
          ) : (
            <p className="text-xs text-studio-ink-muted border-t border-studio-border pt-3">
              No structured memories extracted yet for this note. Click{' '}
              <strong>Refresh Memories</strong> to extract decisions, people, sites, and reminders.
            </p>
          )}
        </section>
      )}

      {/* Property-Wide Recent Memory Feed */}
      {recentMemoryFeed.length > 0 && (
        <section className="bg-studio-surface border border-studio-border rounded-md p-4 sm:p-5 space-y-3">
          <h2 className="text-sm font-bold text-studio-ink">Recent Memory Feed</h2>
          <div className="divide-y divide-studio-border">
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
                      className="font-bold text-studio-accent-ink hover:underline text-left"
                    >
                      {note.title}
                    </button>
                    <span className="text-[11px] text-studio-ink-muted">
                      {note.category}
                      {note.memories.sitesMentioned.length > 0
                        ? ` · ${note.memories.sitesMentioned.slice(0, 3).join(', ')}`
                        : ''}
                    </span>
                  </div>
                  <p className="text-xs text-studio-ink-secondary leading-relaxed">
                    {[...note.memories.keyDecisions, ...note.memories.highlights]
                      .slice(0, 2)
                      .join(' · ')}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onSelectNote(note.id)}
                  className="text-xs font-semibold text-studio-accent-ink hover:underline shrink-0 inline-flex items-center gap-0.5 self-start"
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
      <div className="bg-studio-surface border border-studio-border rounded-md p-4 sm:p-5 space-y-3">
        <div className="flex items-center gap-2">
          <MessageSquare className="w-4 h-4 text-studio-accent-ink" aria-hidden="true" />
          <h2 className="text-sm font-bold text-studio-ink">Ask My Notes</h2>
          <span className="text-xs text-studio-ink-muted tabular-nums">
            · Searching {notes.length} {notes.length === 1 ? 'saved note' : 'saved notes'}
          </span>
        </div>
        <p className="text-xs text-studio-ink-muted">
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
            className="flex-1 h-10 px-3 rounded border border-studio-border bg-studio-muted/60 focus:bg-white focus:border-studio-accent focus:outline-none text-sm text-studio-ink"
          />
          <button
            type="submit"
            disabled={asking || !queryInput.trim() || notes.length === 0}
            className="h-10 px-4 rounded bg-studio-accent hover:bg-studio-accent-hover disabled:opacity-45 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 shrink-0"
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
                className="text-left text-xs text-studio-accent-ink bg-studio-muted/60 hover:bg-studio-muted border border-studio-border rounded px-2.5 py-1.5 transition-colors disabled:opacity-45"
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
              className="bg-studio-surface border border-studio-border rounded-md p-4 space-y-3"
            >
              <div className="flex items-baseline justify-between gap-2 border-b border-studio-border pb-2">
                <p className="text-sm font-bold text-studio-ink">{turn.question}</p>
                <span className="text-[11px] font-mono tabular-nums text-studio-ink-muted shrink-0">
                  {turn.timestampLabel}
                </span>
              </div>

              <div className="text-sm text-studio-ink leading-relaxed whitespace-pre-wrap">
                {turn.answer}
              </div>

              {turn.citedNoteIds.length > 0 && (
                <div className="pt-1 border-t border-studio-border flex flex-wrap items-center gap-2 text-xs">
                  <span className="font-semibold text-studio-ink-muted">Sources:</span>
                  {turn.citedNoteIds.map((id) => {
                    const matched = noteLookup.get(id);
                    if (!matched) return null;
                    return (
                      <button
                        key={id}
                        type="button"
                        onClick={() => onOpenNote(id)}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded border border-studio-border-strong bg-studio-muted/60 hover:bg-studio-muted text-studio-accent-ink font-semibold"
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
                  <span className="text-[11px] text-studio-ink-muted mr-1">Follow up:</span>
                  {turn.followUpSuggestions.map((s) => (
                    <button
                      key={s}
                      type="button"
                      disabled={asking}
                      onClick={() => void onAskQuestion(s)}
                      className="text-[11px] text-studio-accent-ink hover:underline font-medium"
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
