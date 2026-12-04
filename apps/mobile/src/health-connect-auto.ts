import { useEffect, useMemo } from 'react';
import { AppState } from 'react-native';
import { healthConnectStore } from './account-on-phone';
import type { MobileApiClient } from './api-client';
import { healthConnect } from './health-connect';
import { syncHealthConnect, type SyncSummary } from './health-connect-sync';

/** At most this often on app open, so flipping between apps doesn't hammer Health Connect. */
export const AUTO_SYNC_EVERY_MS = 15 * 60 * 1000;

/** Runs `work` unless it last ran within `everyMs`. A failure is quiet; the next open tries again. */
export const createThrottled = (
  work: () => Promise<unknown>,
  everyMs: number,
  now: () => number = Date.now
) => {
  let last = Number.NEGATIVE_INFINITY;
  return (): boolean => {
    if (now() - last < everyMs) return false;
    last = now();
    void work().catch(() => undefined);
    return true;
  };
};

/**
 * Brings in new watch runs when the app opens or comes back to the front
 * (ADR-0020 step 4c), only for an account that connected Health Connect on
 * this phone. Never asks anything: a run whose route needs the runner's OK
 * waits for a tap on "Watches and devices".
 */
export function useHealthConnectAutoSync({
  enabled,
  accountId,
  api,
  onAdded
}: {
  enabled: boolean;
  accountId: string | undefined;
  api: Pick<MobileApiClient, 'createSyncedActivity' | 'uploadActivityChunk' | 'finalizeActivity'>;
  onAdded: () => void;
}) {
  const trigger = useMemo(
    () =>
      enabled && accountId
        ? createThrottled(async () => {
            const summary: SyncSummary = await syncHealthConnect({
              api,
              source: healthConnect,
              store: healthConnectStore,
              accountId
            });
            if (summary.added > 0) onAdded();
          }, AUTO_SYNC_EVERY_MS)
        : undefined,
    [enabled, accountId, api, onAdded]
  );
  useEffect(() => {
    if (!trigger) return;
    trigger();
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') trigger();
    });
    return () => subscription.remove();
  }, [trigger]);
}
