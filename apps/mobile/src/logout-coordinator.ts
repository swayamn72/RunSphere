import type { ActivityQueue } from './activity-queue-core';
import type { AuthStorage } from './auth-storage-core';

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
  /** Automatic expiry drops credentials but retains account-partitioned runs. */
  clearRecorder?: boolean;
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
  clearRecorder = true
}: LogoutDependencies): Promise<void> => {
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

  const results = await Promise.allSettled([
    Promise.resolve().then(() => auth.clear()),
    Promise.resolve().then(() => queue.clear()),
    Promise.resolve().then(() => (clearRecorder && recorder ? recorder.clear() : undefined))
  ]);
  // Don't allow a retry or another sign-in to race an unfinished local wipe.
  for (const result of results) if (result.status === 'rejected') throw result.reason;
};

interface SessionLogoutDependencies extends Pick<LogoutDependencies, 'api' | 'auth' | 'push'> {
  queue: Pick<ActivityQueue, 'clear' | 'beginLogout' | 'completeLogout'>;
  clearAccount(accountId: string): Promise<void>;
}

/** Both Settings and session expiry use the same retryable cleanup. */
export const createSessionLogout = ({
  queue,
  clearAccount,
  ...deps
}: SessionLogoutDependencies) => {
  let running: Promise<void> | undefined;
  const end = async (clearAccountId: string | null) => {
    let recorded = false;
    try {
      await queue.beginLogout(clearAccountId);
      recorded = true;
    } catch {
      // Even if SQLite is unavailable, still try to clear the credentials.
    }
    try {
      await coordinateLogout({
        ...deps,
        queue,
        ...(clearAccountId === null
          ? {}
          : { recorder: { clear: () => clearAccount(clearAccountId) } })
      });
    } catch (error) {
      // A transient database failure may have cleared during the remote calls.
      if (!recorded) await queue.beginLogout(clearAccountId).catch(() => undefined);
      throw error;
    }
    await queue.completeLogout();
  };
  const start = (clearAccountId: string | null) => {
    running ??= end(clearAccountId).finally(() => {
      running = undefined;
    });
    return running;
  };
  return { start };
};
