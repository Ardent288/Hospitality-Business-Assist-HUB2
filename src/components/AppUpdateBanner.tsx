import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowUpCircle, RefreshCw, X } from 'lucide-react';
import { registerSW } from 'virtual:pwa-register';

export interface VersionCheckResult {
  version: string;
  buildId: string;
  updateAvailable: boolean;
  persistedOnDisk: boolean;
  lastSavedAt: string | null;
}

export const CHECK_UPDATES_EVENT = 'hba:check-for-updates';

export const AppUpdateBanner: React.FC = () => {
  const [updateAvailable, setUpdateAvailable] = useState(false);
  const [serverVersion, setServerVersion] = useState<string>('v1.6.0-hba');
  const [updating, setUpdating] = useState(false);

  const initialServerBuildIdRef = useRef<string | null>(null);
  const swRegistrationRef = useRef<ServiceWorkerRegistration | null>(null);
  const updateSwFnRef = useRef<((reloadPage?: boolean) => Promise<void>) | null>(null);
  const swNeedsRefreshRef = useRef(false);

  const checkServerVersion = useCallback(async (): Promise<boolean> => {
    try {
      const res = await fetch('/api/version', { cache: 'no-store' });
      if (!res.ok) return false;
      const data = (await res.json()) as {
        version?: string;
        buildId?: string;
        buildTimestamp?: number;
      };
      const buildId = data.buildId ?? (data.buildTimestamp ? String(data.buildTimestamp) : null);
      if (!buildId) return true;

      if (data.version) {
        setServerVersion(data.version);
      }

      // Establish baseline from the FIRST server response (avoids client/server clock skew)
      if (initialServerBuildIdRef.current === null) {
        initialServerBuildIdRef.current = buildId;
        return true;
      }

      if (buildId !== initialServerBuildIdRef.current) {
        setUpdateAvailable(true);
      }
      return true;
    } catch {
      // Ignore transient network errors while polling
      return false;
    }
  }, []);

  const safelyUpdateServiceWorker = useCallback(async () => {
    const registration = swRegistrationRef.current;
    if (!registration) return;
    if (typeof navigator !== 'undefined' && !navigator.onLine) return;
    try {
      await registration.update();
    } catch {
      // Ignore transient ServiceWorker script fetch failures (e.g. dev server restart, offline, or proxy timeout)
    }
  }, []);

  useEffect(() => {
    // Register PWA Service Worker in prompt mode so updates never unexpectedly reload mid-edit
    const updateSW = registerSW({
      immediate: true,
      onNeedRefresh() {
        swNeedsRefreshRef.current = true;
        setUpdateAvailable(true);
      },
      onRegisteredSW(_swUrl, registration) {
        if (registration) {
          swRegistrationRef.current = registration;
        }
      },
      onRegisterError() {
        // Ignore transient SW registration failures in dev preview or offline environments
      },
    });
    updateSwFnRef.current = updateSW;

    const runUpdateCheck = async () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        return;
      }
      const reachable = await checkServerVersion();
      if (reachable) {
        await safelyUpdateServiceWorker();
      }
    };

    // Initial server version baseline + periodic check every 60 seconds
    void checkServerVersion();
    const interval = window.setInterval(() => {
      void runUpdateCheck();
    }, 60000);

    const handleManualCheck = () => {
      void (async () => {
        const reachable = await checkServerVersion();
        if (reachable) {
          await safelyUpdateServiceWorker();
        }
      })();
    };
    window.addEventListener(CHECK_UPDATES_EVENT, handleManualCheck);

    return () => {
      window.clearInterval(interval);
      window.removeEventListener(CHECK_UPDATES_EVENT, handleManualCheck);
    };
  }, [checkServerVersion, safelyUpdateServiceWorker]);

  const handleUpdateNow = async () => {
    setUpdating(true);
    try {
      if (swNeedsRefreshRef.current && updateSwFnRef.current) {
        await updateSwFnRef.current(true);
        // Fallback reload in case SW does not auto-reload within 800ms
        window.setTimeout(() => {
          window.location.reload();
        }, 800);
        return;
      }
      window.location.reload();
    } catch {
      window.location.reload();
    }
  };

  if (!updateAvailable) return null;

  return (
    <div
      role="region"
      aria-label="Software update notification"
      className="bg-[#2F3B69] text-[#FAFAFF] px-4 py-2.5 flex items-center justify-between gap-3 shrink-0 z-50 text-xs"
    >
      <div className="flex items-center gap-2.5 min-w-0">
        <ArrowUpCircle className="w-4 h-4 text-[#C2C8DF] shrink-0" aria-hidden="true" />
        <div className="truncate">
          <span className="font-bold">Update available ({serverVersion}):</span> A newer build of
          HBA Admin Hub is ready. Your Knowledge documents, workspace settings, and conversations
          are saved and preserved across updates.
        </div>
      </div>

      <div className="flex items-center gap-2 shrink-0">
        <button
          type="button"
          disabled={updating}
          onClick={() => void handleUpdateNow()}
          className="h-7 px-3 rounded bg-white text-[#2F3B69] font-semibold hover:bg-[#EEF0F7] inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
        >
          <RefreshCw
            className={`w-3.5 h-3.5 ${updating ? 'animate-spin' : ''}`}
            aria-hidden="true"
          />
          <span>{updating ? 'Updating...' : 'Update Now'}</span>
        </button>
        <button
          type="button"
          onClick={() => setUpdateAvailable(false)}
          aria-label="Dismiss update notification"
          className="p-1 rounded text-[#C2C8DF] hover:text-white transition-colors shrink-0"
        >
          <X className="w-4 h-4" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
};
