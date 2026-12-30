import * as SecureStore from 'expo-secure-store';
import { activityRecorder } from './activity-recorder.native';
import { clearHealthConnectState, type SyncStore } from './health-connect-sync';

/** Where this phone keeps each account's Health Connect choice (ADR-0020 4c). */
export const healthConnectStore: SyncStore = SecureStore;

/**
 * What this phone holds for one account beyond its sign-in: recorded runs
 * and whether it syncs from Health Connect. Cleared on
 * sign-out and deletion, so the next account on a shared phone starts with none.
 */
export const clearAccountOnPhone = async (accountId: string): Promise<void> => {
  const results = await Promise.allSettled([
    activityRecorder.clearAccount(accountId),
    clearHealthConnectState(healthConnectStore, accountId)
  ]);
  for (const result of results) if (result.status === 'rejected') throw result.reason;
};
