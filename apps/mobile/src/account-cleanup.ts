import type { ActivityQueue } from './activity-queue-core';
import type { AuthStorage } from './auth-storage-core';
import { clearPushRegistration, type PushRegistrationStore } from './push-registration';

/** Clears local account data after the deletion request revokes the session. */
export const clearAccountData = async (
  queue: Pick<ActivityQueue, 'clear'>,
  auth: Pick<AuthStorage, 'clear'>,
  push: PushRegistrationStore,
  recorder?: { clear(): Promise<void> }
): Promise<void> => {
  await Promise.all([queue.clear(), auth.clear(), clearPushRegistration(push), recorder?.clear()]);
};
