import { HBA_PROPERTIES } from '../data/hbaSyntheticData.ts';
import { runScheduledBscpJsonSyncIfDue } from './bscpMirrorStore.ts';
import { runScheduledPropertyBriefingIfDue } from './dailyBriefingStore.ts';
import { scanPropertyReportDirectoryAsync } from './reportDirectoryStore.ts';

const CHECK_INTERVAL_MS = 45_000;
const INITIAL_BOOT_DELAY_MS = 8_000;

const runningProperties = new Set<string>();
let schedulerTimer: ReturnType<typeof setInterval> | null = null;

async function tickAllProperties(): Promise<void> {
  for (const property of HBA_PROPERTIES) {
    if (runningProperties.has(property.id)) continue;
    runningProperties.add(property.id);
    try {
      // Discover any newly saved/dropped files in data/pms-reports/<PROP> first
      await scanPropertyReportDirectoryAsync(property.id);
      const outcome = await runScheduledPropertyBriefingIfDue(property);
      if (outcome.ran) {
        console.log(
          `[BriefingScheduler] ${property.id} (${outcome.slotKey}): ${outcome.reason}`
        );
      }

      // Automatically download configured BSCP JSON files every 30 minutes
      const bscpJsonOutcome = await runScheduledBscpJsonSyncIfDue(property.id);
      if (bscpJsonOutcome.ran) {
        console.log(`[BscpJsonScheduler] ${property.id}: ${bscpJsonOutcome.reason}`);
      }
    } catch (err) {
      console.error(
        `[BriefingScheduler] Scheduled check failed for ${property.id}:`,
        err instanceof Error ? err.message : err
      );
    } finally {
      runningProperties.delete(property.id);
    }
  }
}

/**
 * Starts the server-side automatic Daily Report Briefing scheduler.
 * Checks every 45s so scheduled updates at 07:15, 12:15, and 16:15 (15 minutes
 * after the 07:00, 12:00, and 16:00 email runs) execute automatically on the backend.
 */
export function startAutomatedBriefingScheduler(): void {
  if (schedulerTimer) return;

  setTimeout(() => {
    void tickAllProperties();
  }, INITIAL_BOOT_DELAY_MS);

  schedulerTimer = setInterval(() => {
    void tickAllProperties();
  }, CHECK_INTERVAL_MS);
}
