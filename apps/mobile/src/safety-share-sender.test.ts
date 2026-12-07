import { describe, expect, it, vi } from 'vitest';
import type { SafetyShareResponse } from '@runsphere/contracts';
import { ApiFailure } from './api-client';
import { createSafetyShareSender } from './safety-share-sender';

const NOW = Date.parse('2026-12-07T05:00:00.000Z');
const share = (id: string, expiresInMs = 3_600_000): SafetyShareResponse => ({
  id,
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

const setup = (shares: SafetyShareResponse[]) => {
  const api = {
    listActiveSafetyShares: vi.fn(async () => shares),
    sendSafetyShareUpdate: vi.fn(async (_id: string, _update: unknown) => undefined)
  };
  const sender = createSafetyShareSender(api, () => NOW);
  return { api, sender };
};

const deferred = <T>() => {
  let resolve!: (value: T | PromiseLike<T>) => void;
  const promise = new Promise<T>((next) => {
    resolve = next;
  });
  return { promise, resolve };
};

describe('safety share sender', () => {
  it('sends nothing without a running share', async () => {
    const { api, sender } = setup([]);
    await sender.refresh();
    sender.observe(fix(0));
    await sender.settled();
    expect(api.sendSafetyShareUpdate).not.toHaveBeenCalled();
  });

  it('sends the first fix, then one a minute within the same tile', async () => {
    const { api, sender } = setup([share('s1')]);
    await sender.refresh();
    for (const seconds of [0, 1, 2, 30, 59]) {
      sender.observe(fix(seconds));
      await sender.settled();
    }
    sender.observe(fix(61));
    await sender.settled();
    expect(api.sendSafetyShareUpdate.mock.calls.map(([, update]) => update)).toEqual([
      { latitude: 1, longitude: 10, observedAt: fix(0).recordedAt },
      { latitude: 1, longitude: 10, observedAt: fix(61).recordedAt }
    ]);
  });

  it('keeps the newest fix while offline and sends it once a request gets through', async () => {
    const { api, sender } = setup([share('s1')]);
    api.sendSafetyShareUpdate.mockRejectedValueOnce(new TypeError('Network request failed'));
    await sender.refresh();
    sender.observe(fix(0));
    await sender.settled();
    sender.observe(fix(1));
    await sender.settled();
    expect(api.sendSafetyShareUpdate).toHaveBeenCalledTimes(2);
    expect(api.sendSafetyShareUpdate.mock.calls[1]![1]).toEqual(
      expect.objectContaining({ observedAt: fix(1).recordedAt })
    );
  });

  it('re-reads the share list on a 404 instead of dropping the share outright', async () => {
    const { api, sender } = setup([share('s1')]);
    await sender.refresh();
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
    await sender.refresh();
    sender.observe(fix(0));
    await sender.settled();
    expect(api.sendSafetyShareUpdate).not.toHaveBeenCalled();
  });

  it('forgets every share on sign-out', async () => {
    const { api, sender } = setup([share('s1')]);
    await sender.refresh();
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
      sendSafetyShareUpdate: vi.fn().mockResolvedValue(undefined)
    };
    const sender = createSafetyShareSender(api, () => NOW);

    const oldRefresh = sender.refresh();
    sender.observe(fix(0)); // retained only while the old request is current
    sender.clear();
    await sender.refresh(); // the next account can read independently
    oldList.resolve([share('old')]);
    await oldRefresh;

    expect(api.sendSafetyShareUpdate).not.toHaveBeenCalled();
    sender.observe(fix(1));
    await sender.settled();
    expect(api.sendSafetyShareUpdate).toHaveBeenCalledWith('new', {
      latitude: 1,
      longitude: 10,
      observedAt: fix(1).recordedAt
    });
  });

  it('ignores a location callback captured by a recording from before clear', async () => {
    const api = {
      listActiveSafetyShares: vi
        .fn()
        .mockResolvedValueOnce([share('account-a')])
        .mockResolvedValueOnce([share('account-b')]),
      sendSafetyShareUpdate: vi.fn().mockResolvedValue(undefined)
    };
    const sender = createSafetyShareSender(api, () => NOW);
    await sender.refresh();
    const accountAObserver = sender.observer();

    sender.clear();
    await sender.refresh();
    accountAObserver(fix(0));
    await sender.settled();
    expect(api.sendSafetyShareUpdate).not.toHaveBeenCalled();

    sender.observer()(fix(1));
    await sender.settled();
    expect(api.sendSafetyShareUpdate).toHaveBeenCalledWith('account-b', {
      latitude: 1,
      longitude: 10,
      observedAt: fix(1).recordedAt
    });
  });

  it('does not flush a weak retained discovery sample once the list arrives', async () => {
    let current = NOW;
    const api = {
      listActiveSafetyShares: vi
        .fn()
        .mockRejectedValueOnce(new TypeError('offline'))
        .mockResolvedValueOnce([share('s1')]),
      sendSafetyShareUpdate: vi.fn().mockResolvedValue(undefined)
    };
    const sender = createSafetyShareSender(api, () => current);

    await sender.refresh();
    sender.observe({ ...fix(0), accuracy: 201 });
    current += 5_000;
    await sender.refresh();
    await sender.settled();

    expect(api.sendSafetyShareUpdate).not.toHaveBeenCalled();
  });

  it('does not flush a retained discovery sample to a share that has expired', async () => {
    const api = {
      listActiveSafetyShares: vi
        .fn()
        .mockRejectedValueOnce(new TypeError('offline'))
        .mockResolvedValueOnce([share('s1', -1)]),
      sendSafetyShareUpdate: vi.fn().mockResolvedValue(undefined)
    };
    const sender = createSafetyShareSender(api, () => NOW);

    await sender.refresh();
    sender.observe(fix(0));
    await sender.refresh();
    await sender.settled();

    expect(api.sendSafetyShareUpdate).not.toHaveBeenCalled();
  });

  it('keeps the last list when it cannot reach the server', async () => {
    const { api, sender } = setup([share('s1')]);
    await sender.refresh();
    api.listActiveSafetyShares.mockRejectedValueOnce(new TypeError('offline'));
    await sender.refresh();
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
      sendSafetyShareUpdate: vi.fn().mockResolvedValue(undefined)
    };
    const sender = createSafetyShareSender(api, () => current);

    await sender.refresh();
    sender.observe(fix(0));
    await sender.settled();
    expect(api.listActiveSafetyShares).toHaveBeenCalledOnce();

    current += 5_000;
    sender.observe(fix(5));
    await sender.settled();
    expect(api.listActiveSafetyShares).toHaveBeenCalledTimes(2);
    expect(api.sendSafetyShareUpdate).toHaveBeenCalledWith('s1', {
      latitude: 1,
      longitude: 10,
      observedAt: fix(5).recordedAt
    });
  });
});
