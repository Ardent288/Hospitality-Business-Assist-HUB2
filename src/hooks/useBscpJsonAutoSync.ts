import { useEffect, useRef } from 'react';
import { useSecurityContext } from '../context/SecurityContextProvider';
import { bscpMirrorService } from '../services/bscpMirrorService';

const CHECK_INTERVAL_MS = 60_000;

/**
 * Runs in the background while HBA AI Hub is open to automatically check the
 * connected Gmail inbox (e.g. admin.hbahub@gmail.com) for emailed BSCP Office
 * & Maintenance JSON files and update the communication pages automatically.
 * Also supports optional JSON URL and Google Drive fallbacks if configured.
 */
export function useBscpJsonAutoSync(): void {
  const {
    activeIdentity,
    activePropertyId,
    authorized,
    workspaceConnected,
    workspaceAccessToken,
  } = useSecurityContext();

  const runningRef = useRef(false);
  const lastBackgroundCheckMsRef = useRef<number>(0);

  useEffect(() => {
    if (!authorized || !activePropertyId) return;

    // Reset check throttle when Gmail connects or property changes so first email sync runs promptly
    lastBackgroundCheckMsRef.current = 0;

    const checkAndSyncIfDue = async (initialCheck = false) => {
      if (runningRef.current) return;
      runningRef.current = true;
      try {
        const mirror = await bscpMirrorService.fetchMirror({
          userId: activeIdentity.id,
          propertyId: activePropertyId,
        });
        if (!mirror.autoSyncEnabled) return;

        const intervalMs = Math.max(5, mirror.autoSyncIntervalMinutes || 30) * 60_000;
        const lastMs = mirror.lastAutoSyncAt ? Date.parse(mirror.lastAutoSyncAt) : 0;
        const nextMs = mirror.nextAutoSyncAt ? Date.parse(mirror.nextAutoSyncAt) : 0;
        const nowMs = Date.now();

        // Avoid repeating a background inbox scan more often than the configured interval
        if (
          !initialCheck &&
          lastBackgroundCheckMsRef.current > 0 &&
          nowMs - lastBackgroundCheckMsRef.current < intervalMs
        ) {
          return;
        }

        const isDue =
          initialCheck ||
          (Number.isFinite(nextMs) && nextMs > 0 && nowMs >= nextMs) ||
          (!lastMs &&
            (workspaceConnected ||
              Boolean(mirror.officeJsonUrl) ||
              Boolean(mirror.maintenanceJsonUrl))) ||
          (lastMs > 0 && nowMs - lastMs >= intervalMs);

        if (!isDue) return;

        lastBackgroundCheckMsRef.current = nowMs;
        let updated = false;

        // 1. Primary path: check connected Gmail (admin.hbahub@gmail.com) for emailed BSCP JSON files
        if (workspaceConnected && workspaceAccessToken) {
          try {
            const gmailRes = await bscpMirrorService.syncFromGmailJson({
              accessToken: workspaceAccessToken,
              userId: activeIdentity.id,
              propertyId: activePropertyId,
              scope: 'all',
              inboxAddress: mirror.gmailInboxAddress,
              lastOfficeEmailId: mirror.lastOfficeEmailId,
              lastMaintenanceEmailId: mirror.lastMaintenanceEmailId,
              force: false,
            });
            if (gmailRes.downloaded) {
              updated = true;
            }
          } catch {
            // Silent background failure — manual Check Email Now surfaces actionable messages
          }
        }

        // 2. Optional fallback: server-side JSON URL download if configured
        if (!updated && (mirror.officeJsonUrl || mirror.maintenanceJsonUrl)) {
          try {
            const urlRes = await bscpMirrorService.syncJsonNow({
              userId: activeIdentity.id,
              propertyId: activePropertyId,
              scope: 'all',
            });
            if (urlRes.downloaded) updated = true;
          } catch {
            // Ignore transient background errors
          }
        }

        if (updated) {
          window.dispatchEvent(
            new CustomEvent('hba:bscp-mirror-updated', {
              detail: { propertyId: activePropertyId },
            })
          );
        }
      } catch {
        // Ignore transient background errors
      } finally {
        runningRef.current = false;
      }
    };

    // Run an initial check shortly after mount / Gmail sign-in
    const initialTimer = window.setTimeout(() => {
      if (workspaceConnected && workspaceAccessToken) {
        void checkAndSyncIfDue(true);
      }
    }, 1500);

    const timer = window.setInterval(() => {
      void checkAndSyncIfDue(false);
    }, CHECK_INTERVAL_MS);

    return () => {
      window.clearTimeout(initialTimer);
      window.clearInterval(timer);
    };
  }, [
    activeIdentity.id,
    activePropertyId,
    authorized,
    workspaceAccessToken,
    workspaceConnected,
  ]);
}
