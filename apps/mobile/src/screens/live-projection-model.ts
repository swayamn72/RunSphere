import type { GeoJsonProperties, Geometry, FeatureCollection, Position } from 'geojson';
import { DEFAULT_CLAIM_RULE, EARTH_RADIUS_METRES, haversineMetres } from '@runsphere/domain';
import type { LocalGeoJsonLayer } from '../maps/LocalGeoJsonLayers';
import type { RecordedLocationSample, RecordingState } from '../activity-recorder-core';
import { LIVE_SAMPLE_PAGE_SIZE } from '../activity-recorder-core';
import { liveRouteGeometry, type LiveGpsStatus } from './live-activity-model';

/**
 * A page is intentionally small. SQLite owns the complete private route; this
 * model owns renderer-ready pages so an append only replaces the tail page.
 * Fragmented routes can still retain linear native geometry -- there is no
 * honest fixed bound for an arbitrarily fragmented full history.
 */
/** @deprecated Use LIVE_SAMPLE_PAGE_SIZE; retained for projection callers. */
export const LIVE_PROJECTION_PAGE_SIZE = LIVE_SAMPLE_PAGE_SIZE;

export type LiveProjectionPageScheduler = (continueRead: () => void) => void;

/** Lets recovery return to the native/UI event loop between bounded SQLite pages. */
export const yieldLiveProjectionPage = (
  schedule: LiveProjectionPageScheduler = (continueRead) => setTimeout(continueRead, 0)
): Promise<void> => new Promise(schedule);

export interface LiveProjectionIdentity {
  readonly accountId: string;
  readonly activityId: string;
  readonly generation: number;
}

interface ProjectionPage {
  readonly samples: readonly RecordedLocationSample[];
  /** Render-only carry preserves the edge across a page boundary. */
  readonly carry?: RecordedLocationSample | undefined;
  readonly layer?: LocalGeoJsonLayer | undefined;
}

interface LoopPrefix {
  readonly first: RecordedLocationSample;
  readonly last: RecordedLocationSample;
  readonly count: number;
  /** Every adjacent edge, but not the closing last-to-first edge. */
  readonly sphericalSum: number;
}

export interface LiveProjection {
  readonly identity: LiveProjectionIdentity;
  readonly pages: readonly ProjectionPage[];
  /** Stable completed source data plus at most one changed tail source. */
  readonly routeLayers: readonly LocalGeoJsonLayer[];
  readonly cursor?: string | undefined;
  readonly latest?: RecordedLocationSample | undefined;
  readonly latestUsable?: RecordedLocationSample | undefined;
  /** Quest timing uses the first sample accurate to 50m, including a spike. */
  readonly firstQuestEligible?: RecordedLocationSample | undefined;
  readonly loop?: LoopPrefix | undefined;
}

const usable = (sample: RecordedLocationSample): boolean =>
  sample.disposition === 'usable' ||
  sample.disposition === 'gap-anchor' ||
  sample.disposition === 'resume-anchor';

const longitudeLatitude = (sample: RecordedLocationSample): Position => [
  sample.longitude,
  sample.latitude
];

const sphericalEdge = (from: RecordedLocationSample, to: RecordedLocationSample): number => {
  const radians = (degrees: number) => (degrees * Math.PI) / 180;
  return (
    radians(to.longitude - from.longitude) *
    (2 + Math.sin(radians(from.latitude)) + Math.sin(radians(to.latitude)))
  );
};

const routeLayer = (
  samples: readonly RecordedLocationSample[],
  index: number | string,
  carry?: RecordedLocationSample
): LocalGeoJsonLayer | undefined => {
  const geometry = liveRouteGeometry(carry ? [carry, ...samples] : samples);
  if (!geometry) return undefined;
  const data: FeatureCollection<Geometry, GeoJsonProperties> = {
    type: 'FeatureCollection',
    features: [{ type: 'Feature', properties: {}, geometry }]
  };
  return { id: `private-live-route-${index}`, kind: 'line', data };
};

const loopAfter = (
  prior: LoopPrefix | undefined,
  sample: RecordedLocationSample
): LoopPrefix | undefined => {
  if (!usable(sample)) return undefined;
  // Anchors start a new candidate exactly as the legacy backwards scan does.
  if (!prior || sample.segmentBreak || sample.disposition !== 'usable')
    return { first: sample, last: sample, count: 1, sphericalSum: 0 };
  return {
    first: prior.first,
    last: sample,
    count: prior.count + 1,
    sphericalSum: prior.sphericalSum + sphericalEdge(prior.last, sample)
  };
};

const canCarryRouteEdge = (sample: RecordedLocationSample | undefined): boolean =>
  sample?.disposition === 'usable' ||
  sample?.disposition === 'gap-anchor' ||
  sample?.disposition === 'resume-anchor';

/** Only the active tail changes per fix. Consolidate history once per SQLite page,
 * so native sources do not grow with recording duration. The renderer applies its
 * existing per-segment decimation; raw samples stay complete for quests/upload.
 */
const layersOf = (
  pages: readonly ProjectionPage[],
  previous: LiveProjection
): readonly LocalGeoJsonLayer[] => {
  const completed = pages.length - 1;
  const history =
    completed > 0
      ? completed === previous.pages.length - 1
        ? previous.routeLayers.find((layer) => layer.id === 'private-live-route-history')
        : routeLayer(
            pages.slice(0, -1).flatMap((page) => page.samples),
            'history'
          )
      : undefined;
  const tail = pages.at(-1)?.layer;
  return [...(history ? [history] : []), ...(tail ? [tail] : [])];
};

export const createLiveProjection = (identity: LiveProjectionIdentity): LiveProjection => ({
  identity,
  pages: [],
  routeLayers: []
});

/** True only when an async response still belongs to this account/run/rebuild. */
export const ownsLiveProjection = (
  projection: LiveProjection,
  identity: LiveProjectionIdentity
): boolean =>
  projection.identity.accountId === identity.accountId &&
  projection.identity.activityId === identity.activityId &&
  projection.identity.generation === identity.generation;

/**
 * Applies an ordered SQLite page without spreading or projecting the old raw
 * route. Replayed/reordered rows are ignored by the monotonic timestamp cursor:
 * the recorder forbids duplicate/out-of-order saved timestamps for an activity.
 */
export const appendLiveProjection = (
  projection: LiveProjection,
  rows: readonly RecordedLocationSample[]
): LiveProjection => {
  let pages: ProjectionPage[] | undefined;
  let tail: RecordedLocationSample[] | undefined;
  let tailIndex = -1;
  let cursor = projection.cursor;
  let latest = projection.latest;
  let latestUsable = projection.latestUsable;
  let firstQuestEligible = projection.firstQuestEligible;
  let loop = projection.loop;
  for (const sample of rows) {
    if (cursor && sample.recordedAt <= cursor) continue;
    if (!pages) {
      pages = projection.pages.slice();
      const priorTail = pages.at(-1);
      if (priorTail && priorTail.samples.length < LIVE_PROJECTION_PAGE_SIZE) {
        tailIndex = pages.length - 1;
        tail = [...priorTail.samples];
      }
    }
    if (!tail || tail.length === LIVE_PROJECTION_PAGE_SIZE) {
      if (tail)
        pages[tailIndex] = {
          samples: tail,
          carry: pages[tailIndex]?.carry,
          layer: routeLayer(tail, tailIndex, pages[tailIndex]?.carry)
        };
      tailIndex = pages.length;
      tail = [];
      const prior = latest;
      pages.push({ samples: tail, ...(canCarryRouteEdge(prior) ? { carry: prior } : {}) });
    }
    tail.push(sample);
    cursor = sample.recordedAt;
    latest = sample;
    latestUsable = usable(sample) ? sample : latestUsable;
    firstQuestEligible ??= sample.accuracy !== null && sample.accuracy <= 50 ? sample : undefined;
    loop = loopAfter(loop, sample);
  }
  if (!pages || !tail) return projection;
  // Only the active page publishes fresh GeoJSON. All completed data references
  // remain immutable and stable for MapLibre's identity cache.
  pages[tailIndex] = {
    samples: tail,
    carry: pages[tailIndex]?.carry,
    layer: routeLayer(tail, tailIndex, pages[tailIndex]?.carry)
  };
  return {
    ...projection,
    pages,
    routeLayers: layersOf(pages, projection),
    cursor,
    latest,
    latestUsable,
    firstQuestEligible,
    loop
  };
};

export const liveProjectionLoopFeedback = (projection: LiveProjection) => {
  const loop = projection.loop;
  if (!loop || loop.count < 4) return undefined;
  // Keep the domain's exact spherical-excess equation while updating only one
  // new edge on every append. The closing edge is swapped in constant time.
  const area = Math.abs(
    ((loop.sphericalSum + sphericalEdge(loop.last, loop.first)) *
      EARTH_RADIUS_METRES *
      EARTH_RADIUS_METRES) /
      2
  );
  if (area < DEFAULT_CLAIM_RULE.minAreaSqm || area > DEFAULT_CLAIM_RULE.maxAreaSqm)
    return undefined;
  const gap = haversineMetres(loop.first, loop.last);
  const ready =
    gap <= DEFAULT_CLAIM_RULE.closeWithinMetres &&
    Date.parse(loop.last.recordedAt) > Date.parse(loop.first.recordedAt);
  const layer: LocalGeoJsonLayer = {
    id: 'private-loop-return',
    kind: ready ? 'loop-ready' : 'loop-return',
    data: {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          properties: {},
          geometry: {
            type: 'LineString',
            coordinates: [longitudeLatitude(loop.last), longitudeLatitude(loop.first)]
          }
        }
      ]
    }
  };
  return { layer, ready, gap };
};

export const classifyLiveProjectionGps = ({
  state,
  projection,
  now
}: {
  readonly state: RecordingState;
  readonly projection: LiveProjection;
  readonly now: number;
}): LiveGpsStatus => {
  if (state === 'paused')
    return { state: 'paused', message: "Run paused. Resume when you're ready." };
  const lastUsable = projection.latestUsable;
  if (!lastUsable)
    return {
      state: 'acquiring',
      message: 'Finding GPS. Distance starts once the signal is clear.'
    };
  const elapsed = Math.max(0, now - Date.parse(lastUsable.recordedAt));
  if (elapsed > 60_000)
    return {
      state: 'gap',
      lastUsableAt: lastUsable.recordedAt,
      message: 'GPS lost. Keep running; distance resumes when signal is back.'
    };
  if (projection.latest && !usable(projection.latest))
    return {
      state: 'weak',
      lastUsableAt: lastUsable.recordedAt,
      message: "GPS is weak. Keep going; this stretch won't add distance."
    };
  if (projection.latest?.disposition === 'gap-anchor')
    return {
      state: 'recovered',
      lastUsableAt: projection.latest.recordedAt,
      message: 'GPS is back. Your route picks up from here.'
    };
  return { state: 'strong', lastUsableAt: lastUsable.recordedAt, message: 'GPS is clear.' };
};

/** Clock calculations need only the latest saved sample, never the raw history. */
export const liveProjectionSamplesForClock = (
  projection: LiveProjection
): readonly RecordedLocationSample[] => (projection.latest ? [projection.latest] : []);
