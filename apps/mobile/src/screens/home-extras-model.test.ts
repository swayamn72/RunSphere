import { describe, expect, it } from 'vitest';
import type {
  ChallengeSummary,
  TerritoryClaim,
  TerritoryLeaderboardResponse
} from '@runsphere/contracts';
import { cityRankLabel, homeGround, nextUp, searchBounds } from './home-extras-model.js';

const board = (part: object) => part as TerritoryLeaderboardResponse;
const claim = (id: string, isSelf: boolean, areaSqm: number, x: number) =>
  ({
    id,
    owner: { isSelf },
    areaSqm,
    boundary: [
      [x, 1],
      [x + 1, 1],
      [x + 1, 2]
    ]
  }) as unknown as TerritoryClaim;

describe('Home extras', () => {
  it('gives a rank only from the page the runner is on', () => {
    const entry = { rank: 12, isSelf: true };
    expect(cityRankLabel(board({ scopeKey: 'Mumbai', entries: [entry] }))).toBe('#12 in Mumbai');
    expect(cityRankLabel(board({ scopeKey: 'Mumbai', entries: [], self: entry }))).toBeUndefined();
    expect(
      cityRankLabel(board({ entries: [], unavailableReason: 'no_place_yet' }))
    ).toBeUndefined();
  });

  it('looks a little past the held ground, never off the map', () => {
    const around = searchBounds({ west: 179.999, south: 0, east: 180, north: 1 });
    expect(around.west).toBeCloseTo(179.996);
    expect(around.south).toBeCloseTo(-0.003);
    expect(around.east).toBe(180);
    expect(around.north).toBeCloseTo(1.003);
  });

  it('draws only the runner’s own loops, framed on the biggest', () => {
    const held = { west: 0, south: 0, east: 9, north: 9 };
    const ground = homeGround(held, [
      claim('small', true, 10, 1),
      claim('rival', false, 99, 4),
      claim('big', true, 50, 7)
    ]);
    expect(ground.claims.map(({ id }) => id)).toEqual(['big', 'small']);
    expect(ground.bounds).toEqual([7, 1, 8, 2]);
    expect(homeGround(held, [claim('rival', false, 99, 4)])).toMatchObject({
      claims: [],
      bounds: [0, 0, 9, 9]
    });
  });

  it('puts invites to answer before challenges being run, two at most', () => {
    const challenge = (id: string, status: string, role = 'opponent') =>
      ({
        id,
        status,
        role,
        mode: 'active_minutes',
        lengthDays: 3,
        periodEnd: '2026-12-31',
        opponent: { displayName: 'Arjun' }
      }) as unknown as ChallengeSummary;
    const items = nextUp(
      [
        challenge('sent', 'invited', 'challenger'),
        challenge('live', 'active'),
        challenge('done', 'finished'),
        challenge('ask', 'invited'),
        challenge('live-2', 'active')
      ],
      '2026-12-30'
    );
    expect(items.map(({ id }) => id)).toEqual(['ask', 'live']);
    expect(items[1]!.detail).toBe('Active minutes · 1 day left');
  });
});
