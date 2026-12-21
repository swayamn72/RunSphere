import {
  kolkataDate,
  runSourceRules,
  seasonMonthFor,
  turfPointsLabel,
  formatTurfPoints as domainTurfPoints
} from '@runsphere/domain';
import type { FeatureCollection, MultiPolygon, Polygon } from 'geojson';
import type {
  ActivitySource,
  TerritoryClaim,
  TerritoryClaimActivityItem,
  TerritoryClaimBounds,
  TerritoryClaimHistoryEntry,
  TerritoryClaimResult,
  TerritoryClaimSummary,
  TerritoryCluster,
  TerritoryEvent,
  TerritoryLeaderboardEntry,
  TerritoryLeaderboardResponse,
  TerritoryRecommendation
} from '@runsphere/contracts';
import { darkTokens, ownerPalette } from '@runsphere/ui';
import { crewCharacters, type CrewCharacter } from '../crew';
import { ApiFailure } from '../api-client';
import { failureMessage } from '../failure-copy';
import { CLUBS_ENABLED } from '../launch-features';
import { dayLabel } from './run-log-model';

/**
 * The turf map as the app draws it (Phase 5, milestone 5.1; ADR-0011).
 *
 * Everything here is pure so the map itself stays a renderer: which colour a
 * person is, where their avatar sits, when a pan is worth another request, and
 * how a time or an area is worded.
 */

/**
 * Holder colours. Fixed and deterministic so one person is the same colour on
 * everybody's screen — a map where the same rival changes colour between
 * sessions is unreadable, and colour is the only thing distinguishing two
 * adjacent claims at a glance.
 */
export const OWNER_PALETTE = ownerPalette;

/**
 * The reader's own ground, always this colour whatever their id hashes to.
 *
 * Taken from the accent token rather than written out, so held ground and
 * every other "this is yours" marker in the app cannot drift apart — which is
 * exactly what happened when the palette changed and this literal did not.
 */
export const SELF_COLOUR = darkTokens.zone.owned;
export const CONTESTED_COLOUR = darkTokens.zone.neutral;

/**
 * Ground that has changed hands more than once. The server reports club ground
 * as `club_controlled` instead, so with clubs held back for v1 its capture
 * count decides, the same as anybody else's.
 */
export const isContested = (claim: Pick<TerritoryClaim, 'status' | 'captureCount'>): boolean =>
  claim.status === 'contested' ||
  (!CLUBS_ENABLED && claim.status === 'club_controlled' && claim.captureCount > 1);

const turfColour = (claim: TerritoryClaim): string => {
  if (isContested(claim)) return CONTESTED_COLOUR;
  return claim.owner.isSelf ? SELF_COLOUR : darkTokens.zone.rival;
};

/** FNV-1a, so the same account always lands on the same colour. */
export const ownerColour = (accountId: string, isSelf = false): string => {
  if (isSelf) return SELF_COLOUR;
  let hash = 0x811c9dc5;
  for (let index = 0; index < accountId.length; index += 1) {
    hash ^= accountId.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return OWNER_PALETTE[hash % OWNER_PALETTE.length]!;
};

export interface ClaimFeatureProperties {
  claimId: string;
  colour: string;
  isSelf: boolean;
}

/**
 * The claims as one source the renderer can paint in a single pass.
 *
 * The ring arrives open from the server and is closed here, because GeoJSON
 * requires it and the wire does not.
 */
export const claimFeatures = (
  claims: readonly TerritoryClaim[]
): FeatureCollection<Polygon | MultiPolygon, ClaimFeatureProperties> => ({
  type: 'FeatureCollection',
  features: claims
    .filter((claim) => claim.boundary.length >= 3)
    .map((claim) => ({
      type: 'Feature' as const,
      properties: {
        claimId: claim.id,
        colour: turfColour(claim),
        isSelf: claim.owner.isSelf
      },
      geometry: claim.heldPolygons?.length
        ? {
            type: 'MultiPolygon' as const,
            coordinates: claim.heldPolygons
          }
        : {
            type: 'Polygon' as const,
            coordinates: [
              [...claim.boundary.map(([lng, lat]) => [lng, lat]), [...claim.boundary[0]!]]
            ]
          }
    }))
});

export const claimGridFeatures = (
  claims: readonly TerritoryClaim[]
): FeatureCollection<Polygon> => ({
  type: 'FeatureCollection',
  features: claims.flatMap((claim) =>
    (claim.heldCellRings ?? []).map((ring) => ({
      type: 'Feature' as const,
      properties: { colour: turfColour(claim) },
      geometry: { type: 'Polygon' as const, coordinates: [ring] }
    }))
  )
});

export interface ClaimMarker {
  claimId: string;
  lngLat: [number, number];
  displayName: string;
  avatarKey: string;
  colour: string;
  isSelf: boolean;
  accessibilityLabel: string;
  crowned: boolean;
  defendedCount: number;
  revenge: boolean;
  revengeLocation?: [number, number];
}

/** Seconds as `m:ss`, the way a lap time is read. */
export const formatLoopTime = (seconds: number): string => {
  const safe = Math.max(0, Math.round(seconds));
  const minutes = Math.floor(safe / 60);
  return `${minutes}:${String(safe % 60).padStart(2, '0')}`;
};

/** Ground as a runner reads it, in Turf points (`@runsphere/domain` turf-points). */
export const formatArea = (areaSqm: number): string => turfPointsLabel(areaSqm);

/**
 * One avatar per claim, at its centroid.
 *
 * The accessible label carries what the picture conveys — whose ground it is
 * and the time to beat — because the map is the one surface where a sighted
 * reader gets information purely from position and colour.
 */
export const claimMarkers = (claims: readonly TerritoryClaim[], now = Date.now()): ClaimMarker[] =>
  claims.map((claim) => {
    const colour = turfColour(claim);
    const time = formatLoopTime(claim.durationSeconds);
    const area = formatArea(claim.areaSqm);
    return {
      claimId: claim.id,
      lngLat: claim.centroid,
      displayName: claim.owner.displayName,
      avatarKey: claim.owner.avatarKey,
      colour,
      isSelf: claim.owner.isSelf,
      crowned: now - Date.parse(claim.claimedAt) >= 7 * 86_400_000,
      defendedCount: claim.defendedCount ?? 0,
      revenge: !claim.owner.isSelf && claim.revengeAvailable === true,
      ...(!claim.owner.isSelf && claim.revengeLocation
        ? { revengeLocation: claim.revengeLocation }
        : {}),
      accessibilityLabel: claim.owner.isSelf
        ? `Your ground, ${area}, held in ${time}.`
        : `${claim.owner.displayName} holds ${area} in ${time}. Beat that time to take it.`
    };
  });

/**
 * Whether a viewport has moved enough to be worth asking the server again.
 *
 * A map fires a change event for every frame of a pan; refetching on each one
 * would put the network in the middle of a gesture. The threshold is a fraction
 * of the span rather than a fixed distance, so it behaves the same zoomed into a
 * street and out over a city.
 */
export const worthRefetching = (
  previous: TerritoryClaimBounds | undefined,
  next: TerritoryClaimBounds,
  movedFraction = 0.25
): boolean => {
  if (!previous) return true;
  const width = Math.abs(previous.east - previous.west);
  const height = Math.abs(previous.north - previous.south);
  if (width === 0 || height === 0) return true;
  // A zoom changes the span; a pan changes the corners. Either counts.
  const zoomed =
    Math.abs(Math.abs(next.east - next.west) - width) / width > movedFraction ||
    Math.abs(Math.abs(next.north - next.south) - height) / height > movedFraction;
  const panned =
    Math.abs(next.west - previous.west) / width > movedFraction ||
    Math.abs(next.south - previous.south) / height > movedFraction;
  return zoomed || panned;
};

/** `[west, south, east, north]` as the map reports it, as the API wants it. */
export const boundsFrom = (
  bounds: readonly [number, number, number, number]
): TerritoryClaimBounds => ({
  west: bounds[0],
  south: bounds[1],
  east: bounds[2],
  north: bounds[3]
});

/** Display units for held ground. Ranking uses the exact area from the API. */
export const formatTurfPoints = domainTurfPoints;

/** The reader's standing, in a line. Ground held, never a rank. */
export const summaryLine = (summary: TerritoryClaimSummary | undefined): string => {
  if (!summary || summary.claimCount === 0)
    return 'You hold no ground yet. Run a closed loop to claim some.';
  const held = `${summary.claimCount === 1 ? '1 claim' : `${summary.claimCount} claims`}, ${formatTurfPoints(summary.totalAreaSqm)} Turf points`;
  return summary.lostCount === 0
    ? held
    : `${held} · ${summary.lostCount === 1 ? '1 taken from you' : `${summary.lostCount} taken from you`}`;
};

/**
 * One line of the takeover feed.
 *
 * Losing ground is the event that makes or breaks this game, so it is worded as
 * something that happened to a person, with both times, rather than as a status
 * change.
 */
export const takeoverLine = (item: TerritoryClaimActivityItem): string => {
  const rival = item.rival?.displayName ?? 'Someone';
  const from = formatLoopTime(item.previousDurationSeconds);
  const to = formatLoopTime(item.newDurationSeconds);
  return item.takenFromSelf
    ? `${rival} took your ground — ${to} against your ${from}.`
    : `You took ground from ${rival} — ${to} against their ${from}.`;
};

/**
 * Said under the map when a viewport held more claims than the server returns.
 * Silence here would read as "this is all the ground there is".
 */
export const TRUNCATED_NOTE = 'Too much ground to draw at this zoom. Zoom in to see it all.';

/**
 * How much detail the map shows, by zoom (the spec's four levels).
 *
 * Individual territories are not drawn at world or region zoom: thousands of
 * small polygons is a slow response and an unreadable picture, so those zooms
 * ask for clusters instead. Street zoom draws the same territories as city
 * zoom, and the surrounding UI reveals more about the one being looked at.
 */
export type MapDetailTier = 'world' | 'region' | 'city' | 'street';

export const detailTierFor = (zoom: number): MapDetailTier => {
  if (zoom < 5) return 'world';
  if (zoom < 11) return 'region';
  return zoom < 15 ? 'city' : 'street';
};

/** Clusters at world and region zoom, individual claims from city zoom in. */
export const showsClusters = (tier: MapDetailTier): boolean =>
  tier === 'world' || tier === 'region';

/** From here in the map draws each held cell, so it asks for the cell rings. */
export const CLAIM_GRID_ZOOM = 15.5;

/** Keep the opening camera just inside the polygon tier with room to see nearby loops. */
export const TURF_OVERVIEW_ZOOM = 11.6;

/**
 * Which data the map asks for: cluster blobs, claim polygons, or polygons
 * with their cell rings. Crossing any of these lines, by however little, has
 * to fetch again: the rings are only worth their weight where they are drawn.
 */
export type MapDataTier = 'clusters' | 'claims' | 'grid';

export const mapDataTier = (zoom: number): MapDataTier => {
  if (showsClusters(detailTierFor(zoom))) return 'clusters';
  return zoom >= CLAIM_GRID_ZOOM ? 'grid' : 'claims';
};

/**
 * The server answers a viewport wider than this with nothing (`MAP_MAX_SPAN_DEGREES`
 * in territory-claim-routes.ts, a strict `>`). A padded request stays a little
 * under it so rounding can't tip it over.
 */
const MAX_PADDED_SPAN_DEGREES = 1.99;
const CLAIM_PREFETCH_FRACTION = 0.125;

/**
 * The visible bounds plus 12.5% on each side, so a short pan is already
 * loaded. Padding comes from the view's own span, so a zoomed-in view asks
 * for a little extra rather than for the last, wider coverage. When the
 * padding would break the server's span limit, or the bounds are not a plain
 * west-to-east box, the visible bounds go as they are.
 */
export const paddedClaimBounds = (bounds: TerritoryClaimBounds): TerritoryClaimBounds => {
  const width = bounds.east - bounds.west;
  const height = bounds.north - bounds.south;
  if (!(width > 0) || !(height > 0)) return bounds;
  if (bounds.west < -180 || bounds.east > 180 || bounds.south < -90 || bounds.north > 90)
    return bounds;
  if (
    width * (1 + 2 * CLAIM_PREFETCH_FRACTION) > MAX_PADDED_SPAN_DEGREES ||
    height * (1 + 2 * CLAIM_PREFETCH_FRACTION) > MAX_PADDED_SPAN_DEGREES
  )
    return bounds;
  const padX = width * CLAIM_PREFETCH_FRACTION;
  const padY = height * CLAIM_PREFETCH_FRACTION;
  return {
    west: Math.max(-180, bounds.west - padX),
    south: Math.max(-90, bounds.south - padY),
    east: Math.min(180, bounds.east + padX),
    north: Math.min(90, bounds.north + padY)
  };
};

/** Whether `inner` lies wholly inside `outer`, edges included. */
export const boundsContain = (outer: TerritoryClaimBounds, inner: TerritoryClaimBounds): boolean =>
  inner.west >= outer.west &&
  inner.east <= outer.east &&
  inner.south >= outer.south &&
  inner.north <= outer.north;

/**
 * The claims the server would send for `bounds`, picked out of a complete
 * answer for a larger box. Matches the server's test (`claim.boundary &&
 * envelope`): the bounding box of the loop as run, not the held polygons or
 * the centroid, and touching counts. Order is kept, because the server sorts
 * by area and the avatar spacing depends on it.
 */
export const claimsInBounds = (
  claims: readonly TerritoryClaim[],
  bounds: TerritoryClaimBounds
): TerritoryClaim[] =>
  claims.filter(({ boundary }) => {
    if (boundary.length === 0) return false;
    let west = Infinity;
    let east = -Infinity;
    let south = Infinity;
    let north = -Infinity;
    for (const [lng, lat] of boundary) {
      west = Math.min(west, lng);
      east = Math.max(east, lng);
      south = Math.min(south, lat);
      north = Math.max(north, lat);
    }
    return (
      west <= bounds.east && east >= bounds.west && south <= bounds.north && north >= bounds.south
    );
  });

/** Reserve room around each street-level avatar in map pixels. */
export function spacedClaimAvatars(markers: readonly ClaimMarker[], zoom: number): Set<string> {
  const accepted: ClaimMarker[] = [];
  for (const marker of markers) {
    const overlaps = accepted.some(
      (other) => mapPixelDistance(marker.lngLat, other.lngLat, zoom) < 52
    );
    if (!overlaps) accepted.push(marker);
  }
  return new Set(accepted.map(({ claimId }) => claimId));
}

/** Approximate distance in unpitched Web Mercator map pixels. */
export function mapPixelDistance(
  [longitude, latitude]: readonly [number, number],
  [otherLongitude, otherLatitude]: readonly [number, number],
  zoom: number
): number {
  const dx = Math.abs(longitude - otherLongitude);
  const dy = (latitude - otherLatitude) / Math.cos((latitude * Math.PI) / 180);
  return (Math.hypot(Math.min(dx, 360 - dx), dy) * 512 * 2 ** zoom) / 360;
}

export interface ClusterMarker {
  key: string;
  lngLat: [number, number];
  label: string;
  claimCount: number;
  includesSelf: boolean;
  accessibilityLabel: string;
  /** Grows with how much is held here, bounded so a hotspot cannot fill the map. */
  size: number;
}

/**
 * A cluster as a bubble. The number shown is people, not polygons: "42 runners
 * hold ground here" is a thing somebody can picture, and a claim count is not.
 */
export const clusterMarkers = (clusters: readonly TerritoryCluster[]): ClusterMarker[] =>
  clusters.map((cluster, index) => ({
    key: `${cluster.centroid[0].toFixed(3)}:${cluster.centroid[1].toFixed(3)}:${index}`,
    lngLat: [cluster.centroid[0], cluster.centroid[1]],
    label: String(cluster.holderCount),
    claimCount: cluster.claimCount,
    includesSelf: cluster.includesSelf,
    size: Math.min(64, 34 + Math.round(Math.log10(cluster.claimCount + 1) * 18)),
    accessibilityLabel: cluster.includesSelf
      ? `${cluster.holderCount} runners hold ground here, including you. ${formatArea(cluster.totalAreaSqm)} in total.`
      : `${cluster.holderCount} runners hold ground here. ${formatArea(cluster.totalAreaSqm)} in total.`
  }));

/** What a reader is told at world and region zoom, instead of empty ground. */
export const TIER_HINT: Readonly<Record<MapDetailTier, string>> = {
  world: 'Zoom in to a city to see who holds what.',
  region: 'Zoom in further to see individual territories.',
  city: '',
  street: ''
};

/**
 * Which crew mascot stands in for an avatar.
 *
 * RunSphere has no uploaded profile photos — identity is a cosmetic key — so a
 * pin shows the crew character that key maps to. Deterministic, so a person
 * looks the same on the map every time.
 */
export const crewForAvatar = (avatarKey: string): CrewCharacter => {
  let hash = 0x811c9dc5;
  for (let index = 0; index < avatarKey.length; index += 1) {
    hash ^= avatarKey.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return crewCharacters[hash % crewCharacters.length]!;
};

/** How a territory's state is worded on the card. */
export const statusLabel = (claim: TerritoryClaim): string => {
  if (claim.status === 'club_controlled' && CLUBS_ENABLED)
    return claim.club ? `Held for ${claim.club.name}` : 'Club ground';
  return isContested(claim) ? 'Contested ground' : 'Held';
};

/**
 * The line under a territory's name: what it takes to run it, and how hard it
 * has been fought over.
 */
export const targetPaceLabel = (speedMps: number): string | undefined =>
  speedMps > 0 ? `${formatLoopTime(Math.round(1_000 / speedMps))}/km` : undefined;

export const territoryFacts = (claim: TerritoryClaim): string => {
  const parts = [formatArea(claim.areaSqm), `record ${formatLoopTime(claim.durationSeconds)}`];
  if (claim.distanceMetres && claim.distanceMetres > 0)
    parts.splice(1, 0, `${(claim.distanceMetres / 1000).toFixed(1)} km loop`);
  parts.push(
    claim.captureCount === 1 ? 'never taken' : `changed hands ${claim.captureCount} times`
  );
  return parts.join(' · ');
};

const historyDate = (instant: string) => {
  const date = kolkataDate(new Date(instant));
  return `${dayLabel(date).slice(4)} ${date.slice(0, 4)}`;
};

export const historyRow = (entry: TerritoryClaimHistoryEntry) => ({
  who: entry.owner?.isSelf ? 'You' : (entry.owner?.displayName ?? 'A runner'),
  time: formatLoopTime(entry.durationSeconds),
  when: entry.releasedAt
    ? `${historyDate(entry.claimedAt)} – ${historyDate(entry.releasedAt)}`
    : `Since ${historyDate(entry.claimedAt)}`
});

/**
 * A recommendation, worded as an estimate somebody can disagree with.
 *
 * The percentage is never presented alone: it always arrives next to the two
 * times it came from, so a reader can see the reasoning rather than trusting
 * the number.
 */
export const recommendationLine = (recommendation: TerritoryRecommendation): string => {
  const percent = Math.round(recommendation.successProbability * 100);
  const target = formatLoopTime(recommendation.targetSeconds);
  const estimate = formatLoopTime(recommendation.estimatedSeconds);
  return `${(recommendation.distanceMetres / 1000).toFixed(1)} km · beat ${target} · you usually run this in about ${estimate} · roughly ${percent}%`;
};

/** The banner shown when a run takes ground. */
export interface CaptureCelebration {
  headline: string;
  detail: string;
  /** What the run holds now, shown counting up. Absent if the claim didn't come back. */
  areaSqm?: number;
  accessibilityLabel: string;
}

export const captureCelebration = (
  claim: TerritoryClaim | undefined,
  takenOverCount: number
): CaptureCelebration => {
  const headline = takenOverCount > 0 ? 'Territory taken' : 'Territory claimed';
  const area = claim ? formatArea(claim.areaSqm) : '';
  const time = claim ? formatLoopTime(claim.durationSeconds) : '';
  const detail = claim
    ? takenOverCount > 0
      ? `${time} · beat ${takenOverCount === 1 ? 'the holder' : `${takenOverCount} holders`}`
      : `${time} · nobody held it before you`
    : '';
  return {
    headline,
    detail,
    ...(claim ? { areaSqm: claim.areaSqm } : {}),
    accessibilityLabel: claim ? `${headline}. ${area}. ${detail}` : headline
  };
};

/** One leaderboard row, worded for a person rather than for a schema. */
export interface LeaderboardRow {
  key: string;
  rankLabel: string;
  name: string;
  detail: string;
  isSelf: boolean;
  accessibilityLabel: string;
}

export const leaderboardRows = (board: TerritoryLeaderboardResponse): LeaderboardRow[] => {
  const render = (entry: TerritoryLeaderboardEntry, beyondPage = false): LeaderboardRow => {
    const name = entry.club?.name ?? entry.owner?.displayName ?? 'TURFR member';
    const detail =
      board.metric === 'fastest' && entry.fastestSeconds
        ? `${formatLoopTime(entry.fastestSeconds)} · ${formatArea(entry.totalAreaSqm)}`
        : board.metric === 'defended'
          ? `${entry.defendedCount} defended · ${formatArea(entry.totalAreaSqm)}`
          : board.metric === 'claims'
            ? `${entry.claimCount === 1 ? '1 territory' : `${entry.claimCount} territories`}`
            : `${formatTurfPoints(entry.totalAreaSqm)} Turf points`;
    // Beyond the page the exact position is unknown, so it is not invented.
    const rankLabel = beyondPage ? '—' : `#${entry.rank}`;
    return {
      key: `${entry.club?.id ?? entry.owner?.id ?? 'row'}-${entry.rank}`,
      rankLabel,
      name: entry.isSelf ? `${name} (you)` : name,
      detail,
      isSelf: entry.isSelf,
      accessibilityLabel: beyondPage
        ? `You, outside the top ${board.entries.length}. ${detail}.`
        : `${rankLabel}. ${entry.isSelf ? 'You' : name}. ${detail}.`
    };
  };
  const rows = board.entries.map((entry) => render(entry));
  return board.self ? [...rows, render(board.self, true)] : rows;
};

/** How an event reads on the map: what it is, and whether it is running. */
export const eventLine = (event: TerritoryEvent, now: Date): string => {
  const starts = Date.parse(event.startsAt);
  const ends = Date.parse(event.endsAt);
  const when =
    now.getTime() < starts
      ? `starts ${event.startsAt.slice(0, 10)}`
      : now.getTime() > ends
        ? 'ended'
        : `ends ${event.endsAt.slice(0, 10)}`;
  const mine =
    event.selfClaimCount > 0
      ? `${event.selfClaimCount} of ${event.heldClaimCount} yours`
      : `${event.heldClaimCount} held`;
  return `${event.title} · ${when} · ${mine}`;
};

/** Events currently worth drawing: announced or running, never ended. */
export const activeEvents = (events: readonly TerritoryEvent[], now: Date): TerritoryEvent[] =>
  events.filter(
    (event) => Date.parse(event.endsAt) >= now.getTime() && event.status !== 'cancelled'
  );

/**
 * Event areas as a map layer, drawn under the territories so an event frames
 * the ground rather than hiding who holds it.
 */
export const eventFeatures = (
  events: readonly TerritoryEvent[]
): FeatureCollection<Polygon, { eventId: string }> => ({
  type: 'FeatureCollection',
  features: events
    .filter((event) => event.boundary.length >= 3)
    .map((event) => ({
      type: 'Feature' as const,
      properties: { eventId: event.id },
      geometry: {
        type: 'Polygon' as const,
        coordinates: [[...event.boundary.map(([lng, lat]) => [lng, lat]), [...event.boundary[0]!]]]
      }
    }))
});

/** How much ground a loop returns for the running it costs, in words. */
export const efficiencyLabel = (efficiency: number): string =>
  efficiency >= 0.7
    ? 'a tight loop — a lot of ground for the distance'
    : efficiency >= 0.4
      ? 'a reasonable shape'
      : 'a long way round for the ground it holds';

/**
 * The map's zone filters.
 *
 * Each one is a property the served claim already carries, which is what
 * keeps the bar honest: `mine` and `rivals` read `owner.isSelf`, and
 * `contested` reads the server's own `status` — ground that has recently
 * changed hands more than once. There is no popularity or view-count anywhere
 * in the API, so the design's "Popular" is named for what the data means.
 */
export type ZoneFilter = 'all' | 'mine' | 'rivals' | 'contested';

export const ZONE_FILTERS: readonly {
  readonly key: ZoneFilter;
  readonly label: string;
  readonly shortLabel: string;
  readonly colour?: string;
}[] = [
  { key: 'all', label: 'All Turf', shortLabel: 'All' },
  { key: 'mine', label: 'My Turf', shortLabel: 'Mine', colour: SELF_COLOUR },
  { key: 'rivals', label: 'Rivals', shortLabel: 'Rivals', colour: darkTokens.zone.rival },
  { key: 'contested', label: 'Contested', shortLabel: 'Contested', colour: CONTESTED_COLOUR }
];

/** Cluster bubbles count runners. The heading always counts areas, even when zoomed out. */
export function turfCount(shown: number, total: number, truncated: boolean): string {
  const count = shown === total ? String(total) : `${shown} of ${total}`;
  return `${count}${truncated ? '+' : ''} ${total === 1 && !truncated ? 'zone' : 'zones'}`;
}

/** Case- and accent-insensitive enough for a name typed in a hurry. */
const normalize = (value: string): string => value.trim().toLowerCase();

/**
 * Claims matching the chosen filter and search text.
 *
 * Search covers the holder's display name and the coarse city tag — the only
 * two names a claim carries. An untagged claim is still searchable by holder,
 * because it is real held ground that simply has no geocode.
 */
export const filterClaims = (
  claims: readonly TerritoryClaim[],
  filter: ZoneFilter,
  query = ''
): readonly TerritoryClaim[] => {
  const needle = normalize(query);
  return claims.filter((claim) => {
    if (filter === 'mine' && !claim.owner.isSelf) return false;
    if (filter === 'rivals' && claim.owner.isSelf) return false;
    if (filter === 'contested' && !isContested(claim)) return false;
    if (!needle) return true;
    return (
      normalize(claim.owner.displayName).includes(needle) ||
      normalize(claim.cityTag ?? '').includes(needle)
    );
  });
};

/** What the bar says it is showing, so a filtered-out map is never a blank one. */
export const zoneFilterSummary = (
  filter: ZoneFilter,
  shown: number,
  total: number,
  query = ''
): string => {
  if (!total) return 'No ground is held in this view yet.';
  if (!shown)
    return query.trim()
      ? `No zone here matches “${query.trim()}”. ${total} held in this view.`
      : `No zone here is ${filter === 'mine' ? 'yours' : filter === 'rivals' ? 'a rival’s' : 'contested'}. ${total} held in this view.`;
  return shown === total
    ? `${total} ${total === 1 ? 'zone' : 'zones'} in this view.`
    : `${shown} of ${total} zones in this view.`;
};

/**
 * What the server has said about claims in this app session. The runs list
 * doesn't say when a run started, only when it was uploaded, so a run that
 * started last season and was uploaded this one looked claimable. Without
 * remembering the answer, the button came back on every visit.
 */
const alreadyClaimed = new Set<string>();
const seasonEnded = new Set<string>();
const cannotClaim = new Set<string>();
export type SettledClaim = 'already_claimed' | 'season_ended' | 'cannot_claim';
export const rememberSettledClaim = (runId: string, settled: SettledClaim): void => {
  (settled === 'season_ended'
    ? seasonEnded
    : settled === 'cannot_claim'
      ? cannotClaim
      : alreadyClaimed
  ).add(runId);
};
/** Tests only: a fresh session. */
export const forgetSettledClaims = (): void => {
  alreadyClaimed.clear();
  seasonEnded.clear();
  cannotClaim.clear();
};

/**
 * Refusals decided by the run's own loop alone. Only a derived run is offered,
 * so its trace is final and asking again can only get the same answer: the
 * button stayed up after "too little ground" and every tap repeated it.
 * Being out-run by a holder or crossing a private area can change, so those
 * (and any code this list doesn't know) keep the button.
 */
const SHAPE_REFUSALS: ReadonlySet<string> = new Set([
  'not_closed',
  'too_few_points',
  'too_small',
  'too_large',
  'no_duration',
  'run_integrity'
]);

/** Whether a claim answer settles the run for good, and how. */
export const settledClaimFor = (
  result: Pick<TerritoryClaimResult, 'claimed' | 'refusal'>
): SettledClaim | undefined => {
  if (result.refusal === 'season_ended') return 'season_ended';
  if (result.claimed || result.refusal === 'already_claimed') return 'already_claimed';
  if (result.refusal && SHAPE_REFUSALS.has(result.refusal)) return 'cannot_claim';
  return undefined;
};

/**
 * Whether a run was uploaded in an earlier season than now. A run starts
 * before it is uploaded, so its own season (B32, the month it started, Asia/
 * Kolkata) is that one or earlier: either way it has ended and the server
 * refuses the claim.
 */
const fromEndedSeason = (createdAt: string | undefined, now: Date): boolean => {
  if (!createdAt) return false;
  const uploaded = new Date(createdAt);
  return !Number.isNaN(uploaded.getTime()) && seasonMonthFor(uploaded) < seasonMonthFor(now);
};

/**
 * The run the Claim button should offer: the most recent derived run that has
 * not already claimed and whose season is still on. A run claims at most once
 * (B4); offering a claimed run again only ever produced a refusal, and before
 * migration 048 it produced a duplicate claim. A run from last month's season
 * was offered too, and the server could only say no (B32).
 *
 * An offline run can arrive later than a newer run. Skip it without hiding
 * other valid loops uploaded earlier in the same season.
 */
export const claimableRunId = (
  runs: ReadonlyArray<{
    readonly id: string;
    readonly status: string;
    readonly territoryClaimed?: boolean;
    readonly summary?: { readonly loopDetected?: boolean };
    readonly runMode?: 'free' | 'turf' | 'quest' | 'ghost';
    readonly createdAt?: string;
    /** The server's word on it (B32); the upload date is only a fallback. */
    readonly claimSeasonEnded?: boolean;
    /** Absent for runs recorded by the app. */
    readonly source?: ActivitySource;
  }>,
  requestedRunId?: string,
  now: Date = new Date()
): string | undefined => {
  for (const run of runs) {
    if (
      run.claimSeasonEnded === true ||
      seasonEnded.has(run.id) ||
      fromEndedSeason(run.createdAt, now)
    )
      continue;
    if (
      (requestedRunId === undefined || run.id === requestedRunId) &&
      run.status === 'derived' &&
      run.territoryClaimed !== true &&
      run.summary?.loopDetected !== false &&
      !alreadyClaimed.has(run.id) &&
      !cannotClaim.has(run.id) &&
      // M9 9.4: the server refuses claims from Free and Quest runs.
      run.runMode !== 'free' &&
      run.runMode !== 'quest' &&
      // ADR-0020: a run from a file can't claim, but an older recorded run
      // behind it still can, so step past it rather than stop.
      (run.source === undefined || runSourceRules(run.source).canClaim)
    )
      return run.id;
  }
  return undefined;
};

/**
 * What the map's colours mean (UX.11), built from the same tokens the map
 * paints with (`turfColour`), so the legend can't drift from the map.
 */
export const TURF_LEGEND: readonly { readonly label: string; readonly colour: string }[] = [
  { label: 'Your ground', colour: SELF_COLOUR },
  { label: 'Rival ground', colour: darkTokens.zone.rival },
  { label: 'Contested', colour: darkTokens.zone.neutral }
];

/**
 * What the claim button says when the request itself fails. A 429 is the claim
 * rate limit (R5): nothing is wrong with the run, so say to wait rather than
 * imply the claim was refused. A 403 is a refusal that trying again won't
 * change (a Free or Quest run, a sharing pause), so the server's own words
 * say why. Every other failure keeps the run claimable.
 */
export const claimFailureNotice = (error: unknown): string => {
  if (error instanceof ApiFailure && error.status === 429)
    return 'Lots of claims just now. Wait a minute, then try again.';
  const fallback = "Couldn't claim right now. Your run is safe; try again.";
  return error instanceof ApiFailure && error.status === 403
    ? failureMessage(error, fallback)
    : fallback;
};

/**
 * The ground a camera will show, worked out before the map has drawn.
 *
 * Lets the Map tab ask for territory while the style and tiles are still
 * loading, instead of waiting for the map's first region event. Web Mercator
 * at MapLibre's 512 px tiles. A pitched camera sees further towards the
 * horizon, so `northReach` stretches the top edge; the real viewport replaces
 * this as soon as the map reports it.
 */
export const boundsAround = (
  center: readonly [number, number],
  zoom: number,
  size: { width: number; height: number },
  northReach = 1
): TerritoryClaimBounds => {
  const worldPx = 512 * 2 ** zoom;
  const halfLng = ((size.width / 2) * 360) / worldPx;
  const toY = (lat: number) =>
    (0.5 - Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) / (2 * Math.PI)) * worldPx;
  const toLat = (y: number) =>
    (Math.atan(Math.exp((0.5 - y / worldPx) * 2 * Math.PI)) * 360) / Math.PI - 90;
  const centreY = toY(center[1]);
  const clampLat = (lat: number) => Math.max(-85, Math.min(85, lat));
  return {
    west: Math.max(-180, center[0] - halfLng),
    east: Math.min(180, center[0] + halfLng),
    south: clampLat(toLat(centreY + size.height / 2)),
    north: clampLat(toLat(centreY - (size.height / 2) * northReach))
  };
};
