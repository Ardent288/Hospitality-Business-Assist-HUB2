import { getFirebaseIdToken } from '../firebase';
import type { CitationReference, WebSourceReference } from '../types/hba';
import type { AudioPlaybackService } from './audioPlaybackService';

export interface VoiceSessionCallbacks {
  onReady: (citations: CitationReference[]) => void;
  onInputTranscript: (text: string) => void;
  onOutputTranscript: (text: string) => void;
  onTurnComplete: () => void;
  onInterrupted: () => void;
  onCitations: (citations: CitationReference[]) => void;
  onWebSources: (webSources: WebSourceReference[], webSearchQueries: string[]) => void;
  onMicLevel: (level: number) => void;
  onError: (message: string) => void;
  onClosed: () => void;
}

function downsampleBuffer(
  input: Float32Array,
  inputRate: number,
  targetRate: number
): Float32Array {
  if (inputRate === targetRate || inputRate <= 0) {
    return input;
  }
  const ratio = inputRate / targetRate;
  const newLength = Math.max(1, Math.round(input.length / ratio));
  const result = new Float32Array(newLength);
  for (let i = 0; i < newLength; i++) {
    const pos = i * ratio;
    const index = Math.floor(pos);
    const frac = pos - index;
    const s0 = input[index] ?? 0;
    const s1 = input[Math.min(index + 1, input.length - 1)] ?? s0;
    result[i] = s0 + (s1 - s0) * frac;
  }
  return result;
}

function float32ToPcm16Base64(float32: Float32Array): string {
  const buffer = new ArrayBuffer(float32.length * 2);
  const view = new DataView(buffer);
  for (let i = 0; i < float32.length; i++) {
    const sample = Math.max(-1, Math.min(1, float32[i]));
    view.setInt16(i * 2, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
  }
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

/**
 * VoiceService coordinates 16kHz microphone capture, WebSocket bridging to the
 * server-side Gemini Live API session, and 24kHz audio playback delegation.
 */
export class VoiceService {
  private ws: WebSocket | null = null;
  private inputCtx: AudioContext | null = null;
  private mediaStream: MediaStream | null = null;
  private workletNode: AudioWorkletNode | null = null;
  private processor: ScriptProcessorNode | null = null;
  private sourceNode: MediaStreamAudioSourceNode | null = null;
  private silentGain: GainNode | null = null;
  private active = false;
  private voiceResponseEnabled = true;

  public setVoiceResponseEnabled(enabled: boolean) {
    this.voiceResponseEnabled = enabled;
  }

  public setWebSearchEnabled(enabled: boolean): void {
    if (this.isConnected() && this.ws) {
      try {
        this.ws.send(JSON.stringify({ type: 'config', webSearchEnabled: enabled }));
      } catch {
        // ignore
      }
    }
  }

  public isConnected(): boolean {
    return this.active && this.ws?.readyState === WebSocket.OPEN;
  }

  public sendText(text: string): boolean {
    const trimmed = text.trim();
    if (!trimmed || !this.isConnected() || !this.ws) {
      return false;
    }
    try {
      this.ws.send(JSON.stringify({ type: 'text', text: trimmed }));
      return true;
    } catch {
      return false;
    }
  }

  public async startListening(params: {
    userId: string;
    propertyId: string;
    historySummary: string;
    webSearchEnabled: boolean;
    playback: AudioPlaybackService;
    callbacks: VoiceSessionCallbacks;
  }): Promise<void> {
    this.stopListening();

    const { userId, propertyId, historySummary, webSearchEnabled, playback, callbacks } =
      params;

    if (!navigator.mediaDevices?.getUserMedia) {
      callbacks.onError('Microphone API is unavailable in this browser context.');
      return;
    }

    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
    } catch (err) {
      const msg =
        err instanceof Error && err.name === 'NotAllowedError'
          ? 'Microphone permission denied. Allow microphone access in your browser to use Voice mode.'
          : 'Microphone unavailable. Check audio input device and permissions.';
      callbacks.onError(msg);
      return;
    }

    this.mediaStream = stream;
    playback.stop();
    await playback.warmup();

    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${protocol}//${window.location.host}/api/voice/live`;
    const ws = new WebSocket(wsUrl);
    this.ws = ws;
    this.active = true;

    ws.onopen = () => {
      if (this.ws !== ws) return;
      void getFirebaseIdToken()
        .then((authToken) => {
          if (this.ws !== ws || ws.readyState !== WebSocket.OPEN) return;
          ws.send(
            JSON.stringify({
              type: 'init',
              userId,
              propertyId,
              authToken: authToken ?? undefined,
              historySummary,
              webSearchEnabled,
            })
          );
        })
        .catch(() => {
          if (this.ws !== ws || ws.readyState !== WebSocket.OPEN) return;
          ws.send(
            JSON.stringify({
              type: 'init',
              userId,
              propertyId,
              historySummary,
              webSearchEnabled,
            })
          );
        });
    };

    ws.onmessage = (event) => {
      if (this.ws !== ws) return;
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(event.data as string) as Record<string, unknown>;
      } catch {
        return;
      }

      if (msg.type === 'ready') {
        void this.beginMicCapture(ws, callbacks.onMicLevel);
        callbacks.onReady((msg.citations as CitationReference[]) ?? []);
      } else if (msg.type === 'audio' && typeof msg.data === 'string') {
        if (this.voiceResponseEnabled) {
          playback.enqueuePcm24k(msg.data);
        }
      } else if (msg.type === 'inputTranscript' && typeof msg.text === 'string') {
        callbacks.onInputTranscript(msg.text);
      } else if (msg.type === 'outputTranscript' && typeof msg.text === 'string') {
        callbacks.onOutputTranscript(msg.text);
      } else if (msg.type === 'interrupted') {
        playback.stop();
        callbacks.onInterrupted();
      } else if (msg.type === 'turnComplete') {
        callbacks.onTurnComplete();
      } else if (msg.type === 'citations' && Array.isArray(msg.citations)) {
        callbacks.onCitations(msg.citations as CitationReference[]);
      } else if (msg.type === 'webSources' && Array.isArray(msg.webSources)) {
        callbacks.onWebSources(
          msg.webSources as WebSourceReference[],
          Array.isArray(msg.webSearchQueries)
            ? (msg.webSearchQueries as string[])
            : []
        );
      } else if (msg.type === 'error' && typeof msg.message === 'string') {
        callbacks.onError(msg.message);
        this.stopListening();
      } else if (msg.type === 'closed') {
        this.stopListening();
        callbacks.onClosed();
      }
    };

    ws.onerror = () => {
      if (this.ws !== ws) return;
      callbacks.onError('Voice connection lost. Check AI service status and retry.');
      this.stopListening();
    };

    ws.onclose = () => {
      if (this.ws !== ws) return;
      if (this.active) {
        this.stopListening();
        callbacks.onClosed();
      }
    };
  }

  private forwardCapturedSamples(
    rawSamples: Float32Array,
    inputSampleRate: number,
    ws: WebSocket,
    onMicLevel: (level: number) => void
  ): void {
    if (!this.active || this.ws !== ws || ws.readyState !== WebSocket.OPEN) return;
    const samples = downsampleBuffer(rawSamples, inputSampleRate, 16000);

    let sumSq = 0;
    for (let i = 0; i < samples.length; i++) {
      sumSq += samples[i] * samples[i];
    }
    const rms = Math.sqrt(sumSq / samples.length);
    onMicLevel(Math.min(1, rms * 6));

    const base64Pcm = float32ToPcm16Base64(samples);
    ws.send(JSON.stringify({ type: 'audio', audio: base64Pcm }));
  }

  private async beginMicCapture(
    ws: WebSocket,
    onMicLevel: (level: number) => void
  ): Promise<void> {
    if (!this.mediaStream || !this.active || this.ws !== ws) return;

    let inputCtx: AudioContext;
    try {
      inputCtx = new AudioContext({ sampleRate: 16000 });
    } catch {
      inputCtx = new AudioContext();
    }
    this.inputCtx = inputCtx;

    if (inputCtx.state === 'suspended') {
      await inputCtx.resume();
    }

    const source = inputCtx.createMediaStreamSource(this.mediaStream);
    this.sourceNode = source;

    // Route through zero-gain node so capture runs without echoing mic to speakers
    const silentGain = inputCtx.createGain();
    silentGain.gain.value = 0;
    this.silentGain = silentGain;

    if (inputCtx.audioWorklet) {
      try {
        await inputCtx.audioWorklet.addModule('/pcm-capture-worklet.js');
        if (!this.active || this.ws !== ws) return;

        const workletNode = new AudioWorkletNode(inputCtx, 'pcm-capture-processor');
        this.workletNode = workletNode;
        workletNode.port.onmessage = (ev: MessageEvent<Float32Array>) => {
          this.forwardCapturedSamples(ev.data, inputCtx.sampleRate, ws, onMicLevel);
        };

        source.connect(workletNode);
        workletNode.connect(silentGain);
        silentGain.connect(inputCtx.destination);
        return;
      } catch {
        // Fall through cleanly to ScriptProcessorNode fallback
      }
    }

    const processor = inputCtx.createScriptProcessor(4096, 1, 1);
    this.processor = processor;

    processor.onaudioprocess = (e) => {
      const rawSamples = e.inputBuffer.getChannelData(0);
      this.forwardCapturedSamples(rawSamples, inputCtx.sampleRate, ws, onMicLevel);
    };

    source.connect(processor);
    processor.connect(silentGain);
    silentGain.connect(inputCtx.destination);
  }

  public stopListening(): void {
    this.active = false;

    if (this.workletNode) {
      try {
        this.workletNode.port.onmessage = null;
        this.workletNode.disconnect();
      } catch {
        // ignore
      }
      this.workletNode = null;
    }

    if (this.processor) {
      try {
        this.processor.disconnect();
      } catch {
        // ignore
      }
      this.processor.onaudioprocess = null;
      this.processor = null;
    }

    if (this.silentGain) {
      try {
        this.silentGain.disconnect();
      } catch {
        // ignore
      }
      this.silentGain = null;
    }

    if (this.sourceNode) {
      try {
        this.sourceNode.disconnect();
      } catch {
        // ignore
      }
      this.sourceNode = null;
    }

    if (this.inputCtx) {
      if (this.inputCtx.state !== 'closed') {
        void this.inputCtx.close();
      }
      this.inputCtx = null;
    }

    if (this.mediaStream) {
      for (const track of this.mediaStream.getTracks()) {
        track.stop();
      }
      this.mediaStream = null;
    }

    const oldWs = this.ws;
    this.ws = null;
    if (oldWs) {
      if (oldWs.readyState === WebSocket.OPEN) {
        try {
          oldWs.send(JSON.stringify({ type: 'stop' }));
        } catch {
          // ignore
        }
      }
      try {
        oldWs.close();
      } catch {
        // ignore
      }
    }
  }
}
