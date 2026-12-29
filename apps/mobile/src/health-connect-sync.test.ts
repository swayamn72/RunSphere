import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ConnectedRunSource } from '@runsphere/contracts';
import { ApiFailure, type ActivityChunk } from './api-client';
import type {
  HealthConnectRoute,
  HealthConnectSession,
  HealthConnectSource
} from './health-connect-model';
import {
  connectHealthConnect,
  disconnectHealthConnect,
  loadHealthConnectState,
  resetHealthConnectSync,
  saveHealthConnectState,
  syncHealthConnect,
  syncWindow,
  type SyncStore
} from './health-connect-sync';

// Synthetic points on a made-up grid, not anyone's real route.
const route = (count = 3): HealthConnectRoute => ({
  kind: 'route',
  points: Array.from({ length: count }, (_, index) => ({
    recordedAt: new Date(Date.UTC(2026, 11, 3, 0, 30, index * 10)).toISOString(),
    latitude: 10 + index * 0.0001,
    longitude: 20
  }))
});

const run = (id: string, overrides: Partial<HealthConnectSession> = {}): HealthConnectSession => ({
  id,
  startTime: '2026-12-03T00:30:00.000Z',
  endTime: '2026-12-03T01:00:00.000Z',
  treadmill: false,
  route: route(),
  ...overrides
});

const memoryStore = (): SyncStore & { items: Map<string, string> } => {
  const items = new Map<string, string>();
  return {
    items,
    getItemAsync: async (key) => items.get(key) ?? null,
    setItemAsync: async (key, value) => {
      items.set(key, value);
    },
    deleteItemAsync: async (key) => {
      items.delete(key);
    }
  };
};

const fakeSource = (sessions: HealthConnectSession[]): HealthConnectSource => ({
  availability: vi.fn(async () => 'available' as const),
  requestAccess: vi.fn(async () => ({ exercise: true, heartRate: true })),
  grantedAccess: vi.fn(async () => ({ exercise: true, heartRate: true })),
  runningSessions: vi.fn(async () => sessions),
  requestRoute: vi.fn(async () => route()),
  heartRate: vi.fn(async () => [{ at: Date.UTC(2026, 11, 3, 0, 30, 0), bpm: 150.4 }]),
  disconnect: vi.fn(async () => undefined)
});

const fakeApi = (status: 'received' | 'derived' | 'deleted' = 'received') => ({
  createSyncedActivity: vi.fn(async (input: { sourceActivityId: string }) => ({
    id: `server-${input.sourceActivityId}`,
    status
  })),
  uploadActivityChunk: vi.fn(async (_id: string, _chunk: ActivityChunk) => undefined),
  finalizeActivity: vi.fn(async () => ({ id: 'x', status: 'accepted' as const }))
});

const deleteApi = (deleted = 0) => ({
  deleteRunsFromSource: vi.fn(async (source: ConnectedRunSource) => ({ source, deleted }))
});

const now = new Date('2026-12-04T05:00:00.000Z');
const accountId = 'account-1';

const connected = async (store: SyncStore, extra: { settled?: string[] } = {}) =>
  saveHealthConnectState(store, accountId, { connected: true, settled: extra.settled ?? [] });

afterEach(() => resetHealthConnectSync());

describe('Health Connect sync (ADR-0020 4c)', () => {
  it('does nothing until this account has connected', async () => {
    const source = fakeSource([run('a')]);
    const api = fakeApi();
    const summary = await syncHealthConnect({ api, source, store: memoryStore(), accountId, now });
    expect(summary).toMatchObject({ added: 0 });
    expect(source.runningSessions).not.toHaveBeenCalled();
    expect(api.createSyncedActivity).not.toHaveBeenCalled();
  });

  it('sends a new run through the normal upload, with heart rate, once', async () => {
    const store = memoryStore();
    await connected(store);
    const source = fakeSource([run('a', { device: 'Test Watch' })]);
    const api = fakeApi();
    const first = await syncHealthConnect({ api, source, store, accountId, now });
    expect(first).toMatchObject({ added: 1, skipped: 0 });
    expect(api.createSyncedActivity).toHaveBeenCalledWith(
      {
        source: 'health_connect',
        sourceActivityId: 'a',
        startedAt: '2026-12-03T00:30:00.000Z',
        sourceDevice: 'Test Watch'
      },
      'hc:a',
      accountId
    );
    const chunk = api.uploadActivityChunk.mock.calls[0]?.[1];
    expect(chunk?.points[0]?.heartRateBpm).toBe(150);
    expect(api.finalizeActivity).toHaveBeenCalledTimes(1);

    const again = await syncHealthConnect({ api, source, store, accountId, now });
    expect(again.added).toBe(0);
    expect(api.createSyncedActivity).toHaveBeenCalledTimes(1);
  });

  it('sends an Apple Health run as one, reading its route only when it is new', async () => {
    const store = memoryStore();
    await connected(store, { settled: ['old'] });
    const later = { kind: 'later' } as const;
    const source = {
      ...fakeSource([run('old', { route: later }), run('new', { route: later })]),
      kind: 'apple_health' as const
    };
    const api = fakeApi();
    expect((await syncHealthConnect({ api, source, store, accountId, now })).added).toBe(1);
    expect(source.requestRoute).toHaveBeenCalledTimes(1);
    expect(source.requestRoute).toHaveBeenCalledWith('new');
    expect(api.createSyncedActivity).toHaveBeenCalledWith(
      expect.objectContaining({ source: 'apple_health', sourceActivityId: 'new' }),
      'ah:new',
      accountId
    );
    const gone = deleteApi(1);
    await disconnectHealthConnect({ api: gone, source, store, accountId, runs: 'delete' });
    expect(gone.deleteRunsFromSource).toHaveBeenCalledWith('apple_health');
  });

  it('looks again at an Apple Health run whose route has not arrived, but not a treadmill', async () => {
    const store = memoryStore();
    await connected(store);
    const later = { kind: 'later' } as const;
    const source = {
      ...fakeSource([
        run('late', { route: later }),
        run('indoor', { route: later, treadmill: true })
      ]),
      kind: 'apple_health' as const
    };
    vi.mocked(source.requestRoute).mockResolvedValue({ kind: 'none' });
    const api = fakeApi();
    const first = await syncHealthConnect({ api, source, store, accountId, now });
    expect(first).toMatchObject({ added: 0, skipped: 2 });
    expect((await loadHealthConnectState(store, accountId)).settled).toEqual(['indoor']);
    vi.mocked(source.requestRoute).mockResolvedValue(route());
    const next = await syncHealthConnect({ api, source, store, accountId, now });
    expect(next).toMatchObject({ added: 1, skipped: 0 });
  });

  it('leaves out heart rate the runner did not allow', async () => {
    const store = memoryStore();
    await connected(store);
    const source = fakeSource([run('a')]);
    vi.mocked(source.grantedAccess).mockResolvedValue({ exercise: true, heartRate: false });
    const api = fakeApi();
    await syncHealthConnect({ api, source, store, accountId, now });
    expect(source.heartRate).not.toHaveBeenCalled();
    const chunk = api.uploadActivityChunk.mock.calls[0]?.[1];
    expect(chunk?.points.some((point) => point.heartRateBpm !== undefined)).toBe(false);
  });

  it('does not upload again a run the server already has or the runner deleted', async () => {
    const store = memoryStore();
    await connected(store);
    const api = fakeApi('deleted');
    const summary = await syncHealthConnect({
      api,
      source: fakeSource([run('a')]),
      store,
      accountId,
      now
    });
    expect(summary.added).toBe(0);
    expect(api.uploadActivityChunk).not.toHaveBeenCalled();
    expect((await loadHealthConnectState(store, accountId)).settled).toEqual(['a']);
  });

  it('skips treadmill runs and runs with no route, and never asks about them again', async () => {
    const store = memoryStore();
    await connected(store);
    const api = fakeApi();
    const source = fakeSource([
      run('treadmill', { treadmill: true, route: { kind: 'none' } }),
      run('no-route', { route: { kind: 'none' } }),
      run('one-point', { route: route(1) })
    ]);
    const summary = await syncHealthConnect({ api, source, store, accountId, now });
    expect(summary).toMatchObject({ added: 0, skipped: 3 });
    expect(api.createSyncedActivity).not.toHaveBeenCalled();
  });

  it('only asks about a route from a tap on "Sync now"', async () => {
    const store = memoryStore();
    await connected(store);
    const api = fakeApi();
    const source = fakeSource([run('a', { route: { kind: 'ask' } })]);
    const quiet = await syncHealthConnect({ api, source, store, accountId, now });
    expect(quiet.needRoute.map((session) => session.id)).toEqual(['a']);
    expect(source.requestRoute).not.toHaveBeenCalled();

    const tapped = await syncHealthConnect({
      api,
      source,
      store,
      accountId,
      now,
      askForRoutes: true
    });
    expect(source.requestRoute).toHaveBeenCalledWith('a');
    expect(tapped).toMatchObject({ added: 1, needRoute: [] });
  });

  it('stops on a lost connection and tries the rest next time', async () => {
    const store = memoryStore();
    await connected(store);
    const api = fakeApi();
    api.createSyncedActivity.mockRejectedValueOnce(new TypeError('Network request failed'));
    const source = fakeSource([run('a'), run('b')]);
    const summary = await syncHealthConnect({ api, source, store, accountId, now });
    expect(summary).toMatchObject({ added: 0, stopped: 'offline' });
    expect(api.createSyncedActivity).toHaveBeenCalledTimes(1);
    const state = await loadHealthConnectState(store, accountId);
    expect(state.settled).toEqual([]);
    expect(state.lastSyncedAt).toBeUndefined();

    const next = await syncHealthConnect({ api, source, store, accountId, now });
    expect(next).toMatchObject({ added: 2 });
    expect(next.stopped).toBeUndefined();
  });

  it('says so when Health Connect access was turned off in Android', async () => {
    const store = memoryStore();
    await connected(store);
    const source = fakeSource([run('a')]);
    vi.mocked(source.grantedAccess).mockResolvedValue({ exercise: false, heartRate: false });
    const summary = await syncHealthConnect({ api: fakeApi(), source, store, accountId, now });
    expect(summary).toMatchObject({ added: 0, stopped: 'no-access' });
    expect(source.runningSessions).not.toHaveBeenCalled();
  });

  it('settles a run the server refuses, and carries on with the rest', async () => {
    const store = memoryStore();
    await connected(store);
    const api = fakeApi();
    api.createSyncedActivity.mockRejectedValueOnce(new ApiFailure(400, 'no'));
    const summary = await syncHealthConnect({
      api,
      source: fakeSource([run('a'), run('b')]),
      store,
      accountId,
      now
    });
    expect(summary).toMatchObject({ added: 1, skipped: 1 });
  });

  it('still reads an older run waiting for its route on the next sync', async () => {
    // The first sync reads 30 days but can't ask about routes. If it recorded
    // "synced now", the tap to allow a route would read only 3 days back and
    // miss this run.
    const store = memoryStore();
    await connected(store);
    const old = run('old', {
      startTime: '2026-11-20T00:30:00.000Z',
      endTime: '2026-11-20T01:00:00.000Z',
      route: { kind: 'ask' }
    });
    await syncHealthConnect({ api: fakeApi(), source: fakeSource([old]), store, accountId, now });

    const window = syncWindow(await loadHealthConnectState(store, accountId), now);
    expect(window.from.getTime()).toBeLessThanOrEqual(Date.parse(old.startTime));
  });

  it('reads 30 days on the first sync, then from 3 days before the last one', () => {
    expect(syncWindow({ connected: true, settled: [] }, now).from.toISOString()).toBe(
      '2026-11-04T05:00:00.000Z'
    );
    expect(
      syncWindow(
        { connected: true, settled: [], lastSyncedAt: '2026-12-03T05:00:00.000Z' },
        now
      ).from.toISOString()
    ).toBe('2026-11-30T05:00:00.000Z');
  });

  it('keeps each account’s choice apart on a shared phone', async () => {
    const store = memoryStore();
    await connected(store);
    const api = fakeApi();
    const summary = await syncHealthConnect({
      api,
      source: fakeSource([run('a')]),
      store,
      accountId: 'account-2',
      now
    });
    expect(summary.added).toBe(0);
    expect(api.createSyncedActivity).not.toHaveBeenCalled();
  });

  it('connects only on a yes, and disconnecting forgets the choice', async () => {
    const store = memoryStore();
    const source = fakeSource([]);
    vi.mocked(source.requestAccess).mockResolvedValueOnce({ exercise: false, heartRate: false });
    expect(await connectHealthConnect({ source, store, accountId })).toBe('not-allowed');
    expect((await loadHealthConnectState(store, accountId)).connected).toBe(false);

    expect(await connectHealthConnect({ source, store, accountId })).toBe('connected');
    expect((await loadHealthConnectState(store, accountId)).connected).toBe(true);

    const api = deleteApi();
    expect(await disconnectHealthConnect({ api, source, store, accountId, runs: 'keep' })).toBe(0);
    expect(api.deleteRunsFromSource).not.toHaveBeenCalled();
    expect(source.disconnect).toHaveBeenCalled();
    expect((await loadHealthConnectState(store, accountId)).connected).toBe(false);
    expect(store.items.size).toBe(0);
  });

  it('deletes the runs it added before letting go, when the runner chooses to', async () => {
    const store = memoryStore();
    await connected(store);
    const source = fakeSource([]);
    const api = deleteApi(3);
    expect(await disconnectHealthConnect({ api, source, store, accountId, runs: 'delete' })).toBe(
      3
    );
    expect(api.deleteRunsFromSource).toHaveBeenCalledWith('health_connect');
    expect(vi.mocked(api.deleteRunsFromSource).mock.invocationCallOrder[0]!).toBeLessThan(
      vi.mocked(source.disconnect).mock.invocationCallOrder[0]!
    );
    expect((await loadHealthConnectState(store, accountId)).connected).toBe(false);
  });

  it('stays connected when the runs couldn’t be deleted, so the runner can try again', async () => {
    const store = memoryStore();
    await connected(store);
    const source = fakeSource([]);
    const api = deleteApi();
    vi.mocked(api.deleteRunsFromSource).mockRejectedValueOnce(
      new ApiFailure(503, 'Service unavailable')
    );
    await expect(
      disconnectHealthConnect({ api, source, store, accountId, runs: 'delete' })
    ).rejects.toBeInstanceOf(ApiFailure);
    expect(source.disconnect).not.toHaveBeenCalled();
    expect((await loadHealthConnectState(store, accountId)).connected).toBe(true);
    // And nothing is left blocking the next sync.
    expect(await syncHealthConnect({ api: fakeApi(), source, store, accountId, now })).toEqual({
      added: 0,
      needRoute: [],
      skipped: 0
    });
    expect(source.runningSessions).toHaveBeenCalled();
  });

  it('lets a running sync finish first and starts none while disconnecting', async () => {
    const store = memoryStore();
    await connected(store);
    const source = fakeSource([run('hc-1')]);
    let release!: () => void;
    const api = fakeApi();
    api.createSyncedActivity.mockImplementationOnce(
      (input: { sourceActivityId: string }) =>
        new Promise((resolve) => {
          release = () => resolve({ id: `server-${input.sourceActivityId}`, status: 'received' });
        })
    );
    const deleting = deleteApi(1);
    const sync = syncHealthConnect({ api, source, store, accountId, now });
    await vi.waitFor(() => expect(api.createSyncedActivity).toHaveBeenCalled());

    const disconnect = disconnectHealthConnect({
      api: deleting,
      source,
      store,
      accountId,
      runs: 'delete'
    });
    // A second sync asked for now doesn't start.
    expect(await syncHealthConnect({ api, source, store, accountId, now })).toEqual({
      added: 0,
      needRoute: [],
      skipped: 0
    });
    expect(deleting.deleteRunsFromSource).not.toHaveBeenCalled();

    release();
    await sync;
    expect(await disconnect).toBe(1);
    expect(deleting.deleteRunsFromSource).toHaveBeenCalledTimes(1);
    // The finished sync saved its state first; the disconnect cleared it after.
    expect((await loadHealthConnectState(store, accountId)).connected).toBe(false);
  });

  it('does not ask for access on a phone without Health Connect', async () => {
    const source = fakeSource([]);
    vi.mocked(source.availability).mockResolvedValue('needs-update');
    expect(await connectHealthConnect({ source, store: memoryStore(), accountId })).toBe(
      'needs-update'
    );
    expect(source.requestAccess).not.toHaveBeenCalled();
  });
});
