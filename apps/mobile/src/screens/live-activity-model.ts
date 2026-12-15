import type { FeatureCollection, GeoJsonProperties, Geometry, Position } from 'geojson';
import type { LocalGeoJsonLayer } from '../maps/LocalGeoJsonLayers';
import { DEFAULT_CLAIM_RULE, haversineMetres, ringAreaSqm } from '@runsphere/domain';
import {
  EXCLUDED_GAP_SECONDS,
  type ActivitySession,
  type RecordedLocationSample,
  type RecordingState
} from '../activity-recorder-core';

export type LiveGpsState = 'acquiring' | 'strong' | 'weak' | 'gap' | 'recovered' | 'paused';

export interface LiveGpsStatus {
  readonly state: LiveGpsState;
  readonly lastUsableAt?: string;
  readonly message: string;
}

const usable = (sample: RecordedLocationSample): boolean =>
  sample.disposition === 'usable' ||
  sample.disposition === 'gap-anchor' ||
  sample.disposition === 'resume-anchor';

const coordinate = (sample: RecordedLocationSample): Position => [
  sample.longitude,
  sample.latitude
];

/**
 * Builds renderer-local geometry only. A fresh anchor starts a new path, so private
 * observations that are weak, impossible, paused, or separated by a gap never bridge.
 */
export const liveRouteGeometry = (
  samples: readonly RecordedLocationSample[]
): Geometry | undefined => {
  const paths: Position[][] = [];
  let path: Position[] | undefined;

  for (const sample of samples) {
    if (!usable(sample)) {
      path = undefined;
      continue;
    }
    if (
      sample.disposition === 'gap-anchor' ||
      sample.disposition === 'resume-anchor' ||
      sample.segmentBreak ||
      !path
    ) {
      path = [coordinate(sample)];
      paths.push(path);
      continue;
    }
    path.push(coordinate(sample));
  }

  const lines = paths.filter((item) => item.length >= 2);
  if (!lines.length) return undefined;
  return lines.length === 1
    ? { type: 'LineString', coordinates: lines[0]! }
    : { type: 'MultiLineString', coordinates: lines };
};

export const runnerLocationLayers = (center?: [number, number]): readonly LocalGeoJsonLayer[] =>
  center
    ? [
        {
          id: 'private-runner-location',
          kind: 'runner-location',
          data: {
            type: 'FeatureCollection',
            features: [
              { type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: center } }
            ]
          }
        }
      ]
    : [];

export const liveRouteLayers = (
  samples: readonly RecordedLocationSample[]
): readonly LocalGeoJsonLayer[] => {
  const geometry = liveRouteGeometry(samples);
  if (!geometry) return [];
  const data: FeatureCollection<Geometry, GeoJsonProperties> = {
    type: 'FeatureCollection',
    features: [{ type: 'Feature', properties: {}, geometry }]
  };
  return [{ id: 'private-live-route', kind: 'line', data }];
};

export const liveLoopFeedback = (samples: readonly RecordedLocationSample[]) => {
  let start = samples.length;
  while (start > 0) {
    const sample = samples[start - 1]!;
    if (!usable(sample)) break;
    start -= 1;
    if (sample.segmentBreak || sample.disposition !== 'usable') break;
  }
  const segment = samples.slice(start);
  const first = segment[0];
  const last = segment.at(-1);
  if (!first || !last || segment.length < 4) return undefined;
  const area = ringAreaSqm(segment.map(({ longitude, latitude }) => [longitude, latitude]));
  if (area < DEFAULT_CLAIM_RULE.minAreaSqm || area > DEFAULT_CLAIM_RULE.maxAreaSqm)
    return undefined;
  const gap = haversineMetres(first, last);
  const ready =
    gap <= DEFAULT_CLAIM_RULE.closeWithinMetres &&
    Date.parse(last.recordedAt) > Date.parse(first.recordedAt);
  const layer: LocalGeoJsonLayer = {
    id: 'private-loop-return',
    kind: ready ? 'loop-ready' : 'loop-return',
    data: {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          properties: {},
          geometry: { type: 'LineString', coordinates: [coordinate(last), coordinate(first)] }
        }
      ]
    }
  };
  return { layer, ready, gap };
};

export const latestUsableSample = (
  samples: readonly RecordedLocationSample[]
): RecordedLocationSample | undefined => [...samples].reverse().find(usable);

export const classifyLiveGps = ({
  state,
  samples,
  now
}: {
  readonly state: RecordingState;
  readonly samples: readonly RecordedLocationSample[];
  readonly now: number;
}): LiveGpsStatus => {
  if (state === 'paused')
    return {
      state: 'paused',
      message: "Run paused. Resume when you're ready."
    };

  const latest = samples.at(-1);
  const lastUsable = latestUsableSample(samples);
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
  if (latest && !usable(latest))
    return {
      state: 'weak',
      lastUsableAt: lastUsable.recordedAt,
      message: "GPS is weak. Keep going; this stretch won't add distance."
    };
  if (latest?.disposition === 'gap-anchor')
    return {
      state: 'recovered',
      lastUsableAt: latest.recordedAt,
      message: 'GPS is back. Your route picks up from here.'
    };
  return { state: 'strong', lastUsableAt: lastUsable.recordedAt, message: 'GPS is clear.' };
};

/** The GPS chip under the run's title: two words a runner reads at a glance. */
export const GPS_LABEL: Readonly<Record<LiveGpsState, string>> = {
  acquiring: 'Finding GPS',
  strong: 'GPS good',
  weak: 'GPS weak',
  gap: 'GPS lost',
  recovered: 'GPS back',
  paused: 'Paused'
};

/** How far a finger has to drag the run panel before it opens or closes. */
export const PANEL_SWIPE_DISTANCE = 40;

/**
 * The run panel after a drag: down hides it to a strip so the map fills the
 * screen, up brings it back, and a short drag changes nothing.
 */
export const panelOpenAfterSwipe = (open: boolean, dy: number): boolean =>
  dy > PANEL_SWIPE_DISTANCE ? false : dy < -PANEL_SWIPE_DISTANCE ? true : open;

export const formatProvisionalDistance = (meters: number): string =>
  `${(meters / 1_000).toFixed(2)} km`;

export const formatProvisionalDuration = (seconds: number): string =>
  `${Math.floor(seconds / 3600)
    .toString()
    .padStart(2, '0')}:${Math.floor((seconds / 60) % 60)
    .toString()
    .padStart(2, '0')}:${Math.floor(seconds % 60)
    .toString()
    .padStart(2, '0')}`;

/**
 * The run clock between GPS points. The recorder adds time only when a point
 * is saved, which Android spaces seconds apart, so showing that total alone
 * froze the clock and then jumped it. Counting on from the latest clear point
 * lands exactly on the recorder's total when the next point connects to it.
 * Nothing is added while paused, before the first point after a resume (the
 * latest point is from before the pause), on weak GPS, or past the gap after
 * which the next point starts a new stretch: none of that time will count.
 */
export const liveDurationSeconds = ({
  state,
  durationSeconds,
  samples,
  now
}: {
  readonly state: RecordingState;
  readonly durationSeconds: number;
  readonly samples: readonly RecordedLocationSample[];
  readonly now: number;
}): number => {
  if (state !== 'active') return durationSeconds;
  const latest = samples.at(-1);
  // Any clear point, even one after a too-fast step: the next point connects to it.
  if (!latest || latest.disposition === 'weak-accuracy') return durationSeconds;
  const since = (now - Date.parse(latest.recordedAt)) / 1_000;
  return since > 0 && since <= EXCLUDED_GAP_SECONDS ? durationSeconds + since : durationSeconds;
};

/**
 * The clock on the live screen: a stopwatch, real time that stops only while
 * paused. Counted time (`liveDurationSeconds`) takes back a stretch once the
 * GPS turns out not to vouch for it, a weak fix or a tunnel, so as a clock it
 * ran backwards; it still drives distance, pace and the ghost. A run started
 * before the recorder kept a stopwatch shows its counted time, as before.
 */
export const runClockSeconds = ({
  session,
  samples,
  now
}: {
  readonly session: Pick<
    ActivitySession,
    'state' | 'durationSeconds' | 'activeSeconds' | 'activeSince'
  >;
  readonly samples: readonly RecordedLocationSample[];
  readonly now: number;
}): number => {
  const recording = session.state === 'active' || session.state === 'resumed';
  if (recording && !session.activeSince)
    return liveDurationSeconds({
      state: session.state,
      durationSeconds: session.durationSeconds,
      samples,
      now
    });
  const running =
    recording && session.activeSince
      ? Math.max(0, (now - Date.parse(session.activeSince)) / 1_000)
      : 0;
  return (session.activeSeconds ?? 0) + running;
};

export const formatLastClear = (recordedAt: string | undefined, now: number): string => {
  if (!recordedAt) return 'Waiting for GPS';
  const seconds = Math.max(0, Math.floor((now - Date.parse(recordedAt)) / 1_000));
  return seconds < 60
    ? `Last clear signal ${seconds}s ago`
    : `Last clear signal ${Math.floor(seconds / 60)}m ago`;
};

export const provisionalPace = (
  session: Pick<ActivitySession, 'distanceMeters' | 'durationSeconds'>
): string =>
  session.distanceMeters > 0
    ? (() => {
        const seconds = Math.round(session.durationSeconds / (session.distanceMeters / 1_000));
        return `${Math.floor(seconds / 60)}:${(seconds % 60).toString().padStart(2, '0')}`;
      })()
    : '—';

/** A full read repairs rare removals; normal GPS refreshes fetch only additions. */
export const LIVE_FULL_REREAD_MS = 60_000;

export type LiveTraceRead = { kind: 'full' } | { kind: 'after'; after: string };

export const liveTraceRead = ({
  trace,
  lastFullReadAt,
  now,
  full = false
}: {
  trace: readonly RecordedLocationSample[];
  lastFullReadAt: number | undefined;
  now: number;
  full?: boolean;
}): LiveTraceRead => {
  const last = trace.at(-1);
  if (full || !last || lastFullReadAt === undefined || now - lastFullReadAt >= LIVE_FULL_REREAD_MS)
    return { kind: 'full' };
  return { kind: 'after', after: last.recordedAt };
};

/** Returns the same array when no later GPS point arrived, avoiding map redraws. */
export const withNewSamples = (
  trace: readonly RecordedLocationSample[],
  added: readonly RecordedLocationSample[]
): readonly RecordedLocationSample[] => {
  const last = trace.at(-1)?.recordedAt;
  const fresh = last === undefined ? added : added.filter((sample) => sample.recordedAt > last);
  return fresh.length === 0 ? trace : [...trace, ...fresh];
};
