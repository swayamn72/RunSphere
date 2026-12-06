import { describe, expect, it, vi } from 'vitest';
import { runBackgroundSync } from './background-sync';

describe('a background sync in a cold process', () => {
  it('opens the encrypted store before reading any run', async () => {
    const order: string[] = [];
    const outcome = await runBackgroundSync({
      readAccountId: async () => 'account-1',
      openStore: async () => {
        order.push('open');
      },
      syncPending: async (accountId) => {
        order.push(`sync:${accountId}`);
        return [{}];
      }
    });

    expect(order).toEqual(['open', 'sync:account-1']);
    expect(outcome).toBe('new-data');
  });

  it('does nothing for a signed-out phone', async () => {
    const openStore = vi.fn(async () => undefined);
    const syncPending = vi.fn(async () => []);

    expect(
      await runBackgroundSync({ readAccountId: async () => undefined, openStore, syncPending })
    ).toBe('no-data');
    expect(openStore).not.toHaveBeenCalled();
    expect(syncPending).not.toHaveBeenCalled();
  });

  it('reports a store that will not open as a failure, without syncing', async () => {
    const syncPending = vi.fn(async () => []);
    const onError = vi.fn();

    expect(
      await runBackgroundSync({
        readAccountId: async () => 'account-1',
        openStore: async () => {
          throw new Error('locked');
        },
        syncPending,
        onError
      })
    ).toBe('failed');
    expect(syncPending).not.toHaveBeenCalled();
    expect(onError).toHaveBeenCalled();
  });
});
