import React, { useEffect, useState } from 'react';
import { Download, Monitor, Share } from 'lucide-react';
import { StudioButton, StudioDialog } from './studio';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

function detectStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  const nav = window.navigator as Navigator & { standalone?: boolean };
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    nav.standalone === true
  );
}

function detectIosSafari(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent;
  return /iphone|ipad|ipod/i.test(ua) && /safari/i.test(ua) && !/crios|fxios/i.test(ua);
}

export const DesktopInstallButton: React.FC = () => {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isInstalled, setIsInstalled] = useState<boolean>(detectStandalone);
  const [showModal, setShowModal] = useState(false);
  const isIos = detectIosSafari();

  useEffect(() => {
    const handleBeforeInstall = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };

    const handleAppInstalled = () => {
      setIsInstalled(true);
      setDeferredPrompt(null);
      setShowModal(false);
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstall);
    window.addEventListener('appinstalled', handleAppInstalled);

    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstall);
      window.removeEventListener('appinstalled', handleAppInstalled);
    };
  }, []);

  const handleInstallClick = async () => {
    if (deferredPrompt) {
      await deferredPrompt.prompt();
      const choiceResult = await deferredPrompt.userChoice;
      if (choiceResult.outcome === 'accepted') {
        setIsInstalled(true);
      }
      setDeferredPrompt(null);
    } else {
      setShowModal(true);
    }
  };

  if (isInstalled) return null;

  return (
    <>
      <button
        type="button"
        onClick={() => void handleInstallClick()}
        title="Install HBA Hub as a Desktop or Mobile App"
        className="w-full inline-flex items-center justify-between gap-2 h-8 px-2.5 rounded-md border border-studio-border bg-studio-muted/50 hover:bg-studio-muted text-xs font-semibold text-studio-ink whitespace-nowrap transition-colors"
      >
        <span className="inline-flex items-center gap-1.5">
          <Monitor className="w-3.5 h-3.5 text-studio-accent-ink shrink-0" aria-hidden="true" />
          <span>Install HBA Hub App</span>
        </span>
        <Download className="w-3.5 h-3.5 text-studio-ink-muted shrink-0" aria-hidden="true" />
      </button>

      <StudioDialog
        open={showModal}
        onClose={() => setShowModal(false)}
        title={isIos ? 'Install HBA Hub on iOS / iPadOS' : 'Install HBA Hub on Desktop'}
        icon={<Monitor className="w-4 h-4" aria-hidden="true" />}
        maxWidthClass="max-w-md"
        footer={
          <StudioButton variant="primary" onClick={() => setShowModal(false)}>
            Got it
          </StudioButton>
        }
      >
        {isIos ? (
          <div className="space-y-3 text-xs text-studio-ink-secondary leading-relaxed">
            <p>
              Install HBA Hub to your Home Screen for full-screen access and saved workspace
              preferences:
            </p>
            <ol className="list-decimal pl-5 space-y-1.5">
              <li>
                Tap the <strong className="text-studio-ink">Share</strong> button{' '}
                <Share className="inline w-3.5 h-3.5 text-studio-accent-ink" aria-hidden="true" />{' '}
                in Safari.
              </li>
              <li>
                Scroll down and select{' '}
                <strong className="text-studio-ink">Add to Home Screen</strong>.
              </li>
              <li>
                Tap <strong className="text-studio-ink">Add</strong> to confirm.
              </li>
            </ol>
          </div>
        ) : (
          <div className="space-y-3 text-xs text-studio-ink-secondary leading-relaxed">
            <p>
              Install HBA Hub as a standalone desktop application with a dedicated window, taskbar
              shortcut, and automatic update prompts:
            </p>
            <ol className="list-decimal pl-5 space-y-1.5">
              <li>
                Open this app directly in{' '}
                <strong className="text-studio-ink">Microsoft Edge</strong> or{' '}
                <strong className="text-studio-ink">Google Chrome</strong>.
              </li>
              <li>
                Click the <strong className="text-studio-ink">Install</strong> icon in the address
                bar, or open the browser menu (
                <span className="font-mono bg-studio-muted px-1 rounded">...</span> /{' '}
                <span className="font-mono bg-studio-muted px-1 rounded">⋮</span>) and choose{' '}
                <strong className="text-studio-ink">Apps</strong> &rarr;{' '}
                <strong className="text-studio-ink">Install HBA Hub</strong>.
              </li>
              <li>
                Choose <span className="italic">Pin to taskbar</span> or{' '}
                <span className="italic">Create desktop shortcut</span> when prompted.
              </li>
            </ol>
          </div>
        )}
      </StudioDialog>
    </>
  );
};
