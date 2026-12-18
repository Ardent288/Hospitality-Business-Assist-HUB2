import React from 'react';
import {
  AlertCircle,
  Mic,
  MicOff,
  Pause,
  Play,
  Square,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { getAudioStateMeta } from '../theme/hbaTheme';
import type { AudioState, ConnectionStatus } from '../types/hba';

interface VoiceControlBarProps {
  audioState: AudioState;
  isListening: boolean;
  isSpeaking: boolean;
  isPaused: boolean;
  isMuted: boolean;
  volume: number;
  micLevel: number;
  voiceResponseEnabled: boolean;
  voiceConnectionStatus: ConnectionStatus;
  voiceError: string | null;
  onToggleListening: () => void;
  onPauseAudio: () => void;
  onResumeAudio: () => void;
  onStopAudio: () => void;
  onToggleMute: () => void;
  onVolumeChange: (nextVolume: number) => void;
  onToggleVoiceResponse: () => void;
}

export const VoiceControlBar: React.FC<VoiceControlBarProps> = ({
  audioState,
  isListening,
  isSpeaking,
  isPaused,
  isMuted,
  volume,
  micLevel,
  voiceResponseEnabled,
  voiceConnectionStatus,
  voiceError,
  onToggleListening,
  onPauseAudio,
  onResumeAudio,
  onStopAudio,
  onToggleMute,
  onVolumeChange,
  onToggleVoiceResponse,
}) => {
  const stateMeta = getAudioStateMeta(audioState);
  const voiceUnavailable =
    voiceConnectionStatus === 'Not configured' ||
    voiceConnectionStatus === 'Unavailable';

  const canPause = isSpeaking && !isPaused;
  const canResume = isPaused;
  const canStop = isSpeaking || isPaused || isListening || audioState === 'processing';

  // 5-bar subtle acoustic meter (restrained, administrative aesthetic)
  const bars = [0.25, 0.45, 0.65, 0.85, 1.0];

  return (
    <section
      aria-label="Voice and audio controls"
      className="bg-white border-b border-[#D9DDEC] px-3 sm:px-5 py-2.5 shrink-0"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 sm:gap-3">
        {/* Left: Mic + Explicit Audio State + Subtle Activity Bars */}
        <div className="flex items-center gap-2 sm:gap-2.5 flex-wrap">
          <button
            type="button"
            onClick={onToggleListening}
            disabled={voiceUnavailable && !isListening}
            aria-label={isListening ? 'Stop listening' : 'Start listening'}
            aria-pressed={isListening}
            className={`h-9 px-3 rounded text-xs font-semibold inline-flex items-center gap-2 transition-colors whitespace-nowrap shrink-0 ${
              isListening
                ? 'bg-[#B91C1C] hover:bg-[#991B1B] text-white'
                : voiceUnavailable
                ? 'bg-[#EEF0F7] text-[#7A84A8] border border-[#D9DDEC] cursor-not-allowed'
                : 'bg-[#2F3B69] hover:bg-[#232D54] text-[#FAFAFF]'
            }`}
          >
            {isListening ? (
              <>
                <MicOff className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>Stop listening</span>
              </>
            ) : (
              <>
                <Mic className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>Start listening</span>
              </>
            )}
          </button>

          {/* Explicit Text + Icon Audio State (never color-only) */}
          <div
            role="status"
            aria-live="polite"
            className={`h-8 px-2.5 rounded border text-xs font-medium inline-flex items-center gap-2 whitespace-nowrap ${stateMeta.bgClass} ${stateMeta.borderClass} ${stateMeta.textClass}`}
          >
            {audioState === 'error' && (
              <AlertCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            )}
            <span>Audio: {stateMeta.label}</span>

            {/* Restrained subtle waveform bars */}
            <div
              className="flex items-end gap-0.5 h-3.5"
              aria-hidden="true"
            >
              {bars.map((threshold, idx) => {
                const active =
                  (isListening && micLevel >= threshold * 0.45) ||
                  (isSpeaking && !isPaused && !isMuted);
                return (
                  <span
                    key={idx}
                    className={`w-0.5 rounded-xs transition-all duration-150 ${
                      active
                        ? isListening
                          ? 'bg-[#2F3B69] h-3.5'
                          : 'bg-[#15803D] h-3'
                        : 'bg-[#C2C8DF] h-1.5'
                    }`}
                  />
                );
              })}
            </div>
          </div>

          {/* Voice Response On/Off Toggle */}
          <button
            type="button"
            onClick={onToggleVoiceResponse}
            aria-pressed={voiceResponseEnabled}
            aria-label={
              voiceResponseEnabled
                ? 'Turn voice response off'
                : 'Turn voice response on'
            }
            className={`h-8 px-2.5 rounded border text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              voiceResponseEnabled
                ? 'bg-[#ECEDF7] border-[#BFC6E3] text-[#2F3B69] font-semibold'
                : 'bg-[#F8F9FC] border-[#D9DDEC] text-[#434E72] hover:text-[#1B2340]'
            }`}
          >
            Voice response: {voiceResponseEnabled ? 'On' : 'Off'}
          </button>
        </div>

        {/* Right: Playback Transport + Mute + Accessible Volume Slider */}
        <div className="flex items-center gap-1.5 sm:gap-2 flex-wrap">
          {canResume ? (
            <button
              type="button"
              onClick={onResumeAudio}
              aria-label="Resume response"
              className="h-8 px-2.5 rounded border border-[#D9DDEC] bg-white hover:bg-[#F4F5FA] text-xs font-medium text-[#1B2340] inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <Play className="w-3.5 h-3.5 text-[#15803D]" aria-hidden="true" />
              <span>Resume</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={onPauseAudio}
              disabled={!canPause}
              aria-label="Pause response"
              className={`h-8 px-2.5 rounded border text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap ${
                canPause
                  ? 'border-[#D9DDEC] bg-white hover:bg-[#F4F5FA] text-[#1B2340]'
                  : 'border-[#E5E8F3] bg-[#F8F9FC] text-[#9BA3C2] cursor-not-allowed'
              }`}
            >
              <Pause className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Pause</span>
            </button>
          )}

          <button
            type="button"
            onClick={onStopAudio}
            disabled={!canStop}
            aria-label="Stop response"
            className={`h-8 px-2.5 rounded border text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap ${
              canStop
                ? 'border-[#D9DDEC] bg-white hover:bg-[#FEF2F2] hover:text-[#B91C1C] hover:border-[#FECACA] text-[#1B2340]'
                : 'border-[#E5E8F3] bg-[#F8F9FC] text-[#9BA3C2] cursor-not-allowed'
            }`}
          >
            <Square className="w-3 h-3" aria-hidden="true" />
            <span>Stop</span>
          </button>

          <button
            type="button"
            onClick={onToggleMute}
            aria-pressed={isMuted}
            aria-label={isMuted ? 'Unmute response' : 'Mute response'}
            className={`h-8 px-2.5 rounded border text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap ${
              isMuted
                ? 'border-[#FDE68A] bg-[#FFFBEB] text-[#B45309]'
                : 'border-[#D9DDEC] bg-white hover:bg-[#F4F5FA] text-[#1B2340]'
            }`}
          >
            {isMuted ? (
              <VolumeX className="w-3.5 h-3.5" aria-hidden="true" />
            ) : (
              <Volume2 className="w-3.5 h-3.5" aria-hidden="true" />
            )}
            <span>{isMuted ? 'Unmute' : 'Mute'}</span>
          </button>

          {/* Keyboard-accessible Volume Slider */}
          <div className="flex items-center gap-2 pl-1.5 border-l border-[#D9DDEC]">
            <label
              htmlFor="hba-voice-volume"
              className="text-xs font-medium text-[#434E72] tabular-nums whitespace-nowrap"
            >
              Volume {volume}%
            </label>
            <input
              id="hba-voice-volume"
              type="range"
              min={0}
              max={100}
              step={5}
              value={volume}
              onChange={(e) => onVolumeChange(Number(e.target.value))}
              aria-label="Volume"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={volume}
              aria-valuetext={`Volume ${volume} percent`}
              className="w-20 sm:w-24 accent-[#2F3B69] cursor-pointer"
            />
          </div>
        </div>
      </div>

      {voiceError && (
        <div
          role="alert"
          className="mt-2 px-3 py-1.5 rounded border border-[#FECACA] bg-[#FEF2F2] text-xs text-[#B91C1C] flex items-center gap-2"
        >
          <AlertCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          <span>{voiceError}</span>
        </div>
      )}
    </section>
  );
};
