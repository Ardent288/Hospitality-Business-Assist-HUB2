/**
 * AudioPlaybackService handles 24kHz PCM16 audio output from Gemini Live API
 * with gapless scheduling, Pause/Resume via AudioContext suspend/resume,
 * Stop (flushes queued buffers without erasing conversation transcript),
 * Mute, and Volume (GainNode 0..1).
 */
export class AudioPlaybackService {
  private ctx: AudioContext | null = null;
  private gainNode: GainNode | null = null;
  private nextStartTime = 0;
  private activeSources = new Set<AudioBufferSourceNode>();
  private volume = 0.7; // Default 70%
  private muted = false;
  private paused = false;
  private onPlaybackChange?: (isSpeaking: boolean) => void;

  public setPlaybackListener(listener: (isSpeaking: boolean) => void) {
    this.onPlaybackChange = listener;
  }

  private ensureContext(): AudioContext {
    if (!this.ctx || this.ctx.state === 'closed') {
      try {
        this.ctx = new AudioContext({ sampleRate: 24000 });
      } catch {
        this.ctx = new AudioContext();
      }
      this.gainNode = this.ctx.createGain();
      this.gainNode.gain.value = this.muted ? 0 : this.volume;
      this.gainNode.connect(this.ctx.destination);
      this.nextStartTime = this.ctx.currentTime;
    }
    return this.ctx;
  }

  public async warmup(): Promise<void> {
    const ctx = this.ensureContext();
    if (ctx.state === 'suspended' && !this.paused) {
      await ctx.resume();
    }
  }

  public enqueuePcm24k(base64Pcm: string): void {
    const ctx = this.ensureContext();
    if (!this.gainNode) return;
    if (ctx.state === 'suspended' && !this.paused) {
      void ctx.resume().catch(() => {
        // Browser may require next user gesture if autoplay was blocked
      });
    }

    const normalized = base64Pcm.replace(/-/g, '+').replace(/_/g, '/').replace(/\s/g, '');
    const binary = atob(normalized);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }

    const sampleCount = Math.floor(bytes.byteLength / 2);
    if (sampleCount === 0) return;

    const int16 = new Int16Array(bytes.buffer, bytes.byteOffset, sampleCount);
    const float32 = new Float32Array(sampleCount);
    for (let i = 0; i < sampleCount; i++) {
      float32[i] = int16[i] / 32768;
    }

    const buffer = ctx.createBuffer(1, float32.length, 24000);
    buffer.copyToChannel(float32, 0);

    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(this.gainNode);

    const now = ctx.currentTime;
    if (this.nextStartTime < now) {
      this.nextStartTime = now + 0.02;
    }

    source.start(this.nextStartTime);
    this.nextStartTime += buffer.duration;

    this.activeSources.add(source);
    if (!this.paused) {
      this.onPlaybackChange?.(true);
    }

    source.onended = () => {
      this.activeSources.delete(source);
      if (this.activeSources.size === 0) {
        this.onPlaybackChange?.(false);
      }
    };
  }

  public async pause(): Promise<void> {
    this.paused = true;
    if (this.ctx && this.ctx.state === 'running') {
      await this.ctx.suspend();
    }
    this.onPlaybackChange?.(false);
  }

  public async resume(): Promise<void> {
    this.paused = false;
    if (this.ctx && this.ctx.state === 'suspended') {
      await this.ctx.resume();
    }
    if (this.activeSources.size > 0) {
      this.onPlaybackChange?.(true);
    }
  }

  public stop(): void {
    this.paused = false;
    for (const src of this.activeSources) {
      try {
        src.stop();
        src.disconnect();
      } catch {
        // ignore already stopped
      }
    }
    this.activeSources.clear();
    if (this.ctx) {
      this.nextStartTime = this.ctx.currentTime;
    }
    this.onPlaybackChange?.(false);
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.gainNode && this.ctx) {
      this.gainNode.gain.setValueAtTime(muted ? 0 : this.volume, this.ctx.currentTime);
    }
  }

  public setVolume(percent: number): void {
    const clamped = Math.max(0, Math.min(100, percent));
    this.volume = clamped / 100;
    if (this.gainNode && this.ctx && !this.muted) {
      this.gainNode.gain.setValueAtTime(this.volume, this.ctx.currentTime);
    }
  }

  public hasPendingAudio(): boolean {
    return this.activeSources.size > 0;
  }

  public isPaused(): boolean {
    return this.paused;
  }

  public async dispose(): Promise<void> {
    this.stop();
    if (this.ctx && this.ctx.state !== 'closed') {
      await this.ctx.close();
    }
    this.ctx = null;
    this.gainNode = null;
  }
}
