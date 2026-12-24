import React, { useEffect, useState } from 'react';
import { Bot, Clock, Loader2 } from 'lucide-react';

interface AiWorkingGaugeProps {
  isWorking: boolean;
  taskLabel?: string;
  onCancel?: () => void;
}

export const AiWorkingGauge: React.FC<AiWorkingGaugeProps> = ({
  isWorking,
  taskLabel = 'Processing AI operational request…',
  onCancel,
}) => {
  const [progress, setProgress] = useState<number>(10);
  const [secondsRemaining, setSecondsRemaining] = useState<number>(12);

  useEffect(() => {
    if (!isWorking) {
      setProgress(100);
      return;
    }

    setProgress(15);
    setSecondsRemaining(12);

    const interval = window.setInterval(() => {
      setProgress((prev) => {
        if (prev >= 90) return prev;
        const next = prev + Math.floor(Math.random() * 15) + 5;
        return next > 90 ? 90 : next;
      });
      setSecondsRemaining((prev) => (prev > 1 ? prev - 1 : 1));
    }, 800);

    return () => {
      window.clearInterval(interval);
    };
  }, [isWorking, taskLabel]);

  if (!isWorking && progress === 100) {
    return null;
  }

  return (
    <aside
      role="status"
      aria-live="polite"
      className="fixed bottom-4 right-4 z-50 bg-studio-surface text-studio-ink border border-studio-border-strong rounded-lg shadow-xl p-4 w-80 max-w-[calc(100vw-2rem)] space-y-3"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-md bg-studio-accent-tint text-studio-accent-ink flex items-center justify-center shrink-0">
            <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <div className="text-xs font-bold text-studio-ink flex items-center gap-1.5">
              <span>HBA AI Working</span>
              <Bot className="w-3.5 h-3.5 text-studio-accent-ink" aria-hidden="true" />
            </div>
            <div className="text-[11px] text-studio-ink-muted truncate max-w-[180px]">
              {taskLabel}
            </div>
          </div>
        </div>

        <div className="text-right shrink-0">
          <div className="text-xs font-mono font-bold text-studio-accent-ink tabular-nums">
            {progress}%
          </div>
          <div className="text-[10px] text-studio-ink-muted tabular-nums flex items-center gap-1">
            <Clock className="w-3 h-3" aria-hidden="true" />
            <span>~{secondsRemaining}s left</span>
          </div>
        </div>
      </div>

      {/* Progress Bar */}
      <div className="w-full bg-studio-muted h-1.5 rounded-full overflow-hidden">
        <div
          className="bg-studio-accent h-full transition-all duration-300 ease-out"
          style={{ width: `${progress}%` }}
        />
      </div>

      <div className="flex items-center justify-between text-[10px] text-studio-ink-muted pt-1 border-t border-studio-border">
        <span>
          Est. finish:{' '}
          {new Date(Date.now() + secondsRemaining * 1000).toLocaleTimeString([], {
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
          })}
        </span>
        {onCancel && (
          <button
            type="button"
            onClick={onCancel}
            className="hover:text-studio-ink underline"
          >
            Dismiss
          </button>
        )}
      </div>
    </aside>
  );
};
