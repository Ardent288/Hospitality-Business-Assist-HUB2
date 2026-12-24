import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDownToLine,
  Bell,
  BookOpen,
  CalendarPlus,
  Check,
  CheckCircle2,
  ClipboardCopy,
  Download,
  FileAudio,
  FileText,
  Heading2,
  ListChecks,
  MapPin,
  Maximize2,
  MessageSquare,
  Mic,
  MicOff,
  Minimize2,
  NotebookPen,
  PanelLeft,
  Pause,
  PenTool,
  Pin,
  PinOff,
  Play,
  Plus,
  Save,
  Search,
  ShieldCheck,
  Sparkles,
  Square,
  Trash2,
  Upload,
  Wand2,
  X,
} from 'lucide-react';
import { useSecurityContext } from '../context/SecurityContextProvider';
import { useRecording, formatElapsed as formatGlobalElapsed } from '../context/RecordingContextProvider';
import {
  EMPTY_NOTE_MEMORIES,
  FIELD_NOTE_CATEGORIES,
  fieldNotesService,
  MAX_TEXT_CONTENT_LENGTH,
  matchParkFeatureFromSiteRef,
  NOTE_SUMMARY_TEMPLATES,
  parseTranscriptToSegments,
  segmentsToTranscript,
  downloadReminderIcs,
  type FieldNote,
  type FieldNoteCategory,
  type NoteAiMode,
  type NoteDigestResult,
  type NoteMemories,
  type NotePaperStyle,
  type NoteReminder,
  type NoteReminderPriority,
  type NoteSpeakerSegment,
  type NoteSummaryTemplate,
} from '../services/fieldNotesService';
import { getHobartTodayIso, parkPlanningService } from '../services/parkPlanningService';
import {
  DIRECT_TRANSCRIBE_THRESHOLD_BYTES,
  MAX_AUDIO_UPLOAD_BYTES,
  transcribeAudioBlobWithAutoChunking,
} from '../utils/audioChunkTranscriber';
import { NotesCanvasPad } from './NotesCanvasPad';
import {
  AskNotesPanel,
  MemoriesAndDigestPanel,
  RemindersQueuePanel,
  SpeakerTranscriptPanel,
  type AskNotesTurn,
} from './NotesMemoryPanels';

type WorkspaceSection = 'studio' | 'reminders' | 'memories' | 'ask';
type EditorLayoutTab = 'all' | 'type' | 'draw' | 'voice';

function formatElapsed(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function formatShortDate(iso: string): string {
  try {
    return new Date(iso).toLocaleString('en-AU', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const idx = result.indexOf(',');
      resolve(idx >= 0 ? result.slice(idx + 1) : result);
    };
    reader.onerror = () => reject(new Error('Failed to read audio recording.'));
    reader.readAsDataURL(blob);
  });
}

function selectSupportedAudioMime(): string {
  if (typeof MediaRecorder === 'undefined') return 'audio/webm';
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/mp4',
    'audio/ogg;codecs=opus',
    'audio/ogg',
  ];
  for (const mime of candidates) {
    if (MediaRecorder.isTypeSupported(mime)) {
      return mime;
    }
  }
  return '';
}

function triggerTextDownload(
  fileName: string,
  content: string,
  mime = 'text/markdown;charset=utf-8'
): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function isDefaultAutoTitle(title: string): boolean {
  const t = title.trim();
  return (
    !t ||
    t === 'Untitled Note' ||
    t === 'Untitled Field Note' ||
    /^Field Note\s*[—-]/i.test(t) ||
    /^Voice Capture\s*[—-]/i.test(t)
  );
}

export const NotesWorkspaceView: React.FC = () => {
  const { activeIdentity, activePropertyId, activeProperty, firebaseUser } = useSecurityContext();

  const [notes, setNotes] = useState<FieldNote[]>(() =>
    fieldNotesService.loadCachedNotes(activePropertyId)
  );
  const [selectedNoteId, setSelectedNoteId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [categoryFilter, setCategoryFilter] = useState<string>('All');
  const [mobileListOpen, setMobileListOpen] = useState<boolean>(false);
  const [workspaceSection, setWorkspaceSection] = useState<WorkspaceSection>('studio');
  const [editorTab, setEditorTab] = useState<EditorLayoutTab>('all');

  // Active note draft state
  const [titleDraft, setTitleDraft] = useState<string>('');
  const [categoryDraft, setCategoryDraft] = useState<FieldNoteCategory>('General');
  const [siteRefDraft, setSiteRefDraft] = useState<string>('');
  const [textDraft, setTextDraft] = useState<string>('');
  const [transcriptDraft, setTranscriptDraft] = useState<string>('');
  const [speakerSegmentsDraft, setSpeakerSegmentsDraft] = useState<NoteSpeakerSegment[]>([]);
  const [summaryDraft, setSummaryDraft] = useState<string>('');
  const [summaryTemplateDraft, setSummaryTemplateDraft] =
    useState<NoteSummaryTemplate>('quick_recap');
  const [memoriesDraft, setMemoriesDraft] = useState<NoteMemories>(EMPTY_NOTE_MEMORIES);
  const [remindersDraft, setRemindersDraft] = useState<NoteReminder[]>([]);
  const [drawingDraft, setDrawingDraft] = useState<string>('');
  const [paperStyleDraft, setPaperStyleDraft] = useState<NotePaperStyle>('ruled');
  const [pinnedDraft, setPinnedDraft] = useState<boolean>(false);

  const [dirty, setDirty] = useState<boolean>(false);
  const [saving, setSaving] = useState<boolean>(false);
  const [lastSavedLabel, setLastSavedLabel] = useState<string>('');
  const [confirmDeleteNote, setConfirmDeleteNote] = useState<boolean>(false);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ tone: 'success' | 'info' | 'error'; text: string } | null>(
    null
  );
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [showChecklistPreview, setShowChecklistPreview] = useState<boolean>(false);
  const [typedAutoGrow, setTypedAutoGrow] = useState<boolean>(true);
  const [typedPadExtraHeight, setTypedPadExtraHeight] = useState<number>(0);
  const [newChecklistItemDraft, setNewChecklistItemDraft] = useState<string>('');

  // Fieldy Capture Pipeline preferences
  const [autoProcessOnStop, setAutoProcessOnStop] = useState<boolean>(true);
  const [discardAudioAfterTranscribe, setDiscardAudioAfterTranscribe] = useState<boolean>(true);
  // Audio recording & transcription state via global persistent RecordingContext
  const {
    isRecording,
    isRecordingPaused,
    recordingSeconds,
    micLevel,
    recordedBlob,
    recordedMime,
    recordedAudioUrl,
    recordedFileLabel,
    transcribing,
    pipelineStage,
    setTranscribing,
    setPipelineStage,
    setActiveNoteId: setGlobalActiveNoteId,
    startRecording: startGlobalRecording,
    pauseResumeRecording: pauseResumeGlobalRecording,
    stopRecording: stopGlobalRecording,
    clearRecordedAudio,
    setRecordedBlob,
    setRecordedMime,
    setRecordedAudioUrl,
    setRecordedFileLabel,
  } = useRecording();

  const [analyzing, setAnalyzing] = useState<boolean>(false);
  const [aiBusyMode, setAiBusyMode] = useState<NoteAiMode | null>(null);

  // Reminders / Park Map push state
  const [pushingReminderId, setPushingReminderId] = useState<string | null>(null);

  // Ask My Notes & Digest state
  const [askHistory, setAskHistory] = useState<AskNotesTurn[]>([]);
  const [askingNotes, setAskingNotes] = useState<boolean>(false);
  const [digest, setDigest] = useState<NoteDigestResult | null>(null);
  const [digestLoading, setDigestLoading] = useState<boolean>(false);
  const [digestRange, setDigestRange] = useState<'today' | 'week' | 'month' | 'all'>('today');

  const audioFileInputRef = useRef<HTMLInputElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const autoSaveTimerRef = useRef<number | null>(null);
  const loadedNoteIdRef = useRef<string | null>(null);
  const autoProcessOnStopRef = useRef<boolean>(autoProcessOnStop);
  const discardAudioRef = useRef<boolean>(discardAudioAfterTranscribe);

  useEffect(() => {
    autoProcessOnStopRef.current = autoProcessOnStop;
  }, [autoProcessOnStop]);

  useEffect(() => {
    discardAudioRef.current = discardAudioAfterTranscribe;
  }, [discardAudioAfterTranscribe]);

  // Subscribe to Firestore notes for the active property
  useEffect(() => {
    setNotes(fieldNotesService.loadCachedNotes(activePropertyId));
    setSyncError(null);
    const unsub = fieldNotesService.subscribeNotes(
      activePropertyId,
      (nextNotes) => {
        setNotes(nextNotes);
        setSyncError(null);
      },
      (err) => {
        setSyncError(err.message);
      }
    );
    return () => unsub();
  }, [activePropertyId]);

  // Select first note automatically when list loads and none selected
  useEffect(() => {
    if (!selectedNoteId && notes.length > 0) {
      setSelectedNoteId(notes[0].id);
    } else if (selectedNoteId && notes.length > 0 && !notes.some((n) => n.id === selectedNoteId)) {
      setSelectedNoteId(notes[0].id);
    }
  }, [notes, selectedNoteId]);

  const activeNote = useMemo(
    () => notes.find((n) => n.id === selectedNoteId) ?? null,
    [notes, selectedNoteId]
  );

  // Hydrate editor drafts when switching notes
  useEffect(() => {
    if (!activeNote) {
      loadedNoteIdRef.current = null;
      return;
    }
    if (loadedNoteIdRef.current === activeNote.id) {
      return;
    }
    loadedNoteIdRef.current = activeNote.id;
    setTitleDraft(activeNote.title);
    setCategoryDraft(activeNote.category);
    setSiteRefDraft(activeNote.siteRef);
    setTextDraft(activeNote.textContent);
    setTranscriptDraft(activeNote.transcript);
    setSpeakerSegmentsDraft(activeNote.speakerSegments);
    setSummaryDraft(activeNote.aiSummary);
    setSummaryTemplateDraft(activeNote.summaryTemplate);
    setMemoriesDraft(activeNote.memories);
    setRemindersDraft(activeNote.reminders);
    setDrawingDraft(activeNote.drawingImageDataUrl);
    setPaperStyleDraft(activeNote.paperStyle);
    setPinnedDraft(activeNote.pinned);
    setDirty(false);
    setConfirmDeleteNote(false);
    setTypedPadExtraHeight(0);
    setNewChecklistItemDraft('');
    setLastSavedLabel(`Saved ${formatShortDate(activeNote.updatedAt)}`);
  }, [activeNote]);

  // Auto-grow or manually size the Typed Notes pad so longer notes expand cleanly
  useEffect(() => {
    const el = textareaRef.current;
    if (!el || showChecklistPreview) return;
    const baseMinHeight = editorTab === 'type' ? 420 : 220;
    const targetMinHeight = baseMinHeight + typedPadExtraHeight;
    if (typedAutoGrow) {
      el.style.height = 'auto';
      el.style.height = `${Math.max(targetMinHeight, el.scrollHeight + 28)}px`;
    } else {
      el.style.height = `${targetMinHeight}px`;
    }
  }, [textDraft, typedAutoGrow, typedPadExtraHeight, editorTab, showChecklistPreview, selectedNoteId]);

  const typedNoteStats = useMemo(() => {
    const trimmed = textDraft.trim();
    const words = trimmed ? trimmed.split(/\s+/).length : 0;
    const lines = textDraft ? textDraft.split('\n').length : 0;
    return {
      words,
      lines,
      chars: textDraft.length,
    };
  }, [textDraft]);

  const handleExtendTypedPad = useCallback(() => {
    setShowChecklistPreview(false);
    setTypedPadExtraHeight((prev) => Math.min(2400, prev + 240));
    window.setTimeout(() => {
      const el = textareaRef.current;
      if (!el) return;
      el.focus();
      const end = el.value.length;
      el.setSelectionRange(end, end);
    }, 20);
  }, []);

  const handleAddChecklistItem = useCallback(
    (e: React.FormEvent) => {
      e.preventDefault();
      const cleaned = newChecklistItemDraft.trim();
      if (!cleaned) return;
      setTextDraft((prev) => {
        const prefix = prev.trim().length > 0 ? (prev.endsWith('\n') ? '' : '\n') : '';
        return `${prev}${prefix}- [ ] ${cleaned}`.slice(0, MAX_TEXT_CONTENT_LENGTH);
      });
      setNewChecklistItemDraft('');
      setDirty(true);
    },
    [newChecklistItemDraft]
  );

  // Cleanup timers on unmount
  useEffect(() => {
    return () => {
      if (autoSaveTimerRef.current !== null) window.clearTimeout(autoSaveTimerRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const persistCurrentNote = useCallback(
    async (
      silent = false,
      overrides?: {
        noteId?: string;
        title?: string;
        category?: FieldNoteCategory;
        siteRef?: string;
        textContent?: string;
        transcript?: string;
        speakerSegments?: NoteSpeakerSegment[];
        aiSummary?: string;
        summaryTemplate?: NoteSummaryTemplate;
        memories?: NoteMemories;
        reminders?: NoteReminder[];
        drawingImageDataUrl?: string;
        paperStyle?: NotePaperStyle;
        pinned?: boolean;
      }
    ) => {
      const targetId = overrides?.noteId ?? activeNote?.id;
      if (!targetId || !firebaseUser) return;
      setSaving(true);
      try {
        await fieldNotesService.updateNote(
          targetId,
          {
            title: overrides?.title ?? titleDraft,
            category: overrides?.category ?? categoryDraft,
            siteRef: overrides?.siteRef ?? siteRefDraft,
            textContent: overrides?.textContent ?? textDraft,
            transcript: overrides?.transcript ?? transcriptDraft,
            speakerSegments: overrides?.speakerSegments ?? speakerSegmentsDraft,
            aiSummary: overrides?.aiSummary ?? summaryDraft,
            summaryTemplate: overrides?.summaryTemplate ?? summaryTemplateDraft,
            memories: overrides?.memories ?? memoriesDraft,
            reminders: overrides?.reminders ?? remindersDraft,
            drawingImageDataUrl: overrides?.drawingImageDataUrl ?? drawingDraft,
            paperStyle: overrides?.paperStyle ?? paperStyleDraft,
            pinned: overrides?.pinned ?? pinnedDraft,
          },
          firebaseUser
        );
        setDirty(false);
        setLastSavedLabel(
          `Saved ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
        );
        if (!silent) {
          setNotice({ tone: 'success', text: 'Note saved to Cloud.' });
        }
      } catch (err) {
        setNotice({
          tone: 'error',
          text: err instanceof Error ? err.message : 'Unable to save note right now.',
        });
      } finally {
        setSaving(false);
      }
    },
    [
      activeNote,
      firebaseUser,
      titleDraft,
      categoryDraft,
      siteRefDraft,
      textDraft,
      transcriptDraft,
      speakerSegmentsDraft,
      summaryDraft,
      summaryTemplateDraft,
      memoriesDraft,
      remindersDraft,
      drawingDraft,
      paperStyleDraft,
      pinnedDraft,
    ]
  );

  // Debounced auto-save when dirty
  useEffect(() => {
    if (!dirty || !activeNote || !firebaseUser) return;
    if (autoSaveTimerRef.current !== null) {
      window.clearTimeout(autoSaveTimerRef.current);
    }
    autoSaveTimerRef.current = window.setTimeout(() => {
      void persistCurrentNote(true);
    }, 1500);

    return () => {
      if (autoSaveTimerRef.current !== null) {
        window.clearTimeout(autoSaveTimerRef.current);
      }
    };
  }, [dirty, activeNote, firebaseUser, persistCurrentNote]);

  const handleCreateNote = async (
    presetCategory: FieldNoteCategory = 'General',
    customTitle?: string,
    initialText?: string
  ): Promise<FieldNote | null> => {
    if (!firebaseUser) {
      setNotice({ tone: 'error', text: 'Sign in with Google to create and save notes.' });
      return null;
    }
    if (dirty && activeNote) {
      await persistCurrentNote(true);
    }
    try {
      const todayLabel = new Date().toLocaleDateString('en-AU', {
        day: '2-digit',
        month: 'short',
      });
      const created = await fieldNotesService.createNote(
        {
          propertyId: activePropertyId,
          title: customTitle || `Field Note — ${todayLabel}`,
          category: presetCategory,
          textContent: initialText ?? '',
          summaryTemplate: summaryTemplateDraft,
          paperStyle: 'ruled',
        },
        firebaseUser,
        activeIdentity.name
      );
      loadedNoteIdRef.current = null;
      setSelectedNoteId(created.id);
      setWorkspaceSection('studio');
      setMobileListOpen(false);
      return created;
    } catch (err) {
      setNotice({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Unable to create note.',
      });
      return null;
    }
  };

  const handleSelectNote = async (noteId: string, openInStudio = true) => {
    if (openInStudio) {
      setWorkspaceSection('studio');
    }
    if (noteId === selectedNoteId) {
      setMobileListOpen(false);
      return;
    }
    if (dirty && activeNote) {
      await persistCurrentNote(true);
    }
    loadedNoteIdRef.current = null;
    setSelectedNoteId(noteId);
    setMobileListOpen(false);
  };

  const handleDeleteActiveNote = async () => {
    if (!activeNote) return;
    try {
      const deletedId = activeNote.id;
      await fieldNotesService.deleteNote(deletedId);
      setConfirmDeleteNote(false);
      setDirty(false);
      loadedNoteIdRef.current = null;
      const remaining = notes.filter((n) => n.id !== deletedId);
      setSelectedNoteId(remaining[0]?.id ?? null);
      setNotice({ tone: 'info', text: 'Note deleted.' });
    } catch (err) {
      setNotice({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Unable to delete note.',
      });
    }
  };

  const handleInsertSnippet = (snippet: string) => {
    const el = textareaRef.current;
    if (!el) {
      setTextDraft((prev) => `${prev}${prev && !prev.endsWith('\n') ? '\n' : ''}${snippet}`);
      setDirty(true);
      return;
    }
    const start = el.selectionStart ?? textDraft.length;
    const end = el.selectionEnd ?? textDraft.length;
    const next = `${textDraft.slice(0, start)}${snippet}${textDraft.slice(end)}`;
    setTextDraft(next);
    setDirty(true);
    requestAnimationFrame(() => {
      el.focus();
      const pos = start + snippet.length;
      el.setSelectionRange(pos, pos);
    });
  };

  const toggleChecklistLine = (lineIndex: number) => {
    const lines = textDraft.split('\n');
    const line = lines[lineIndex];
    if (typeof line !== 'string') return;
    if (/^\s*-\s*\[\s\]\s*/.test(line)) {
      lines[lineIndex] = line.replace(/^(\s*-\s*)\[\s\]/, '$1[x]');
    } else if (/^\s*-\s*\[[xX]\]\s*/.test(line)) {
      lines[lineIndex] = line.replace(/^(\s*-\s*)\[[xX]\]/, '$1[ ]');
    }
    setTextDraft(lines.join('\n'));
    setDirty(true);
  };

  // --- Full Fieldy Analysis (Auto-Title + Summary Template + Memories + Reminders) ---
  const runFullFieldyAnalysis = useCallback(
    async (opts?: {
      noteId?: string;
      transcriptOverride?: string;
      segmentsOverride?: NoteSpeakerSegment[];
      templateOverride?: NoteSummaryTemplate;
    }) => {
      const effectiveTranscript = opts?.transcriptOverride ?? transcriptDraft;
      const effectiveTemplate = opts?.templateOverride ?? summaryTemplateDraft;
      const effectiveSegments = opts?.segmentsOverride ?? speakerSegmentsDraft;

      if (!textDraft.trim() && !effectiveTranscript.trim() && !drawingDraft) {
        setNotice({
          tone: 'error',
          text: 'Record audio, type notes, or draw a sketch before running AI analysis.',
        });
        return;
      }

      setAnalyzing(true);
      setPipelineStage('Extracting summary, memories & reminders…');
      try {
        const result = await fieldNotesService.analyzeNote({
          userId: activeIdentity.id,
          propertyId: activePropertyId,
          title: titleDraft,
          textContent: textDraft,
          transcript: effectiveTranscript,
          drawingImageBase64: drawingDraft || undefined,
          template: effectiveTemplate,
        });

        const nextTitle =
          result.suggestedTitle && isDefaultAutoTitle(titleDraft)
            ? result.suggestedTitle
            : titleDraft;
        const nextCategory =
          categoryDraft === 'General' && result.detectedCategory !== 'General'
            ? result.detectedCategory
            : categoryDraft;
        const nextSiteRef = !siteRefDraft.trim() && result.detectedSiteRef
          ? result.detectedSiteRef
          : siteRefDraft;

        // Merge newly extracted reminders without duplicating existing ones
        const existingKeys = new Set(
          remindersDraft.map((r) => r.text.trim().toLowerCase())
        );
        const mergedReminders = [...remindersDraft];
        for (const r of result.reminders) {
          const key = r.text.trim().toLowerCase();
          if (!existingKeys.has(key) && mergedReminders.length < 25) {
            existingKeys.add(key);
            mergedReminders.push(r);
          }
        }

        setTitleDraft(nextTitle);
        setCategoryDraft(nextCategory);
        setSiteRefDraft(nextSiteRef);
        setSummaryDraft(result.summary);
        setSummaryTemplateDraft(effectiveTemplate);
        setMemoriesDraft(result.memories);
        setRemindersDraft(mergedReminders);
        setDirty(true);

        await persistCurrentNote(true, {
          noteId: opts?.noteId,
          title: nextTitle,
          category: nextCategory,
          siteRef: nextSiteRef,
          transcript: effectiveTranscript,
          speakerSegments: effectiveSegments,
          aiSummary: result.summary,
          summaryTemplate: effectiveTemplate,
          memories: result.memories,
          reminders: mergedReminders,
        });

        const addedRemCount = mergedReminders.length - remindersDraft.length;
        setNotice({
          tone: 'success',
          text: `Note processed: summary ready, memories updated${
            addedRemCount > 0 ? `, and ${addedRemCount} new reminder${addedRemCount === 1 ? '' : 's'} queued` : ''
          }.`,
        });
      } catch (err) {
        setNotice({
          tone: 'error',
          text: err instanceof Error ? err.message : 'Unable to analyze note with AI.',
        });
      } finally {
        setAnalyzing(false);
        setPipelineStage(null);
      }
    },
    [
      activeIdentity.id,
      activePropertyId,
      titleDraft,
      categoryDraft,
      siteRefDraft,
      textDraft,
      transcriptDraft,
      speakerSegmentsDraft,
      summaryTemplateDraft,
      remindersDraft,
      drawingDraft,
      persistCurrentNote,
    ]
  );



  const transcribeClipBlob = useCallback(
    async (
      blob: Blob,
      mime: string,
      andRunFullPipeline: boolean,
      targetNoteId?: string | null
    ) => {
      setTranscribing(true);
      setPipelineStage('Transcribing audio with speaker labels…');
      try {
        const { transcript, speakerSegments, chunkCount } =
          await transcribeAudioBlobWithAutoChunking({
            blob,
            mimeType: mime,
            userId: activeIdentity.id,
            propertyId: activePropertyId,
            promptHint: `${activeProperty?.name ?? 'Bridport Seaside Caravan Park'} · ${titleDraft} ${siteRefDraft}`.trim(),
            diarize: true,
            onProgress: (stage) => setPipelineStage(stage),
          });

        if (!transcript) {
          setNotice({ tone: 'info', text: 'No speech was detected in that recording.' });
          return;
        }

        const allCombinedSegments =
          speakerSegmentsDraft.length > 0
            ? [
                ...speakerSegmentsDraft,
                ...speakerSegments.map((s, idx) => ({
                  ...s,
                  id: `seg-${Date.now()}-${idx + 1}`,
                })),
              ]
            : speakerSegments;

        // Build full transcript from all turns first so long multi-part recordings are never truncated by the 80-turn segment list cap
        const nextTranscript =
          allCombinedSegments.length > 0
            ? segmentsToTranscript(allCombinedSegments)
            : transcriptDraft.trim()
            ? `${transcriptDraft.trim()}\n\n${transcript}`
            : transcript;

        const nextSegments = allCombinedSegments.slice(0, 80);

        setSpeakerSegmentsDraft(nextSegments);
        setTranscriptDraft(nextTranscript);
        setDirty(true);

        // Fieldy privacy mode: discard raw audio from memory after transcription
        if (discardAudioRef.current) {
          setRecordedBlob(null);
          setRecordedAudioUrl((prev) => {
            if (prev) URL.revokeObjectURL(prev);
            return null;
          });
          setRecordedFileLabel('');
        }

        if (andRunFullPipeline) {
          await runFullFieldyAnalysis({
            noteId: targetNoteId ?? undefined,
            transcriptOverride: nextTranscript,
            segmentsOverride: nextSegments,
          });
        } else {
          await persistCurrentNote(true, {
            noteId: targetNoteId ?? undefined,
            transcript: nextTranscript,
            speakerSegments: nextSegments,
          });
          setNotice({
            tone: 'success',
            text: `Audio transcribed (${allCombinedSegments.length} dialogue turns${
              chunkCount > 1 ? ` across ${chunkCount} segments` : ''
            })${discardAudioRef.current ? ' · raw audio discarded for privacy.' : '.'}`,
          });
        }
      } catch (err) {
        setNotice({
          tone: 'error',
          text: err instanceof Error ? err.message : 'Unable to transcribe audio.',
        });
      } finally {
        setTranscribing(false);
        setPipelineStage(null);
      }
    },
    [
      activeIdentity.id,
      activePropertyId,
      activeProperty?.name,
      titleDraft,
      siteRefDraft,
      speakerSegmentsDraft,
      transcriptDraft,
      runFullFieldyAnalysis,
      persistCurrentNote,
    ]
  );

  const handleStartRecording = async (createFreshNoteFirst = false) => {
    let targetNoteId = activeNote?.id ?? null;
    if (!targetNoteId || createFreshNoteFirst) {
      const timeLabel = new Date().toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
      });
      const created = await handleCreateNote('General', `Voice Capture — ${timeLabel}`);
      if (!created) return;
      targetNoteId = created.id;
    }
    setGlobalActiveNoteId(targetNoteId);
    try {
      await startGlobalRecording(false, targetNoteId, {
        title: activeNote?.title,
        category: activeNote?.category,
      });
    } catch (err) {
      setNotice({
        tone: 'error',
        text:
          err instanceof Error && err.name === 'NotAllowedError'
            ? 'Microphone access was denied. Enable microphone permission in your browser settings.'
            : err instanceof Error ? err.message : 'Unable to start audio recording.',
      });
    }
  };

  const handlePauseResumeRecording = () => {
    pauseResumeGlobalRecording();
  };

  const handleStopRecording = () => {
    stopGlobalRecording();
  };

  const handleUploadAudioFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > MAX_AUDIO_UPLOAD_BYTES) {
      setNotice({
        tone: 'error',
        text: `Audio file is ${(file.size / (1024 * 1024)).toFixed(1)} MB — maximum supported upload size is 250 MB.`,
      });
      return;
    }
    if (recordedAudioUrl) URL.revokeObjectURL(recordedAudioUrl);
    const url = URL.createObjectURL(file);
    setRecordedBlob(file);
    setRecordedMime(file.type || 'audio/mpeg');
    setRecordedAudioUrl(url);
    setRecordedFileLabel(file.name);
    const sizeMb = (file.size / (1024 * 1024)).toFixed(1);
    setNotice({
      tone: 'info',
      text:
        file.size > DIRECT_TRANSCRIBE_THRESHOLD_BYTES
          ? `Loaded "${file.name}" (${sizeMb} MB). Large audio files are automatically optimised and split into segments when you click "Transcribe & Analyze".`
          : `Loaded "${file.name}" (${sizeMb} MB). Click "Transcribe & Analyze" to process it.`,
    });
  };

  const handleRenameSpeaker = (oldName: string, newName: string) => {
    const updatedSegments = speakerSegmentsDraft.map((seg) =>
      seg.speaker === oldName ? { ...seg, speaker: newName } : seg
    );
    const updatedTranscript = segmentsToTranscript(updatedSegments);
    setSpeakerSegmentsDraft(updatedSegments);
    setTranscriptDraft(updatedTranscript);
    setDirty(true);
    setNotice({
      tone: 'success',
      text: `Renamed "${oldName}" to "${newName}" across the transcript.`,
    });
  };

  const handleChangeRawTranscript = (nextText: string) => {
    setTranscriptDraft(nextText);
    setSpeakerSegmentsDraft(parseTranscriptToSegments(nextText));
    setDirty(true);
  };

  const runAiProcessing = async (
    mode: NoteAiMode,
    overrides?: { transcriptOverride?: string; drawingOverride?: string }
  ) => {
    const effectiveTranscript = overrides?.transcriptOverride ?? transcriptDraft;
    const effectiveDrawing = overrides?.drawingOverride ?? drawingDraft;

    if (!textDraft.trim() && !effectiveTranscript.trim() && !effectiveDrawing) {
      setNotice({
        tone: 'error',
        text: 'Add some typed notes, a voice transcript, or a handwritten sketch first.',
      });
      return;
    }

    setAiBusyMode(mode);
    try {
      const { result } = await fieldNotesService.processNoteWithAi({
        userId: activeIdentity.id,
        propertyId: activePropertyId,
        mode,
        title: titleDraft,
        textContent: textDraft,
        transcript: effectiveTranscript,
        drawingImageBase64: effectiveDrawing || undefined,
      });

      if (!result) {
        setNotice({ tone: 'info', text: 'AI returned no text for this input.' });
        return;
      }

      if (mode === 'handwriting') {
        setTextDraft((prev) =>
          prev.trim() ? `${prev.trim()}\n\n## Converted Handwriting\n${result}` : result
        );
        setDirty(true);
        setNotice({
          tone: 'success',
          text: 'Converted digital-pen handwriting into editable text inside your note.',
        });
      } else {
        setSummaryDraft(result);
        const isTemplate = NOTE_SUMMARY_TEMPLATES.some((t) => t.id === mode);
        if (isTemplate) {
          setSummaryTemplateDraft(mode as NoteSummaryTemplate);
        }
        setDirty(true);
        const tpl = NOTE_SUMMARY_TEMPLATES.find((t) => t.id === mode);
        setNotice({
          tone: 'success',
          text: tpl
            ? `Generated ${tpl.label}.`
            : mode === 'actions'
            ? 'Extracted action items checklist.'
            : mode === 'cleanup'
            ? 'Polished note in the Summary panel.'
            : 'Generated summary.',
        });
      }
    } catch (err) {
      setNotice({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Unable to process note with AI.',
      });
    } finally {
      setAiBusyMode(null);
    }
  };

  // --- Reminder Mutation Handlers (Work across ANY note) ---
  const mutateNoteReminders = async (
    noteId: string,
    updater: (prev: NoteReminder[]) => NoteReminder[]
  ) => {
    if (!firebaseUser) {
      setNotice({ tone: 'error', text: 'Sign in with Google to update reminders.' });
      return;
    }
    const target = notes.find((n) => n.id === noteId);
    if (!target) return;
    const baseReminders = noteId === activeNote?.id ? remindersDraft : target.reminders;
    const nextReminders = updater(baseReminders);
    if (noteId === activeNote?.id) {
      setRemindersDraft(nextReminders);
    }
    await fieldNotesService.updateNote(noteId, { reminders: nextReminders }, firebaseUser);
  };

  const handleToggleReminder = async (noteId: string, reminderId: string) => {
    await mutateNoteReminders(noteId, (list) =>
      list.map((r) => (r.id === reminderId ? { ...r, completed: !r.completed } : r))
    );
  };

  const handleSnoozeReminder = async (noteId: string, reminderId: string, newDueDate: string) => {
    await mutateNoteReminders(noteId, (list) =>
      list.map((r) =>
        r.id === reminderId ? { ...r, snoozedUntil: newDueDate, dueDate: newDueDate } : r
      )
    );
    setNotice({ tone: 'info', text: `Reminder snoozed to ${newDueDate}.` });
  };

  const handleDeleteReminder = async (noteId: string, reminderId: string) => {
    await mutateNoteReminders(noteId, (list) => list.filter((r) => r.id !== reminderId));
  };

  const handleAddManualReminder = async (input: {
    text: string;
    dueDate: string;
    priority: NoteReminderPriority;
    siteRef: string;
    assignee: string;
  }) => {
    if (!activeNote) return;
    const created: NoteReminder = {
      id: `rem-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      text: input.text,
      dueDate: input.dueDate,
      priority: input.priority,
      siteRef: input.siteRef,
      assignee: input.assignee,
      completed: false,
      snoozedUntil: '',
      pushedToMapNoteId: '',
    };
    await mutateNoteReminders(activeNote.id, (list) => [created, ...list].slice(0, 25));
    setNotice({ tone: 'success', text: 'Reminder saved.' });
  };

  const handlePushReminderToMap = async (
    noteId: string,
    reminder: NoteReminder,
    noteTitle: string
  ) => {
    if (!firebaseUser) {
      setNotice({ tone: 'error', text: 'Sign in with Google to send items to the Park Map.' });
      return;
    }
    setPushingReminderId(reminder.id);
    try {
      const parentNote = notes.find((n) => n.id === noteId);
      const refText = reminder.siteRef || parentNote?.siteRef || '';
      const matchedFeature = matchParkFeatureFromSiteRef(refText);

      const createdMapNote = await parkPlanningService.createNote(
        {
          propertyId: activePropertyId,
          featureId: matchedFeature ? matchedFeature.id : 'ent-3',
          featureCode: matchedFeature ? matchedFeature.code : refText || 'PARK',
          featureLabel: matchedFeature
            ? matchedFeature.label
            : refText || 'Bridport Park General Works',
          title: reminder.text.slice(0, 140),
          body: [
            reminder.text,
            reminder.assignee ? `Owner / Contractor: ${reminder.assignee}` : '',
            `Created from Field Note: "${noteTitle}"`,
          ]
            .filter(Boolean)
            .join('\n'),
          workType: 'Maintenance',
          status: 'Planned',
          priority: reminder.priority,
          targetDate: reminder.dueDate || reminder.snoozedUntil || '',
        },
        firebaseUser,
        activeIdentity.name
      );

      await mutateNoteReminders(noteId, (list) =>
        list.map((r) =>
          r.id === reminder.id ? { ...r, pushedToMapNoteId: createdMapNote.id } : r
        )
      );

      setNotice({
        tone: 'success',
        text: matchedFeature
          ? `Sent to Park Planning Map on ${matchedFeature.label} (${matchedFeature.code}).`
          : 'Sent to Park Planning Map as a works note.',
      });
    } catch (err) {
      setNotice({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Unable to send reminder to Park Planning Map.',
      });
    } finally {
      setPushingReminderId(null);
    }
  };

  // --- Ask My Notes & Daily/Weekly Digest Handlers ---
  const handleAskNotes = async (question: string) => {
    setAskingNotes(true);
    try {
      const res = await fieldNotesService.askNotes({
        userId: activeIdentity.id,
        propertyId: activePropertyId,
        question,
        notes,
      });
      const turn: AskNotesTurn = {
        id: `ask-${Date.now()}`,
        question,
        answer: res.answer,
        citedNoteIds: res.citedNoteIds,
        followUpSuggestions: res.followUpSuggestions,
        timestampLabel: new Date().toLocaleTimeString([], {
          hour: '2-digit',
          minute: '2-digit',
        }),
      };
      setAskHistory((prev) => [turn, ...prev]);
    } catch (err) {
      setNotice({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Unable to search notes with AI.',
      });
    } finally {
      setAskingNotes(false);
    }
  };

  const handleGenerateDigest = async () => {
    const now = Date.now();
    const todayIso = getHobartTodayIso();
    const filteredForDigest = notes.filter((n) => {
      if (digestRange === 'all') return true;
      const updatedMs = new Date(n.updatedAt).getTime();
      if (digestRange === 'today') {
        return n.updatedAt.slice(0, 10) === todayIso || now - updatedMs <= 24 * 60 * 60 * 1000;
      }
      if (digestRange === 'week') {
        return now - updatedMs <= 7 * 24 * 60 * 60 * 1000;
      }
      return now - updatedMs <= 30 * 24 * 60 * 60 * 1000;
    });

    const targetNotes = filteredForDigest.length > 0 ? filteredForDigest : notes.slice(0, 15);
    const rangeLabel =
      digestRange === 'today'
        ? `Today (${todayIso})`
        : digestRange === 'week'
        ? 'Last 7 Days'
        : digestRange === 'month'
        ? 'Last 30 Days'
        : 'All Saved Notes';

    setDigestLoading(true);
    try {
      const result = await fieldNotesService.generateDigest({
        userId: activeIdentity.id,
        propertyId: activePropertyId,
        rangeLabel,
        notes: targetNotes,
      });
      setDigest(result);
    } catch (err) {
      setNotice({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Unable to generate operational digest.',
      });
    } finally {
      setDigestLoading(false);
    }
  };

  const formatDigestMarkdown = (d: NoteDigestResult): string => {
    return [
      `# ${d.headline}`,
      `Coverage: ${d.rangeLabel} (${d.noteCount} notes)`,
      '',
      d.executiveBrief,
      '',
      d.topDecisions.length
        ? `## Key Decisions\n${d.topDecisions.map((x) => `- ${x}`).join('\n')}`
        : '',
      d.openFollowUps.length
        ? `## Open Follow-Ups\n${d.openFollowUps.map((x) => `- [ ] ${x}`).join('\n')}`
        : '',
      d.activeSites.length ? `## Active Sites\n${d.activeSites.join(', ')}` : '',
      d.patterns.length ? `## Patterns & Watch-Items\n${d.patterns.map((x) => `- ${x}`).join('\n')}` : '',
    ]
      .filter(Boolean)
      .join('\n\n');
  };

  const handleSaveDigestAsNote = async () => {
    if (!digest) return;
    const created = await handleCreateNote(
      'General',
      digest.headline,
      formatDigestMarkdown(digest)
    );
    if (created) {
      setNotice({ tone: 'success', text: 'Saved operational digest as a new field note.' });
    }
  };

  const handleCopyText = (key: string, value: string) => {
    if (!value.trim()) return;
    navigator.clipboard?.writeText(value).catch(() => {});
    setCopiedKey(key);
    window.setTimeout(() => setCopiedKey(null), 1600);
  };

  const handleExportMarkdown = () => {
    if (!activeNote) return;
    const sections = [
      `# ${titleDraft || 'Untitled Field Note'}`,
      `Property: ${activeProperty?.name ?? activePropertyId} | Category: ${categoryDraft}${
        siteRefDraft ? ` | Site/Location: ${siteRefDraft}` : ''
      }`,
      `Updated: ${formatShortDate(activeNote.updatedAt)} | Author: ${activeNote.createdByName}`,
      '',
      summaryDraft.trim() ? `## AI Summary\n\n${summaryDraft.trim()}\n` : '',
      remindersDraft.length > 0
        ? `## Reminders & Follow-Ups\n\n${remindersDraft
            .map(
              (r) =>
                `- [${r.completed ? 'x' : ' '}] ${r.text}${r.dueDate ? ` (Due ${r.dueDate})` : ''}${
                  r.siteRef ? ` · ${r.siteRef}` : ''
                }`
            )
            .join('\n')}\n`
        : '',
      memoriesDraft.keyDecisions.length > 0 || memoriesDraft.highlights.length > 0
        ? `## Memories\n\n${[
            ...memoriesDraft.keyDecisions.map((d) => `- Decision: ${d}`),
            ...memoriesDraft.highlights.map((h) => `- Fact: ${h}`),
            memoriesDraft.peopleMentioned.length
              ? `- People: ${memoriesDraft.peopleMentioned.join(', ')}`
              : '',
            memoriesDraft.sitesMentioned.length
              ? `- Sites: ${memoriesDraft.sitesMentioned.join(', ')}`
              : '',
          ]
            .filter(Boolean)
            .join('\n')}\n`
        : '',
      textDraft.trim() ? `## Notes\n\n${textDraft.trim()}\n` : '',
      transcriptDraft.trim() ? `## Voice Transcript\n\n${transcriptDraft.trim()}\n` : '',
    ]
      .filter(Boolean)
      .join('\n');

    const safeSlug = (titleDraft || 'field-note')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 50);
    triggerTextDownload(`${safeSlug || 'field-note'}.md`, sections);
    setNotice({ tone: 'success', text: 'Exported note as Markdown (.md).' });
  };

  const filteredNotes = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return notes.filter((n) => {
      if (categoryFilter !== 'All' && n.category !== categoryFilter) return false;
      if (!q) return true;
      return `${n.title} ${n.category} ${n.siteRef} ${n.textContent} ${n.transcript} ${n.aiSummary} ${n.memories.keyDecisions.join(' ')} ${n.memories.peopleMentioned.join(' ')} ${n.memories.sitesMentioned.join(' ')}`
        .toLowerCase()
        .includes(q);
    });
  }, [notes, searchQuery, categoryFilter]);

  const reminderCounts = useMemo(() => {
    const todayIso = getHobartTodayIso();
    let open = 0;
    let overdue = 0;
    for (const n of notes) {
      for (const r of n.reminders) {
        if (r.completed) continue;
        open++;
        const due = r.snoozedUntil || r.dueDate;
        if (due && due < todayIso) overdue++;
      }
    }
    return { open, overdue };
  }, [notes]);

  const wordCount = useMemo(() => {
    const trimmed = textDraft.trim();
    return trimmed ? trimmed.split(/\s+/).length : 0;
  }, [textDraft]);

  const hasActiveMemories =
    memoriesDraft.keyDecisions.length > 0 ||
    memoriesDraft.peopleMentioned.length > 0 ||
    memoriesDraft.sitesMentioned.length > 0 ||
    memoriesDraft.highlights.length > 0;

  const notesListSidebar = (
    <div className="flex flex-col h-full bg-studio-surface border-r border-studio-border w-full lg:w-[295px] shrink-0 overflow-hidden">
      <div className="p-3 border-b border-studio-border space-y-2">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <NotebookPen className="w-4 h-4 text-studio-accent-ink shrink-0" aria-hidden="true" />
            <h2 className="text-sm font-bold text-studio-ink truncate">Field Notes</h2>
            <span className="text-[11px] font-mono tabular-nums text-studio-ink-muted">
              ({notes.length})
            </span>
          </div>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => void handleCreateNote()}
              className="h-7 px-2.5 rounded bg-studio-accent hover:bg-studio-accent-hover text-white text-xs font-semibold inline-flex items-center gap-1 transition-colors whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" aria-hidden="true" />
              <span>New</span>
            </button>
            {mobileListOpen && (
              <button
                type="button"
                onClick={() => setMobileListOpen(false)}
                aria-label="Close notes list"
                className="lg:hidden h-7 w-7 rounded border border-studio-border text-studio-ink-secondary inline-flex items-center justify-center"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            )}
          </div>
        </div>

        <div className="relative">
          <Search
            className="w-3.5 h-3.5 text-studio-ink-muted absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search notes, people, sites…"
            className="w-full h-8 pl-8 pr-2.5 rounded border border-studio-border bg-studio-muted/60 text-xs text-studio-ink placeholder:text-studio-ink-muted focus:outline-none focus:bg-white focus:border-studio-accent"
          />
        </div>

        <select
          aria-label="Filter notes by category"
          value={categoryFilter}
          onChange={(e) => setCategoryFilter(e.target.value)}
          className="w-full h-7 px-2 rounded border border-studio-border bg-studio-surface text-xs text-studio-ink"
        >
          <option value="All">All Categories ({notes.length})</option>
          {FIELD_NOTE_CATEGORIES.map((cat) => (
            <option key={cat} value={cat}>
              {cat}
            </option>
          ))}
        </select>
      </div>

      <div className="flex-1 overflow-y-auto divide-y divide-studio-border">
        {filteredNotes.length === 0 ? (
          <div className="p-5 text-center space-y-2 text-xs text-studio-ink-muted">
            <p className="font-medium text-studio-ink">
              {notes.length === 0 ? 'No notes saved yet' : 'No matching notes'}
            </p>
            <p>
              Tap <strong>Quick Record</strong> above or create a note to capture conversations,
              digital pen sketches, and follow-up reminders.
            </p>
            <button
              type="button"
              onClick={() => void handleCreateNote()}
              className="h-8 px-3 rounded bg-studio-accent hover:bg-studio-accent-hover text-white text-xs font-semibold inline-flex items-center gap-1.5"
            >
              <Plus className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Create First Note</span>
            </button>
          </div>
        ) : (
          filteredNotes.map((note) => {
            const isSelected = note.id === selectedNoteId && workspaceSection === 'studio';
            const openRem = note.reminders.filter((r) => !r.completed).length;
            const preview = (note.aiSummary || note.textContent || note.transcript || '')
              .replace(/[#*_`>-]/g, ' ')
              .replace(/\s+/g, ' ')
              .trim();
            const metaFlags = [
              openRem > 0 ? `${openRem} reminder${openRem === 1 ? '' : 's'}` : '',
              note.speakerSegments.length > 0 || note.transcript ? 'Voice' : '',
              note.drawingImageDataUrl ? 'Sketch' : '',
              note.memories.keyDecisions.length > 0 || note.memories.highlights.length > 0
                ? 'Memories'
                : '',
            ].filter(Boolean);

            return (
              <button
                key={note.id}
                type="button"
                onClick={() => void handleSelectNote(note.id, true)}
                className={`w-full px-3.5 py-2.5 text-left transition-colors space-y-1 ${
                  isSelected ? 'bg-studio-accent-tint' : 'hover:bg-studio-surface-hover'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <span className="text-xs font-bold text-studio-ink line-clamp-1">
                    {note.title}
                  </span>
                  {note.pinned && (
                    <Pin className="w-3 h-3 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
                  )}
                </div>
                <div className="text-[10px] text-studio-ink-muted flex flex-wrap items-center gap-x-1.5 gap-y-0.5 tabular-nums">
                  <span className="font-semibold text-studio-accent-ink">{note.category}</span>
                  {note.siteRef && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono">{note.siteRef}</span>
                    </>
                  )}
                  <span aria-hidden="true">·</span>
                  <span>{formatShortDate(note.updatedAt)}</span>
                </div>
                {preview && (
                  <p className="text-[11px] text-studio-ink-secondary line-clamp-2 leading-snug">{preview}</p>
                )}
                {metaFlags.length > 0 && (
                  <p className="text-[10px] text-studio-ink-muted font-medium tabular-nums pt-0.5">
                    {metaFlags.join(' · ')}
                  </p>
                )}
              </button>
            );
          })
        )}
      </div>
    </div>
  );

  return (
    <div className="flex-1 flex min-w-0 min-h-0 bg-studio-canvas overflow-hidden relative">
      {/* Desktop Notes List Rail */}
      <div className="hidden lg:flex h-full shrink-0">{notesListSidebar}</div>

      {/* Mobile Notes List Drawer */}
      {mobileListOpen && (
        <div className="fixed inset-0 z-40 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-950/55"
            onClick={() => setMobileListOpen(false)}
            aria-hidden="true"
          />
          <div className="relative z-50 w-[300px] max-w-[85vw] h-full">{notesListSidebar}</div>
        </div>
      )}

      {/* Main Column */}
      <div className="flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden">
        {/* Top Workspace Header & Navigation */}
        <div className="bg-studio-surface border-b border-studio-border px-3 sm:px-5 py-2.5 shrink-0 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <button
                type="button"
                onClick={() => setMobileListOpen(true)}
                className="lg:hidden h-8 px-2.5 rounded border border-studio-border bg-studio-muted/60 text-studio-ink text-xs font-semibold inline-flex items-center gap-1.5 shrink-0"
              >
                <PanelLeft className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Notes ({notes.length})</span>
              </button>
              <div className="min-w-0">
                <h1 className="text-sm sm:text-base font-bold text-studio-ink truncate">
                  Notes, Memory &amp; Voice Studio
                </h1>
                <p className="text-[11px] text-studio-ink-muted truncate">
                  {activeProperty?.name ?? activePropertyId} · Capture conversations, digital pen
                  sketches, memories &amp; follow-up reminders
                </p>
              </div>
            </div>

            {/* Primary Workspace Section Switcher */}
            <div
              role="tablist"
              aria-label="Notes workspace views"
              className="inline-flex flex-wrap items-center p-0.5 rounded bg-studio-accent-tint border border-studio-border"
            >
              <button
                type="button"
                role="tab"
                aria-selected={workspaceSection === 'studio'}
                onClick={() => setWorkspaceSection('studio')}
                className={`h-7 px-2.5 rounded text-xs font-semibold transition-colors whitespace-nowrap inline-flex items-center gap-1.5 ${
                  workspaceSection === 'studio'
                    ? 'bg-studio-surface text-studio-ink shadow-xs'
                    : 'text-studio-ink-secondary hover:text-studio-ink'
                }`}
              >
                <NotebookPen className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Studio</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={workspaceSection === 'reminders'}
                onClick={() => setWorkspaceSection('reminders')}
                className={`h-7 px-2.5 rounded text-xs font-semibold transition-colors whitespace-nowrap inline-flex items-center gap-1.5 tabular-nums ${
                  workspaceSection === 'reminders'
                    ? 'bg-studio-surface text-studio-ink shadow-xs'
                    : 'text-studio-ink-secondary hover:text-studio-ink'
                }`}
              >
                <Bell className="w-3.5 h-3.5" aria-hidden="true" />
                <span>
                  Reminders
                  {reminderCounts.open > 0 ? ` (${reminderCounts.open})` : ''}
                </span>
                {reminderCounts.overdue > 0 && (
                  <span className="text-[10px] font-bold text-red-700 dark:text-red-400">
                    · {reminderCounts.overdue} due
                  </span>
                )}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={workspaceSection === 'memories'}
                onClick={() => setWorkspaceSection('memories')}
                className={`h-7 px-2.5 rounded text-xs font-semibold transition-colors whitespace-nowrap inline-flex items-center gap-1.5 ${
                  workspaceSection === 'memories'
                    ? 'bg-studio-surface text-studio-ink shadow-xs'
                    : 'text-studio-ink-secondary hover:text-studio-ink'
                }`}
              >
                <BookOpen className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Memories &amp; Digest</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={workspaceSection === 'ask'}
                onClick={() => setWorkspaceSection('ask')}
                className={`h-7 px-2.5 rounded text-xs font-semibold transition-colors whitespace-nowrap inline-flex items-center gap-1.5 ${
                  workspaceSection === 'ask'
                    ? 'bg-studio-surface text-studio-ink shadow-xs'
                    : 'text-studio-ink-secondary hover:text-studio-ink'
                }`}
              >
                <MessageSquare className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Ask My Notes</span>
              </button>
            </div>
          </div>

          {/* Fieldy-Style One-Tap Quick Capture Bar */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-studio-border">
            <div className="flex flex-wrap items-center gap-2">
              {!isRecording ? (
                <>
                  <button
                    type="button"
                    disabled={transcribing || analyzing}
                    onClick={() => void handleStartRecording(false)}
                    className="h-8 px-3.5 rounded bg-[#B91C1C] hover:bg-[#991B1B] disabled:opacity-45 text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                  >
                    <Mic className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>
                      {activeNote ? 'Quick Record to Note' : 'Quick Record Conversation'}
                    </span>
                  </button>
                  {activeNote && (
                    <button
                      type="button"
                      disabled={transcribing || analyzing}
                      onClick={() => void handleStartRecording(true)}
                      className="h-8 px-2.5 rounded border border-studio-border bg-studio-muted/60 hover:bg-studio-muted disabled:opacity-45 text-studio-ink text-xs font-semibold inline-flex items-center gap-1 whitespace-nowrap"
                    >
                      <Plus className="w-3.5 h-3.5 text-red-700 dark:text-red-400" aria-hidden="true" />
                      <span>New Voice Note</span>
                    </button>
                  )}
                </>
              ) : (
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={handlePauseResumeRecording}
                    className="h-8 px-3 rounded border border-studio-border-strong bg-studio-muted/60 hover:bg-studio-muted text-studio-ink text-xs font-semibold inline-flex items-center gap-1.5"
                  >
                    {isRecordingPaused ? (
                      <>
                        <Play className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" aria-hidden="true" />
                        <span>Resume</span>
                      </>
                    ) : (
                      <>
                        <Pause className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" aria-hidden="true" />
                        <span>Pause</span>
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={handleStopRecording}
                    className="h-8 px-3.5 rounded bg-slate-900 dark:bg-slate-800 hover:bg-studio-accent text-white text-xs font-semibold inline-flex items-center gap-1.5"
                  >
                    <Square className="w-3 h-3 fill-current" aria-hidden="true" />
                    <span>{autoProcessOnStop ? 'Stop & Auto-Process' : 'Stop Recording'}</span>
                  </button>
                  <span className="font-mono text-xs font-bold tabular-nums text-red-700 dark:text-red-400">
                    {isRecordingPaused ? 'PAUSED' : 'REC'} {formatElapsed(recordingSeconds)}
                  </span>
                  <div
                    className="w-24 h-2 rounded bg-studio-muted overflow-hidden"
                    aria-label="Live microphone input level"
                  >
                    <div
                      className="h-full bg-[#B91C1C] transition-all duration-75"
                      style={{ width: `${isRecordingPaused ? 0 : Math.max(6, micLevel)}%` }}
                    />
                  </div>
                </div>
              )}

              {pipelineStage && (
                <span className="text-xs font-semibold text-studio-accent-ink">{pipelineStage}</span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-3 text-[11px] text-studio-ink-secondary">
              <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={autoProcessOnStop}
                  onChange={(e) => setAutoProcessOnStop(e.target.checked)}
                  className="rounded border-studio-border-strong text-studio-accent-ink focus:ring-studio-accent"
                />
                <span>Auto-transcribe, summarize &amp; extract reminders on stop</span>
              </label>

              <label
                className="inline-flex items-center gap-1.5 cursor-pointer select-none"
                title="Privacy mode: removes raw audio from browser memory once transcribed"
              >
                <input
                  type="checkbox"
                  checked={discardAudioAfterTranscribe}
                  onChange={(e) => setDiscardAudioAfterTranscribe(e.target.checked)}
                  className="rounded border-studio-border-strong text-studio-accent-ink focus:ring-studio-accent"
                />
                <ShieldCheck className="w-3.5 h-3.5 text-teal-700 dark:text-teal-400" aria-hidden="true" />
                <span>Discard raw audio after transcribe</span>
              </label>
            </div>
          </div>
        </div>

        {/* Notice / Sync Error Banner */}
        {(notice || syncError) && (
          <div
            role="status"
            className={`px-4 py-2 border-b text-xs flex items-center justify-between gap-3 shrink-0 ${
              notice?.tone === 'error' || syncError
                ? 'bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-800/70 text-red-700 dark:text-red-400'
                : notice?.tone === 'info'
                ? 'bg-blue-50 dark:bg-blue-950/40 border-blue-200 dark:border-blue-800/70 text-blue-700 dark:text-blue-400'
                : 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800/70 text-emerald-700 dark:text-emerald-400'
            }`}
          >
            <div className="flex items-center gap-2 min-w-0">
              <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span className="truncate">{notice?.text ?? syncError}</span>
            </div>
            {notice && (
              <button
                type="button"
                onClick={() => setNotice(null)}
                className="font-semibold hover:underline shrink-0"
              >
                Dismiss
              </button>
            )}
          </div>
        )}

        {/* Section Body */}
        {workspaceSection === 'reminders' ? (
          <div className="flex-1 overflow-y-auto p-3 sm:p-5">
            <RemindersQueuePanel
              notes={notes}
              activeNote={activeNote}
              onToggleReminder={handleToggleReminder}
              onSnoozeReminder={handleSnoozeReminder}
              onDeleteReminder={handleDeleteReminder}
              onAddManualReminder={handleAddManualReminder}
              onPushReminderToMap={handlePushReminderToMap}
              onOpenSourceNote={(id) => void handleSelectNote(id, true)}
              pushingReminderId={pushingReminderId}
            />
          </div>
        ) : workspaceSection === 'memories' ? (
          <div className="flex-1 overflow-y-auto p-3 sm:p-5">
            <MemoriesAndDigestPanel
              notes={notes}
              activeNote={activeNote}
              activeMemories={memoriesDraft}
              analyzing={analyzing}
              onRunFullAnalysis={() => void runFullFieldyAnalysis()}
              digest={digest}
              digestLoading={digestLoading}
              digestRange={digestRange}
              onChangeDigestRange={setDigestRange}
              onGenerateDigest={() => void handleGenerateDigest()}
              onSaveDigestAsNote={() => void handleSaveDigestAsNote()}
              onCopyDigest={() => {
                if (digest) handleCopyText('digest', formatDigestMarkdown(digest));
              }}
              copiedDigest={copiedKey === 'digest'}
              onSelectNote={(id) => void handleSelectNote(id, true)}
            />
          </div>
        ) : workspaceSection === 'ask' ? (
          <div className="flex-1 overflow-y-auto p-3 sm:p-5">
            <AskNotesPanel
              notes={notes}
              history={askHistory}
              asking={askingNotes}
              onAskQuestion={handleAskNotes}
              onOpenNote={(id) => void handleSelectNote(id, true)}
            />
          </div>
        ) : !activeNote ? (
          <div className="flex-1 overflow-y-auto p-6 flex items-center justify-center">
            <div className="max-w-lg w-full bg-studio-surface border border-studio-border rounded-md p-6 text-center space-y-4">
              <div className="w-12 h-12 rounded-md bg-studio-accent-tint text-studio-accent-ink mx-auto flex items-center justify-center">
                <NotebookPen className="w-6 h-6" aria-hidden="true" />
              </div>
              <div className="space-y-1">
                <h2 className="text-base font-bold text-studio-ink">
                  Record, Remember &amp; Stay Ahead
                </h2>
                <p className="text-xs text-studio-ink-muted leading-relaxed">
                  Hit <strong>Quick Record</strong> to automatically transcribe speakers, generate
                  structured summaries, capture memories, and queue follow-up reminders—or start a
                  typed note or digital pen sketch.
                </p>
              </div>
              <div className="flex flex-wrap justify-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => void handleStartRecording(true)}
                  className="h-9 px-4 rounded bg-[#B91C1C] hover:bg-[#991B1B] text-white text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <Mic className="w-4 h-4" aria-hidden="true" />
                  <span>Quick Record &amp; Auto-Process</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleCreateNote('General')}
                  className="h-9 px-4 rounded bg-studio-accent hover:bg-studio-accent-hover text-white text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <Plus className="w-4 h-4" aria-hidden="true" />
                  <span>New Typed Note</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setEditorTab('draw');
                    void handleCreateNote('Park Works');
                  }}
                  className="h-9 px-3.5 rounded border border-studio-border-strong bg-studio-muted/60 hover:bg-studio-muted text-studio-ink text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <PenTool className="w-3.5 h-3.5 text-teal-700 dark:text-teal-400" aria-hidden="true" />
                  <span>Digital Pen Pad</span>
                </button>
              </div>
            </div>
          </div>
        ) : (
          <div className="flex-1 overflow-y-auto p-3 sm:p-5">
            <div className="max-w-6xl mx-auto space-y-4">
              {/* Note Metadata & Primary Actions Bar */}
              <div className="bg-studio-surface border border-studio-border rounded-md p-3.5 space-y-3">
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    aria-label="Note title"
                    maxLength={160}
                    value={titleDraft}
                    onChange={(e) => {
                      setTitleDraft(e.target.value);
                      setDirty(true);
                    }}
                    placeholder="Note title…"
                    className="flex-1 min-w-[200px] text-base font-bold text-studio-ink bg-transparent border-b border-transparent focus:border-studio-accent focus:outline-none py-0.5"
                  />
                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    <span className="text-[11px] text-studio-ink-muted tabular-nums mr-1">
                      {saving ? 'Saving…' : dirty ? 'Unsaved changes' : lastSavedLabel}
                    </span>
                    <button
                      type="button"
                      disabled={analyzing || transcribing}
                      onClick={() => void runFullFieldyAnalysis()}
                      title="Auto-title, summarize using selected template, extract Memory Cards & queue Reminders"
                      className="h-8 px-3 rounded bg-studio-accent hover:bg-studio-accent-hover disabled:opacity-45 text-white text-xs font-semibold inline-flex items-center gap-1.5"
                    >
                      <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>{analyzing ? 'Analyzing…' : 'Analyze & Extract'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setPinnedDraft((v) => !v);
                        setDirty(true);
                      }}
                      title={pinnedDraft ? 'Unpin note' : 'Pin note to top'}
                      className={`h-8 px-2.5 rounded border text-xs font-semibold inline-flex items-center gap-1 ${
                        pinnedDraft
                          ? 'bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-800/70 text-amber-700 dark:text-amber-400'
                          : 'bg-studio-surface border-studio-border text-studio-ink-secondary hover:bg-studio-surface-hover'
                      }`}
                    >
                      {pinnedDraft ? (
                        <PinOff className="w-3.5 h-3.5" aria-hidden="true" />
                      ) : (
                        <Pin className="w-3.5 h-3.5" aria-hidden="true" />
                      )}
                      <span className="hidden sm:inline">{pinnedDraft ? 'Pinned' : 'Pin'}</span>
                    </button>
                    <button
                      type="button"
                      disabled={saving || !dirty}
                      onClick={() => void persistCurrentNote(false)}
                      className="h-8 px-2.5 rounded border border-studio-border bg-studio-surface hover:bg-studio-surface-hover disabled:opacity-45 text-studio-ink text-xs font-semibold inline-flex items-center gap-1"
                    >
                      <Save className="w-3.5 h-3.5" aria-hidden="true" />
                      <span className="hidden sm:inline">Save</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleExportMarkdown}
                      title="Download note as Markdown (.md)"
                      className="h-8 px-2.5 rounded border border-studio-border bg-studio-surface hover:bg-studio-surface-hover text-studio-ink text-xs font-semibold inline-flex items-center gap-1"
                    >
                      <Download className="w-3.5 h-3.5" aria-hidden="true" />
                      <span className="hidden sm:inline">Export</span>
                    </button>
                    {confirmDeleteNote ? (
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => void handleDeleteActiveNote()}
                          className="h-8 px-2.5 rounded bg-[#B91C1C] hover:bg-[#991B1B] text-white text-xs font-semibold"
                        >
                          Confirm Delete
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteNote(false)}
                          className="h-8 px-2 rounded border border-studio-border bg-studio-surface text-studio-ink-secondary text-xs font-semibold"
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteNote(true)}
                        title="Delete note"
                        aria-label="Delete note"
                        className="h-8 w-8 rounded border border-studio-border bg-studio-surface hover:bg-red-50 dark:hover:bg-red-950/50 hover:border-red-300 dark:hover:border-red-700 text-studio-ink-muted hover:text-red-700 dark:hover:text-red-400 inline-flex items-center justify-center"
                      >
                        <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      aria-label="Note category"
                      value={categoryDraft}
                      onChange={(e) => {
                        setCategoryDraft(e.target.value as FieldNoteCategory);
                        setDirty(true);
                      }}
                      className="h-7 px-2 rounded border border-studio-border bg-studio-muted/60 text-studio-ink font-medium"
                    >
                      {FIELD_NOTE_CATEGORIES.map((cat) => (
                        <option key={cat} value={cat}>
                          {cat}
                        </option>
                      ))}
                    </select>

                    <input
                      type="text"
                      aria-label="Site or location reference"
                      maxLength={80}
                      value={siteRefDraft}
                      onChange={(e) => {
                        setSiteRefDraft(e.target.value);
                        setDirty(true);
                      }}
                      placeholder="Site / Cabin / Area (e.g. Site 24, Cabin 2)"
                      className="h-7 px-2.5 rounded border border-studio-border bg-studio-muted/60 focus:bg-white focus:border-studio-accent focus:outline-none text-studio-ink w-56 max-w-full"
                    />

                    <span className="text-[11px] text-studio-ink-muted tabular-nums">
                      Author: {activeNote.createdByName} · {wordCount} words
                    </span>
                  </div>

                  {/* Studio Sub-View Mode Switcher */}
                  <div
                    role="tablist"
                    aria-label="Studio panel filter"
                    className="inline-flex items-center p-0.5 rounded bg-studio-accent-tint border border-studio-border"
                  >
                    {(
                      [
                        { id: 'all', label: 'All-in-One' },
                        { id: 'voice', label: 'Voice & Summary' },
                        { id: 'type', label: 'Type' },
                        { id: 'draw', label: 'Digital Pen' },
                      ] as const
                    ).map((tab) => (
                      <button
                        key={tab.id}
                        type="button"
                        role="tab"
                        aria-selected={editorTab === tab.id}
                        onClick={() => setEditorTab(tab.id)}
                        className={`h-6 px-2 rounded text-[11px] font-semibold transition-colors whitespace-nowrap ${
                          editorTab === tab.id
                            ? 'bg-studio-surface text-studio-ink shadow-xs'
                            : 'text-studio-ink-secondary hover:text-studio-ink'
                        }`}
                      >
                        {tab.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Voice, Speaker Transcript, Summary Templates & Extracted Memories/Reminders */}
              {(editorTab === 'all' || editorTab === 'voice') && (
                <section className="bg-studio-surface border border-studio-border rounded-md overflow-hidden">
                  <div className="px-4 py-2.5 bg-studio-muted/60 border-b border-studio-border flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Mic className="w-4 h-4 text-sky-600 dark:text-sky-400" aria-hidden="true" />
                      <h3 className="text-xs font-bold text-studio-ink">
                        Voice Capture, Speakers &amp; AI Summaries
                      </h3>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <input
                        ref={audioFileInputRef}
                        type="file"
                        accept="audio/*,.m4a,.mp3,.wav,.ogg,.webm,.aac,.flac"
                        onChange={handleUploadAudioFile}
                        className="hidden"
                      />
                      <button
                        type="button"
                        onClick={() => audioFileInputRef.current?.click()}
                        title="Upload audio files up to 250 MB (large files are automatically split for transcription)"
                        className="h-7 px-2.5 rounded border border-studio-border bg-studio-surface hover:bg-studio-muted text-studio-ink text-xs font-semibold inline-flex items-center gap-1"
                      >
                        <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Upload Audio</span>
                      </button>

                      {recordedBlob && (
                        <>
                          <button
                            type="button"
                            disabled={transcribing || analyzing}
                            onClick={() =>
                              void transcribeClipBlob(recordedBlob, recordedMime, false, activeNote.id)
                            }
                            className="h-7 px-2.5 rounded border border-studio-border-strong bg-studio-surface hover:bg-studio-muted disabled:opacity-45 text-studio-ink text-xs font-semibold"
                          >
                            {transcribing ? 'Transcribing…' : 'Transcribe Only'}
                          </button>
                          <button
                            type="button"
                            disabled={transcribing || analyzing}
                            onClick={() =>
                              void transcribeClipBlob(recordedBlob, recordedMime, true, activeNote.id)
                            }
                            className="h-7 px-2.5 rounded bg-studio-accent hover:bg-studio-accent-hover disabled:opacity-45 text-white text-xs font-semibold inline-flex items-center gap-1"
                          >
                            <Sparkles className="w-3 h-3" aria-hidden="true" />
                            <span>Transcribe &amp; Analyze</span>
                          </button>
                        </>
                      )}
                    </div>
                  </div>

                  <div className="p-4 space-y-4">
                    {/* Optional Local Audio Replay Bar (when kept or uploaded) */}
                    {recordedAudioUrl && (
                      <div className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded border border-studio-border bg-studio-muted/60">
                        <div className="flex items-center gap-2 min-w-0">
                          <FileAudio className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" aria-hidden="true" />
                          <span className="text-xs font-semibold text-studio-ink truncate">
                            {recordedFileLabel || 'Audio Clip'}
                          </span>
                        </div>
                        <div className="flex items-center gap-2 flex-1 min-w-[200px] justify-end">
                          <audio controls src={recordedAudioUrl} className="h-8 max-w-full" />
                          <button
                            type="button"
                            onClick={() => {
                              URL.revokeObjectURL(recordedAudioUrl);
                              setRecordedAudioUrl(null);
                              setRecordedBlob(null);
                              setRecordedFileLabel('');
                            }}
                            title="Discard local audio clip"
                            aria-label="Discard local audio clip"
                            className="h-7 w-7 rounded border border-studio-border bg-studio-surface hover:bg-red-50 dark:hover:bg-red-950/50 text-studio-ink-muted hover:text-red-700 dark:hover:text-red-400 inline-flex items-center justify-center shrink-0"
                          >
                            <MicOff className="w-3.5 h-3.5" aria-hidden="true" />
                          </button>
                        </div>
                      </div>
                    )}

                    {/* Context-Aware Summary Templates */}
                    <div className="space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs font-bold text-studio-ink">
                          Summary Templates &amp; AI Tools
                        </span>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            disabled={aiBusyMode !== null || analyzing}
                            onClick={() => void runAiProcessing('actions')}
                            className="h-7 px-2.5 rounded border border-studio-border bg-studio-surface hover:bg-studio-surface-hover disabled:opacity-45 text-[11px] font-semibold text-studio-ink inline-flex items-center gap-1"
                          >
                            <ListChecks className="w-3 h-3 text-teal-700 dark:text-teal-400" aria-hidden="true" />
                            <span>
                              {aiBusyMode === 'actions' ? 'Extracting…' : 'Action Checklist'}
                            </span>
                          </button>
                          <button
                            type="button"
                            disabled={aiBusyMode !== null || analyzing}
                            onClick={() => void runAiProcessing('cleanup')}
                            className="h-7 px-2.5 rounded border border-studio-border bg-studio-surface hover:bg-studio-surface-hover disabled:opacity-45 text-[11px] font-semibold text-studio-ink inline-flex items-center gap-1"
                          >
                            <Wand2 className="w-3 h-3 text-violet-700 dark:text-violet-400" aria-hidden="true" />
                            <span>{aiBusyMode === 'cleanup' ? 'Polishing…' : 'Clean Up'}</span>
                          </button>
                        </div>
                      </div>

                      <div className="flex flex-wrap gap-1.5">
                        {NOTE_SUMMARY_TEMPLATES.map((tpl) => {
                          const isSelected = summaryTemplateDraft === tpl.id;
                          const isBusy = aiBusyMode === tpl.id;
                          return (
                            <button
                              key={tpl.id}
                              type="button"
                              disabled={aiBusyMode !== null || analyzing}
                              title={tpl.description}
                              onClick={() => void runAiProcessing(tpl.id)}
                              className={`h-8 px-3 rounded border text-xs font-semibold transition-colors disabled:opacity-45 ${
                                isSelected
                                  ? 'bg-studio-accent border-studio-accent text-white'
                                  : 'bg-studio-muted/60 border-studio-border text-studio-ink hover:bg-studio-muted'
                              }`}
                            >
                              {isBusy ? 'Generating…' : tpl.shortLabel}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* Two-column: Speaker Transcript + AI Summary */}
                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 pt-1">
                      <SpeakerTranscriptPanel
                        transcript={transcriptDraft}
                        segments={speakerSegmentsDraft}
                        onRenameSpeaker={handleRenameSpeaker}
                        onChangeRawTranscript={handleChangeRawTranscript}
                        onCopyTranscript={() => handleCopyText('transcript', transcriptDraft)}
                        copied={copiedKey === 'transcript'}
                      />

                      <div className="space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-bold text-studio-ink">
                            Summary Output{' '}
                            <span className="font-normal text-studio-ink-muted">
                              ·{' '}
                              {
                                NOTE_SUMMARY_TEMPLATES.find((t) => t.id === summaryTemplateDraft)
                                  ?.shortLabel
                              }
                            </span>
                          </span>
                          {summaryDraft.trim() && (
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => {
                                  setTextDraft((prev) =>
                                    prev.trim()
                                      ? `${prev.trim()}\n\n${summaryDraft.trim()}`
                                      : summaryDraft.trim()
                                  );
                                  setDirty(true);
                                  setNotice({
                                    tone: 'success',
                                    text: 'Appended summary into typed note.',
                                  });
                                }}
                                className="h-7 px-2 rounded border border-studio-border bg-studio-surface hover:bg-studio-surface-hover text-[11px] font-semibold text-studio-accent-ink"
                              >
                                Append to Note
                              </button>
                              <button
                                type="button"
                                onClick={() => handleCopyText('summary', summaryDraft)}
                                className="h-7 px-2 rounded border border-studio-border bg-studio-surface hover:bg-studio-surface-hover text-[11px] font-semibold text-studio-ink inline-flex items-center gap-1"
                              >
                                {copiedKey === 'summary' ? (
                                  <Check className="w-3 h-3 text-emerald-700 dark:text-emerald-400" aria-hidden="true" />
                                ) : (
                                  <ClipboardCopy className="w-3 h-3" aria-hidden="true" />
                                )}
                                <span>{copiedKey === 'summary' ? 'Copied' : 'Copy'}</span>
                              </button>
                            </div>
                          )}
                        </div>
                        <textarea
                          aria-label="AI Summary output"
                          value={summaryDraft}
                          onChange={(e) => {
                            setSummaryDraft(e.target.value);
                            setDirty(true);
                          }}
                          rows={9}
                          placeholder="Pick any summary template above or click Analyze & Extract to generate a structured recap, contractor brief, meeting minutes, inspection report, or follow-up message."
                          className="w-full p-3 rounded border border-studio-border bg-studio-surface text-xs text-studio-ink leading-relaxed focus:outline-none focus:border-studio-accent resize-y"
                        />
                      </div>
                    </div>

                    {/* Inline Extracted Memories & Reminders for this Note */}
                    {(hasActiveMemories || remindersDraft.length > 0) && (
                      <div className="border-t border-studio-border pt-4 grid grid-cols-1 lg:grid-cols-2 gap-4">
                        {/* Memories Card */}
                        <div className="space-y-2">
                          <div className="flex items-center justify-between">
                            <span className="text-xs font-bold text-studio-ink">
                              Extracted Memories
                            </span>
                            <button
                              type="button"
                              onClick={() => setWorkspaceSection('memories')}
                              className="text-[11px] font-semibold text-studio-accent-ink hover:underline"
                            >
                              Open Digest &amp; Feed
                            </button>
                          </div>
                          {hasActiveMemories ? (
                            <div className="space-y-2 text-xs text-studio-ink-secondary">
                              {memoriesDraft.keyDecisions.length > 0 && (
                                <div>
                                  <span className="font-semibold text-studio-ink">Decisions: </span>
                                  <span>{memoriesDraft.keyDecisions.join(' · ')}</span>
                                </div>
                              )}
                              {memoriesDraft.highlights.length > 0 && (
                                <div>
                                  <span className="font-semibold text-studio-ink">Key Facts: </span>
                                  <span>{memoriesDraft.highlights.join(' · ')}</span>
                                </div>
                              )}
                              {memoriesDraft.peopleMentioned.length > 0 && (
                                <div>
                                  <span className="font-semibold text-studio-ink">People: </span>
                                  <span>{memoriesDraft.peopleMentioned.join(' · ')}</span>
                                </div>
                              )}
                              {memoriesDraft.sitesMentioned.length > 0 && (
                                <div>
                                  <span className="font-semibold text-studio-ink">Sites: </span>
                                  <span className="font-mono text-teal-700 dark:text-teal-400">
                                    {memoriesDraft.sitesMentioned.join(' · ')}
                                  </span>
                                </div>
                              )}
                            </div>
                          ) : (
                            <p className="text-xs text-studio-ink-muted">
                              Click <strong>Analyze &amp; Extract</strong> to pull out key
                              decisions, people, and site references.
                            </p>
                          )}
                        </div>

                        {/* Note Reminders Quick Strip */}
                        <div className="space-y-2">
                          <div className="flex items-center justify-between">
                            <span className="text-xs font-bold text-studio-ink tabular-nums">
                              Follow-Up Reminders ({remindersDraft.filter((r) => !r.completed).length}{' '}
                              open)
                            </span>
                            <button
                              type="button"
                              onClick={() => setWorkspaceSection('reminders')}
                              className="text-[11px] font-semibold text-studio-accent-ink hover:underline"
                            >
                              Manage All Reminders
                            </button>
                          </div>
                          {remindersDraft.length > 0 ? (
                            <div className="divide-y divide-studio-border border border-studio-border rounded">
                              {remindersDraft.slice(0, 5).map((rem) => (
                                <div
                                  key={rem.id}
                                  className="px-2.5 py-2 flex items-start justify-between gap-2 text-xs"
                                >
                                  <label className="flex items-start gap-2 min-w-0 cursor-pointer">
                                    <input
                                      type="checkbox"
                                      checked={rem.completed}
                                      onChange={() =>
                                        void handleToggleReminder(activeNote.id, rem.id)
                                      }
                                      className="mt-0.5 rounded border-studio-border-strong text-emerald-700 dark:text-emerald-400"
                                    />
                                    <span
                                      className={`leading-snug ${
                                        rem.completed
                                          ? 'line-through text-studio-ink-muted'
                                          : 'text-studio-ink'
                                      }`}
                                    >
                                      {rem.text}
                                      {(rem.dueDate || rem.siteRef) && (
                                        <span className="block text-[10px] font-mono text-studio-ink-muted mt-0.5">
                                          {[
                                            rem.dueDate ? `Due ${rem.dueDate}` : '',
                                            rem.siteRef,
                                            rem.assignee,
                                          ]
                                            .filter(Boolean)
                                            .join(' · ')}
                                        </span>
                                      )}
                                    </span>
                                  </label>
                                  <div className="flex items-center gap-1 shrink-0">
                                    <button
                                      type="button"
                                      onClick={() => downloadReminderIcs(rem, titleDraft)}
                                      title="Download .ics calendar reminder"
                                      className="h-6 w-6 rounded border border-studio-border bg-studio-surface hover:bg-studio-surface-hover text-sky-600 dark:text-sky-400 inline-flex items-center justify-center"
                                    >
                                      <CalendarPlus className="w-3 h-3" aria-hidden="true" />
                                    </button>
                                    {!rem.pushedToMapNoteId && (
                                      <button
                                        type="button"
                                        disabled={pushingReminderId === rem.id}
                                        onClick={() =>
                                          void handlePushReminderToMap(
                                            activeNote.id,
                                            rem,
                                            titleDraft
                                          )
                                        }
                                        title="Send to Park Planning Map"
                                        className="h-6 w-6 rounded border border-studio-border bg-studio-surface hover:bg-studio-muted text-studio-accent-ink inline-flex items-center justify-center"
                                      >
                                        <MapPin className="w-3 h-3" aria-hidden="true" />
                                      </button>
                                    )}
                                  </div>
                                </div>
                              ))}
                            </div>
                          ) : (
                            <p className="text-xs text-studio-ink-muted">
                              No reminders on this note yet.
                            </p>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                </section>
              )}

              {/* Typed Notes & Interactive Checklists */}
              {(editorTab === 'all' || editorTab === 'type') && (
                <section className="bg-studio-surface border border-studio-border rounded-md overflow-hidden">
                  <div className="px-4 py-2 bg-studio-muted/60 border-b border-studio-border flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <FileText className="w-4 h-4 text-studio-accent-ink" aria-hidden="true" />
                      <h3 className="text-xs font-bold text-studio-ink">
                        Typed Notes &amp; Checklists
                      </h3>
                    </div>

                    <div className="flex flex-wrap items-center gap-1">
                      <button
                        type="button"
                        onClick={() => handleInsertSnippet('\n- [ ] ')}
                        className="h-7 px-2 rounded border border-studio-border bg-studio-surface hover:bg-studio-muted text-[11px] font-semibold text-studio-ink inline-flex items-center gap-1"
                      >
                        <ListChecks className="w-3 h-3" aria-hidden="true" />
                        <span>Checklist</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleInsertSnippet('\n## ')}
                        className="h-7 px-2 rounded border border-studio-border bg-studio-surface hover:bg-studio-muted text-[11px] font-semibold text-studio-ink inline-flex items-center gap-1"
                      >
                        <Heading2 className="w-3 h-3" aria-hidden="true" />
                        <span>Heading</span>
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          handleInsertSnippet(
                            `\n[${new Date().toLocaleTimeString([], {
                              hour: '2-digit',
                              minute: '2-digit',
                            })}] `
                          )
                        }
                        className="h-7 px-2 rounded border border-studio-border bg-studio-surface hover:bg-studio-muted text-[11px] font-semibold text-studio-ink"
                      >
                        Timestamp
                      </button>
                      <button
                        type="button"
                        onClick={() => setShowChecklistPreview((v) => !v)}
                        className={`h-7 px-2.5 rounded border text-[11px] font-semibold ${
                          showChecklistPreview
                            ? 'bg-studio-accent border-studio-accent text-white'
                            : 'bg-studio-surface border-studio-border text-studio-ink hover:bg-studio-muted'
                        }`}
                      >
                        {showChecklistPreview ? 'Edit Text' : 'Tick Checkboxes'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setTypedAutoGrow((v) => !v)}
                        title="Automatically grow the typed note pad downward as you write more"
                        className={`h-7 px-2 rounded border text-[11px] font-semibold ${
                          typedAutoGrow
                            ? 'bg-studio-accent-tint border-studio-border-strong text-studio-accent-ink'
                            : 'bg-studio-surface border-studio-border text-studio-ink-muted hover:bg-studio-muted'
                        }`}
                      >
                        {typedAutoGrow ? 'Auto-Grow: ON' : 'Auto-Grow: OFF'}
                      </button>
                      <button
                        type="button"
                        onClick={handleExtendTypedPad}
                        disabled={typedPadExtraHeight >= 2400}
                        title="Add more vertical writing space to the typed note pad"
                        className="h-7 px-2 rounded border border-studio-border bg-studio-surface hover:bg-studio-muted disabled:opacity-40 text-[11px] font-semibold text-studio-ink inline-flex items-center gap-1"
                      >
                        <ArrowDownToLine className="w-3 h-3" aria-hidden="true" />
                        <span>Extend Pad</span>
                      </button>
                      {typedPadExtraHeight > 0 && (
                        <button
                          type="button"
                          onClick={() => setTypedPadExtraHeight(0)}
                          className="h-7 px-2 rounded border border-studio-border bg-studio-surface hover:bg-studio-muted text-[11px] font-semibold text-studio-ink-muted"
                        >
                          Reset Size
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() =>
                          setEditorTab((prev) => (prev === 'type' ? 'all' : 'type'))
                        }
                        title={
                          editorTab === 'type'
                            ? 'Return to full all-in-one note view'
                            : 'Expand typed note pad to full focus view'
                        }
                        className="h-7 px-2 rounded border border-studio-border bg-studio-surface hover:bg-studio-muted text-[11px] font-semibold text-studio-ink inline-flex items-center gap-1"
                      >
                        {editorTab === 'type' ? (
                          <>
                            <Minimize2 className="w-3 h-3" aria-hidden="true" />
                            <span>All Sections</span>
                          </>
                        ) : (
                          <>
                            <Maximize2 className="w-3 h-3" aria-hidden="true" />
                            <span>Focus Pad</span>
                          </>
                        )}
                      </button>
                    </div>
                  </div>

                  {showChecklistPreview ? (
                    <div
                      className={`p-4 space-y-2 text-sm text-studio-ink ${
                        editorTab === 'type' ? 'min-h-[420px]' : 'min-h-[220px]'
                      }`}
                    >
                      <div className="space-y-1.5">
                        {textDraft.trim() ? (
                          textDraft.split('\n').map((line, idx) => {
                            const unchecked = /^\s*-\s*\[\s\]\s*(.*)$/.exec(line);
                            const checked = /^\s*-\s*\[[xX]\]\s*(.*)$/.exec(line);
                            if (unchecked || checked) {
                              const isChecked = Boolean(checked);
                              const label = (checked ? checked[1] : unchecked?.[1]) ?? '';
                              return (
                                <label
                                  key={idx}
                                  className="flex items-start gap-2.5 py-0.5 cursor-pointer select-none"
                                >
                                  <input
                                    type="checkbox"
                                    checked={isChecked}
                                    onChange={() => toggleChecklistLine(idx)}
                                    className="mt-1 rounded border-studio-border-strong text-studio-accent-ink"
                                  />
                                  <span
                                    className={
                                      isChecked ? 'line-through text-studio-ink-muted' : 'text-studio-ink'
                                    }
                                  >
                                    {label || 'Untitled item'}
                                  </span>
                                </label>
                              );
                            }
                            if (/^##\s+/.test(line)) {
                              return (
                                <h4
                                  key={idx}
                                  className="text-sm font-bold text-studio-ink pt-2 first:pt-0"
                                >
                                  {line.replace(/^##\s+/, '')}
                                </h4>
                              );
                            }
                            return (
                              <p key={idx} className="leading-relaxed min-h-[1.25rem]">
                                {line}
                              </p>
                            );
                          })
                        ) : (
                          <p className="text-xs text-studio-ink-muted">
                            Nothing typed yet. Add a checklist item below or switch to Edit Text.
                          </p>
                        )}
                      </div>

                      <form
                        onSubmit={handleAddChecklistItem}
                        className="pt-3 border-t border-studio-border flex items-center gap-2"
                      >
                        <input
                          type="text"
                          value={newChecklistItemDraft}
                          onChange={(e) => setNewChecklistItemDraft(e.target.value)}
                          placeholder="Add another checklist item…"
                          className="flex-1 h-8 px-2.5 rounded border border-studio-border bg-studio-muted/60 text-xs text-studio-ink focus:outline-none focus:border-studio-accent focus:bg-white"
                        />
                        <button
                          type="submit"
                          disabled={!newChecklistItemDraft.trim()}
                          className="h-8 px-3 rounded bg-studio-accent hover:bg-studio-accent-hover disabled:opacity-40 text-white text-xs font-semibold inline-flex items-center gap-1"
                        >
                          <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Add Item</span>
                        </button>
                      </form>
                    </div>
                  ) : (
                    <textarea
                      ref={textareaRef}
                      aria-label="Typed field notes"
                      value={textDraft}
                      maxLength={MAX_TEXT_CONTENT_LENGTH}
                      onChange={(e) => {
                        setTextDraft(e.target.value);
                        setDirty(true);
                      }}
                      rows={editorTab === 'type' ? 16 : 8}
                      placeholder="Type operational notes, contractor quotes, maintenance checklists (- [ ] item), or site handover details…"
                      className={`w-full p-4 text-sm text-studio-ink leading-relaxed focus:outline-none bg-studio-surface block ${
                        typedAutoGrow ? 'overflow-hidden resize-none' : 'overflow-y-auto resize-y'
                      }`}
                    />
                  )}

                  <div className="px-4 py-2 bg-studio-muted/60 border-t border-studio-border flex flex-wrap items-center justify-between gap-2">
                    <span
                      className={`text-[11px] tabular-nums ${
                        typedNoteStats.chars > MAX_TEXT_CONTENT_LENGTH * 0.9
                          ? 'text-amber-800 dark:text-amber-300 font-semibold'
                          : 'text-studio-ink-muted'
                      }`}
                    >
                      {typedNoteStats.words.toLocaleString()} words ·{' '}
                      {typedNoteStats.lines.toLocaleString()} lines ·{' '}
                      {typedNoteStats.chars.toLocaleString()} /{' '}
                      {MAX_TEXT_CONTENT_LENGTH.toLocaleString()} chars
                    </span>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={handleExtendTypedPad}
                        disabled={typedPadExtraHeight >= 2400}
                        className="h-7 px-3 rounded border border-studio-accent/30 bg-studio-surface hover:bg-studio-muted disabled:opacity-40 text-[11px] font-semibold text-studio-accent-ink inline-flex items-center gap-1.5"
                      >
                        <ArrowDownToLine className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Add More Writing Space</span>
                      </button>
                    </div>
                  </div>
                </section>
              )}

              {/* Digital Pen / Stylus Sketch & Handwriting Canvas */}
              {(editorTab === 'all' || editorTab === 'draw') && (
                <section className="space-y-1.5">
                  <NotesCanvasPad
                    noteId={activeNote.id}
                    initialImageDataUrl={drawingDraft}
                    paperStyle={paperStyleDraft}
                    onPaperStyleChange={(style) => {
                      setPaperStyleDraft(style);
                      setDirty(true);
                    }}
                    onDrawingChange={(dataUrl) => {
                      setDrawingDraft(dataUrl);
                      setDirty(true);
                    }}
                    onConvertHandwriting={async (dataUrl) => {
                      await runAiProcessing('handwriting', { drawingOverride: dataUrl });
                    }}
                    convertingHandwriting={aiBusyMode === 'handwriting'}
                  />
                </section>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
