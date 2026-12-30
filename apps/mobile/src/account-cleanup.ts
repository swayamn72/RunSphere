import type { ActivityQueue } from './activity-queue-core';
import type { AuthStorage } from './auth-storage-core';
import { clearPushRegistration, type PushRegistrationStore } from './push-registration';

/** The local half of ending a session, shared by sign-out and account deletion. */
export const clearAccountData = async (
  queue: Pick<ActivityQueue, 'clear'>,
  auth: Pick<AuthStorage, 'clear'>,
  push?: PushRegistrationStore,
  recorder?: { clear(): Promise<void> }
): Promise<void> => {
  const results = await Promise.allSettled([
    Promise.resolve().then(() => auth.clear()),
    Promise.resolve().then(() => queue.clear()),
    Promise.resolve().then(() => (push ? clearPushRegistration(push) : undefined)),
    Promise.resolve().then(() => recorder?.clear())
  ]);
  // Don't allow a retry or another sign-in to race an unfinished local wipe.
  for (const result of results) if (result.status === 'rejected') throw result.reason;
};
