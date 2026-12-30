import { describe, expect, it, vi } from 'vitest';
import type { SafetyShareResponse, SafetyShareUpdateResponse } from '@runsphere/contracts';
import { ApiFailure } from './api-client';
import { createSafetyShareSender } from './safety-share-sender';

const NOW = Date.parse('2026-12-07T05:00:00.000Z');
const share = (id: string, expiresInMs = 3_600_000): SafetyShareResponse => ({
  id,
  recordingId: 'run-1',
  safetyContactId: '00000000-0000-4000-8000-0000000000c1',
  status: 'active',
  delayMinutes: 15,
  tileSizeMeters: 500,
  expiresAt: new Date(NOW + expiresInMs).toISOString()
});
// Synthetic coordinates, nowhere in particular.
const fix = (secondsIn: number, latitude = 1) => ({
  latitude,
  longitude: 10,
  accuracy: 8,
  recordedAt: new Date(NOW + secondsIn * 1_000).toISOString()
});

const queued = { outcome: 'queued' } as const;
const setup = (shares: SafetyShareResponse[]) => {
  let current = NOW;
  const api = {
    listActiveSafetyShares: vi.fn(async (): Promise<SafetyShareResponse[] | undefined> => shares),
    sendSafetyShareUpdate: vi.fn(
      async (_id: string, _update: unknown): Promise<SafetyShareUpdateResponse> => queued
    )
  };
  const sender = createSafetyShareSender(api, () => current);
  const advance = async (seconds: number) => {
    current += seconds * 1_000;
    sender.tick('run-1', 'owner');
    await sender.settled();
  };
  return { api, sender, advance };
};

const deferred = <T>() => {
  let resolve!: (value: T | PromiseLike<T>) => void;
  const promise = new Promise<T>((next) => {
    resolve = next;
  });
  return { promise, resolve };
};

describe('safety share sender', () => {
  it('never carries a contact or a delayed callback into the next run within the hour', async () => {
    const { api, sender } = setup([share('first'), { ...share('second'), recordingId: 'run-2' }]);
    await sender.refresh('run-1', 'owner');
    const old = sender.observer();
    old(fix(0));
    await sender.settled();
    sender.end('run-1', 'owner');
    old(fix(61));
    await sender.refresh('run-2', 'owner');
    old(fix(62));
    sender.observe(fix(63));
    await sender.settled();
    expect(api.sendSafetyShareUpdate.mock.calls.map(([id]) => id)).toEqual(['first', 'second']);
    expect(api.sendSafetyShareUpdate).toHaveBeenLastCalledWith(
      'second',
      expect.objectContaining({ recordingId: 'run-2', observedAt: fix(63).recordedAt }),
      'owner'
    );
  });

  it('drops pending fixes if discovery returns after the run ended', async () => {
    const { api, sender } = setup([]);
    const pending = deferred<SafetyShareResponse[]>();
    api.listActiveSafetyShares.mockReturnValueOnce(pending.promise);
    const refresh = sender.refresh('run-1', 'owner');
    sender.observe(fix(0));
    sender.end('run-1', 'owner');
    pending.resolve([share('first')]);
    await refresh;
    expect(api.sendSafetyShareUpdate).not.toHaveBeenCalled();
  });

  it('sends nothing without a running share', async () => {
    const { api, sender } = setup([]);
    await sender.refresh('run-1', 'owner');
    sender.observe(fix(0));
    await sender.settled();
    expect(api.sendSafetyShareUpdate).not.toHaveBeenCalled();
  });

  it('sends the first fix, then one a minute within the same tile', async () => {
    const { api, sender } = setup([share('s1')]);
    await sender.refresh('run-1', 'owner');
    for (const seconds of [0, 1, 2, 30, 59]) {
      sender.observe(fix(seconds));
      await sender.settled();
    }
    sender.observe(fix(61));
    await sender.settled();
    expect(api.sendSafetyShareUpdate.mock.calls.map(([, update]) => update)).toEqual([
      { recordingId: 'run-1', latitude: 1, longitude: 10, observedAt: fix(0).recordedAt },
      { recordingId: 'run-1', latitude: 1, longitude: 10, observedAt: fix(61).recordedAt }
    ]);
  });

  it('keeps the newest fix while offline and sends it once a request gets through', async () => {
    const { api, sender, advance } = setup([share('s1')]);
    api.sendSafetyShareUpdate.mockRejectedValueOnce(new TypeError('Network request failed'));
    await sender.refresh('run-1', 'owner');
    sender.observe(fix(0));
    await sender.settled();
    sender.observe(fix(1));
    await advance(4);
    expect(api.sendSafetyShareUpdate).toHaveBeenCalledOnce();
    await advance(1);
    expect(api.sendSafetyShareUpdate).toHaveBeenCalledTimes(2);
    expect(api.sendSafetyShareUpdate.mock.calls[1]![1]).toEqual(
      expect.objectContaining({ observedAt: fix(1).recordedAt })
    );
  });

  it('recovers a failed refresh after an empty list, without another GPS fix', async () => {
    const { api, sender, advance } = setup([share('s1')]);
    api.listActiveSafetyShares
      .mockResolvedValueOnce([])
      .mockRejectedValueOnce(new Error('offline'))
      .mockRejectedValueOnce(new Error('offline'));
    await sender.refresh('run-1', 'owner');
    await sender.refresh('run-1', 'owner');
    sender.observe(fix(0));
    await advance(4);
    expect(api.listActiveSafetyShares).toHaveBeenCalledTimes(2);
    expect(sender.status('run-1', 'owner')).toMatchObject({ warning: true });
    await advance(1);
    await advance(9);
    expect(api.listActiveSafetyShares).toHaveBeenCalledTimes(3);
    await advance(1);
    expect(api.sendSafetyShareUpdate).toHaveBeenCalledOnce();
    expect(sender.status('run-1', 'owner')).toMatchObject({
      warning: false,
      lastQueuedAtMs: NOW + 15_000
    });
  });

  it('discovers a share after a second run starts offline in the same sign-in', async () => {
    const { api, sender, advance } = setup([share('s1')]);
    api.listActiveSafetyShares
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('offline'));
    await sender.refresh('previous', 'owner');
    expect(sender.status('previous', 'owner')).toBeUndefined();
    sender.end('previous', 'owner');
    await sender.refresh('run-1', 'owner');
    sender.observe(fix(0));
    sender.observe(fix(2));
    await advance(5);
    expect(api.sendSafetyShareUpdate).toHaveBeenCalledWith(
      's1',
      expect.objectContaining({ observedAt: fix(2).recordedAt }),
      'owner'
    );
  });

  it('warns about a single failed contact, preserving the last time until all recover', async () => {
    const { api, sender, advance } = setup([share('s1'), share('s2')]);
    await sender.refresh('run-1', 'owner');
    sender.observe(fix(0));
    await sender.settled();
    await advance(60);
    api.sendSafetyShareUpdate.mockRejectedValueOnce(new Error('offline'));
    sender.observe(fix(60));
    await sender.settled();
    expect(sender.status('run-1', 'owner')).toMatchObject({ warning: true, lastQueuedAtMs: NOW });
    expect(sender.status('run-1', 'other')).toBeUndefined();
    await advance(5);
    expect(api.sendSafetyShareUpdate.mock.calls.map(([id]) => id)).toEqual([
      's1',
      's2',
      's1',
      's2',
      's1'
    ]);
    expect(sender.status('run-1', 'owner')).toMatchObject({
      warning: false,
      lastQueuedAtMs: NOW + 60_000
    });
  });

  it('never reports a privacy-zone gap as a queued update or a network failure', async () => {
    const { api, sender, advance } = setup([share('s1')]);
    api.sendSafetyShareUpdate.mockResolvedValueOnce({ outcome: 'private-zone' });
    await sender.refresh('run-1', 'owner');
    sender.observe(fix(0));
    await sender.settled();
    expect(sender.status('run-1', 'owner')).toMatchObject({
      warning: false,
      label: expect.stringMatching(/hidden place/i)
    });
    expect(sender.status('run-1', 'owner')?.lastQueuedAtMs).toBeUndefined();
    await advance(5);
    sender.observe(fix(5, 1.05));
    await sender.settled();
    expect(sender.status('run-1', 'owner')).toMatchObject({
      warning: false,
      lastQueuedAtMs: NOW + 5000
    });
    await advance(121);
    expect(sender.status('run-1', 'owner')?.warning).toBe(true);
  });

  it('forgets waiting fixes on pause and resumes only with a fresh observer', async () => {
    const { api, sender, advance } = setup([share('s1')]);
    api.sendSafetyShareUpdate.mockRejectedValueOnce(new Error('offline'));
    await sender.refresh('run-1', 'owner');
    const before = sender.observer();
    before(fix(0));
    await sender.settled();
    sender.pause('run-1', 'owner');
    await advance(5);
    api.listActiveSafetyShares.mockRejectedValueOnce(new Error('offline'));
    await sender.refresh('run-1', 'owner');
    before(fix(5));
    await advance(5);
    expect(api.listActiveSafetyShares).toHaveBeenCalledTimes(3);
    expect(api.sendSafetyShareUpdate).toHaveBeenCalledOnce();
    sender.observer()(fix(10));
    await sender.settled();
    expect(api.sendSafetyShareUpdate).toHaveBeenCalledTimes(2);
    expect(sender.status('run-1', 'owner')).toMatchObject({
      warning: false,
      lastQueuedAtMs: NOW + 10_000
    });
  });

  it('keeps known contacts on a failed check and catches up only the missing contact', async () => {
    const { api, sender, advance } = setup([share('known'), share('new')]);
    api.listActiveSafetyShares
      .mockResolvedValueOnce([share('known')])
      .mockRejectedValueOnce(new Error('offline'));
    await sender.refresh('run-1', 'owner');
    await sender.refresh('run-1', 'owner');
    sender.observe(fix(0));
    await sender.settled();
    expect(api.sendSafetyShareUpdate.mock.calls.map(([id]) => id)).toEqual(['known']);
    await advance(5);
    expect(api.sendSafetyShareUpdate.mock.calls.map(([id]) => id)).toEqual(['known', 'new']);
    expect(sender.status('run-1', 'owner')?.warning).toBe(false);
  });

  it('drops a stale fix while offline and skips expired contacts on recovery', async () => {
    const { api, sender, advance } = setup([share('short', 10_000), share('long')]);
    api.sendSafetyShareUpdate
      .mockRejectedValueOnce(new Error('offline'))
      .mockRejectedValueOnce(new Error('offline'));
    await sender.refresh('run-1', 'owner');
    sender.observe(fix(0));
    await sender.settled();
    await advance(121);
    expect(api.sendSafetyShareUpdate).toHaveBeenCalledTimes(2);
    sender.observe(fix(121));
    await sender.settled();
    expect(api.sendSafetyShareUpdate.mock.calls.map(([id]) => id)).toEqual([
      'short',
      'long',
      'long'
    ]);
    expect(sender.status('run-1', 'owner')?.warning).toBe(false);
  });

  it('coalesces samples while sending, then checks the newest usable tile', async () => {
    const { api, sender } = setup([share('s1')]);
    const first = deferred<SafetyShareUpdateResponse>();
    api.sendSafetyShareUpdate.mockReturnValueOnce(first.promise);
    await sender.refresh('run-1', 'owner');
    sender.observe(fix(0));
    sender.observe(fix(1, 1.01));
    sender.observe(fix(3, 1.03));
    sender.observe(fix(2, 1.02));
    sender.observe({ ...fix(4, 1.04), accuracy: 240 });
    expect(api.sendSafetyShareUpdate).toHaveBeenCalledOnce();
    first.resolve(queued);
    await sender.settled();
    expect(api.sendSafetyShareUpdate.mock.calls.map(([, update]) => update)).toEqual([
      expect.objectContaining({ observedAt: fix(0).recordedAt }),
      expect.objectContaining({ observedAt: fix(3).recordedAt })
    ]);
  });

  it('ignores a late acknowledgement from before a pause, including its timestamp', async () => {
    const { api, sender, advance } = setup([share('s1')]);
    const old = deferred<SafetyShareUpdateResponse>();
    api.sendSafetyShareUpdate.mockReturnValueOnce(old.promise);
    await sender.refresh('run-1', 'owner');
    sender.observe(fix(0));
    sender.pause('run-1', 'owner');
    await sender.refresh('run-1', 'owner');
    await advance(5);
    api.sendSafetyShareUpdate.mockResolvedValueOnce({ outcome: 'private-zone' });
    sender.observe(fix(5));
    await sender.settled();
    old.resolve(queued);
    await sender.settled();
    expect(sender.status('run-1', 'owner')?.lastQueuedAtMs).toBeUndefined();
    expect(sender.status('run-1', 'owner')?.label).toMatch(/hidden place/i);
  });

  it('holds a missing share until the follow-up check succeeds', async () => {
    const { api, sender, advance } = setup([share('s1')]);
    await sender.refresh('run-1', 'owner');
    api.sendSafetyShareUpdate.mockRejectedValueOnce(new ApiFailure(404, 'gone'));
    api.listActiveSafetyShares
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce([]);
    sender.observe(fix(0));
    await sender.settled();
    await advance(5);
    expect(api.listActiveSafetyShares).toHaveBeenCalledTimes(3);
    expect(api.sendSafetyShareUpdate).toHaveBeenCalledOnce();
    expect(sender.status('run-1', 'owner')?.ended).toBe(true);
  });

  it('re-reads the share list on a 404 instead of dropping the share outright', async () => {
    const { api, sender } = setup([share('s1')]);
    await sender.refresh('run-1', 'owner');
    api.listActiveSafetyShares.mockResolvedValueOnce([]);
    api.sendSafetyShareUpdate.mockRejectedValueOnce(new ApiFailure(404, 'gone'));
    sender.observe(fix(0));
    await sender.settled();
    await sender.settled();
    expect(api.listActiveSafetyShares).toHaveBeenCalledTimes(2);
    sender.observe(fix(120, 1.05));
    await sender.settled();
    expect(api.sendSafetyShareUpdate).toHaveBeenCalledTimes(1);
  });

  it('stops sending to a share once it has expired', async () => {
    const { api, sender } = setup([share('s1', -1)]);
    await sender.refresh('run-1', 'owner');
    sender.observe(fix(0));
    await sender.settled();
    expect(api.sendSafetyShareUpdate).not.toHaveBeenCalled();
  });

  it('forgets every share on sign-out', async () => {
    const { api, sender } = setup([share('s1')]);
    await sender.refresh('run-1', 'owner');
    sender.clear();
    sender.observe(fix(0));
    await sender.settled();
    expect(api.sendSafetyShareUpdate).not.toHaveBeenCalled();
  });

  it('ignores an old account refresh that finishes after clear and a new refresh', async () => {
    const oldList = deferred<readonly SafetyShareResponse[]>();
    const api = {
      listActiveSafetyShares: vi
        .fn()
        .mockReturnValueOnce(oldList.promise)
        .mockResolvedValueOnce([share('new')]),
      sendSafetyShareUpdate: vi.fn().mockResolvedValue(queued)
    };
    const sender = createSafetyShareSender(api, () => NOW);

    const oldRefresh = sender.refresh('run-1', 'owner');
    sender.observe(fix(0)); // retained only while the old request is current
    sender.clear();
    await sender.refresh('run-1', 'owner'); // the next account can read independently
    oldList.resolve([share('old')]);
    await oldRefresh;

    expect(api.sendSafetyShareUpdate).not.toHaveBeenCalled();
    sender.observe(fix(1));
    await sender.settled();
    expect(api.sendSafetyShareUpdate).toHaveBeenCalledWith(
      'new',
      {
        recordingId: 'run-1',
        latitude: 1,
        longitude: 10,
        observedAt: fix(1).recordedAt
      },
      'owner'
    );
  });

  it('ignores a location callback captured by a recording from before clear', async () => {
    const api = {
      listActiveSafetyShares: vi
        .fn()
        .mockResolvedValueOnce([share('account-a')])
        .mockResolvedValueOnce([share('account-b')]),
      sendSafetyShareUpdate: vi.fn().mockResolvedValue(queued)
    };
    const sender = createSafetyShareSender(api, () => NOW);
    await sender.refresh('run-1', 'owner');
    const accountAObserver = sender.observer();

    sender.clear();
    await sender.refresh('run-1', 'owner');
    accountAObserver(fix(0));
    await sender.settled();
    expect(api.sendSafetyShareUpdate).not.toHaveBeenCalled();

    sender.observer()(fix(1));
    await sender.settled();
    expect(api.sendSafetyShareUpdate).toHaveBeenCalledWith(
      'account-b',
      {
        recordingId: 'run-1',
        latitude: 1,
        longitude: 10,
        observedAt: fix(1).recordedAt
      },
      'owner'
    );
  });

  it('does not flush a weak retained discovery sample once the list arrives', async () => {
    let current = NOW;
    const api = {
      listActiveSafetyShares: vi
        .fn()
        .mockRejectedValueOnce(new TypeError('offline'))
        .mockResolvedValueOnce([share('s1')]),
      sendSafetyShareUpdate: vi.fn().mockResolvedValue(queued)
    };
    const sender = createSafetyShareSender(api, () => current);

    await sender.refresh('run-1', 'owner');
    sender.observe({ ...fix(0), accuracy: 201 });
    current += 5_000;
    await sender.refresh('run-1', 'owner');
    await sender.settled();

    expect(api.sendSafetyShareUpdate).not.toHaveBeenCalled();
  });

  it('does not flush a retained discovery sample to a share that has expired', async () => {
    const api = {
      listActiveSafetyShares: vi
        .fn()
        .mockRejectedValueOnce(new TypeError('offline'))
        .mockResolvedValueOnce([share('s1', -1)]),
      sendSafetyShareUpdate: vi.fn().mockResolvedValue(queued)
    };
    const sender = createSafetyShareSender(api, () => NOW);

    await sender.refresh('run-1', 'owner');
    sender.observe(fix(0));
    await sender.refresh('run-1', 'owner');
    await sender.settled();

    expect(api.sendSafetyShareUpdate).not.toHaveBeenCalled();
  });

  it('keeps the last list when it cannot reach the server', async () => {
    const { api, sender } = setup([share('s1')]);
    await sender.refresh('run-1', 'owner');
    api.listActiveSafetyShares.mockRejectedValueOnce(new TypeError('offline'));
    await sender.refresh('run-1', 'owner');
    sender.observe(fix(0));
    await sender.settled();
    expect(api.sendSafetyShareUpdate).toHaveBeenCalledTimes(1);
  });

  it('retries safety-share discovery after an offline run start', async () => {
    let current = NOW;
    const api = {
      listActiveSafetyShares: vi
        .fn()
        .mockRejectedValueOnce(new TypeError('offline'))
        .mockResolvedValueOnce([share('s1')]),
      sendSafetyShareUpdate: vi.fn().mockResolvedValue(queued)
    };
    const sender = createSafetyShareSender(api, () => current);

    await sender.refresh('run-1', 'owner');
    sender.observe(fix(0));
    await sender.settled();
    expect(api.listActiveSafetyShares).toHaveBeenCalledOnce();

    current += 5_000;
    sender.observe(fix(5));
    await sender.settled();
    expect(api.listActiveSafetyShares).toHaveBeenCalledTimes(2);
    expect(api.sendSafetyShareUpdate).toHaveBeenCalledWith(
      's1',
      {
        recordingId: 'run-1',
        latitude: 1,
        longitude: 10,
        observedAt: fix(5).recordedAt
      },
      'owner'
    );
  });
});
