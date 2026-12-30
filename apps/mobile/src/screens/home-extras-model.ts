import type {
  ChallengeSummary,
  TerritoryClaim,
  TerritoryClaimBounds,
  TerritoryLeaderboardResponse
} from '@runsphere/contracts';
import { boundsOf, type Bounds } from '../maps/map-snapshot-model';
import { CHALLENGE_MODE_LABEL, challengeWindowLabel, groupChallenges } from './play-model';

/** "#12 in Mumbai", or nothing: past the board's first page the place isn't known. */
export const cityRankLabel = (board: TerritoryLeaderboardResponse): string | undefined => {
  const mine = board.entries.find((entry) => entry.isSelf);
  return mine && board.scopeKey ? `#${mine.rank} in ${board.scopeKey}` : undefined;
};

/** Around 300 m, so the runner's loops next to the biggest are asked for too. */
const MARGIN = 0.003;

export const searchBounds = (held: TerritoryClaimBounds): TerritoryClaimBounds => ({
  west: Math.max(-180, held.west - MARGIN),
  south: Math.max(-90, held.south - MARGIN),
  east: Math.min(180, held.east + MARGIN),
  north: Math.min(90, held.north + MARGIN)
});

export interface HomeGround {
  readonly claims: readonly TerritoryClaim[];
  /** What the card's map frames. */
  readonly bounds: Bounds;
  /** Changes when the ground does, so the picture is taken again. */
  readonly id: string;
}

/** The runner's own loops there, framed on the biggest. Nobody else's are drawn. */
export const homeGround = (
  { west, south, east, north }: TerritoryClaimBounds,
  claims: readonly TerritoryClaim[]
): HomeGround => {
  const area: Bounds = [west, south, east, north];
  const mine = claims.filter((claim) => claim.owner.isSelf).sort((a, b) => b.areaSqm - a.areaSqm);
  const held = mine[0]?.heldPolygons?.flat(2);
  return {
    claims: mine,
    bounds: boundsOf(held?.length ? held : (mine[0]?.boundary ?? [])) ?? area,
    id: mine.map((claim) => `${claim.id}:${Math.round(claim.areaSqm)}`).join(',') || area.join(',')
  };
};

export interface NextUp {
  readonly id: string;
  readonly title: string;
  readonly detail: string;
}

/** Invites to answer first, then challenges being run. Two at most: Home points, it doesn't list. */
export const nextUp = (
  challenges: readonly ChallengeSummary[],
  today: string
): readonly NextUp[] => {
  const { incoming, active } = groupChallenges(challenges);
  return [
    ...incoming.map((challenge) => ({
      id: challenge.id,
      title: `${challenge.opponent.displayName} challenged you`,
      detail: `${CHALLENGE_MODE_LABEL[challenge.mode]} · ${challenge.lengthDays} days`
    })),
    ...active.map((challenge) => ({
      id: challenge.id,
      title: `You and ${challenge.opponent.displayName}`,
      detail: `${CHALLENGE_MODE_LABEL[challenge.mode]} · ${challengeWindowLabel(challenge, today)}`
    }))
  ].slice(0, 2);
};
