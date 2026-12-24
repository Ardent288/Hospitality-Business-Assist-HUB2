import React from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    let displayMsg = error.message || 'An unexpected application error occurred.';
    try {
      const parsed = JSON.parse(displayMsg) as { error?: string; operationType?: string; path?: string };
      if (parsed.error && parsed.operationType) {
        if (parsed.error.toLowerCase().includes('quota exceeded')) {
          displayMsg =
            'Cloud database daily quota was reached. Quota resets tomorrow; local workspace features remain intact.';
        } else if (parsed.error.toLowerCase().includes('permission')) {
          displayMsg = `Cloud permission check blocked ${parsed.operationType} on ${parsed.path ?? 'resource'}. Verify your signed-in account permissions.`;
        } else {
          displayMsg = parsed.error;
        }
      }
    } catch {
      // Keep original message
    }
    return { hasError: true, message: displayMsg };
  }

  override componentDidCatch(error: Error): void {
    console.error('[HBA ErrorBoundary]', error);
  }

  override render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-studio-canvas text-studio-ink flex items-center justify-center p-6">
          <div className="max-w-md w-full bg-studio-surface border border-studio-border rounded-lg p-6 space-y-4">
            <div className="flex items-center gap-2 text-red-600 dark:text-red-400">
              <AlertTriangle className="w-5 h-5 shrink-0" aria-hidden="true" />
              <h1 className="text-base font-bold">HBA Hub Workspace Notice</h1>
            </div>
            <p className="text-xs text-studio-ink-secondary leading-relaxed">
              {this.state.message}
            </p>
            <div className="flex items-center justify-end gap-2 pt-2 border-t border-studio-border">
              <button
                type="button"
                onClick={() => {
                  this.setState({ hasError: false, message: '' });
                  window.location.reload();
                }}
                className="h-9 px-4 rounded-md bg-studio-accent hover:bg-studio-accent-hover text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors"
              >
                <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Reload Workspace</span>
              </button>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
