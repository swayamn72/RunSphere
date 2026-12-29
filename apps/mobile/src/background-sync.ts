/**
 * One background sync, as the OS runs it.
 *
 * The task can start in a cold process, with no screen mounted. The app's
 * startup is what unlocks the encrypted run store (SQLCipher key, schema
 * upgrades), so a task that went straight to `syncPending` read a locked
 * database and failed every time the app wasn't already open. It opens the
 * store itself first; `initialize` is shared, so a warm process pays nothing.
 */
export type BackgroundSyncOutcome = 'new-data' | 'no-data' | 'failed';

export interface BackgroundSyncDeps {
  readAccountId: () => Promise<string | undefined>;
  openStore: () => Promise<void>;
  syncPending: (accountId: string) => Promise<readonly unknown[]>;
  onError?: (error: unknown) => void;
}

export const runBackgroundSync = async ({
  readAccountId,
  openStore,
  syncPending,
  onError
}: BackgroundSyncDeps): Promise<BackgroundSyncOutcome> => {
  try {
    const accountId = await readAccountId();
    if (!accountId) return 'no-data';
    await openStore();
    const synced = await syncPending(accountId);
    return synced.length > 0 ? 'new-data' : 'no-data';
  } catch (error) {
    onError?.(error);
    return 'failed';
  }
};
