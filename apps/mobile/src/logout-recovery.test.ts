import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { createActivityQueue, type ActivityQueueDatabase } from './activity-queue-core';
import { createAuthStorage } from './auth-storage-core';
import { createSessionLogout } from './logout-coordinator';

// Reopen both stores over the same data to simulate a process restart.
const phone = async () => {
  const sqlite = new DatabaseSync(':memory:');
  onTestFinished(() => sqlite.close());
  const db: ActivityQueueDatabase = {
    async execAsync(sql) {
      sqlite.exec(sql);
    },
    async runAsync(sql, ...values) {
      return { changes: Number(sqlite.prepare(sql).run(...(values as never[])).changes) };
    },
    async getAllAsync(sql, ...values) {
      return sqlite.prepare(sql).all(...(values as never[])) as never;
    }
  };
  const values = new Map<string, string>();
  const secure = {
    getItemAsync: async (key: string) => values.get(key) ?? null,
    setItemAsync: vi.fn(async (key: string, value: string) => {
      values.set(key, value);
    }),
    deleteItemAsync: async (key: string) => {
      values.delete(key);
    }
  };
  const clearAccount = vi.fn(async (_accountId: string) => {});
  const api = { logout: vi.fn().mockRejectedValue(new Error('offline')) };
  const reopen = async () => {
    const queue = createActivityQueue(db);
    await queue.initialize();
    const auth = createAuthStorage(secure);
    const logout = createSessionLogout({ api, auth, queue, clearAccount });
    const recover = async () => {
      const pending = await queue.pendingLogout();
      if (pending) await logout.start(pending.clearAccountId);
    };
    return { auth, queue, logout, recover };
  };
  const first = await reopen();
  await first.auth.save({ accessToken: 'old', refreshToken: 'refresh', expiresInSeconds: 900 });
  return { ...first, reopen, secure, clearAccount, api };
};

describe('recovering an interrupted sign-out', () => {
  it.each(['owner', null])(
    'finishes a failed credential wipe before session restoration (clear account %s)',
    async (target) => {
      const { logout, queue, secure, clearAccount, reopen } = await phone();
      secure.setItemAsync.mockRejectedValueOnce(new Error('key store busy'));
      const failed = logout.start(target);
      expect(logout.start(null)).toBe(failed);
      await expect(failed).rejects.toThrow('key store busy');
      expect(await queue.pendingLogout()).toEqual({ clearAccountId: target });
      const restarted = await reopen();
      await restarted.recover();
      expect(await restarted.queue.pendingLogout()).toBeUndefined();
      expect(await (await reopen()).auth.read()).toBeUndefined();
      if (target === null) expect(clearAccount).not.toHaveBeenCalled();
      else expect(clearAccount.mock.calls).toEqual([['owner'], ['owner']]);
    }
  );

  it('retries a partial phone cleanup even when credentials are already gone', async () => {
    const { logout, clearAccount, reopen } = await phone();
    clearAccount.mockRejectedValueOnce(new Error('storage busy'));
    await expect(logout.start('owner')).rejects.toThrow('storage busy');
    const restarted = await reopen();
    expect(await restarted.auth.read()).toBeUndefined();
    await restarted.recover();
    await restarted.recover();
    expect(clearAccount.mock.calls).toEqual([['owner'], ['owner']]);
    expect(await restarted.queue.pendingLogout()).toBeUndefined();
  });

  it('still wipes credentials when saving the recovery record fails', async () => {
    const { logout, queue, clearAccount, reopen } = await phone();
    vi.spyOn(queue, 'beginLogout').mockRejectedValueOnce(new Error('write failed'));
    await logout.start('owner');
    expect(clearAccount).toHaveBeenCalledWith('owner');
    expect(await (await reopen()).auth.read()).toBeUndefined();
  });

  it('retries a missed recovery write if the credential wipe also failed', async () => {
    const { logout, queue, secure, reopen } = await phone();
    vi.spyOn(queue, 'beginLogout').mockRejectedValueOnce(new Error('temporarily locked'));
    secure.setItemAsync.mockRejectedValueOnce(new Error('key store busy'));
    await expect(logout.start('owner')).rejects.toThrow('key store busy');
    const restarted = await reopen();
    expect(await restarted.queue.pendingLogout()).toEqual({ clearAccountId: 'owner' });
    await restarted.recover();
    expect(await (await reopen()).auth.read()).toBeUndefined();
  });
});
