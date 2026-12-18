import React, { createContext, useCallback, useContext, useEffect, useRef, useState, useMemo } from 'react';
import { fieldNotesService, type FieldNoteCategory } from '../services/fieldNotesService';
import { useSecurityContext } from './SecurityContextProvider';
import { transcribeAudioBlobWithAutoChunking } from '../utils/audioChunkTranscriber';

export function selectSupportedAudioMime(): string {
  if (typeof MediaRecorder === 'undefined') return '';
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/ogg;codecs=opus',
    'audio/mp4',
    'audio/aac',
  ];
  for (const mime of candidates) {
    if (MediaRecorder.isTypeSupported(mime)) {
      return mime;
    }
  }
  return '';
}

export function formatElapsed(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  const mm = m < 10 ? `0${m}` : `${m}`;
  const ss = s < 10 ? `0${s}` : `${s}`;
  return `${mm}:${ss}`;
}

async function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const res = reader.result as string;
      if (!res) {
        reject(new Error('Failed to read audio recording.'));
        return;
      }
      const comma = res.indexOf(',');
      resolve(comma >= 0 ? res.slice(comma + 1) : res);
    };
    reader.onerror = () => reject(new Error('Failed to read audio recording.'));
    reader.readAsDataURL(blob);
  });
}

export interface RecordingContextValue {
  isRecording: boolean;
  isRecordingPaused: boolean;
  recordingSeconds: number;
  micLevel: number;
  recordedBlob: Blob | null;
  recordedMime: string;
  recordedAudioUrl: string | null;
  recordedFileLabel: string;
  transcribing: boolean;
  pipelineStage: string | null;
  setTranscribing: (v: boolean) => void;
  setPipelineStage: (v: string | null) => void;
  activeNoteId: string | null;
  setActiveNoteId: (id: string | null) => void;
  startRecording: (
    createFreshNoteFirst?: boolean,
    defaultNoteId?: string | null,
    opts?: { title?: string; category?: FieldNoteCategory }
  ) => Promise<void>;
  pauseResumeRecording: () => void;
  stopRecording: () => void;
  clearRecordedAudio: () => void;
  setRecordedBlob: (blob: Blob | null) => void;
  setRecordedMime: (mime: string) => void;
  setRecordedAudioUrl: (url: string | null | ((prev: string | null) => string | null)) => void;
  setRecordedFileLabel: (label: string) => void;
}

const RecordingContext = createContext<RecordingContextValue | null>(null);

export const RecordingContextProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { firebaseUser, activeIdentity, activePropertyId, activeProperty } = useSecurityContext();

  const [isRecording, setIsRecording] = useState<boolean>(false);
  const [isRecordingPaused, setIsRecordingPaused] = useState<boolean>(false);
  const [recordingSeconds, setRecordingSeconds] = useState<number>(0);
  const [micLevel, setMicLevel] = useState<number>(0);
  const [recordedBlob, setRecordedBlob] = useState<Blob | null>(null);
  const [recordedMime, setRecordedMime] = useState<string>('audio/webm');
  const [recordedAudioUrl, setRecordedAudioUrl] = useState<string | null>(null);
  const [recordedFileLabel, setRecordedFileLabel] = useState<string>('');
  const [transcribing, setTranscribing] = useState<boolean>(false);
  const [pipelineStage, setPipelineStage] = useState<string | null>(null);
  const [activeNoteId, setActiveNoteId] = useState<string | null>(null);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<BlobPart[]>([]);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const levelRafRef = useRef<number | null>(null);
  const timerRef = useRef<number | null>(null);
  const activeNoteIdRef = useRef<string | null>(null);

  useEffect(() => {
    activeNoteIdRef.current = activeNoteId;
  }, [activeNoteId]);

  const stopAudioMeter = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (levelRafRef.current !== null) {
      window.cancelAnimationFrame(levelRafRef.current);
      levelRafRef.current = null;
    }
    if (audioContextRef.current) {
      void audioContextRef.current.close().catch(() => {});
      audioContextRef.current = null;
    }
    mediaStreamRef.current?.getTracks().forEach((t) => t.stop());
    mediaStreamRef.current = null;
  }, []);

  const clearRecordedAudio = useCallback(() => {
    if (recordedAudioUrl) {
      URL.revokeObjectURL(recordedAudioUrl);
    }
    setRecordedBlob(null);
    setRecordedAudioUrl(null);
    setRecordedFileLabel('');
  }, [recordedAudioUrl]);

  const startRecording = useCallback(
    async (
      createFreshNoteFirst = false,
      defaultNoteId?: string | null,
      opts?: { title?: string; category?: FieldNoteCategory }
    ) => {
      // Prevent duplicate simultaneous recording sessions
      if (isRecording || mediaRecorderRef.current?.state === 'recording') {
        return;
      }

      if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
        throw new Error('Microphone recording is not supported in this browser.');
      }
      if (typeof MediaRecorder === 'undefined') {
        throw new Error('MediaRecorder is unavailable in this browser.');
      }

      let targetId = defaultNoteId ?? activeNoteIdRef.current;
      if (!targetId || createFreshNoteFirst) {
        if (!firebaseUser) {
          throw new Error('Please sign in with Google to create meeting notes.');
        }
        const timeLabel = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
        const created = await fieldNotesService.createNote(
          {
            propertyId: activePropertyId,
            category: opts?.category ?? 'Meeting',
            title: opts?.title ?? `Meeting Recording — ${timeLabel}`,
          },
          firebaseUser,
          activeIdentity.name
        );
        targetId = created.id;
        setActiveNoteId(targetId);
      }
      activeNoteIdRef.current = targetId;

      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        mediaStreamRef.current = stream;
        audioChunksRef.current = [];

        const mime = selectSupportedAudioMime();
        const recorder = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
        mediaRecorderRef.current = recorder;

        recorder.ondataavailable = (event) => {
          if (event.data && event.data.size > 0) {
            audioChunksRef.current.push(event.data);
          }
        };

        recorder.onstop = () => {
          const finalMime = recorder.mimeType || mime || 'audio/webm';
          const blob = new Blob(audioChunksRef.current, { type: finalMime });
          stopAudioMeter();
          setIsRecording(false);
          setIsRecordingPaused(false);

          setRecordedBlob(blob);
          setRecordedMime(finalMime);
          setRecordedAudioUrl((prev) => {
            if (prev) URL.revokeObjectURL(prev);
            return URL.createObjectURL(blob);
          });
          setRecordedFileLabel(
            `Meeting Recording (${new Date().toLocaleTimeString([], {
              hour: '2-digit',
              minute: '2-digit',
            })})`
          );

          // Transcribe automatically in the background
          if (firebaseUser) {
            setTranscribing(true);
            setPipelineStage('Transcribing audio with speaker labels…');
            void (async () => {
              try {
                const { transcript, speakerSegments } = await transcribeAudioBlobWithAutoChunking({
                  blob,
                  mimeType: finalMime,
                  userId: activeIdentity.id,
                  propertyId: activePropertyId,
                  promptHint: `${activeProperty?.name ?? 'Bridport Seaside Caravan Park'} · Meeting recording`.trim(),
                  diarize: true,
                  onProgress: (stage) => setPipelineStage(stage),
                });

                if (transcript && activeNoteIdRef.current) {
                  const nextTranscript = transcript;
                  const nextSegments = speakerSegments.slice(0, 80);
                  const summary = `Meeting transcription captured (${speakerSegments.length} dialogue turns).`;
                  await fieldNotesService.updateNote(
                    activeNoteIdRef.current,
                    {
                      transcript: nextTranscript,
                      speakerSegments: nextSegments,
                      aiSummary: summary,
                    },
                    firebaseUser
                  );
                }
              } catch (err) {
                console.error('Background meeting transcription error:', err);
              } finally {
                setTranscribing(false);
                setPipelineStage(null);
              }
            })();
          }
        };

        // Live mic meter
        try {
          const AudioCtx =
            window.AudioContext ||
            (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
          const ctx = new AudioCtx();
          audioContextRef.current = ctx;
          const src = ctx.createMediaStreamSource(stream);
          const analyser = ctx.createAnalyser();
          analyser.fftSize = 256;
          src.connect(analyser);
          const data = new Uint8Array(analyser.frequencyBinCount);
          const tickLevel = () => {
            analyser.getByteTimeDomainData(data);
            let sum = 0;
            for (let i = 0; i < data.length; i++) {
              const v = (data[i] - 128) / 128;
              sum += v * v;
            }
            const rms = Math.sqrt(sum / data.length);
            setMicLevel(Math.min(100, Math.round(rms * 280)));
            levelRafRef.current = window.requestAnimationFrame(tickLevel);
          };
          tickLevel();
        } catch {
          // Meter optional
        }

        recorder.start(250);
        setIsRecording(true);
        setIsRecordingPaused(false);
        setRecordingSeconds(0);
        timerRef.current = window.setInterval(() => {
          setRecordingSeconds((s) => s + 1);
        }, 1000);
      } catch (err) {
        stopAudioMeter();
        setIsRecording(false);
        throw err;
      }
    },
    [isRecording, firebaseUser, activePropertyId, activeIdentity.name, activeIdentity.id, activeProperty?.name, stopAudioMeter]
  );

  const pauseResumeRecording = useCallback(() => {
    const rec = mediaRecorderRef.current;
    if (!rec) return;
    if (rec.state === 'recording') {
      rec.pause();
      setIsRecordingPaused(true);
      if (timerRef.current !== null) {
        window.clearInterval(timerRef.current);
        timerRef.current = null;
      }
    } else if (rec.state === 'paused') {
      rec.resume();
      setIsRecordingPaused(false);
      timerRef.current = window.setInterval(() => {
        setRecordingSeconds((s) => s + 1);
      }, 1000);
    }
  }, []);

  const stopRecording = useCallback(() => {
    const rec = mediaRecorderRef.current;
    if (rec && rec.state !== 'inactive') {
      rec.stop();
    } else {
      stopAudioMeter();
      setIsRecording(false);
      setIsRecordingPaused(false);
    }
  }, [stopAudioMeter]);

  const value = useMemo(
    () => ({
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
      activeNoteId,
      setActiveNoteId,
      startRecording,
      pauseResumeRecording,
      stopRecording,
      clearRecordedAudio,
      setRecordedBlob,
      setRecordedMime,
      setRecordedAudioUrl,
      setRecordedFileLabel,
    }),
    [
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
      activeNoteId,
      startRecording,
      pauseResumeRecording,
      stopRecording,
      clearRecordedAudio,
      setRecordedBlob,
      setRecordedMime,
      setRecordedAudioUrl,
      setRecordedFileLabel,
    ]
  );

  return <RecordingContext.Provider value={value}>{children}</RecordingContext.Provider>;
};

export function useRecording(): RecordingContextValue {
  const ctx = useContext(RecordingContext);
  if (!ctx) {
    throw new Error('useRecording must be used within a RecordingContextProvider');
  }
  return ctx;
}
