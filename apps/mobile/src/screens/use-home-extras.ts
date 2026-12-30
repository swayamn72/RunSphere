import { useCallback, useEffect, useRef, useState } from 'react';
import type { FriendStandingsResponse, TerritoryClaimSummary } from '@runsphere/contracts';
import type { MobileApiClient } from '../api-client';
import { guidanceDay } from '../loop-guidance';
import { dashboardPreviewEnabled } from './dashboard-preview';
import {
  cityRankLabel,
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

/**
 * The parts of Home that only appear when there is something to say. Each one
 * that can't load is left out: the week and the quests own the error messages.
 * `turf` is the summary Home already loads; it says where the held ground is.
 */
export const useHomeExtras = (
  api: MobileApiClient,
  turf: TerritoryClaimSummary | undefined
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
    void Promise.resolve()
      .then(() => api.getRunLog(undefined, 1))
      .then(
        (log) => log.data.length > 0,
        () => undefined
      )
      .then((hasRun) => {
        if (request === generation.current)
          setExtras((shown) => ({ ...shown, hasRun: hasRun ?? shown.hasRun ?? true }));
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
  // Keyed to the summary, not its bounds: a reload asks again even when the
  // biggest loop hasn't moved, because the loops around it may have.
  useEffect(() => {
    const held = turf?.homeBounds;
    if (!held) {
      setExtras((shown) => ({ ...shown, ground: undefined }));
      return;
    }
    let active = true;
    void Promise.resolve()
      .then(() => api.getTerritoryClaims(searchBounds(held), false))
      .then(
        (map) => map.claims,
        () => []
      )
      .then((claims) => {
        if (active) setExtras((shown) => ({ ...shown, ground: homeGround(held, claims) }));
      });
    return () => {
      active = false;
    };
  }, [api, turf]);
  return { extras, reload };
};
