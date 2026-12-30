import { clearAccountData } from './account-cleanup';
import type { ActivityQueue } from './activity-queue-core';
import type { AuthStorage } from './auth-storage-core';
import type { PushRegistrationStore } from './push-registration';

export interface LogoutApi {
  logout(): Promise<void>;
}

export interface LogoutDependencies {
  api: LogoutApi;
  auth: Pick<AuthStorage, 'clear'>;
  queue: Pick<ActivityQueue, 'clear'>;
  recorder?: { clear(): Promise<void> };
  /** Revokes this installation's push address; absent until push is registered. */
  push?: { revoke(): Promise<void> };
  /** The local push record. Unlike the remote revoke, failing to clear it fails the wipe. */
  pushStore?: PushRegistrationStore;
  /** Automatic expiry drops credentials but retains account-partitioned runs. */
  clearRecorder?: boolean;
  /** Deleting the account already ended the session, so there is nothing to revoke remotely. */
  sessionDeleted?: boolean;
}

/**
 * Revokes the refresh token when possible, then clears local account state before allowing the UI
 * to reset. A remote/network failure must never strand a user in a locally authenticated session.
 */
export const coordinateLogout = async ({
  api,
  auth,
  queue,
  recorder,
  push,
  pushStore,
  clearRecorder = true,
  sessionDeleted = false
}: LogoutDependencies): Promise<void> => {
  if (!sessionDeleted) {
    // Revoke the push address while the session can still authenticate the call;
    // after `auth.clear()` there is no credential left to revoke it with.
    try {
      await push?.revoke();
    } catch {
      // The local push record can also fail to read or clear. Neither failure
      // should leave the phone signed in or prevent refresh token revocation.
    }
    try {
      await api.logout();
    } catch {
      // Remote logout is best-effort. Local credentials still need to be removed.
    }
  }

  await clearAccountData(queue, auth, pushStore, clearRecorder ? recorder : undefined);
};

interface SessionLogoutDependencies extends Pick<
  LogoutDependencies,
  'api' | 'auth' | 'push' | 'pushStore'
> {
  queue: Pick<ActivityQueue, 'clear' | 'beginLogout' | 'completeLogout'>;
  clearAccount(accountId: string): Promise<void>;
}

/** Settings, session expiry and account deletion use the same retryable cleanup. */
export const createSessionLogout = ({
  queue,
  clearAccount,
  pushStore,
  ...deps
}: SessionLogoutDependencies) => {
  let running: Promise<void> | undefined;
  const end = async (clearAccountId: string | null, sessionDeleted: boolean) => {
    let recorded = false;
    try {
      await queue.beginLogout(clearAccountId);
      recorded = true;
    } catch (error) {
      // After confirmed deletion the session is already revoked. Keep the
      // account identity until its recovery marker can be written.
      if (sessionDeleted) throw error;
      // Even if SQLite is unavailable, still try to clear the credentials.
    }
    try {
      await coordinateLogout({
        ...deps,
        queue,
        sessionDeleted,
        // The marker doesn't say whether a wipe began as a deletion, so every
        // account wipe has to clear the push record before the marker goes.
        ...(clearAccountId === null
          ? {}
          : {
              recorder: { clear: () => clearAccount(clearAccountId) },
              ...(pushStore ? { pushStore } : {})
            })
      });
    } catch (error) {
      // A transient database failure may have cleared during the remote calls.
      if (!recorded) await queue.beginLogout(clearAccountId).catch(() => undefined);
      throw error;
    }
    await queue.completeLogout();
  };
  const run = (clearAccountId: string | null, sessionDeleted: boolean) => {
    running ??= end(clearAccountId, sessionDeleted).finally(() => {
      running = undefined;
    });
    return running;
  };
  return {
    start: (clearAccountId: string | null) => run(clearAccountId, false),
    /** After the account is deleted: the same cleanup, with no calls for a session that is gone. */
    startAfterDeletion: (clearAccountId: string | null) => run(clearAccountId, true)
  };
};
