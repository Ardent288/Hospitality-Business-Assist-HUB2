import type { User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  type Unsubscribe,
} from 'firebase/firestore';
import { db, getFirebaseIdToken, handleFirestoreError, OperationType } from '../firebase';
import { BRIDPORT_PARK_FEATURES, type BridportParkFeature } from '../data/bridportParkGeoref';
import { getHobartTodayIso } from './parkPlanningService';

export type FieldNoteCategory =
  | 'General'
  | 'Park Works'
  | 'Guest / Ops'
  | 'Meeting'
  | 'Inspection';

export type NotePaperStyle = 'ruled' | 'grid' | 'dot' | 'blank';

export type NoteSummaryTemplate =
  | 'quick_recap'
  | 'contractor_brief'
  | 'meeting_minutes'
  | 'site_inspection'
  | 'followup_draft';

export type NoteAiMode =
  | 'summary'
  | 'actions'
  | 'cleanup'
  | 'handwriting'
  | NoteSummaryTemplate;

export type NoteReminderPriority = 'Low' | 'Medium' | 'High' | 'Urgent';

export const FIELD_NOTE_CATEGORIES: readonly FieldNoteCategory[] = [
  'General',
  'Park Works',
  'Guest / Ops',
  'Meeting',
  'Inspection',
] as const;

export const NOTE_PAPER_STYLES: readonly NotePaperStyle[] = [
  'ruled',
  'grid',
  'dot',
  'blank',
] as const;

export const NOTE_SUMMARY_TEMPLATES: readonly {
  id: NoteSummaryTemplate;
  label: string;
  shortLabel: string;
  description: string;
}[] = [
  {
    id: 'quick_recap',
    label: 'Quick Bullet Recap',
    shortLabel: 'Quick Recap',
    description: 'Concise 2-sentence overview + actionable key bullets.',
  },
  {
    id: 'contractor_brief',
    label: 'Contractor / Maintenance Brief',
    shortLabel: 'Contractor Brief',
    description: 'Scope of works, affected sites, access notes & quotes.',
  },
  {
    id: 'meeting_minutes',
    label: 'Staff Meeting Minutes',
    shortLabel: 'Meeting Minutes',
    description: 'Attendees, key topics, decisions & assigned owners.',
  },
  {
    id: 'site_inspection',
    label: 'Site Inspection Report',
    shortLabel: 'Site Inspection',
    description: 'Locations, observed issues, safety flags & remediation.',
  },
  {
    id: 'followup_draft',
    label: 'Draft Follow-Up Email / SMS',
    shortLabel: 'Follow-Up Draft',
    description: 'Ready-to-send message for guests, contractors, or staff.',
  },
] as const;

export const MAX_DRAWING_DATA_URL_LENGTH = 500_000;
export const MAX_TEXT_CONTENT_LENGTH = 100_000;
export const MAX_TRANSCRIPT_LENGTH = 80_000;
export const MAX_SUMMARY_LENGTH = 25_000;
export const MAX_SPEAKER_SEGMENTS = 80;
export const MAX_REMINDERS_PER_NOTE = 25;
export const MAX_MEMORY_ITEMS_PER_GROUP = 15;

export interface NoteSpeakerSegment {
  id: string;
  speaker: string;
  timestamp: string;
  text: string;
}

export interface NoteMemories {
  keyDecisions: string[];
  peopleMentioned: string[];
  sitesMentioned: string[];
  highlights: string[];
}

export interface NoteReminder {
  id: string;
  text: string;
  dueDate: string;
  priority: NoteReminderPriority;
  siteRef: string;
  assignee: string;
  completed: boolean;
  snoozedUntil: string;
  pushedToMapNoteId: string;
}

export const EMPTY_NOTE_MEMORIES: NoteMemories = {
  keyDecisions: [],
  peopleMentioned: [],
  sitesMentioned: [],
  highlights: [],
};

export interface FieldNote {
  id: string;
  propertyId: string;
  title: string;
  category: FieldNoteCategory;
  siteRef: string;
  textContent: string;
  transcript: string;
  aiSummary: string;
  summaryTemplate: NoteSummaryTemplate;
  speakerSegments: NoteSpeakerSegment[];
  memories: NoteMemories;
  reminders: NoteReminder[];
  drawingImageDataUrl: string;
  paperStyle: NotePaperStyle;
  pinned: boolean;
  ownerUid: string;
  createdByName: string;
  updatedByUid: string;
  createdAt: string;
  updatedAt: string;
}

export interface CreateFieldNoteInput {
  propertyId: string;
  title: string;
  category: FieldNoteCategory;
  siteRef?: string;
  textContent?: string;
  transcript?: string;
  aiSummary?: string;
  summaryTemplate?: NoteSummaryTemplate;
  speakerSegments?: NoteSpeakerSegment[];
  memories?: NoteMemories;
  reminders?: NoteReminder[];
  drawingImageDataUrl?: string;
  paperStyle?: NotePaperStyle;
  pinned?: boolean;
}

export interface UpdateFieldNotePatch {
  title?: string;
  category?: FieldNoteCategory;
  siteRef?: string;
  textContent?: string;
  transcript?: string;
  aiSummary?: string;
  summaryTemplate?: NoteSummaryTemplate;
  speakerSegments?: NoteSpeakerSegment[];
  memories?: NoteMemories;
  reminders?: NoteReminder[];
  drawingImageDataUrl?: string;
  paperStyle?: NotePaperStyle;
  pinned?: boolean;
}

export interface NoteAnalyzeResult {
  suggestedTitle: string;
  summary: string;
  detectedCategory: FieldNoteCategory;
  detectedSiteRef: string;
  memories: NoteMemories;
  reminders: NoteReminder[];
  template: NoteSummaryTemplate;
  model: string;
}

export interface NoteAskResult {
  answer: string;
  citedNoteIds: string[];
  followUpSuggestions: string[];
  model: string;
}

export interface NoteDigestResult {
  headline: string;
  executiveBrief: string;
  topDecisions: string[];
  openFollowUps: string[];
  activeSites: string[];
  patterns: string[];
  noteCount: number;
  rangeLabel: string;
  model: string;
}

const COLLECTION_NAME = 'fieldNotes';
const LOCAL_CACHE_PREFIX = 'hba_field_notes_cache_v1_';
const VALID_TEMPLATES = new Set<string>(NOTE_SUMMARY_TEMPLATES.map((t) => t.id));
const VALID_PRIORITIES = new Set<string>(['Low', 'Medium', 'High', 'Urgent']);
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function toIso(val: unknown): string {
  if (val instanceof Timestamp) return val.toDate().toISOString();
  if (typeof val === 'string' && val.trim()) return val;
  return new Date().toISOString();
}

function normalizePropertyId(propertyId: string): 'BSCP' | 'DEMO-RMS' {
  return propertyId === 'DEMO-RMS' ? 'DEMO-RMS' : 'BSCP';
}

function sanitizeCategory(raw: unknown): FieldNoteCategory {
  if (typeof raw === 'string' && (FIELD_NOTE_CATEGORIES as readonly string[]).includes(raw)) {
    return raw as FieldNoteCategory;
  }
  return 'General';
}

function sanitizePaperStyle(raw: unknown): NotePaperStyle {
  if (typeof raw === 'string' && (NOTE_PAPER_STYLES as readonly string[]).includes(raw)) {
    return raw as NotePaperStyle;
  }
  return 'ruled';
}

function sanitizeSummaryTemplate(raw: unknown): NoteSummaryTemplate {
  if (typeof raw === 'string' && VALID_TEMPLATES.has(raw)) {
    return raw as NoteSummaryTemplate;
  }
  return 'quick_recap';
}

function sanitizePriority(raw: unknown): NoteReminderPriority {
  if (typeof raw === 'string' && VALID_PRIORITIES.has(raw)) {
    return raw as NoteReminderPriority;
  }
  return 'Medium';
}

function sanitizeIsoDate(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const t = raw.trim().slice(0, 10);
  return ISO_DATE_RE.test(t) ? t : '';
}

function sanitizeDrawingUrl(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (!/^data:image\/(png|webp|jpeg);base64,/i.test(trimmed)) return '';
  if (trimmed.length > MAX_DRAWING_DATA_URL_LENGTH) return '';
  return trimmed;
}

export function sanitizeSpeakerSegments(raw: unknown): NoteSpeakerSegment[] {
  if (!Array.isArray(raw)) return [];
  const out: NoteSpeakerSegment[] = [];
  for (let i = 0; i < raw.length && out.length < MAX_SPEAKER_SEGMENTS; i++) {
    const item = raw[i] as Record<string, unknown> | null;
    if (!item || typeof item !== 'object') continue;
    const text = typeof item.text === 'string' ? item.text.trim().slice(0, 1200) : '';
    if (!text) continue;
    const rawId = typeof item.id === 'string' ? item.id.replace(/[^a-zA-Z0-9_-]/g, '') : '';
    const speaker =
      typeof item.speaker === 'string' && item.speaker.trim()
        ? item.speaker.trim().slice(0, 48)
        : 'Speaker 1';
    const timestamp =
      typeof item.timestamp === 'string' && item.timestamp.trim()
        ? item.timestamp.trim().slice(0, 12)
        : '00:00';
    out.push({
      id: rawId.slice(0, 48) || `seg-${out.length + 1}`,
      speaker,
      timestamp,
      text,
    });
  }
  return out;
}

function sanitizeStringArray(raw: unknown, maxItems: number, maxLen: number): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (out.length >= maxItems) break;
    if (typeof item !== 'string') continue;
    const trimmed = item.trim().slice(0, maxLen);
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed);
  }
  return out;
}

export function sanitizeMemories(raw: unknown): NoteMemories {
  if (!raw || typeof raw !== 'object') {
    return { ...EMPTY_NOTE_MEMORIES };
  }
  const obj = raw as Record<string, unknown>;
  return {
    keyDecisions: sanitizeStringArray(obj.keyDecisions, MAX_MEMORY_ITEMS_PER_GROUP, 220),
    peopleMentioned: sanitizeStringArray(obj.peopleMentioned, MAX_MEMORY_ITEMS_PER_GROUP, 100),
    sitesMentioned: sanitizeStringArray(obj.sitesMentioned, MAX_MEMORY_ITEMS_PER_GROUP, 60),
    highlights: sanitizeStringArray(obj.highlights, MAX_MEMORY_ITEMS_PER_GROUP, 220),
  };
}

export function sanitizeReminders(raw: unknown): NoteReminder[] {
  if (!Array.isArray(raw)) return [];
  const out: NoteReminder[] = [];
  for (let i = 0; i < raw.length && out.length < MAX_REMINDERS_PER_NOTE; i++) {
    const item = raw[i] as Record<string, unknown> | null;
    if (!item || typeof item !== 'object') continue;
    const text = typeof item.text === 'string' ? item.text.trim().slice(0, 260) : '';
    if (!text) continue;
    const rawId = typeof item.id === 'string' ? item.id.replace(/[^a-zA-Z0-9_-]/g, '') : '';
    out.push({
      id: rawId.slice(0, 48) || `rem-${Date.now()}-${i + 1}`,
      text,
      dueDate: sanitizeIsoDate(item.dueDate),
      priority: sanitizePriority(item.priority),
      siteRef: typeof item.siteRef === 'string' ? item.siteRef.trim().slice(0, 60) : '',
      assignee: typeof item.assignee === 'string' ? item.assignee.trim().slice(0, 80) : '',
      completed: Boolean(item.completed),
      snoozedUntil: sanitizeIsoDate(item.snoozedUntil),
      pushedToMapNoteId:
        typeof item.pushedToMapNoteId === 'string'
          ? item.pushedToMapNoteId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 80)
          : '',
    });
  }
  return out;
}

export function parseTranscriptToSegments(transcript: string): NoteSpeakerSegment[] {
  const cleaned = transcript.trim();
  if (!cleaned) return [];
  const lines = cleaned
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const out: NoteSpeakerSegment[] = [];
  const tsSpeakerRe =
    /^\[?(\d{1,2}:\d{2}(?::\d{2})?)\]?\s*[-–—]?\s*([A-Za-z][A-Za-z0-9\s/().'-]{0,36}):\s*(.+)$/;
  const speakerOnlyRe = /^(Speaker\s*\d+|[A-Z][a-z]+(?:\s+[A-Z][a-z]+)?):\s*(.+)$/;

  for (const line of lines) {
    if (out.length >= MAX_SPEAKER_SEGMENTS) break;
    const m1 = line.match(tsSpeakerRe);
    if (m1) {
      out.push({
        id: `seg-${out.length + 1}`,
        timestamp: m1[1].trim().slice(0, 12),
        speaker: m1[2].trim().slice(0, 48),
        text: m1[3].trim().slice(0, 1200),
      });
      continue;
    }
    const m2 = line.match(speakerOnlyRe);
    if (m2) {
      out.push({
        id: `seg-${out.length + 1}`,
        timestamp: '00:00',
        speaker: m2[1].trim().slice(0, 48),
        text: m2[2].trim().slice(0, 1200),
      });
      continue;
    }
    if (out.length > 0) {
      const prev = out[out.length - 1];
      prev.text = `${prev.text} ${line}`.slice(0, 1200);
    } else {
      out.push({
        id: `seg-${out.length + 1}`,
        timestamp: '00:00',
        speaker: 'Speaker 1',
        text: line.slice(0, 1200),
      });
    }
  }
  return out;
}

export function segmentsToTranscript(segments: NoteSpeakerSegment[]): string {
  return segments.map((s) => `[${s.timestamp}] ${s.speaker}: ${s.text}`).join('\n');
}

export function addDaysToIsoDate(baseIso: string, days: number): string {
  const safeBase = ISO_DATE_RE.test(baseIso) ? baseIso : getHobartTodayIso();
  const [y, m, d] = safeBase.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

export function matchParkFeatureFromSiteRef(siteRef: string): BridportParkFeature | null {
  const cleaned = siteRef.trim().toLowerCase();
  if (!cleaned) return null;

  // Direct code or label match
  const exact = BRIDPORT_PARK_FEATURES.find(
    (f) => f.code.toLowerCase() === cleaned || f.label.toLowerCase() === cleaned
  );
  if (exact) return exact;

  // Extract site number (e.g. "Site 24", "S24", "Powered 24")
  const siteNumMatch = cleaned.match(/(?:site|s|powered|camp)?\s*#?\s*(\d{1,3}[a-z]?)\b/i);
  if (siteNumMatch) {
    const code = siteNumMatch[1].toUpperCase();
    const byNum = BRIDPORT_PARK_FEATURES.find((f) => f.code.toUpperCase() === code);
    if (byNum) return byNum;
  }

  // Extract entrance number (e.g. "Entrance 4", "ENT 4")
  const entMatch = cleaned.match(/(?:entrance|ent)\s*(\d)/i);
  if (entMatch) {
    const entCode = `ENT ${entMatch[1]}`;
    const byEnt = BRIDPORT_PARK_FEATURES.find((f) => f.code.toUpperCase() === entCode);
    if (byEnt) return byEnt;
  }

  // Substring match against label/code (e.g. "Camp Kitchen", "Dump Point", "Cabin")
  const partial = BRIDPORT_PARK_FEATURES.find(
    (f) => f.label.toLowerCase().includes(cleaned) || cleaned.includes(f.label.toLowerCase())
  );
  return partial ?? null;
}

export function downloadReminderIcs(reminder: NoteReminder, noteTitle: string): void {
  const targetDate = reminder.dueDate || reminder.snoozedUntil || getHobartTodayIso();
  const ymd = targetDate.replace(/-/g, '');
  const nextDayYmd = addDaysToIsoDate(targetDate, 1).replace(/-/g, '');
  const nowStamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
  const esc = (s: string) =>
    s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');

  const summary = reminder.siteRef ? `[${reminder.siteRef}] ${reminder.text}` : reminder.text;
  const descriptionParts = [
    `From Field Note: ${noteTitle}`,
    reminder.assignee ? `Assigned to: ${reminder.assignee}` : '',
    reminder.siteRef ? `Site / Location: ${reminder.siteRef}` : '',
    `Priority: ${reminder.priority}`,
  ].filter(Boolean);

  const ics = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//HBA Admin Hub//Notes & Voice Pad//EN',
    'CALSCALE:GREGORIAN',
    'BEGIN:VEVENT',
    `UID:${reminder.id}@hba-admin-hub`,
    `DTSTAMP:${nowStamp}`,
    `DTSTART;VALUE=DATE:${ymd}`,
    `DTEND;VALUE=DATE:${nextDayYmd}`,
    `SUMMARY:${esc(summary.slice(0, 140))}`,
    `DESCRIPTION:${esc(descriptionParts.join('\n'))}`,
    reminder.siteRef ? `LOCATION:${esc(reminder.siteRef)}` : '',
    'BEGIN:VALARM',
    'TRIGGER:-PT1H',
    'ACTION:DISPLAY',
    `DESCRIPTION:${esc(summary.slice(0, 120))}`,
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR',
  ]
    .filter(Boolean)
    .join('\r\n');

  const blob = new Blob([ics], { type: 'text/calendar;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `reminder-${ymd}-${reminder.id.slice(-6)}.ics`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function buildNotesAiContext(notes: FieldNote[]) {
  return notes.slice(0, 45).map((n) => ({
    id: n.id,
    title: n.title,
    category: n.category,
    siteRef: n.siteRef,
    updatedAt: n.updatedAt,
    summary: n.aiSummary.slice(0, 1200),
    textExcerpt: n.textContent.slice(0, 1500),
    transcriptExcerpt: n.transcript.slice(0, 1500),
    memoriesText: [
      n.memories.keyDecisions.length ? `Decisions: ${n.memories.keyDecisions.join('; ')}` : '',
      n.memories.peopleMentioned.length ? `People: ${n.memories.peopleMentioned.join(', ')}` : '',
      n.memories.sitesMentioned.length ? `Sites: ${n.memories.sitesMentioned.join(', ')}` : '',
      n.memories.highlights.length ? `Highlights: ${n.memories.highlights.join('; ')}` : '',
    ]
      .filter(Boolean)
      .join(' | '),
    remindersText: n.reminders
      .map(
        (r) =>
          `[${r.completed ? 'Done' : 'Open'}] ${r.text}${r.dueDate ? ` (due ${r.dueDate})` : ''}${
            r.siteRef ? ` @ ${r.siteRef}` : ''
          }`
      )
      .join('; '),
  }));
}

function makeNoteId(): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `fn-${Date.now()}-${rand}`;
}

function normalizeNoteRecord(raw: Record<string, unknown>, fallbackId: string, fallbackProp: string): FieldNote {
  const transcript = typeof raw.transcript === 'string' ? raw.transcript : '';
  const segments = sanitizeSpeakerSegments(raw.speakerSegments);
  return {
    id: typeof raw.id === 'string' ? raw.id : fallbackId,
    propertyId: typeof raw.propertyId === 'string' ? raw.propertyId : fallbackProp,
    title: typeof raw.title === 'string' ? raw.title : 'Untitled Note',
    category: sanitizeCategory(raw.category),
    siteRef: typeof raw.siteRef === 'string' ? raw.siteRef : '',
    textContent: typeof raw.textContent === 'string' ? raw.textContent : '',
    transcript,
    aiSummary: typeof raw.aiSummary === 'string' ? raw.aiSummary : '',
    summaryTemplate: sanitizeSummaryTemplate(raw.summaryTemplate),
    speakerSegments: segments.length > 0 ? segments : parseTranscriptToSegments(transcript),
    memories: sanitizeMemories(raw.memories),
    reminders: sanitizeReminders(raw.reminders),
    drawingImageDataUrl: sanitizeDrawingUrl(raw.drawingImageDataUrl),
    paperStyle: sanitizePaperStyle(raw.paperStyle),
    pinned: Boolean(raw.pinned),
    ownerUid: typeof raw.ownerUid === 'string' ? raw.ownerUid : '',
    createdByName: typeof raw.createdByName === 'string' ? raw.createdByName : 'Staff',
    updatedByUid: typeof raw.updatedByUid === 'string' ? raw.updatedByUid : '',
    createdAt: toIso(raw.createdAt),
    updatedAt: toIso(raw.updatedAt),
  };
}

function readLocalCache(propertyId: string): FieldNote[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(`${LOCAL_CACHE_PREFIX}${propertyId}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.map((item, idx) =>
      normalizeNoteRecord((item ?? {}) as Record<string, unknown>, `cached-${idx}`, propertyId)
    );
  } catch {
    return [];
  }
}

function writeLocalCache(propertyId: string, notes: FieldNote[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(`${LOCAL_CACHE_PREFIX}${propertyId}`, JSON.stringify(notes));
  } catch {
    try {
      const compact = notes.map((n) => ({ ...n, drawingImageDataUrl: '' }));
      window.localStorage.setItem(`${LOCAL_CACHE_PREFIX}${propertyId}`, JSON.stringify(compact));
    } catch {
      // Ignore storage quota errors
    }
  }
}

async function authHeaders(): Promise<Record<string, string>> {
  const token = await getFirebaseIdToken();
  return {
    'Content-Type': 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
}

export const fieldNotesService = {
  loadCachedNotes(propertyId: string): FieldNote[] {
    return readLocalCache(normalizePropertyId(propertyId));
  },

  subscribeNotes(
    propertyId: string,
    onUpdate: (notes: FieldNote[]) => void,
    onError?: (err: Error) => void
  ): Unsubscribe {
    const safeProp = normalizePropertyId(propertyId);
    const q = query(collection(db, COLLECTION_NAME), where('propertyId', '==', safeProp));

    return onSnapshot(
      q,
      (snapshot) => {
        const list: FieldNote[] = [];
        snapshot.forEach((docSnap) => {
          list.push(
            normalizeNoteRecord(docSnap.data() as Record<string, unknown>, docSnap.id, safeProp)
          );
        });

        list.sort((a, b) => {
          if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
          return b.updatedAt.localeCompare(a.updatedAt);
        });

        writeLocalCache(safeProp, list);
        onUpdate(list);
      },
      (error) => {
        console.error('Field notes subscription error:', error);
        onError?.(error instanceof Error ? error : new Error(String(error)));
      }
    );
  },

  async createNote(
    input: CreateFieldNoteInput,
    user: User,
    authorName: string
  ): Promise<FieldNote> {
    const id = makeNoteId();
    const safeProp = normalizePropertyId(input.propertyId);
    const title = (input.title || 'Untitled Field Note').trim().slice(0, 160) || 'Untitled Field Note';
    const category = sanitizeCategory(input.category);
    const siteRef = (input.siteRef ?? '').trim().slice(0, 80);
    const textContent = (input.textContent ?? '').slice(0, MAX_TEXT_CONTENT_LENGTH);
    const transcript = (input.transcript ?? '').slice(0, MAX_TRANSCRIPT_LENGTH);
    const aiSummary = (input.aiSummary ?? '').slice(0, MAX_SUMMARY_LENGTH);
    const summaryTemplate = sanitizeSummaryTemplate(input.summaryTemplate);
    const speakerSegments = sanitizeSpeakerSegments(input.speakerSegments ?? []);
    const memories = sanitizeMemories(input.memories ?? EMPTY_NOTE_MEMORIES);
    const reminders = sanitizeReminders(input.reminders ?? []);
    const drawingImageDataUrl = sanitizeDrawingUrl(input.drawingImageDataUrl ?? '');
    const paperStyle = sanitizePaperStyle(input.paperStyle);
    const pinned = Boolean(input.pinned);
    const createdByName = (authorName || user.displayName || user.email || 'Staff').trim().slice(0, 120);

    const payload = {
      id,
      propertyId: safeProp,
      title,
      category,
      siteRef,
      textContent,
      transcript,
      aiSummary,
      summaryTemplate,
      speakerSegments,
      memories,
      reminders,
      drawingImageDataUrl,
      paperStyle,
      pinned,
      ownerUid: user.uid,
      createdByName,
      updatedByUid: user.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    try {
      await setDoc(doc(db, COLLECTION_NAME, id), payload);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `${COLLECTION_NAME}/${id}`);
    }

    const nowIso = new Date().toISOString();
    return {
      id,
      propertyId: safeProp,
      title,
      category,
      siteRef,
      textContent,
      transcript,
      aiSummary,
      summaryTemplate,
      speakerSegments,
      memories,
      reminders,
      drawingImageDataUrl,
      paperStyle,
      pinned,
      ownerUid: user.uid,
      createdByName,
      updatedByUid: user.uid,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
  },

  async updateNote(noteId: string, patch: UpdateFieldNotePatch, user: User): Promise<void> {
    const updates: Record<string, unknown> = {
      updatedByUid: user.uid,
      updatedAt: serverTimestamp(),
    };

    if (patch.title !== undefined) {
      updates.title = (patch.title.trim() || 'Untitled Field Note').slice(0, 160);
    }
    if (patch.category !== undefined) {
      updates.category = sanitizeCategory(patch.category);
    }
    if (patch.siteRef !== undefined) {
      updates.siteRef = patch.siteRef.trim().slice(0, 80);
    }
    if (patch.textContent !== undefined) {
      updates.textContent = patch.textContent.slice(0, MAX_TEXT_CONTENT_LENGTH);
    }
    if (patch.transcript !== undefined) {
      updates.transcript = patch.transcript.slice(0, MAX_TRANSCRIPT_LENGTH);
    }
    if (patch.aiSummary !== undefined) {
      updates.aiSummary = patch.aiSummary.slice(0, MAX_SUMMARY_LENGTH);
    }
    if (patch.summaryTemplate !== undefined) {
      updates.summaryTemplate = sanitizeSummaryTemplate(patch.summaryTemplate);
    }
    if (patch.speakerSegments !== undefined) {
      updates.speakerSegments = sanitizeSpeakerSegments(patch.speakerSegments);
    }
    if (patch.memories !== undefined) {
      updates.memories = sanitizeMemories(patch.memories);
    }
    if (patch.reminders !== undefined) {
      updates.reminders = sanitizeReminders(patch.reminders);
    }
    if (patch.drawingImageDataUrl !== undefined) {
      updates.drawingImageDataUrl = sanitizeDrawingUrl(patch.drawingImageDataUrl);
    }
    if (patch.paperStyle !== undefined) {
      updates.paperStyle = sanitizePaperStyle(patch.paperStyle);
    }
    if (patch.pinned !== undefined) {
      updates.pinned = Boolean(patch.pinned);
    }

    try {
      await updateDoc(doc(db, COLLECTION_NAME, noteId), updates);
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `${COLLECTION_NAME}/${noteId}`);
    }
  },

  async deleteNote(noteId: string): Promise<void> {
    try {
      await deleteDoc(doc(db, COLLECTION_NAME, noteId));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `${COLLECTION_NAME}/${noteId}`);
    }
  },

  async transcribeAudio(params: {
    userId: string;
    propertyId: string;
    audioBase64: string;
    mimeType: string;
    promptHint?: string;
    diarize?: boolean;
  }): Promise<{ transcript: string; speakerSegments: NoteSpeakerSegment[]; model: string }> {
    const res = await fetch('/api/notes/transcribe', {
      method: 'POST',
      headers: await authHeaders(),
      body: JSON.stringify(params),
    });
    const data = (await res.json().catch(() => ({}))) as {
      transcript?: string;
      speakerSegments?: NoteSpeakerSegment[];
      model?: string;
      error?: string;
    };
    if (!res.ok) {
      throw new Error(data.error || 'Unable to transcribe audio recording.');
    }
    return {
      transcript: data.transcript ?? '',
      speakerSegments: sanitizeSpeakerSegments(data.speakerSegments ?? []),
      model: data.model ?? 'gemini-3.5-transcribe',
    };
  },

  async analyzeNote(params: {
    userId: string;
    propertyId: string;
    title?: string;
    textContent?: string;
    transcript?: string;
    drawingImageBase64?: string;
    template?: NoteSummaryTemplate;
    todayIso?: string;
  }): Promise<NoteAnalyzeResult> {
    const res = await fetch('/api/notes/analyze', {
      method: 'POST',
      headers: await authHeaders(),
      body: JSON.stringify({
        ...params,
        todayIso: params.todayIso ?? getHobartTodayIso(),
      }),
    });
    const data = (await res.json().catch(() => ({}))) as Partial<NoteAnalyzeResult> & {
      error?: string;
    };
    if (!res.ok) {
      throw new Error(data.error || 'Unable to analyze note with AI.');
    }
    return {
      suggestedTitle: data.suggestedTitle ?? '',
      summary: data.summary ?? '',
      detectedCategory: sanitizeCategory(data.detectedCategory),
      detectedSiteRef: data.detectedSiteRef ?? '',
      memories: sanitizeMemories(data.memories),
      reminders: sanitizeReminders(data.reminders),
      template: sanitizeSummaryTemplate(data.template ?? params.template),
      model: data.model ?? 'gemini-4-hydrogen',
    };
  },

  async processNoteWithAi(params: {
    userId: string;
    propertyId: string;
    mode: NoteAiMode;
    title?: string;
    textContent?: string;
    transcript?: string;
    drawingImageBase64?: string;
  }): Promise<{ result: string; model: string }> {
    const res = await fetch('/api/notes/summarize', {
      method: 'POST',
      headers: await authHeaders(),
      body: JSON.stringify(params),
    });
    const data = (await res.json().catch(() => ({}))) as {
      result?: string;
      model?: string;
      error?: string;
    };
    if (!res.ok) {
      throw new Error(data.error || 'Unable to process note with AI.');
    }
    return {
      result: data.result ?? '',
      model: data.model ?? 'gemini-4-hydrogen',
    };
  },

  async askNotes(params: {
    userId: string;
    propertyId: string;
    question: string;
    notes: FieldNote[];
  }): Promise<NoteAskResult> {
    const res = await fetch('/api/notes/ask', {
      method: 'POST',
      headers: await authHeaders(),
      body: JSON.stringify({
        userId: params.userId,
        propertyId: params.propertyId,
        question: params.question,
        notesContext: buildNotesAiContext(params.notes),
      }),
    });
    const data = (await res.json().catch(() => ({}))) as Partial<NoteAskResult> & {
      error?: string;
    };
    if (!res.ok) {
      throw new Error(data.error || 'Unable to search notes with AI.');
    }
    return {
      answer: data.answer ?? '',
      citedNoteIds: Array.isArray(data.citedNoteIds) ? data.citedNoteIds : [],
      followUpSuggestions: Array.isArray(data.followUpSuggestions) ? data.followUpSuggestions : [],
      model: data.model ?? 'gemini-4-hydrogen',
    };
  },

  async generateDigest(params: {
    userId: string;
    propertyId: string;
    rangeLabel: string;
    notes: FieldNote[];
  }): Promise<NoteDigestResult> {
    const res = await fetch('/api/notes/digest', {
      method: 'POST',
      headers: await authHeaders(),
      body: JSON.stringify({
        userId: params.userId,
        propertyId: params.propertyId,
        rangeLabel: params.rangeLabel,
        notesContext: buildNotesAiContext(params.notes),
      }),
    });
    const data = (await res.json().catch(() => ({}))) as Partial<NoteDigestResult> & {
      error?: string;
    };
    if (!res.ok) {
      throw new Error(data.error || 'Unable to generate operational digest.');
    }
    return {
      headline: data.headline ?? `${params.rangeLabel} Digest`,
      executiveBrief: data.executiveBrief ?? '',
      topDecisions: Array.isArray(data.topDecisions) ? data.topDecisions : [],
      openFollowUps: Array.isArray(data.openFollowUps) ? data.openFollowUps : [],
      activeSites: Array.isArray(data.activeSites) ? data.activeSites : [],
      patterns: Array.isArray(data.patterns) ? data.patterns : [],
      noteCount: data.noteCount ?? params.notes.length,
      rangeLabel: data.rangeLabel ?? params.rangeLabel,
      model: data.model ?? 'gemini-4-hydrogen',
    };
  },
};
