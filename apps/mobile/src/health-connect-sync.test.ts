import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ConnectedRunSource } from '@runsphere/contracts';
import { ApiFailure, type ActivityChunk } from './api-client';
import { clearAccountData } from './account-cleanup';
import { coordinateLogout } from './logout-coordinator';
import type {
  HealthConnectRoute,
  HealthConnectSession,
  HealthConnectSource
} from './health-connect-model';
import {
  clearHealthConnectState,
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

// Exercise the same phone cleanup that Settings passes to both coordinators.
vi.mock('expo-secure-store', () => memoryStore());
vi.mock('./activity-recorder.native', () => ({ activityRecorder: { clearAccount: vi.fn() } }));
vi.mock('./heart-rate-strap', () => ({ strapStore: memoryStore() }));

const gate = () => {
  let release!: () => void;
  const wait = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { wait, release };
};

afterEach(() => resetHealthConnectSync());

describe('Health Connect consent during account cleanup', () => {
  it.each(['logout', 'deletion'])(
    'ignores a late empty read after %s and stays off at sign-in',
    async (reason) => {
      const { clearAccountOnPhone, healthConnectStore: store } = await import('./account-on-phone');
      await connected(store);
      const source = fakeSource([]);
      const paused = gate();
      vi.mocked(source.runningSessions).mockImplementationOnce(async () => {
        await paused.wait;
        return [];
      });
      const options = { api: fakeApi(), source, store, accountId, now };
      const old = syncHealthConnect(options);
      await vi.waitFor(() => expect(source.runningSessions).toHaveBeenCalledOnce());
      const recorder = { clear: () => clearAccountOnPhone(accountId) };
      const queue = { clear: vi.fn() };
      const auth = { clear: vi.fn() };
      if (reason === 'logout') {
        await coordinateLogout({ api: { logout: vi.fn() }, queue, auth, recorder });
      } else {
        await clearAccountData(
          queue,
          auth,
          { read: vi.fn(), save: vi.fn(), clear: vi.fn() },
          recorder
        );
      }
      expect((await loadHealthConnectState(store, accountId)).connected).toBe(false);
      paused.release();
      await old;
      expect(await loadHealthConnectState(store, accountId)).toEqual({
        connected: false,
        settled: []
      });
      await syncHealthConnect(options);
      expect(source.runningSessions).toHaveBeenCalledOnce();
    }
  );

  it.each(['success', 'error'])(
    'stops after a late upload %s and never writes the old state',
    async (outcome) => {
      const store = memoryStore();
      await connected(store);
      const source = fakeSource([run('a'), run('b')]);
      const api = fakeApi();
      const paused = gate();
      api.uploadActivityChunk.mockImplementationOnce(async () => {
        await paused.wait;
        if (outcome === 'error') throw new TypeError('offline');
      });
      const old = syncHealthConnect({ api, store, source, accountId, now });
      await vi.waitFor(() => expect(api.uploadActivityChunk).toHaveBeenCalledOnce());
      await clearHealthConnectState(store, accountId);
      paused.release();
      expect(await old).toEqual({ added: 0, skipped: 0, needRoute: [] });
      expect(api.finalizeActivity).not.toHaveBeenCalled();
      expect(api.createSyncedActivity).toHaveBeenCalledOnce();
      expect(store.items.size).toBe(0);
    }
  );

  it('lets a new sign-in sync independently and protects it from the previous read', async () => {
    const store = memoryStore();
    await connected(store);
    const api = fakeApi();
    const source = fakeSource([]);
    const before = gate();
    const after = gate();
    vi.mocked(source.runningSessions)
      .mockImplementationOnce(async () => {
        await before.wait;
        return [run('old')];
      })
      .mockImplementationOnce(async () => {
        await after.wait;
        return [run('new')];
      });
    const options = { api, store, source, accountId, now };
    const old = syncHealthConnect(options);
    await vi.waitFor(() => expect(source.runningSessions).toHaveBeenCalledOnce());
    await clearHealthConnectState(store, accountId);
    expect(await connectHealthConnect(options)).toBe('connected');
    const fresh = syncHealthConnect(options);
    expect(fresh).not.toBe(old);
    before.release();
    await old;
    expect(syncHealthConnect(options)).toBe(fresh);
    expect(api.createSyncedActivity).not.toHaveBeenCalled();
    after.release();
    expect((await fresh).added).toBe(1);
    expect((await loadHealthConnectState(store, accountId)).settled).toEqual(['new']);
  });

  it('clears after an already started native write and blocks new work meanwhile', async () => {
    const store = memoryStore();
    await connected(store);
    const write = store.setItemAsync;
    const paused = gate();
    const started = gate();
    store.setItemAsync = async (key, value) => {
      started.release();
      await paused.wait;
      await write(key, value);
    };
    const source = fakeSource([]);
    const options = { api: fakeApi(), source, store, accountId, now };
    const old = syncHealthConnect(options);
    await started.wait;
    const clearing = clearHealthConnectState(store, accountId);
    expect(clearHealthConnectState(store, accountId)).toBe(clearing);
    const during = syncHealthConnect(options);
    await expect(connectHealthConnect(options)).rejects.toMatchObject({ kind: 'session-changed' });
    expect(source.requestAccess).not.toHaveBeenCalled();
    paused.release();
    await Promise.all([old, clearing, during]);
    expect(store.items.size).toBe(0);
    expect(source.runningSessions).toHaveBeenCalledOnce();
  });

  it('does not let a disconnect waiting for a sync delete runs after sign-out', async () => {
    const store = memoryStore();
    await connected(store);
    const source = fakeSource([]);
    const paused = gate();
    vi.mocked(source.runningSessions).mockImplementationOnce(async () => {
      await paused.wait;
      return [run('old')];
    });
    const old = syncHealthConnect({ api: fakeApi(), store, source, accountId, now });
    await vi.waitFor(() => expect(source.runningSessions).toHaveBeenCalledOnce());
    const api = deleteApi();
    const disconnect = disconnectHealthConnect({ store, source, api, accountId, runs: 'delete' });
    await clearHealthConnectState(store, accountId);
    await connectHealthConnect({ store, source, accountId });
    paused.release();
    await expect(disconnect).rejects.toMatchObject({ kind: 'session-changed' });
    await old;
    expect(api.deleteRunsFromSource).not.toHaveBeenCalled();
    expect(source.disconnect).not.toHaveBeenCalled();
    expect((await loadHealthConnectState(store, accountId)).connected).toBe(true);
  });

  it('does not stop another account when a Health Connect read fails after cleanup', async () => {
    const store = memoryStore();
    await connected(store);
    const source = fakeSource([run('other')]);
    const api = fakeApi();
    const paused = gate();
    vi.mocked(source.runningSessions).mockImplementationOnce(async () => {
      await paused.wait;
      throw new Error('late failure');
    });
    const options = { store, source, api, accountId, now };
    const old = syncHealthConnect(options);
    await vi.waitFor(() => expect(source.runningSessions).toHaveBeenCalledOnce());
    const other = { ...options, accountId: 'account-2' };
    await connectHealthConnect(other);
    const fresh = syncHealthConnect(other);
    await clearHealthConnectState(store, accountId);
    paused.release();
    expect((await old).added).toBe(0);
    expect((await fresh).added).toBe(1);
    expect((await loadHealthConnectState(store, accountId)).connected).toBe(false);
    expect((await loadHealthConnectState(store, other.accountId)).settled).toEqual(['other']);
  });

  it('overwrites consent and run IDs if deleting the stored preference fails', async () => {
    const store = memoryStore();
    await connected(store, { settled: ['old'] });
    store.deleteItemAsync = vi.fn().mockRejectedValue(new Error('cannot remove'));
    await clearHealthConnectState(store, accountId);
    expect(await loadHealthConnectState(store, accountId)).toEqual({
      connected: false,
      settled: []
    });
  });

  it('reports a failed cleanup if the opt-out cannot be saved either', async () => {
    const store = memoryStore();
    await connected(store);
    store.deleteItemAsync = vi.fn().mockRejectedValueOnce(new Error('cannot remove'));
    store.setItemAsync = vi.fn().mockRejectedValueOnce(new Error('cannot write'));
    await expect(clearHealthConnectState(store, accountId)).rejects.toThrow('cannot write');
  });

  it('ignores an Android permission answer from a previous sign-in', async () => {
    const store = memoryStore();
    const source = fakeSource([]);
    const paused = gate();
    vi.mocked(source.requestAccess).mockImplementationOnce(async () => {
      await paused.wait;
      return { exercise: true, heartRate: true };
    });
    const connecting = connectHealthConnect({ source, store, accountId });
    await vi.waitFor(() => expect(source.requestAccess).toHaveBeenCalledOnce());
    await clearHealthConnectState(store, accountId);
    paused.release();
    await expect(connecting).rejects.toMatchObject({ kind: 'session-changed' });
    expect(store.items.size).toBe(0);
  });
});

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
    expect(gone.deleteRunsFromSource).toHaveBeenCalledWith('apple_health', accountId);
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

  describe('a tap that joins a quiet sync', () => {
    /** A quiet sync held at its read, with two taps already waiting on it. */
    const joined = async (sessions: HealthConnectSession[]) => {
      const store = memoryStore();
      await connected(store);
      const api = fakeApi();
      const source = fakeSource(sessions);
      const paused = gate();
      vi.mocked(source.runningSessions).mockImplementationOnce(async () => {
        await paused.wait;
        return sessions;
      });
      const options = { api, source, store, accountId, now };
      const quiet = syncHealthConnect(options);
      await vi.waitFor(() => expect(source.runningSessions).toHaveBeenCalledOnce());
      const tap = syncHealthConnect({ ...options, askForRoutes: true });
      expect(syncHealthConnect({ ...options, askForRoutes: true })).toBe(tap);
      expect(syncHealthConnect(options)).toBe(quiet);
      return { store, api, source, options, paused, quiet, tap };
    };
    const ask = { kind: 'ask' } as const;
    const nothing = { added: 0, needRoute: [], skipped: 0 };

    it('asks once after it, sends each run once and counts them all', async () => {
      const { api, source, paused, quiet, tap } = await joined([
        run('a'),
        run('indoor', { treadmill: true }),
        run('b', { route: ask })
      ]);
      paused.release();
      const first = await quiet;
      expect(first).toMatchObject({ added: 1, skipped: 1 });
      expect(first.needRoute.map((session) => session.id)).toEqual(['b']);
      expect(await tap).toEqual({ added: 2, needRoute: [], skipped: 1 });
      expect(source.requestRoute).toHaveBeenCalledOnce();
      expect(source.requestRoute).toHaveBeenCalledWith('b');
      const sent = api.createSyncedActivity.mock.calls.map(([input]) => input.sourceActivityId);
      expect(sent).toEqual(['a', 'b']);
    });

    it('reads nothing again when no route needs asking about', async () => {
      const { source, paused, quiet, tap } = await joined([run('a')]);
      paused.release();
      expect(await tap).toEqual(await quiet);
      expect(source.runningSessions).toHaveBeenCalledOnce();
      expect(source.requestRoute).not.toHaveBeenCalled();
    });

    it('does not ask after a lost connection', async () => {
      const { api, source, paused, tap } = await joined([run('b', { route: ask }), run('a')]);
      api.createSyncedActivity.mockRejectedValueOnce(new TypeError('offline'));
      paused.release();
      expect(await tap).toMatchObject({ added: 0, stopped: 'offline' });
      expect(source.requestRoute).not.toHaveBeenCalled();
    });

    it('never asks once the runner has logged out', async () => {
      const { store, source, paused, tap } = await joined([run('b', { route: ask })]);
      await clearHealthConnectState(store, accountId);
      paused.release();
      expect(await tap).toEqual(nothing);
      expect(source.requestRoute).not.toHaveBeenCalled();
      expect(store.items.size).toBe(0);
    });

    it('drops the answer if the runner logs out while Android is asking', async () => {
      const { store, api, source, paused, tap } = await joined([run('b', { route: ask })]);
      const sheet = gate();
      vi.mocked(source.requestRoute).mockImplementationOnce(async () => {
        await sheet.wait;
        return route();
      });
      paused.release();
      await vi.waitFor(() => expect(source.requestRoute).toHaveBeenCalledOnce());
      await clearHealthConnectState(store, accountId);
      sheet.release();
      expect(await tap).toEqual(nothing);
      expect(api.createSyncedActivity).not.toHaveBeenCalled();
      expect(store.items.size).toBe(0);
    });

    it('never asks once the runner is disconnecting', async () => {
      const { store, source, paused, tap } = await joined([run('b', { route: ask })]);
      const disconnect = disconnectHealthConnect({
        api: deleteApi(),
        source,
        store,
        accountId,
        runs: 'keep'
      });
      paused.release();
      await Promise.all([tap, disconnect]);
      expect(source.requestRoute).not.toHaveBeenCalled();
      expect(source.runningSessions).toHaveBeenCalledOnce();
      expect(store.items.size).toBe(0);
    });
  });

  it('keeps the last check from an older install until a sync gets through', async () => {
    const store = memoryStore();
    const lastSyncedAt = '2026-12-03T05:00:00.000Z';
    await saveHealthConnectState(store, accountId, { connected: true, settled: [], lastSyncedAt });
    expect((await loadHealthConnectState(store, accountId)).lastCheckedAt).toBe(lastSyncedAt);

    const api = fakeApi();
    api.createSyncedActivity.mockRejectedValueOnce(new TypeError('offline'));
    const options = { api, source: fakeSource([run('a')]), store, accountId, now };
    await syncHealthConnect(options);
    expect((await loadHealthConnectState(store, accountId)).lastCheckedAt).toBe(lastSyncedAt);
    await syncHealthConnect(options);
    expect((await loadHealthConnectState(store, accountId)).lastCheckedAt).toBe(now.toISOString());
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

  describe('Apple Health runs that turn up late', () => {
    const later = { kind: 'later' } as const;
    const old = run('old', {
      startTime: '2026-11-20T05:00:00.000Z',
      endTime: '2026-11-20T05:30:00.000Z',
      route: later
    });
    const recent = run('recent', { route: later });
    const nextDay = new Date('2026-12-05T05:00:00.000Z');
    const dayAfter = new Date('2026-12-06T05:00:00.000Z');

    /** Answers only runs that started in the window, as the phone does. */
    const windowedSource = (
      sessions: HealthConnectSession[],
      kind: 'apple_health' | 'health_connect' = 'apple_health'
    ) => ({
      ...fakeSource([]),
      kind,
      runningSessions: vi.fn(async (from: Date, to: Date) =>
        sessions.filter((session) => {
          const start = Date.parse(session.startTime);
          return start >= from.getTime() && start <= to.getTime();
        })
      )
    });

    it.each([
      ['missing', async (): Promise<HealthConnectRoute> => ({ kind: 'none' })],
      ['incomplete', async () => route(1)],
      [
        'failed',
        async (): Promise<HealthConnectRoute> => {
          throw new Error('route read failed');
        }
      ]
    ])('adds a 14-day-old run once its %s route is there', async (_reason, firstAnswer) => {
      const store = memoryStore();
      await connected(store);
      const api = fakeApi();
      const source = windowedSource([old, recent]);
      let arrived = false;
      source.requestRoute = vi.fn(async (id: string) =>
        id === 'old' && !arrived ? firstAnswer() : route()
      );
      const options = { api, source, store, accountId };

      const first = await syncHealthConnect({ ...options, now });
      expect(first).toMatchObject({ added: 1, skipped: 1, needRoute: [] });

      arrived = true;
      expect((await syncHealthConnect({ ...options, now: nextDay })).added).toBe(1);
      expect((await syncHealthConnect({ ...options, now: dayAfter })).added).toBe(0);
      const sent = api.createSyncedActivity.mock.calls.map(([input]) => input.sourceActivityId);
      expect(sent).toEqual(['recent', 'old']);
      // With nothing waiting, the window is back to 3 days before the last sync.
      expect(source.runningSessions.mock.calls[2]?.[0].toISOString()).toBe(
        '2026-12-02T05:00:00.000Z'
      );
    });

    it('records the check while a late route holds the window back', async () => {
      const store = memoryStore();
      await connected(store);
      const source = windowedSource([old]);
      source.requestRoute = vi.fn(async (): Promise<HealthConnectRoute> => ({ kind: 'none' }));
      await syncHealthConnect({ api: fakeApi(), source, store, accountId, now });
      expect(await loadHealthConnectState(store, accountId)).toMatchObject({
        lastSyncedAt: '2026-11-23T05:00:00.000Z',
        lastCheckedAt: now.toISOString()
      });
    });

    it('records the check after an empty read, without moving the window', async () => {
      const store = memoryStore();
      await connected(store);
      const source = windowedSource([]);
      await syncHealthConnect({ api: fakeApi(), source, store, accountId, now });
      const state = await loadHealthConnectState(store, accountId);
      expect(state.lastCheckedAt).toBe(now.toISOString());
      expect(state.lastSyncedAt).toBeUndefined();
    });

    it('stops looking for a route once the run is over 30 days old', async () => {
      const store = memoryStore();
      await connected(store);
      const source = windowedSource([old]);
      source.requestRoute = vi.fn(async (): Promise<HealthConnectRoute> => ({ kind: 'none' }));
      const options = { api: fakeApi(), source, store, accountId };
      await syncHealthConnect({ ...options, now });
      await syncHealthConnect({ ...options, now: new Date('2026-12-21T05:00:00.000Z') });
      expect(source.requestRoute).toHaveBeenCalledTimes(1);
      expect((await loadHealthConnectState(store, accountId)).lastSyncedAt).toBe(
        '2026-12-21T05:00:00.000Z'
      );
    });

    it('adds a 14-day-old run when access is allowed after an empty first read', async () => {
      const store = memoryStore();
      await connected(store);
      const api = fakeApi();
      const sessions: HealthConnectSession[] = [];
      const options = { api, source: windowedSource(sessions), store, accountId };
      expect((await syncHealthConnect({ ...options, now })).added).toBe(0);

      sessions.push(old);
      expect((await syncHealthConnect({ ...options, now: nextDay })).added).toBe(1);
      expect((await syncHealthConnect({ ...options, now: dayAfter })).added).toBe(0);
      expect(api.createSyncedActivity).toHaveBeenCalledTimes(1);
    });

    it('still moves on after an empty first read of Health Connect', async () => {
      const store = memoryStore();
      await connected(store);
      const source = windowedSource([], 'health_connect');
      await syncHealthConnect({ api: fakeApi(), source, store, accountId, now });
      expect((await loadHealthConnectState(store, accountId)).lastSyncedAt).toBe(now.toISOString());
    });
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
    expect(api.deleteRunsFromSource).toHaveBeenCalledWith('health_connect', accountId);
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
