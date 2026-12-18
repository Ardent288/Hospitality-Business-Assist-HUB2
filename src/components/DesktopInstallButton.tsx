import React, { useEffect, useState } from 'react';
import { Download, Monitor, Share, X } from 'lucide-react';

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
        title="Install HBA AI as a Windows Desktop App"
        className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded border border-[#C2C8DF] bg-[#F8F9FC] hover:bg-[#ECEDF7] text-xs font-semibold text-[#2F3B69] whitespace-nowrap shrink-0 transition-colors"
      >
        <Monitor className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        <span className="hidden sm:inline">Install App</span>
        <Download className="w-3 h-3 text-[#5E698E] shrink-0" aria-hidden="true" />
      </button>

      {showModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#1B2340]/40"
          role="dialog"
          aria-modal="true"
          aria-labelledby="install-modal-title"
        >
          <div className="bg-white border border-[#D9DDEC] rounded-md w-full max-w-md p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-[#E5E8F3] pb-3">
              <div className="flex items-center gap-2">
                <Monitor className="w-4 h-4 text-[#2F3B69]" aria-hidden="true" />
                <h2 id="install-modal-title" className="text-base font-bold text-[#1B2340]">
                  {isIos
                    ? 'Install HBA AI on iOS / iPadOS'
                    : 'Install HBA AI on Windows Desktop'}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setShowModal(false)}
                aria-label="Close install instructions"
                className="w-8 h-8 inline-flex items-center justify-center rounded border border-[#D9DDEC] text-[#434E72] hover:bg-[#F8F9FC]"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            {isIos ? (
              <div className="space-y-3 text-xs text-[#273257] leading-relaxed">
                <p>
                  Install HBA AI to your Home Screen for full-screen access and saved workspace
                  preferences:
                </p>
                <ol className="list-decimal pl-5 space-y-1.5">
                  <li>
                    Tap the <strong className="text-[#1B2340]">Share</strong> button{' '}
                    <Share className="inline w-3.5 h-3.5 text-[#2F3B69]" aria-hidden="true" /> in
                    Safari.
                  </li>
                  <li>
                    Scroll down and select{' '}
                    <strong className="text-[#1B2340]">Add to Home Screen</strong>.
                  </li>
                  <li>
                    Tap <strong className="text-[#1B2340]">Add</strong> to confirm.
                  </li>
                </ol>
              </div>
            ) : (
              <div className="space-y-3 text-xs text-[#273257] leading-relaxed">
                <p className="text-[#434E72]">
                  Install HBA AI as a standalone Windows desktop application with a dedicated window,
                  taskbar shortcut, and automatic update prompts:
                </p>
                <ol className="list-decimal pl-5 space-y-1.5">
                  <li>
                    Open this app directly in{' '}
                    <strong className="text-[#1B2340]">Microsoft Edge</strong> or{' '}
                    <strong className="text-[#1B2340]">Google Chrome</strong> (if viewing inside an
                    embedded preview, open it in a full browser tab first).
                  </li>
                  <li>
                    Click the <strong className="text-[#1B2340]">Install</strong> icon in the
                    address bar, or open the browser menu (
                    <span className="font-mono bg-[#F4F5FA] px-1 rounded">...</span> /{' '}
                    <span className="font-mono bg-[#F4F5FA] px-1 rounded">⋮</span>) and choose{' '}
                    <strong className="text-[#1B2340]">Apps</strong> &rarr;{' '}
                    <strong className="text-[#1B2340]">Install HBA AI</strong>.
                  </li>
                  <li>
                    Choose <span className="italic">Pin to taskbar</span> or{' '}
                    <span className="italic">Create desktop shortcut</span> when prompted.
                  </li>
                </ol>
              </div>
            )}

            <div className="flex items-center justify-end pt-2 border-t border-[#E5E8F3]">
              <button
                type="button"
                onClick={() => setShowModal(false)}
                className="h-9 px-4 rounded bg-[#2F3B69] hover:bg-[#232D54] text-[#FAFAFF] font-semibold text-xs transition-colors"
              >
                Got it
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
