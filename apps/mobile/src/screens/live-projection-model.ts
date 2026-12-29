import type { Geometry, Position } from 'geojson';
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

const layerForGeometry = (geometry: Geometry, index: number | string): LocalGeoJsonLayer => ({
  id: `private-live-route-${index}`,
  kind: 'line',
  data: {
    type: 'FeatureCollection',
    features: [{ type: 'Feature', properties: {}, geometry }]
  }
});

const routeLayer = (
  samples: readonly RecordedLocationSample[],
  index: number | string,
  carry?: RecordedLocationSample
): LocalGeoJsonLayer | undefined => {
  const geometry = liveRouteGeometry(carry ? [carry, ...samples] : samples);
  return geometry && layerForGeometry(geometry, index);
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

const linesOf = (layer?: LocalGeoJsonLayer): Position[][] => {
  const geometry = layer?.data.features[0]?.geometry;
  if (geometry?.type === 'LineString') return [geometry.coordinates];
  return geometry?.type === 'MultiLineString' ? geometry.coordinates : [];
};

const continuesLine = (sample: RecordedLocationSample): boolean =>
  sample.disposition === 'usable' && !sample.segmentBreak;

/**
 * Reuse already projected positions when a page becomes history. Rebuilding
 * every prior sample on each page made recovery spend most of its time on old
 * fixes. Keep complete paths together for the renderer's per-line decimation.
 */
const historyOf = (
  pages: readonly ProjectionPage[],
  previous: LiveProjection
): LocalGeoJsonLayer | undefined => {
  const history = previous.routeLayers.find((layer) => layer.id === 'private-live-route-history');
  const completed = pages.length - 1;
  const firstNew = Math.max(0, previous.pages.length - 1);
  if (completed === firstNew) return history;
  const lines = linesOf(history).slice();
  for (let index = firstNew; index < completed; index++) {
    const page = pages[index]!;
    const paths = linesOf(page.layer);
    if (!paths.length) continue;
    // A carry may have been a lone anchor. In that case its edge starts a
    // new path and must never connect to the last visible pre-break line.
    const joins =
      page.carry &&
      continuesLine(page.samples[0]!) &&
      continuesLine(page.carry) &&
      usable(pages[index - 1]!.samples.at(-2)!);
    if (joins) lines[lines.length - 1] = lines.at(-1)!.concat(paths[0]!.slice(1));
    for (let i = joins ? 1 : 0; i < paths.length; i++) lines.push(paths[i]!);
  }
  if (!lines.length) return undefined;
  return layerForGeometry(
    lines.length === 1
      ? { type: 'LineString', coordinates: lines[0]! }
      : { type: 'MultiLineString', coordinates: lines },
    'history'
  );
};

const layersOf = (
  pages: readonly ProjectionPage[],
  previous: LiveProjection
): readonly LocalGeoJsonLayer[] => {
  const history = historyOf(pages, previous);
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
