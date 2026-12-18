import {
  fieldNotesService,
  type NoteSpeakerSegment,
} from '../services/fieldNotesService';

/** Maximum raw audio file size accepted for upload (250 MB). */
export const MAX_AUDIO_UPLOAD_BYTES = 250 * 1024 * 1024;

/**
 * Files up to 14 MB are sent directly in a single request (well below the ~15 MB
 * server / inline Gemini audio limit). Larger files are automatically decoded,
 * downmixed to 16 kHz mono WAV, and split into 5-minute segments (~9.15 MB each).
 */
export const DIRECT_TRANSCRIBE_THRESHOLD_BYTES = 14 * 1024 * 1024;

const TARGET_SAMPLE_RATE = 16000;
const CHUNK_DURATION_SECONDS = 300; // 5 minutes -> ~9.15 MB @ 16 kHz mono 16-bit WAV

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const res = typeof reader.result === 'string' ? reader.result : '';
      if (!res) {
        reject(new Error('Failed to read audio clip data.'));
        return;
      }
      const comma = res.indexOf(',');
      resolve(comma >= 0 ? res.slice(comma + 1) : res);
    };
    reader.onerror = () => reject(new Error('Failed to read audio clip data.'));
    reader.readAsDataURL(blob);
  });
}

function formatOffsetTimestamp(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  const mm = String(minutes).padStart(2, '0');
  const ss = String(secs).padStart(2, '0');
  if (hours > 0) {
    return `${hours}:${mm}:${ss}`;
  }
  return `${mm}:${ss}`;
}

function parseTimestampToSeconds(ts: string): number | null {
  const clean = ts.trim().replace(/^\[|\]$/g, '');
  const parts = clean.split(':').map((p) => Number.parseInt(p, 10));
  if (parts.some((n) => !Number.isFinite(n) || n < 0)) return null;
  if (parts.length === 2) {
    return parts[0] * 60 + parts[1];
  }
  if (parts.length === 3) {
    return parts[0] * 3600 + parts[1] * 60 + parts[2];
  }
  return null;
}

function shiftTimestampString(ts: string, offsetSeconds: number): string {
  if (offsetSeconds <= 0) return ts;
  const parsed = parseTimestampToSeconds(ts);
  if (parsed === null) return formatOffsetTimestamp(offsetSeconds);
  return formatOffsetTimestamp(parsed + offsetSeconds);
}

function shiftTranscriptLineTimestamps(text: string, offsetSeconds: number): string {
  if (offsetSeconds <= 0) return text;
  return text.replace(/\[(\d{1,2}:\d{2}(?::\d{2})?)\]/g, (_match, inner: string) => {
    return `[${shiftTimestampString(inner, offsetSeconds)}]`;
  });
}

function writeAsciiString(view: DataView, offset: number, str: string): void {
  for (let i = 0; i < str.length; i++) {
    view.setUint8(offset + i, str.charCodeAt(i));
  }
}

/**
 * Slices a time range [startSec, endSec) from an AudioBuffer, downmixes to mono,
 * resamples to 16 kHz, and encodes a standard 16-bit PCM WAV Blob.
 */
function encodeAudioBufferSliceToWav16kMono(
  audioBuffer: AudioBuffer,
  startSec: number,
  endSec: number
): Blob {
  const srcRate = audioBuffer.sampleRate;
  const numChannels = Math.max(1, audioBuffer.numberOfChannels);
  const srcStart = Math.max(0, Math.floor(startSec * srcRate));
  const srcEnd = Math.min(audioBuffer.length, Math.ceil(endSec * srcRate));
  const srcFrames = Math.max(1, srcEnd - srcStart);

  const ratio = srcRate / TARGET_SAMPLE_RATE;
  const outLength = Math.max(1, Math.floor(srcFrames / ratio));

  const channels: Float32Array[] = [];
  for (let ch = 0; ch < numChannels; ch++) {
    channels.push(audioBuffer.getChannelData(ch));
  }

  const dataByteLength = outLength * 2; // 16-bit mono
  const buffer = new ArrayBuffer(44 + dataByteLength);
  const view = new DataView(buffer);

  // RIFF WAV header
  writeAsciiString(view, 0, 'RIFF');
  view.setUint32(4, 36 + dataByteLength, true);
  writeAsciiString(view, 8, 'WAVE');
  writeAsciiString(view, 12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, 1, true); // 1 channel (mono)
  view.setUint32(24, TARGET_SAMPLE_RATE, true);
  view.setUint32(28, TARGET_SAMPLE_RATE * 2, true); // byte rate
  view.setUint16(32, 2, true); // block align
  view.setUint16(34, 16, true); // bits per sample
  writeAsciiString(view, 36, 'data');
  view.setUint32(40, dataByteLength, true);

  let byteOffset = 44;
  for (let i = 0; i < outLength; i++) {
    const srcPos = srcStart + i * ratio;
    const idx0 = Math.min(audioBuffer.length - 1, Math.floor(srcPos));
    const idx1 = Math.min(audioBuffer.length - 1, idx0 + 1);
    const frac = srcPos - idx0;

    let sample = 0;
    for (let ch = 0; ch < numChannels; ch++) {
      const chData = channels[ch];
      sample += chData[idx0] + (chData[idx1] - chData[idx0]) * frac;
    }
    sample /= numChannels;

    const clamped = Math.max(-1, Math.min(1, sample));
    const pcm16 = clamped < 0 ? Math.round(clamped * 0x8000) : Math.round(clamped * 0x7fff);
    view.setInt16(byteOffset, pcm16, true);
    byteOffset += 2;
  }

  return new Blob([buffer], { type: 'audio/wav' });
}

async function transcribeWithSingleRetry(
  params: Parameters<typeof fieldNotesService.transcribeAudio>[0]
): Promise<Awaited<ReturnType<typeof fieldNotesService.transcribeAudio>>> {
  try {
    return await fieldNotesService.transcribeAudio(params);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    // Retry once on transient network or 5xx errors
    if (/403|400|401|413|Access denied/i.test(message)) {
      throw err;
    }
    await new Promise((r) => setTimeout(r, 1500));
    return fieldNotesService.transcribeAudio(params);
  }
}

export interface ChunkedTranscribeParams {
  blob: Blob;
  mimeType: string;
  userId: string;
  propertyId: string;
  promptHint?: string;
  diarize?: boolean;
  onProgress?: (stageLabel: string) => void;
}

export interface ChunkedTranscribeResult {
  transcript: string;
  speakerSegments: NoteSpeakerSegment[];
  model: string;
  chunkCount: number;
}

/**
 * Transcribes any audio Blob (small or large, up to 250 MB).
 * - Files <= 14 MB are sent directly in one request.
 * - Files > 14 MB are decoded in the browser, downmixed to 16 kHz mono WAV,
 *   split into 5-minute segments (~9.15 MB each), transcribed sequentially with
 *   progress updates, and stitched back together with continuous timestamps.
 */
export async function transcribeAudioBlobWithAutoChunking(
  params: ChunkedTranscribeParams
): Promise<ChunkedTranscribeResult> {
  const {
    blob,
    mimeType,
    userId,
    propertyId,
    promptHint = '',
    diarize = true,
    onProgress,
  } = params;

  if (blob.size > MAX_AUDIO_UPLOAD_BYTES) {
    throw new Error(
      `Audio file is ${(blob.size / (1024 * 1024)).toFixed(1)} MB (maximum supported size is 250 MB).`
    );
  }

  // Fast path: clips <= 14 MB go directly to the server without re-encoding
  if (blob.size <= DIRECT_TRANSCRIBE_THRESHOLD_BYTES) {
    onProgress?.('Transcribing audio with speaker labels…');
    const audioBase64 = await blobToBase64(blob);
    const result = await transcribeWithSingleRetry({
      userId,
      propertyId,
      audioBase64,
      mimeType,
      promptHint,
      diarize,
    });
    return {
      ...result,
      chunkCount: 1,
    };
  }

  // Large audio path (> 14 MB): decode & split into 16 kHz mono WAV segments
  const sizeMb = (blob.size / (1024 * 1024)).toFixed(1);
  onProgress?.(`Preparing large audio (${sizeMb} MB) — decoding & splitting into segments…`);

  const AudioCtx =
    typeof window !== 'undefined'
      ? window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
      : undefined;

  if (!AudioCtx) {
    throw new Error(
      'This browser cannot decode large audio files automatically. Please use Chrome, Edge, or Safari, or split the audio into smaller clips.'
    );
  }

  const audioCtx = new AudioCtx();
  let audioBuffer: AudioBuffer;
  try {
    const arrayBuffer = await blob.arrayBuffer();
    audioBuffer = await audioCtx.decodeAudioData(arrayBuffer.slice(0));
  } catch {
    throw new Error(
      `Unable to decode this ${sizeMb} MB audio file in the browser. Please convert it to MP3, M4A, WAV, OGG, or WebM and try again.`
    );
  } finally {
    await audioCtx.close().catch(() => {});
  }

  const totalDurationSec = audioBuffer.duration;
  const totalChunks = Math.max(1, Math.ceil(totalDurationSec / CHUNK_DURATION_SECONDS));

  const mergedSegments: NoteSpeakerSegment[] = [];
  const mergedTranscriptParts: string[] = [];
  let modelUsed = 'gemini-3.5-transcribe';

  for (let i = 0; i < totalChunks; i++) {
    const startSec = i * CHUNK_DURATION_SECONDS;
    const endSec = Math.min(totalDurationSec, (i + 1) * CHUNK_DURATION_SECONDS);
    if (endSec - startSec < 0.25) continue;

    onProgress?.(
      totalChunks === 1
        ? `Optimised to speech WAV — transcribing audio (${formatOffsetTimestamp(totalDurationSec)})…`
        : `Transcribing part ${i + 1} of ${totalChunks} (${formatOffsetTimestamp(
            startSec
          )} – ${formatOffsetTimestamp(endSec)})…`
    );

    const chunkWavBlob = encodeAudioBufferSliceToWav16kMono(audioBuffer, startSec, endSec);
    const chunkBase64 = await blobToBase64(chunkWavBlob);

    const partHint =
      totalChunks > 1
        ? `${promptHint ? `${promptHint} · ` : ''}Part ${i + 1} of ${totalChunks} (${formatOffsetTimestamp(
            startSec
          )}–${formatOffsetTimestamp(endSec)})`
        : promptHint;

    const result = await transcribeWithSingleRetry({
      userId,
      propertyId,
      audioBase64: chunkBase64,
      mimeType: 'audio/wav',
      promptHint: partHint,
      diarize,
    });

    modelUsed = result.model || modelUsed;

    if (result.speakerSegments.length > 0) {
      for (const seg of result.speakerSegments) {
        mergedSegments.push({
          ...seg,
          id: `seg-${Date.now()}-${mergedSegments.length + 1}`,
          timestamp: shiftTimestampString(seg.timestamp, startSec),
        });
      }
      const chunkLines = result.speakerSegments.map(
        (seg) => `[${shiftTimestampString(seg.timestamp, startSec)}] ${seg.speaker}: ${seg.text}`
      );
      mergedTranscriptParts.push(chunkLines.join('\n'));
    } else if (result.transcript.trim()) {
      mergedTranscriptParts.push(shiftTranscriptLineTimestamps(result.transcript.trim(), startSec));
    }
  }

  return {
    transcript: mergedTranscriptParts.join('\n').trim(),
    speakerSegments: mergedSegments,
    model: modelUsed,
    chunkCount: totalChunks,
  };
}
