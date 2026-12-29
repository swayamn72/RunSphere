import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MobileApiClient } from '../api-client';
import { createProfileCache, PROFILE_RUNS_FIRST_PAGE, profileResource } from './profile-cache';

afterEach(() => vi.useRealTimers());

describe('profile resource', () => {
  it('shares an in-flight load and keeps data visible while refreshing an expired entry', async () => {
    vi.useFakeTimers();
    const fetchValue = vi.fn().mockResolvedValueOnce('first').mockResolvedValueOnce('updated');
    const resource = profileResource<string>(fetchValue);

    const first = resource.load();
    expect(resource.load()).toBe(first);
    await expect(first).resolves.toBe('first');
    await expect(resource.load()).resolves.toBe('first');
    expect(fetchValue).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(60_000);
    const refresh = resource.load();
    expect(resource.peek()).toBe('first');
    await expect(refresh).resolves.toBe('updated');
    expect(resource.peek()).toBe('updated');
    expect(fetchValue).toHaveBeenCalledTimes(2);
  });

  it('keeps a saved edit when a previous request finishes later', async () => {
    const resource = profileResource(async () => 'old');
    const previous = resource.load();
    resource.write('edited');
    await expect(previous).resolves.toBe('edited');
    expect(resource.peek()).toBe('edited');
  });
});

describe('profile cache', () => {
  it('invalidates the training totals and ignores stale replies when a run is removed', async () => {
    const getProfileTraining = vi
      .fn()
      .mockResolvedValueOnce({ weeks: [], best5kSeconds: 1500 })
      .mockResolvedValueOnce({ weeks: [], best5kSeconds: 1600 })
      .mockResolvedValueOnce({ weeks: [], best5kSeconds: null });
    const cache = createProfileCache({ getProfileTraining } as unknown as MobileApiClient);
    const notify = vi.fn();
    const stop = cache.training.onInvalidate(notify);
    await cache.training.load();
    expect(cache.training.peek()?.best5kSeconds).toBe(1500);
    cache.runs.invalidate();
    expect(notify).toHaveBeenCalledOnce();
    expect(cache.training.peek()).toBeUndefined();
    stop();
    const stale = cache.training.load();
    cache.runs.invalidate();
    await stale;
    expect(cache.training.peek()).toBeUndefined();
    expect(notify).toHaveBeenCalledOnce();
    expect((await cache.training.load()).best5kSeconds).toBeNull();
  });

  it('opens your runs on the latest five, leaving the rest to "Show more"', async () => {
    const getRunLog = vi.fn(async () => ({ data: [], nextCursor: null }));
    const cache = createProfileCache({ getRunLog } as unknown as MobileApiClient);
    await cache.runs.load();
    expect(PROFILE_RUNS_FIRST_PAGE).toBe(5);
    expect(getRunLog).toHaveBeenCalledWith(undefined, PROFILE_RUNS_FIRST_PAGE);
  });
});
