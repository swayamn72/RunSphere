import { describe, expect, it, vi } from 'vitest';
import { coordinateLogout, createSessionLogout } from './logout-coordinator.js';
import type { PushRegistrationRecord } from './push-registration.js';

const deferred = <T>() => {
  let resolve!: (value: T | PromiseLike<T>) => void;
  const promise = new Promise<T>((next) => {
    resolve = next;
  });
  return { promise, resolve };
};

describe('logout coordinator', () => {
  it.each([true, false])(
    'always clears credentials after push storage and network failures (clear recorder %s)',
    async (clearRecorder) => {
      const api = { logout: vi.fn().mockRejectedValue(new Error('offline')) };
      const auth = { clear: vi.fn() };
      const queue = { clear: vi.fn() };
      const recorder = { clear: vi.fn() };
      const push = { revoke: vi.fn().mockRejectedValue(new Error('push store unavailable')) };
      await coordinateLogout({ api, auth, queue, recorder, push, clearRecorder });
      expect(api.logout).toHaveBeenCalledOnce();
      expect(auth.clear).toHaveBeenCalledOnce();
      expect(queue.clear).toHaveBeenCalledOnce();
      expect(recorder.clear).toHaveBeenCalledTimes(clearRecorder ? 1 : 0);
    }
  );

  it('waits for other cleanup to settle before reporting a failed credential wipe', async () => {
    const pending = deferred<void>();
    const auth = { clear: vi.fn().mockRejectedValue(new Error('credentials still stored')) };
    const recorder = { clear: vi.fn(() => pending.promise) };
    const failed = vi.fn();
    const done = coordinateLogout({
      api: { logout: vi.fn() },
      queue: { clear: vi.fn() },
      auth,
      recorder
    }).catch(failed);
    await vi.waitFor(() => expect(recorder.clear).toHaveBeenCalledOnce());
    expect(failed).not.toHaveBeenCalled();
    pending.resolve();
    await done;
    expect(failed).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'credentials still stored' })
    );
  });

  it('attempts remote logout before clearing auth and the account queue', async () => {
    const calls: string[] = [];
    await coordinateLogout({
      api: { logout: vi.fn(async () => void calls.push('remote')) },
      auth: { clear: vi.fn(async () => void calls.push('auth')) },
      queue: { clear: vi.fn(async () => void calls.push('queue')) }
    });

    expect(calls[0]).toBe('remote');
    expect(calls.slice(1).sort()).toEqual(['auth', 'queue']);
  });

  it('revokes the push address while the session can still authenticate it', async () => {
    const calls: string[] = [];
    await coordinateLogout({
      api: { logout: vi.fn(async () => void calls.push('remote')) },
      auth: { clear: vi.fn(async () => void calls.push('auth')) },
      queue: { clear: vi.fn(async () => void calls.push('queue')) },
      push: { revoke: vi.fn(async () => void calls.push('push')) }
    });

    expect(calls[0]).toBe('push');
    expect(calls[1]).toBe('remote');
  });

  it('still clears local account data when remote logout fails', async () => {
    const auth = { clear: vi.fn().mockResolvedValue(undefined) };
    const queue = { clear: vi.fn().mockResolvedValue(undefined) };

    await expect(
      coordinateLogout({
        api: { logout: vi.fn().mockRejectedValue(new Error('network unavailable')) },
        auth,
        queue
      })
    ).resolves.toBeUndefined();
    expect(auth.clear).toHaveBeenCalledOnce();
    expect(queue.clear).toHaveBeenCalledOnce();
  });

  it('retains the account-scoped recorder on automatic expiry', async () => {
    const recorder = { clear: vi.fn().mockResolvedValue(undefined) };
    await coordinateLogout({
      api: { logout: vi.fn().mockResolvedValue(undefined) },
      auth: { clear: vi.fn().mockResolvedValue(undefined) },
      queue: { clear: vi.fn().mockResolvedValue(undefined) },
      recorder,
      clearRecorder: false
    });

    expect(recorder.clear).not.toHaveBeenCalled();
  });

  it('does not finish until both auth and queue cleanup complete', async () => {
    const authCleanup = deferred<void>();
    const queueCleanup = deferred<void>();
    let finished = false;

    const logout = coordinateLogout({
      api: { logout: vi.fn().mockResolvedValue(undefined) },
      auth: { clear: vi.fn(() => authCleanup.promise) },
      queue: { clear: vi.fn(() => queueCleanup.promise) }
    }).then(() => {
      finished = true;
    });

    await Promise.resolve();
    await Promise.resolve();
    expect(finished).toBe(false);

    authCleanup.resolve();
    await Promise.resolve();
    expect(finished).toBe(false);

    queueCleanup.resolve();
    await logout;
    expect(finished).toBe(true);
  });
});

describe('phone cleanup after account deletion', () => {
  // The stores outlive `launch`, so launching again stands in for a restart.
  const phone = () => {
    const calls: string[] = [];
    let marker: { clearAccountId: string | null } | undefined;
    let record: PushRegistrationRecord | undefined = { deviceId: 'device-1', token: 'token-1' };
    const queue = {
      beginLogout: vi.fn(async (clearAccountId: string | null) => {
        calls.push('begin');
        marker = { clearAccountId };
      }),
      completeLogout: vi.fn(async () => {
        calls.push('complete');
        marker = undefined;
      }),
      clear: vi.fn(async () => void calls.push('queue'))
    };
    const auth = { clear: vi.fn(async () => void calls.push('auth')) };
    const pushStore = {
      read: vi.fn(async () => record),
      save: vi.fn(async () => undefined),
      clear: vi.fn(async () => {
        calls.push('push');
        record = undefined;
      })
    };
    const clearAccount = vi.fn(async (_accountId: string) => void calls.push('recorder'));
    const api = { logout: vi.fn().mockRejectedValue(new Error('session gone')) };
    const push = { revoke: vi.fn().mockRejectedValue(new Error('session gone')) };
    const launch = () => createSessionLogout({ api, auth, queue, push, pushStore, clearAccount });
    return {
      calls,
      queue,
      auth,
      pushStore,
      clearAccount,
      api,
      push,
      launch,
      marker: () => marker,
      record: () => record
    };
  };

  it('retries a failed deletion marker before removing the local account identity', async () => {
    const device = phone();
    const cleanup = device.launch();
    device.queue.beginLogout.mockRejectedValueOnce(new Error('database busy'));
    await expect(cleanup.startAfterDeletion('owner')).rejects.toThrow('database busy');
    expect(device.auth.clear).not.toHaveBeenCalled();
    await cleanup.startAfterDeletion('owner');
    expect(device.clearAccount).toHaveBeenCalledWith('owner');
    expect(device.marker()).toBeUndefined();
  });

  it('records the cleanup first, wipes every store, and makes no remote calls', async () => {
    const device = phone();
    await device.launch().startAfterDeletion('owner');
    expect(device.calls[0]).toBe('begin');
    expect(device.calls.slice(1, -1).sort()).toEqual(['auth', 'push', 'queue', 'recorder']);
    expect(device.calls.at(-1)).toBe('complete');
    expect(device.clearAccount).toHaveBeenCalledWith('owner');
    expect(device.push.revoke).not.toHaveBeenCalled();
    expect(device.api.logout).not.toHaveBeenCalled();
  });

  it('keeps the marker when recordings fail to clear, then finishes on retry', async () => {
    const device = phone();
    device.clearAccount.mockRejectedValueOnce(new Error('storage busy'));
    const cleanup = device.launch();
    await expect(cleanup.startAfterDeletion('owner')).rejects.toThrow('storage busy');
    expect(device.auth.clear).toHaveBeenCalledOnce();
    expect(device.marker()).toEqual({ clearAccountId: 'owner' });

    await cleanup.startAfterDeletion('owner');
    expect(device.clearAccount.mock.calls).toEqual([['owner'], ['owner']]);
    expect(device.marker()).toBeUndefined();
    expect(device.api.logout).not.toHaveBeenCalled();
  });

  it('finishes after a restart, and only once the push record is gone', async () => {
    const device = phone();
    device.pushStore.clear
      .mockRejectedValueOnce(new Error('key store busy'))
      .mockRejectedValueOnce(new Error('key store busy'));
    await expect(device.launch().startAfterDeletion('owner')).rejects.toThrow('key store busy');

    // App startup resumes from the marker through the ordinary sign-out.
    const restarted = device.launch();
    await expect(restarted.start(device.marker()!.clearAccountId)).rejects.toThrow(
      'key store busy'
    );
    expect(device.marker()).toEqual({ clearAccountId: 'owner' });
    expect(device.record()).toBeDefined();

    await restarted.start(device.marker()!.clearAccountId);
    expect(device.record()).toBeUndefined();
    expect(device.marker()).toBeUndefined();
  });

  it('still keeps recordings when a session expires', async () => {
    const device = phone();
    await device.launch().start(null);
    expect(device.clearAccount).not.toHaveBeenCalled();
    expect(device.push.revoke).toHaveBeenCalledOnce();
    expect(device.marker()).toBeUndefined();
  });
});
