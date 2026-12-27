import { describe, expect, it, vi } from 'vitest';
import { coordinateLogout } from './logout-coordinator.js';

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
