import { useCallback, useEffect, useRef, useState } from 'react';
import type { FriendStandingsResponse } from '@runsphere/contracts';
import type { MobileApiClient } from '../api-client';
import { guidanceDay } from '../loop-guidance';
import { dashboardPreviewEnabled } from './dashboard-preview';
import {
  cityRankLabel,
  homeArea,
  homeGround,
  nextUp,
  searchBounds,
  type HomeGround,
  type NextUp
} from './home-extras-model';

export interface HomeExtras {
  /** Whether they have ever run. Absent until known; a run log that won't load counts as yes. */
  readonly hasRun?: boolean | undefined;
  readonly rank?: string | undefined;
  readonly ground?: HomeGround | undefined;
  readonly next?: readonly NextUp[] | undefined;
  readonly friends?: FriendStandingsResponse['entries'] | undefined;
}

/** Enough recent runs to find one that claimed ground. */
const RECENT_RUNS = 10;

/**
 * The parts of Home that only appear when there is something to say. Each one
 * that can't load is left out: the week and the quests own the error messages.
 */
export const useHomeExtras = (
  api: MobileApiClient
): { readonly extras: HomeExtras; readonly reload: () => void } => {
  const [extras, setExtras] = useState<HomeExtras>({});
  const generation = useRef(0);
  /** What is shown stays until its replacement answers. */
  const reload = useCallback(() => {
    if (dashboardPreviewEnabled) return;
    const request = ++generation.current;
    const load = (read: () => Promise<HomeExtras>) =>
      void Promise.resolve()
        .then(read)
        .then((part) => {
          if (request === generation.current) setExtras((shown) => ({ ...shown, ...part }));
        })
        .catch(() => undefined);
    load(async () => ({
      rank: cityRankLabel(await api.getTerritoryLeaderboard({ scope: 'city' }))
    }));
    load(async () => {
      const runs = await Promise.resolve()
        .then(() => api.getRunLog(undefined, RECENT_RUNS))
        .then(
          (log) => log.data,
          () => undefined
        );
      if (request === generation.current)
        setExtras((shown) => ({
          ...shown,
          hasRun: runs ? runs.length > 0 : (shown.hasRun ?? true)
        }));
      if (!runs) return {};
      const area = homeArea(runs);
      if (!area) return { ground: undefined };
      const claims = await api.getTerritoryClaims(searchBounds(area), false).then(
        (map) => map.claims,
        () => []
      );
      return { ground: homeGround(area, claims) };
    });
    load(async () => ({ next: nextUp(await api.listChallenges(), guidanceDay(new Date())) }));
    load(async () => ({ friends: (await api.getFriendStandings()).entries }));
  }, [api]);
  useEffect(() => {
    setExtras({});
    reload();
    return () => {
      generation.current += 1;
    };
  }, [reload]);
  return { extras, reload };
};
