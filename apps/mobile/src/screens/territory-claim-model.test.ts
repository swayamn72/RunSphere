import { describe, expect, it } from 'vitest';
import { darkTokens } from '@runsphere/ui';
import type {
  TerritoryClaim,
  TerritoryClaimActivityItem,
  TerritoryClaimBounds,
  TerritoryEvent,
  TerritoryLeaderboardResponse
} from '@runsphere/contracts';
import { ApiFailure } from '../api-client';
import {
  OWNER_PALETTE,
  boundsAround,
  claimFailureNotice,
  ZONE_FILTERS,
  filterClaims,
  zoneFilterSummary,
  turfCount,
  TIER_HINT,
  TURF_LEGEND,
  captureCelebration,
  claimableRunId,
  forgetSettledClaims,
  rememberSettledClaim,
  settledClaimFor,
  clusterMarkers,
  crewForAvatar,
  activeEvents,
  detailTierFor,
  spacedClaimAvatars,
  efficiencyLabel,
  eventFeatures,
  eventLine,
  historyRow,
  leaderboardRows,
  recommendationLine,
  showsClusters,
  statusLabel,
  targetPaceLabel,
  territoryFacts,
  SELF_COLOUR,
  TRUNCATED_NOTE,
  boundsFrom,
  boundsContain,
  claimsInBounds,
  mapDataTier,
  paddedClaimBounds,
  claimFeatures,
  claimMarkers,
  formatArea,
  formatLoopTime,
  ownerColour,
  summaryLine,
  takeoverLine,
  worthRefetching
} from './territory-claim-model.js';

const ME = '00000000-0000-4000-8000-00000000000a';
const RIVAL = '00000000-0000-4000-8000-00000000000b';

const claim = (overrides: Partial<TerritoryClaim> = {}): TerritoryClaim => ({
  id: '00000000-0000-4000-8000-0000000000c1',
  owner: { id: RIVAL, displayName: 'Ravi', avatarKey: 'orbit-04', isSelf: false },
  boundary: [
    [72.8777, 19.076],
    [72.8804, 19.076],
    [72.8804, 19.0787],
    [72.8777, 19.0787]
  ],
  centroid: [72.879, 19.0773],
  areaSqm: 90_000,
  distanceMetres: 1200,
  durationSeconds: 600,
  speedMps: 2,
  seasonMonth: '2026-09',
  captureCount: 1,
  status: 'owned',
  claimedAt: '2026-09-06T05:10:00.000Z',
  ...overrides
});

describe('who is which colour', () => {
  it('gives one account the same colour every time', () => {
    // A rival that changes colour between sessions makes the map unreadable.
    expect(ownerColour(RIVAL)).toBe(ownerColour(RIVAL));
    expect(OWNER_PALETTE).toContain(ownerColour(RIVAL));
  });

  it('gives different accounts different colours often enough to read', () => {
    const ids = Array.from(
      { length: 40 },
      (_unused, index) => `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`
    );
    const distinct = new Set(ids.map((id) => ownerColour(id)));

    expect(distinct.size).toBeGreaterThan(4);
  });

  it('always paints the reader own ground the same, whatever their id', () => {
    expect(ownerColour(ME, true)).toBe(SELF_COLOUR);
    expect(ownerColour(RIVAL, true)).toBe(SELF_COLOUR);
    // Your own ground is marked in the app's accent. Pinned to the token so a
    // palette change cannot leave this literal behind, which it once did.
    expect(SELF_COLOUR).toBe(darkTokens.zone.owned);
    // And it must stay distinguishable from every rival hue on the same map.
    expect(OWNER_PALETTE).not.toContain(SELF_COLOUR);
  });
});

describe('the claims as a map layer', () => {
  it('closes the ring, because GeoJSON needs it and the wire does not', () => {
    const features = claimFeatures([claim()]);
    const ring = features.features[0]!.geometry.coordinates[0]!;

    expect(ring).toHaveLength(5);
    expect(ring[0]).toEqual(ring[4]);
  });

  it('uses the rival color for held rival turf and amber when contested', () => {
    const claims = [claim(), claim({ status: 'contested' })];
    expect(claimFeatures(claims).features.map((feature) => feature.properties.colour)).toEqual([
      darkTokens.zone.rival,
      darkTokens.zone.neutral
    ]);
  });

  it('carries colour and ownership so one paint pass can draw everything', () => {
    const features = claimFeatures([
      claim(),
      claim({
        id: 'mine',
        owner: { id: ME, displayName: 'Me', avatarKey: 'orbit-01', isSelf: true }
      })
    ]);

    expect(features.features[0]!.properties).toMatchObject({ isSelf: false });
    expect(features.features[1]!.properties).toMatchObject({ isSelf: true, colour: SELF_COLOUR });
  });

  it('drops a claim with too few points to be an area', () => {
    expect(claimFeatures([claim({ boundary: [[72, 19]] })]).features).toEqual([]);
  });
});

describe('the avatar pins', () => {
  it('sits one at each claim centroid', () => {
    const markers = claimMarkers([claim()]);

    expect(markers[0]?.lngLat).toEqual([72.879, 19.0773]);
    expect(markers[0]?.displayName).toBe('Ravi');
  });

  it('tells a screen reader whose ground it is and the time to beat', () => {
    // The map is the one surface where a sighted reader gets everything from
    // position and colour, so the label has to carry both facts.
    const [rival] = claimMarkers([claim()]);
    const [mine] = claimMarkers([
      claim({ owner: { id: ME, displayName: 'Me', avatarKey: 'orbit-01', isSelf: true } })
    ]);

    expect(rival?.accessibilityLabel).toBe(
      'Ravi holds 900 Turf points in 10:00. Beat that time to take it.'
    );
    expect(mine?.accessibilityLabel).toBe('Your ground, 900 Turf points, held in 10:00.');
  });
});

describe('wording a time and an area', () => {
  it('reads a loop time the way a lap time is read', () => {
    expect(formatLoopTime(600)).toBe('10:00');
    expect(formatLoopTime(63)).toBe('1:03');
    expect(formatLoopTime(-5)).toBe('0:00');
  });

  it('uses the unit somebody can picture', () => {
    expect(formatArea(90_000)).toBe('900 Turf points');
    expect(formatArea(2_500_000)).toBe('25,000 Turf points');
  });
});

describe('when to ask the server again', () => {
  const bounds = (west: number, south: number): TerritoryClaimBounds => ({
    west,
    south,
    east: west + 0.1,
    north: south + 0.1
  });

  it('always fetches the first viewport', () => {
    expect(worthRefetching(undefined, bounds(72.8, 19))).toBe(true);
  });

  it('ignores the small pans a gesture fires constantly', () => {
    // A map emits a change per frame; refetching each one puts the network in
    // the middle of somebody's thumb.
    expect(worthRefetching(bounds(72.8, 19), bounds(72.801, 19.001))).toBe(false);
  });

  it('fetches after a real pan', () => {
    expect(worthRefetching(bounds(72.8, 19), bounds(72.85, 19))).toBe(true);
  });

  it('fetches after a zoom, even without a pan', () => {
    const zoomedOut: TerritoryClaimBounds = { west: 72.8, south: 19, east: 73.2, north: 19.4 };

    expect(worthRefetching(bounds(72.8, 19), zoomedOut)).toBe(true);
  });

  it('reads the map own bounds order without rearranging it', () => {
    expect(boundsFrom([72.8, 19, 72.95, 19.15])).toEqual({
      west: 72.8,
      south: 19,
      east: 72.95,
      north: 19.15
    });
  });
});

describe('what the reader is told about their own ground', () => {
  it('invites somebody holding nothing to go and claim some', () => {
    expect(summaryLine(undefined)).toContain('Run a closed loop');
    expect(summaryLine({ claimCount: 0, totalAreaSqm: 0, lostCount: 0 })).toContain(
      'Run a closed loop'
    );
  });

  it('reports ground held, and ground lost when there is any', () => {
    expect(summaryLine({ claimCount: 3, totalAreaSqm: 270_000, lostCount: 0 })).toBe(
      '3 claims, 2,700 Turf points'
    );
    expect(summaryLine({ claimCount: 1, totalAreaSqm: 90_000, lostCount: 2 })).toBe(
      '1 claim, 900 Turf points · 2 taken from you'
    );
  });

  it('never states a rank, because this mechanic has none', () => {
    expect(summaryLine({ claimCount: 3, totalAreaSqm: 270_000, lostCount: 1 })).not.toMatch(
      /#\d|rank/i
    );
  });
});

describe('the takeover feed', () => {
  const event = (
    overrides: Partial<TerritoryClaimActivityItem> = {}
  ): TerritoryClaimActivityItem => ({
    id: '00000000-0000-4000-8000-0000000000e1',
    rival: { id: RIVAL, displayName: 'Ravi', avatarKey: 'orbit-04', isSelf: false },
    previousDurationSeconds: 900,
    newDurationSeconds: 720,
    takenFromSelf: true,
    createdAt: '2026-09-06T06:00:00.000Z',
    ...overrides
  });

  it('says who took your ground and both times', () => {
    // Losing ground silently is the fastest way to make this feel broken.
    expect(takeoverLine(event())).toBe('Ravi took your ground — 12:00 against your 15:00.');
  });

  it('says the same the other way round when you took theirs', () => {
    expect(takeoverLine(event({ takenFromSelf: false }))).toBe(
      'You took ground from Ravi — 12:00 against their 15:00.'
    );
  });

  it('still reads after the other account is gone', () => {
    const anonymous = event();
    delete (anonymous as { rival?: unknown }).rival;

    expect(takeoverLine(anonymous)).toContain('Someone took your ground');
  });
});

describe('a viewport with more ground than fits', () => {
  it('says so rather than letting a partial map read as the whole city', () => {
    expect(TRUNCATED_NOTE).toContain('Zoom in');
  });
});

describe('how much detail a zoom level shows', () => {
  it('runs from a globe to a street', () => {
    expect(detailTierFor(2)).toBe('world');
    expect(detailTierFor(8)).toBe('region');
    expect(detailTierFor(10.99)).toBe('region');
    expect(detailTierFor(11)).toBe('city');
    expect(detailTierFor(14.99)).toBe('city');
    expect(detailTierFor(15)).toBe('street');
    expect(detailTierFor(17)).toBe('street');
  });

  it('shows nearby crew avatars separately once there is room at street zoom', () => {
    const [first] = claimMarkers([claim()]);
    const [longitude, latitude] = first!.lngLat;
    const second = {
      ...first!,
      claimId: 'nearby',
      lngLat: [longitude + 0.0005, latitude] as [number, number]
    };
    expect([...spacedClaimAvatars([first!, second], 15)]).toEqual([first!.claimId]);
    expect([...spacedClaimAvatars([first!, second], 17)]).toEqual([first!.claimId, 'nearby']);
  });

  it('draws blobs zoomed out and territories zoomed in', () => {
    // Thousands of small polygons is a slow response and an unreadable
    // picture, so the far zooms ask a different question entirely.
    expect(showsClusters('world')).toBe(true);
    expect(showsClusters('region')).toBe(true);
    expect(showsClusters('city')).toBe(false);
    expect(showsClusters('street')).toBe(false);
  });

  it('tells the reader what to do at a zoom that shows no territories', () => {
    expect(TIER_HINT.world).toContain('Zoom in');
    expect(TIER_HINT.region).toContain('Zoom in');
    expect(TIER_HINT.city).toBe('');
  });
});

describe('activity blobs', () => {
  const cluster = (overrides: Record<string, unknown> = {}) => ({
    centroid: [72.87, 19.07] as [number, number],
    claimCount: 40,
    totalAreaSqm: 3_600_000,
    holderCount: 12,
    includesSelf: false,
    ...overrides
  });

  it('counts people rather than polygons', () => {
    // "12 runners hold ground here" is a thing somebody can picture.
    const [bubble] = clusterMarkers([cluster()]);

    expect(bubble?.label).toBe('12');
    expect(bubble?.accessibilityLabel).toContain('12 runners hold ground here');
  });

  it('marks a place where the reader holds something', () => {
    const [bubble] = clusterMarkers([cluster({ includesSelf: true })]);

    expect(bubble?.includesSelf).toBe(true);
    expect(bubble?.accessibilityLabel).toContain('including you');
  });

  it('grows with activity but cannot swallow the map', () => {
    const [small] = clusterMarkers([cluster({ claimCount: 2 })]);
    const [huge] = clusterMarkers([cluster({ claimCount: 500_000 })]);

    expect(huge!.size).toBeGreaterThan(small!.size);
    expect(huge!.size).toBeLessThanOrEqual(64);
  });
});

describe('avatars on the map', () => {
  it('gives one person the same face every time', () => {
    // There are no uploaded photos in this product; a cosmetic key maps to a
    // crew mascot, and it has to be stable or the map is unreadable.
    expect(crewForAvatar('orbit-04')).toBe(crewForAvatar('orbit-04'));
    expect(['rho', 'mira', 'coda', 'bram']).toContain(crewForAvatar('orbit-04'));
  });
});

describe('what a territory card says', () => {
  it('words the state a person can act on', () => {
    expect(statusLabel(claim())).toBe('Held');
    expect(statusLabel(claim({ status: 'contested', captureCount: 4 }))).toBe('Contested ground');
    expect(
      statusLabel(
        claim({ status: 'club_controlled', club: { id: 'c1', name: 'Somaiya Run Club' } })
      )
    ).toBe('Held');
    // Clubs are held back for v1: club ground reads by how often it changed hands.
    expect(
      statusLabel(
        claim({ status: 'club_controlled', captureCount: 3, club: { id: 'c1', name: 'X' } })
      )
    ).toBe('Contested ground');
  });

  it('states what it takes to run it and how hard it has been fought over', () => {
    expect(territoryFacts(claim())).toBe(
      '900 Turf points · 1.2 km loop · record 10:00 · never taken'
    );
    expect(territoryFacts(claim({ captureCount: 5 }))).toContain('changed hands 5 times');
  });

  it('reads a line of the ground history', () => {
    expect(
      historyRow({
        claimId: 'c1',
        owner: { id: RIVAL, displayName: 'Ravi', avatarKey: 'orbit-04', isSelf: false },
        durationSeconds: 900,
        areaSqm: 90_000,
        claimedAt: '2026-09-01T05:00:00.000Z',
        releasedAt: '2026-09-04T05:00:00.000Z'
      })
    ).toEqual({ who: 'Ravi', time: '15:00', when: '1 Sep 2026 – 4 Sep 2026' });
  });
});

describe('a recommendation', () => {
  it('never shows a percentage without the two times behind it', () => {
    const line = recommendationLine({
      claim: claim(),
      distanceMetres: 5000,
      targetSeconds: 1800,
      estimatedSeconds: 1650,
      successProbability: 0.72,
      difficulty: 'comfortable',
      efficiency: 0.78,
      reason: 'because'
    });

    expect(line).toContain('beat 30:00');
    expect(line).toContain('about 27:30');
    expect(line).toContain('72%');
  });
});

describe('the capture celebration', () => {
  it('distinguishes taking ground from claiming empty ground', () => {
    expect(captureCelebration(claim(), 0).headline).toBe('Territory claimed');
    expect(captureCelebration(claim(), 0).detail).toContain('nobody held it before you');
    expect(captureCelebration(claim(), 2).headline).toBe('Territory taken');
    expect(captureCelebration(claim(), 2).detail).toContain('beat 2 holders');
  });

  it('gives the ground as a number to count up, and whole to a screen reader', () => {
    const celebration = captureCelebration(claim(), 0);
    expect(celebration.areaSqm).toBe(claim().areaSqm);
    expect(celebration.accessibilityLabel).toContain(formatArea(claim().areaSqm));
  });

  it('still reads when the claim did not come back', () => {
    expect(captureCelebration(undefined, 0).headline).toBe('Territory claimed');
  });
});

describe('the leaderboard', () => {
  const board = (
    overrides: Partial<TerritoryLeaderboardResponse> = {}
  ): TerritoryLeaderboardResponse => ({
    scope: 'individual',
    metric: 'area',
    period: 'season',
    seasonMonth: '2026-09',
    entries: [
      {
        rank: 1,
        owner: { id: RIVAL, displayName: 'Ravi', avatarKey: 'orbit-04', isSelf: false },
        totalAreaSqm: 270_000,
        claimCount: 3,
        defendedCount: 1,
        isSelf: false
      },
      {
        rank: 2,
        owner: { id: ME, displayName: 'Me', avatarKey: 'orbit-01', isSelf: true },
        totalAreaSqm: 90_000,
        claimCount: 1,
        defendedCount: 0,
        isSelf: true
      }
    ],
    note: 'Total ground currently held.',
    ...overrides
  });

  it('marks the reader own row', () => {
    const rows = leaderboardRows(board());

    expect(rows[1]?.name).toBe('Me (you)');
    expect(rows[1]?.isSelf).toBe(true);
  });

  it('words the detail to match what the board counts', () => {
    expect(leaderboardRows(board())[0]?.detail).toBe('2,700 Turf points');
    expect(leaderboardRows(board({ metric: 'claims' }))[0]?.detail).toBe('3 territories');
    expect(leaderboardRows(board({ metric: 'defended' }))[0]?.detail).toContain('1 defended');
  });

  it('shows a club board without pretending a club is a person', () => {
    const clubs = board({
      scope: 'club',
      entries: [
        {
          rank: 1,
          club: { id: 'club-1', name: 'Somaiya Run Club' },
          totalAreaSqm: 4_280_000,
          claimCount: 12,
          defendedCount: 4,
          isSelf: false
        }
      ]
    });

    expect(leaderboardRows(clubs)[0]?.name).toBe('Somaiya Run Club');
  });

  it('appends a reader outside the page without inventing their position', () => {
    const rows = leaderboardRows(
      board({
        entries: [board().entries[0]!],
        self: {
          rank: 101,
          owner: { id: ME, displayName: 'Me', avatarKey: 'orbit-01', isSelf: true },
          totalAreaSqm: 9_000,
          claimCount: 1,
          defendedCount: 0,
          isSelf: true
        }
      })
    );

    // The server cannot cheaply know an exact rank past the page, so the app
    // does not print a number it was not given.
    expect(rows).toHaveLength(2);
    expect(rows[1]?.rankLabel).toBe('—');
    expect(rows[1]?.accessibilityLabel).toContain('outside the top');
  });
});

describe('map events', () => {
  const event = (overrides: Partial<TerritoryEvent> = {}): TerritoryEvent => ({
    id: 'event-1',
    title: 'Capture the Park',
    description: 'Hold ground in the park this weekend.',
    startsAt: '2026-09-10T00:00:00.000Z',
    endsAt: '2026-09-14T00:00:00.000Z',
    boundary: [
      [72.87, 19.07],
      [72.89, 19.07],
      [72.89, 19.09],
      [72.87, 19.09]
    ],
    centroid: [72.88, 19.08],
    reward: 'A cosmetic badge',
    status: 'live',
    heldClaimCount: 6,
    selfClaimCount: 2,
    ...overrides
  });

  it('says what it is, when it ends, and how much of it is yours', () => {
    const line = eventLine(event(), new Date('2026-09-12T00:00:00.000Z'));

    expect(line).toContain('Capture the Park');
    expect(line).toContain('ends 2026-09-14');
    expect(line).toContain('2 of 6 yours');
  });

  it('says when an event has not started', () => {
    expect(eventLine(event(), new Date('2026-09-01T00:00:00.000Z'))).toContain('starts 2026-09-10');
  });

  it('stops drawing an event once it is over or cancelled', () => {
    const now = new Date('2026-09-20T00:00:00.000Z');

    expect(activeEvents([event()], now)).toEqual([]);
    expect(
      activeEvents([event({ endsAt: '2026-10-01T00:00:00.000Z', status: 'cancelled' })], now)
    ).toEqual([]);
  });

  it('draws an event area as a closed ring', () => {
    const features = eventFeatures([event()]);

    expect(features.features[0]!.geometry.coordinates[0]).toHaveLength(5);
    // An event frames ground; it carries no identity of its own.
    expect(Object.keys(features.features[0]!.properties)).toEqual(['eventId']);
  });
});

describe('how good a loop shape is', () => {
  it('says it in words rather than as a number nobody can read', () => {
    expect(efficiencyLabel(0.85)).toContain('a lot of ground');
    expect(efficiencyLabel(0.5)).toContain('reasonable');
    expect(efficiencyLabel(0.1)).toContain('long way round');
  });
});

describe('zone filters', () => {
  const zone = (
    id: string,
    isSelf: boolean,
    displayName: string,
    overrides: Partial<TerritoryClaim> = {}
  ): TerritoryClaim =>
    ({
      id,
      owner: { accountId: `acct-${id}`, displayName, isSelf, avatarKey: 'loop-1' },
      boundary: [
        [0, 0],
        [0, 1],
        [1, 1]
      ],
      centroid: [0.5, 0.5],
      areaSqm: 1_000,
      distanceMetres: 800,
      durationSeconds: 300,
      speedMps: 2.6,
      seasonMonth: '2026-09',
      captureCount: 1,
      status: 'owned',
      ...overrides
    }) as unknown as TerritoryClaim;

  const claims = [
    zone('a', true, 'You', { cityTag: 'Mumbai' }),
    zone('b', false, 'Tanmay Goraksha', { cityTag: 'Mumbai', status: 'contested' }),
    zone('c', false, 'Swayam Vernekar', { cityTag: 'Pune' })
  ];

  it('reads ownership and contest state off the served claim', () => {
    expect(filterClaims(claims, 'all').map((claim) => claim.id)).toEqual(['a', 'b', 'c']);
    expect(filterClaims(claims, 'mine').map((claim) => claim.id)).toEqual(['a']);
    expect(filterClaims(claims, 'rivals').map((claim) => claim.id)).toEqual(['b', 'c']);
    expect(filterClaims(claims, 'contested').map((claim) => claim.id)).toEqual(['b']);
  });

  it('searches the two names a claim actually carries', () => {
    expect(filterClaims(claims, 'all', 'tanmay').map((claim) => claim.id)).toEqual(['b']);
    expect(filterClaims(claims, 'all', 'PUNE').map((claim) => claim.id)).toEqual(['c']);
    expect(filterClaims(claims, 'all', '  mumbai ').map((claim) => claim.id)).toEqual(['a', 'b']);
    expect(filterClaims(claims, 'rivals', 'mumbai').map((claim) => claim.id)).toEqual(['b']);
    expect(filterClaims(claims, 'all', 'nowhere')).toEqual([]);
  });

  it('keeps an untagged claim searchable by its holder', () => {
    const untagged = [zone('d', false, 'Tanush Biju')];
    expect(filterClaims(untagged, 'all', 'tanush').map((claim) => claim.id)).toEqual(['d']);
    expect(filterClaims(untagged, 'all', 'mumbai')).toEqual([]);
  });

  it('explains a filtered-empty view rather than letting it read as empty ground', () => {
    expect(zoneFilterSummary('all', 3, 3)).toBe('3 zones in this view.');
    expect(zoneFilterSummary('mine', 1, 3)).toBe('1 of 3 zones in this view.');
    expect(zoneFilterSummary('all', 0, 0)).toBe('No ground is held in this view yet.');
    expect(zoneFilterSummary('mine', 0, 3)).toContain('No zone here is yours');
    expect(zoneFilterSummary('mine', 0, 3)).toContain('3 held in this view');
    expect(zoneFilterSummary('all', 0, 3, 'kj somaiya')).toContain('kj somaiya');
  });

  it('offers the four filters the map bar shows, each with a distinct key', () => {
    expect(ZONE_FILTERS.map((entry) => entry.key)).toEqual(['all', 'mine', 'rivals', 'contested']);
    // No filter promises a popularity the API does not measure.
    for (const entry of ZONE_FILTERS) expect(entry.label).not.toMatch(/popular/i);
  });
});

describe('claimableRunId (B4)', () => {
  it('uses the run opened from results without falling back to another run', () => {
    const runs = [
      { id: 'newer', status: 'derived' },
      { id: 'selected', status: 'derived' }
    ];
    expect(claimableRunId(runs, 'selected')).toBe('selected');
    expect(claimableRunId(runs, 'missing')).toBeUndefined();
  });
  it('offers the newest derived run that has not claimed yet', () => {
    expect(
      claimableRunId([
        { id: 'pending', status: 'validating' },
        { id: 'claimed', status: 'derived', territoryClaimed: true },
        { id: 'fresh', status: 'derived', territoryClaimed: false },
        { id: 'older', status: 'derived' }
      ])
    ).toBe('fresh');
  });

  it('skips Free and Quest runs, which the server won’t let claim (M9 9.4)', () => {
    expect(
      claimableRunId([
        { id: 'free', status: 'derived', runMode: 'free' },
        { id: 'quest', status: 'derived', runMode: 'quest' },
        { id: 'ghost', status: 'derived', runMode: 'ghost' },
        { id: 'turf', status: 'derived', runMode: 'turf' }
      ])
    ).toBe('ghost');
  });

  it('steps past a run from a file, which can’t claim, to the run behind it (ADR-0020)', () => {
    expect(
      claimableRunId([
        { id: 'from-file', status: 'derived', source: 'file' },
        { id: 'synced', status: 'derived', source: 'garmin' },
        { id: 'recorded', status: 'derived' }
      ])
    ).toBe('synced');
    expect(
      claimableRunId([{ id: 'from-file', status: 'derived', source: 'file' }])
    ).toBeUndefined();
    expect(
      claimableRunId([{ id: 'from-file', status: 'derived', source: 'file' }], 'from-file')
    ).toBeUndefined();
  });

  it('skips a run from a season that has ended (B32)', () => {
    const now = new Date('2026-12-04T06:00:00Z');
    expect(
      claimableRunId(
        [
          // 30 November in Mumbai: last season.
          { id: 'last-season', status: 'derived', createdAt: '2026-11-30T12:00:00Z' },
          { id: 'older', status: 'derived', createdAt: '2026-11-02T12:00:00Z' }
        ],
        undefined,
        now
      )
    ).toBeUndefined();
    expect(
      claimableRunId(
        [
          // 1 December, 00:30 in Mumbai, though still 30 November in UTC.
          { id: 'this-season', status: 'derived', createdAt: '2026-11-30T19:00:00Z' },
          { id: 'last-season', status: 'derived', createdAt: '2026-11-30T12:00:00Z' }
        ],
        undefined,
        now
      )
    ).toBe('this-season');
  });

  it('trusts the server when it says a run’s season has ended', () => {
    expect(
      claimableRunId([
        { id: 'synced-late', status: 'derived', claimSeasonEnded: true },
        { id: 'older', status: 'derived', claimSeasonEnded: true }
      ])
    ).toBeUndefined();
    expect(
      claimableRunId([
        { id: 'today', status: 'derived', claimSeasonEnded: false },
        { id: 'synced-late', status: 'derived', claimSeasonEnded: true }
      ])
    ).toBe('today');
  });

  it('stops offering a run the server says has already claimed', () => {
    const runs = [
      { id: 'refused', status: 'derived' },
      { id: 'next', status: 'derived' }
    ];
    rememberSettledClaim('refused', 'already_claimed');
    expect(claimableRunId(runs)).toBe('next');
    expect(claimableRunId(runs, 'refused')).toBeUndefined();
    forgetSettledClaims();
    expect(claimableRunId(runs)).toBe('refused');
  });

  it('settles a run only on answers that asking again cannot change', () => {
    expect(settledClaimFor({ claimed: true })).toBe('already_claimed');
    expect(settledClaimFor({ claimed: false, refusal: 'already_claimed' })).toBe('already_claimed');
    expect(settledClaimFor({ claimed: false, refusal: 'season_ended' })).toBe('season_ended');
    for (const refusal of [
      'not_closed',
      'too_few_points',
      'too_small',
      'too_large',
      'no_duration',
      'run_integrity'
    ] as const)
      expect(settledClaimFor({ claimed: false, refusal })).toBe('cannot_claim');
    // A faster holder can lose their ground, and a private area can be removed.
    expect(settledClaimFor({ claimed: false, refusal: 'slower_than_holder' })).toBeUndefined();
    expect(settledClaimFor({ claimed: false, refusal: 'privacy_zone' })).toBeUndefined();
    expect(settledClaimFor({ claimed: false })).toBeUndefined();
  });

  it('stops offering a run whose loop can never claim', () => {
    const runs = [
      { id: 'too-small', status: 'derived' },
      { id: 'older', status: 'derived' }
    ];
    rememberSettledClaim('too-small', 'cannot_claim');
    expect(claimableRunId(runs)).toBe('older');
    expect(claimableRunId(runs, 'too-small')).toBeUndefined();
    forgetSettledClaims();
    expect(claimableRunId(runs)).toBe('too-small');
  });

  it('skips open routes and late uploads without hiding a completed loop', () => {
    const runs = [
      { id: 'open', status: 'derived', summary: { loopDetected: false } },
      { id: 'late', status: 'derived', claimSeasonEnded: true },
      { id: 'loop', status: 'derived', summary: { loopDetected: true } }
    ];
    expect(claimableRunId(runs)).toBe('loop');
    expect(claimableRunId(runs, 'open')).toBeUndefined();
    expect(claimableRunId(runs, 'loop')).toBe('loop');
  });

  it('remembers ended seasons per run despite out-of-order syncing', () => {
    const runs = [
      { id: 'newest', status: 'derived' },
      { id: 'ended', status: 'derived' },
      { id: 'older', status: 'derived' }
    ];
    rememberSettledClaim('ended', 'season_ended');
    expect(claimableRunId(runs)).toBe('newest');
    rememberSettledClaim('newest', 'season_ended');
    expect(claimableRunId(runs)).toBe('older');
    forgetSettledClaims();
  });

  it('offers nothing when every derived run has already claimed', () => {
    expect(
      claimableRunId([
        { id: 'a', status: 'derived', territoryClaimed: true },
        { id: 'b', status: 'rejected' }
      ])
    ).toBeUndefined();
  });
});

describe('rival target pace', () => {
  it('formats the confirmed pace per kilometre and omits an invalid target', () => {
    expect(targetPaceLabel(2)).toBe('8:20/km');
    expect(targetPaceLabel(0)).toBeUndefined();
  });
});

describe('map legend (UX.11)', () => {
  it('uses exactly the colours the map paints claims with', () => {
    const colourOf = (overrides: Partial<TerritoryClaim>) =>
      claimFeatures([claim(overrides)]).features[0]!.properties.colour;
    const [yours, rivals, contested] = TURF_LEGEND;

    expect(yours!.colour).toBe(colourOf({ owner: { ...claim().owner, isSelf: true } }));
    expect(rivals!.colour).toBe(colourOf({ owner: { ...claim().owner, isSelf: false } }));
    expect(contested!.colour).toBe(colourOf({ status: 'contested' }));
  });
});

describe('claimFailureNotice (R5)', () => {
  it('asks the runner to wait on the claim rate limit, without saying the claim was refused', () => {
    expect(claimFailureNotice(new ApiFailure(429, 'Too many requests'))).toMatch(/Wait a minute/);
  });

  it('keeps every other failure retryable and says the run is safe', () => {
    expect(claimFailureNotice(new Error('offline'))).toMatch(/run is safe/);
  });

  it('says why a refused claim was refused, in the server’s words', () => {
    const freeRun = 'Free runs don’t claim ground. Start a run from Home to claim a loop.';
    expect(claimFailureNotice(new ApiFailure(403, freeRun))).toBe(freeRun);
    // Technical text never reaches the runner.
    expect(claimFailureNotice(new ApiFailure(403, 'Request to /v1/x failed (403).'))).toMatch(
      /run is safe/
    );
  });
});

describe('boundsAround (Map asks for ground before it has drawn)', () => {
  const mumbai: [number, number] = [72.8777, 19.076];

  it('centres the box on the camera and spans the screen at that zoom', () => {
    const box = boundsAround(mumbai, 14.5, { width: 400, height: 800 });
    // 400 px at zoom 14.5 on 512 px tiles is about 0.012 degrees of longitude.
    expect(box.east - box.west).toBeCloseTo((400 * 360) / (512 * 2 ** 14.5), 6);
    expect((box.east + box.west) / 2).toBeCloseTo(mumbai[0], 6);
    expect(box.south).toBeLessThan(mumbai[1]);
    expect(box.north).toBeGreaterThan(mumbai[1]);
  });

  it('reaches further north for a pitched camera', () => {
    const flat = boundsAround(mumbai, 14.5, { width: 400, height: 800 });
    const pitched = boundsAround(mumbai, 14.5, { width: 400, height: 800 }, 2);
    expect(pitched.north).toBeGreaterThan(flat.north);
    expect(pitched.south).toBeCloseTo(flat.south, 9);
  });

  it('stays on the globe when zoomed right out', () => {
    const box = boundsAround(mumbai, 0, { width: 2000, height: 4000 });
    expect(box.west).toBe(-180);
    expect(box.east).toBe(180);
    expect(box.north).toBeLessThanOrEqual(85);
    expect(box.south).toBeGreaterThanOrEqual(-85);
  });
});

describe('which data a zoom asks for', () => {
  it('distinguishes a filtered view from a capped or complete count', () => {
    expect(turfCount(1, 1, false)).toBe('1 zone');
    expect(turfCount(0, 6, false)).toBe('0 of 6 zones');
    expect(turfCount(400, 400, true)).toBe('400+ zones');
  });

  it('asks for clusters below 11, polygons below 15.5, and the cell grid from 15.5', () => {
    expect(mapDataTier(10.999)).toBe('clusters');
    expect(mapDataTier(11)).toBe('claims');
    expect(mapDataTier(15.4999)).toBe('claims');
    expect(mapDataTier(15.5)).toBe('grid');
    expect(mapDataTier(18)).toBe('grid');
  });
});

describe('the margin loaded around the screen', () => {
  const view: TerritoryClaimBounds = { west: 72.8, south: 19, east: 72.96, north: 19.08 };

  it('adds an eighth of the view on each side', () => {
    const padded = paddedClaimBounds(view);
    expect(padded.west).toBeCloseTo(72.78, 9);
    expect(padded.east).toBeCloseTo(72.98, 9);
    expect(padded.south).toBeCloseTo(18.99, 9);
    expect(padded.north).toBeCloseTo(19.09, 9);
  });

  it('pads from the view alone, so a zoomed-in view asks for little extra', () => {
    const street = { west: 72.88, south: 19.07, east: 72.884, north: 19.078 };
    const padded = paddedClaimBounds(street);
    expect(padded.east - padded.west).toBeCloseTo(0.005, 9);
  });

  it('sends the view as it is when padding would pass the two-degree limit', () => {
    const wide = { west: 72, south: 18, east: 73.7, north: 19 };
    expect(paddedClaimBounds(wide)).toBe(wide);
    const tall = { west: 72, south: 18, east: 73, north: 19.7 };
    expect(paddedClaimBounds(tall)).toBe(tall);
  });

  it('stays inside the coordinate limits', () => {
    const edge = { west: 179.59, south: 89.6, east: 179.99, north: 89.99 };
    const padded = paddedClaimBounds(edge);
    expect(padded.east).toBe(180);
    expect(padded.north).toBe(90);
    expect(padded.west).toBeCloseTo(179.54, 9);
  });

  it('leaves a box it cannot pad safely alone', () => {
    const wrapped = { west: 179.9, south: 19, east: -179.9, north: 19.1 };
    expect(paddedClaimBounds(wrapped)).toBe(wrapped);
    const offWorld = { west: -180.2, south: 19, east: -179.9, north: 19.1 };
    expect(paddedClaimBounds(offWorld)).toBe(offWorld);
  });

  it('counts a view as loaded only when it lies wholly inside, edges included', () => {
    const loaded = paddedClaimBounds(view);
    expect(boundsContain(loaded, view)).toBe(true);
    expect(boundsContain(loaded, loaded)).toBe(true);
    expect(boundsContain(loaded, { ...view, east: loaded.east + 0.001 })).toBe(false);
  });
});

describe('the claims in a view, picked out of a larger answer', () => {
  const box = (west: number, south: number, east: number, north: number) => ({
    west,
    south,
    east,
    north
  });

  it('tests the loop as run, as the server does, not its centroid or held polygons', () => {
    // Centroid and held polygons outside the view, the loop's corner inside it.
    const edge = claim({
      boundary: [
        [72.89, 19.07],
        [72.95, 19.07],
        [72.95, 19.1]
      ],
      centroid: [72.93, 19.08],
      heldPolygons: [
        [
          [
            [72.92, 19.08],
            [72.94, 19.08],
            [72.94, 19.09],
            [72.92, 19.08]
          ]
        ]
      ]
    });
    expect(claimsInBounds([edge], box(72.85, 19.05, 72.9, 19.075))).toEqual([edge]);
    expect(claimsInBounds([edge], box(72.85, 19.05, 72.88, 19.075))).toEqual([]);
  });

  it('counts a loop that only touches the edge, and keeps the server order', () => {
    const first = claim({ id: 'first' });
    const touching = claim({
      id: 'touching',
      boundary: [
        [72.87, 19.07],
        [72.8777, 19.07],
        [72.8777, 19.075]
      ]
    });
    const outside = claim({
      id: 'outside',
      boundary: [
        [73, 19],
        [73.01, 19],
        [73.01, 19.01]
      ]
    });
    expect(
      claimsInBounds([first, outside, touching], box(72.8777, 19.075, 72.89, 19.08)).map(
        ({ id }) => id
      )
    ).toEqual(['first', 'touching']);
  });
});
