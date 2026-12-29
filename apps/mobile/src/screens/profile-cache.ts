import { ApiFailure, type MobileApiClient } from '../api-client';

const freshForMs = 60_000;

/**
 * The overview shows the latest run. The full log reuses the first five and loads the rest
 * 20 at a time, so a long log never loads in one go.
 */
export const PROFILE_RUNS_FIRST_PAGE = 5;

export function profileResource<T>(fetchValue: (previous: T | undefined) => Promise<T>) {
  let value: T | undefined;
  let expiresAt = 0;
  let pending: Promise<T> | undefined;
  const listeners = new Set<(cleared: boolean) => void>();

  return {
    peek: () => value,
    load(): Promise<T> {
      if (pending) return pending;
      if (value !== undefined && Date.now() < expiresAt) return Promise.resolve(value);
      const request = Promise.resolve()
        .then(() => fetchValue(value))
        .then((result) => {
          if (pending === request) {
            value = result;
            expiresAt = Date.now() + freshForMs;
          }
          return value === undefined ? result : value;
        })
        .finally(() => {
          if (pending === request) pending = undefined;
        });
      pending = request;
      return request;
    },
    write(next: T) {
      pending = undefined;
      value = next;
      expiresAt = Date.now() + freshForMs;
    },
    onInvalidate(listener: (cleared: boolean) => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    invalidate(clear = false) {
      pending = undefined;
      expiresAt = 0;
      if (clear) value = undefined;
      for (const notify of listeners) notify(clear);
    }
  };
}

export function createProfileCache(api: MobileApiClient) {
  const training = profileResource(() => api.getProfileTraining());
  const runs = profileResource(() => api.getRunLog(undefined, PROFILE_RUNS_FIRST_PAGE));
  return {
    training,
    identity: profileResource(() => api.getIdentity()),
    profile: profileResource(async () => {
      try {
        return await api.getProfile();
      } catch (error) {
        if (error instanceof ApiFailure && error.status === 404) return null;
        throw error;
      }
    }),
    achievements: profileResource(() => api.getAchievements()),
    progression: profileResource(() => api.getProgressionSummary()),
    turf: profileResource(() => api.getTerritoryClaimSummary()),
    runs: {
      ...runs,
      /** `clear` when watch runs were added or a source's runs deleted: open lists reload (B128). */
      invalidate(clear = false) {
        runs.invalidate(clear);
        // A deleted record must disappear from the chart and personal best too.
        training.invalidate(true);
      },
      /** Only for a clear: a single delete already takes its own card out of the list. */
      onCleared: (listener: () => void) =>
        runs.onInvalidate((cleared) => {
          if (cleared) listener();
        })
    }
  };
}

export type ProfileCache = ReturnType<typeof createProfileCache>;
