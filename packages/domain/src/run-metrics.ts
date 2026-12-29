import type { ActivityMetrics } from '@runsphere/contracts';
import {
  EARTH_RADIUS_METRES as WGS84_EQUATORIAL_RADIUS_METRES,
  haversineMetres as wgs84HaversineMetres
} from './territory-claim.js';

/**
 * Run metrics (M9 9.8, `docs/plans/m9-run-modes-metrics-tutorial.md` section 3).
 *
 * One pure function turns a run's points into everything the run detail shows:
 * times, distance, paces, km splits, best efforts, elevation and two small chart
 * series. The worker runs it when a run is derived (raw points are purged after
 * 30 days, so this is the only chance) and the app runs the same code on its
 * own samples for the instant preview on the finish screen (9.12).
 *
 * **Same segments as validation.** A pair of consecutive points counts only if
 * the second doesn't follow a pause, both are accurate to 50 m, they are 0–60 s apart and the step is under
 * 25 km/h: the rule `validateTrace` in `services/api/src/activity.ts` applies.
 * So the distance here is the distance the run was credited with, and a GPS
 * spike or a pause never adds distance or time.
 *
 * **No coordinates leave this function.** Splits, best efforts and the series
 * are keyed by distance along the run, never by position, so the stored
 * metrics can be shown to someone who may not see the route.
 *
 * Metrics never affect XP, claims or scores (ADR-0005); they are for the runner.
 */

/**
 * Bump when any definition below changes, so stored rows can be recomputed.
 * 2: distances on the 6,371 km sphere `validateTrace` uses (B39).
 * 3: heart rate from a watch or band (ADR-0020), when the points carry it.
 */
export const RUN_METRICS_VERSION = 3;

/** Readings outside this range are sensor noise; the contract's range for `heartRateBpm`. */
const HEART_RATE_RANGE = { min: 25, max: 250 } as const;

/**
 * The Earth radius `validateTrace` and the phone's recorder measure a run on.
 * The territory code's WGS84 equatorial radius read 0.11% long here, so a run
 * credited 5.00 km showed 5.01 km in its own detail.
 */
export const VALIDATION_EARTH_RADIUS_METRES = 6_371_000;
const haversineMetres = (
  from: { latitude: number; longitude: number },
  to: { latitude: number; longitude: number }
): number =>
  (wgs84HaversineMetres(from, to) / WGS84_EQUATORIAL_RADIUS_METRES) *
  VALIDATION_EARTH_RADIUS_METRES;

export interface RunMetricsPoint {
  latitude: number;
  longitude: number;
  /** ISO timestamp or epoch milliseconds. */
  recordedAt: string | number;
  accuracyMeters?: number | null | undefined;
  /** GPS altitude. Missing on some fixes and on runs uploaded before 9.9. */
  altitudeMeters?: number | null | undefined;
  /** First point after a pause: the step into it doesn't count. */
  afterPause?: boolean | undefined;
  /** From a watch or band (ADR-0020); missing on phone-only runs. */
  heartRateBpm?: number | null | undefined;
}

export interface RunMetricsRule {
  maximumAccuracyMeters: number;
  maximumGapSeconds: number;
  maximumMetersPerSecond: number;
  /** Below this speed, held for `stoppedMinimumSeconds`, you are stopped. */
  stoppedMetersPerSecond: number;
  stoppedMinimumSeconds: number;
  /** Climbs or drops smaller than this are GPS noise, not hills. */
  elevationHysteresisMeters: number;
  elevationMedianWindow: number;
  /** Fewer altitude fixes than this and elevation is left out rather than guessed. */
  elevationMinimumPoints: number;
  maximumSeriesPoints: number;
  /** Pace in the chart is averaged over this much distance, or it is all GPS jitter. */
  paceSeriesWindowMeters: number;
  /** A last partial km shorter than this has no pace: a few metres would read as a sprint. */
  splitMinimumPaceMeters: number;
}

/** The first three values mirror `validateTrace`; keep them in step. */
export const DEFAULT_RUN_METRICS_RULE: RunMetricsRule = {
  maximumAccuracyMeters: 50,
  maximumGapSeconds: 60,
  maximumMetersPerSecond: 25_000 / 3_600,
  stoppedMetersPerSecond: 0.5,
  stoppedMinimumSeconds: 10,
  elevationHysteresisMeters: 3,
  elevationMedianWindow: 5,
  elevationMinimumPoints: 5,
  maximumSeriesPoints: 200,
  paceSeriesWindowMeters: 100,
  splitMinimumPaceMeters: 100
};

export interface RunSplit {
  /** 1-based km number. */
  km: number;
  distanceMeters: number;
  /** Moving time: stops inside the km don't count against it. */
  movingSeconds: number;
  paceSecondsPerKm: number | null;
  elevationChangeMeters: number | null;
  /** The last split, shorter than a km. */
  partial: boolean;
}

export type BestEffortKey = '400m' | '1k' | '1mile' | '5k' | '10k' | 'half';

export const BEST_EFFORT_DISTANCES: readonly { key: BestEffortKey; distanceMeters: number }[] = [
  { key: '400m', distanceMeters: 400 },
  { key: '1k', distanceMeters: 1_000 },
  { key: '1mile', distanceMeters: 1_609.344 },
  { key: '5k', distanceMeters: 5_000 },
  { key: '10k', distanceMeters: 10_000 },
  { key: 'half', distanceMeters: 21_097.5 }
];

export interface RunBestEffort {
  key: BestEffortKey;
  distanceMeters: number;
  /** Fastest moving time over any stretch of this length within the run. */
  seconds: number;
}

export interface RunElevation {
  gainMeters: number;
  lossMeters: number;
  maxMeters: number;
  minMeters: number;
}

/** `[distanceMeters, value]` pairs, distance increasing. */
export type RunSeries = [number, number][];

export interface RunMetrics {
  metricsVersion: number;
  /** First to last point, pauses included. */
  elapsedSeconds: number;
  /** Time on counted segments, the run's credited duration (stops included). */
  activeSeconds: number;
  /** Active time minus stops. */
  movingSeconds: number;
  distanceMeters: number;
  /** Over active time. */
  averagePaceSecondsPerKm: number | null;
  movingPaceSecondsPerKm: number | null;
  splits: RunSplit[];
  /** km number of the fastest full km, or null under 1 km. */
  fastestSplitKm: number | null;
  bestEfforts: RunBestEffort[];
  elevation: RunElevation | null;
  /** Seconds per km against distance. */
  paceSeries: RunSeries;
  /** Smoothed altitude against distance. Empty without elevation. */
  elevationSeries: RunSeries;
  /**
   * The runner's own heart rate over the run, or null without readings. Only
   * the runner may see it (ADR-0020): if metrics are ever shown to anyone
   * else, leave this out. It never touches XP, claims or scores.
   */
  heartRate: RunHeartRate | null;
}

export interface RunHeartRate {
  averageBpm: number;
  maxBpm: number;
}

/** Mean and highest of the readings in range; a phone-only run has none. */
export const runHeartRate = (points: readonly RunMetricsPoint[]): RunHeartRate | null => {
  let count = 0;
  let sum = 0;
  let maximum = 0;
  for (const point of points) {
    const bpm = point.heartRateBpm;
    if (
      typeof bpm !== 'number' ||
      !Number.isFinite(bpm) ||
      bpm < HEART_RATE_RANGE.min ||
      bpm > HEART_RATE_RANGE.max
    )
      continue;
    sum += bpm;
    count += 1;
    maximum = Math.max(maximum, bpm);
  }
  return count ? { averageBpm: Math.round(sum / count), maxBpm: Math.round(maximum) } : null;
};

const ROUNDING_METRES = 0.5;
const round1 = (value: number) => Math.round(value * 10) / 10;

const timeOf = (point: RunMetricsPoint): number =>
  typeof point.recordedAt === 'number' ? point.recordedAt : Date.parse(point.recordedAt);

const paceOf = (seconds: number, metres: number, minimumMetres = 1): number | null =>
  metres >= minimumMetres && seconds > 0 ? round1((seconds / metres) * 1_000) : null;

/** Median of each point's neighbourhood: removes one-off altitude spikes, keeps real slopes. */
const medianSmooth = (values: readonly number[], window: number): number[] => {
  const half = Math.floor(window / 2);
  // Maintain the sorted neighbourhood as its two edges move. At most one
  // sample enters and one leaves per fix, including the shorter end windows.
  const sorted = values.slice(0, half + 1).sort((a, b) => a - b);
  return values.map((_, index) => {
    if (index > half) sorted.splice(sorted.indexOf(values[index - half - 1]!), 1);
    if (index > 0 && index + half < values.length) {
      const incoming = values[index + half]!;
      let position = sorted.length;
      while (position > 0 && sorted[position - 1]! > incoming) position -= 1;
      sorted.splice(position, 0, incoming);
    }
    const middle = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
  });
};

/**
 * Piecewise-linear lookup of `ys` at `x` over non-decreasing `xs`.
 * For monotone queries the caller may supply the upper bracket directly.
 */
const interpolate = (
  xs: readonly number[],
  ys: readonly number[],
  x: number,
  high = firstIndexAtLeast(xs, x)
): number => {
  if (xs.length === 0) return 0;
  if (high === 0) return ys[0]!;
  if (x >= xs[xs.length - 1]!) return ys[xs.length - 1]!;
  const low = high - 1;
  const span = xs[high]! - xs[low]!;
  return span > 0 ? ys[low]! + ((x - xs[low]!) / span) * (ys[high]! - ys[low]!) : ys[high]!;
};

const firstIndexAtLeast = (xs: readonly number[], x: number): number => {
  let low = 0;
  let high = xs.length - 1;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (xs[middle]! >= x) high = middle;
    else low = middle + 1;
  }
  return low;
};

const emptyMetrics = (
  elapsedSeconds: number,
  heartRate: RunHeartRate | null = null
): RunMetrics => ({
  metricsVersion: RUN_METRICS_VERSION,
  elapsedSeconds: round1(elapsedSeconds),
  activeSeconds: 0,
  movingSeconds: 0,
  distanceMeters: 0,
  averagePaceSecondsPerKm: null,
  movingPaceSecondsPerKm: null,
  splits: [],
  fastestSplitKm: null,
  bestEfforts: [],
  elevation: null,
  paceSeries: [],
  elevationSeries: [],
  heartRate
});

export const computeRunMetrics = (
  points: readonly RunMetricsPoint[],
  rule: RunMetricsRule = DEFAULT_RUN_METRICS_RULE
): RunMetrics => {
  if (points.length < 2) return emptyMetrics(0, runHeartRate(points));

  // Account for all finite timestamps, even on discarded segments. A
  // single pass avoids intermediate arrays and spreading an entire trace.
  const accurate = new Array<boolean>(points.length);
  let earliest = Infinity;
  let latest = -Infinity;
  let previous = NaN;
  // Segment `index` joins point index-1 to point index; segment 0 is empty.
  const segmentSeconds = new Array<number>(points.length).fill(0);
  const segmentMetres = new Array<number>(points.length).fill(0);
  const counted = new Array<boolean>(points.length).fill(false);
  for (let index = 0; index < points.length; index += 1) {
    const point = points[index]!;
    const time = timeOf(point);
    if (Number.isFinite(time)) {
      earliest = Math.min(earliest, time);
      latest = Math.max(latest, time);
    }
    const seconds = (time - previous) / 1_000;
    previous = time;
    accurate[index] =
      (point.accuracyMeters ?? rule.maximumAccuracyMeters) <= rule.maximumAccuracyMeters;
    if (index === 0 || point.afterPause || !accurate[index - 1] || !accurate[index]) continue;
    if (!Number.isFinite(seconds) || seconds <= 0 || seconds > rule.maximumGapSeconds) continue;
    const metres = haversineMetres(points[index - 1]!, point);
    if (metres / seconds > rule.maximumMetersPerSecond) continue;
    segmentSeconds[index] = seconds;
    segmentMetres[index] = metres;
    counted[index] = true;
  }
  const elapsedSeconds = latest > earliest ? (latest - earliest) / 1_000 : 0;

  // Stopped: any window of counted segments lasting the minimum in which you never get
  // further from where it began than the stop speed allows. Not path length, because
  // standing still the GPS wanders a metre or two each fix and the path keeps growing;
  // and not start-to-end distance, because a turnaround on an out-and-back would read
  // as a stop.
  const stopped = new Array<boolean>(points.length).fill(false);
  for (let start = 1; start < points.length; start += 1) {
    if (!counted[start]) continue;
    let seconds = 0;
    let end = start;
    while (end < points.length && counted[end] && seconds < rule.stoppedMinimumSeconds) {
      seconds += segmentSeconds[end]!;
      end += 1;
    }
    if (seconds < rule.stoppedMinimumSeconds) continue;

    // Any fix outside the stop radius rules out this window. Test the last
    // fix first, where a runner in motion will usually already be outside.
    // Check every intermediate fix before declaring a stop (turnarounds).
    let stationary = true;
    for (let index = end - 1; index >= start; index -= 1) {
      const displacement =
        index === start
          ? segmentMetres[index]!
          : haversineMetres(points[start - 1]!, points[index]!);
      if (!(displacement / seconds < rule.stoppedMetersPerSecond)) {
        stationary = false;
        break;
      }
    }
    if (stationary) {
      for (let index = start; index < end; index += 1) stopped[index] = true;
    }
  }

  // The axis splits, best efforts and the series run along: distance and time while
  // moving. GPS wander during a stop is left off it, or a best km could gain the
  // wandered metres for free. The headline distance still includes it, to match the
  // distance the run was credited with.
  const cumulativeMetres = new Array<number>(points.length).fill(0);
  const cumulativeMoving = new Array<number>(points.length).fill(0);
  let activeSeconds = 0;
  let distanceMeters = 0;
  for (let index = 1; index < points.length; index += 1) {
    const moving = !stopped[index];
    cumulativeMetres[index] = cumulativeMetres[index - 1]! + (moving ? segmentMetres[index]! : 0);
    cumulativeMoving[index] = cumulativeMoving[index - 1]! + (moving ? segmentSeconds[index]! : 0);
    activeSeconds += segmentSeconds[index]!;
    distanceMeters += segmentMetres[index]!;
  }
  const movingMetres = cumulativeMetres[points.length - 1]!;
  const movingSeconds = cumulativeMoving[points.length - 1]!;
  if (movingMetres <= 0)
    return {
      ...emptyMetrics(elapsedSeconds),
      activeSeconds: round1(activeSeconds),
      distanceMeters: round1(distanceMeters)
    };

  const movingAt = (metres: number) => interpolate(cumulativeMetres, cumulativeMoving, metres);

  // Elevation: accurate fixes with an altitude, median-smoothed, against distance.
  const elevationMetres: number[] = [];
  const elevationRaw: number[] = [];
  points.forEach((point, index) => {
    const altitude = point.altitudeMeters;
    if (!accurate[index] || typeof altitude !== 'number' || !Number.isFinite(altitude)) return;
    elevationMetres.push(cumulativeMetres[index]!);
    elevationRaw.push(altitude);
  });
  const hasElevation = elevationRaw.length >= rule.elevationMinimumPoints;
  const elevationSmooth = hasElevation
    ? medianSmooth(elevationRaw, rule.elevationMedianWindow)
    : [];
  const elevationAt = (metres: number) => interpolate(elevationMetres, elevationSmooth, metres);

  let elevation: RunElevation | null = null;
  if (hasElevation) {
    let gain = 0;
    let loss = 0;
    let reference = elevationSmooth[0]!;
    let maximum = -Infinity;
    let minimum = Infinity;
    for (const value of elevationSmooth) {
      maximum = Math.max(maximum, value);
      minimum = Math.min(minimum, value);
      if (value - reference >= rule.elevationHysteresisMeters) {
        gain += value - reference;
        reference = value;
      } else if (reference - value >= rule.elevationHysteresisMeters) {
        loss += reference - value;
        reference = value;
      }
    }
    elevation = {
      gainMeters: round1(gain),
      lossMeters: round1(loss),
      maxMeters: round1(maximum),
      minMeters: round1(minimum)
    };
  }

  const splits: RunSplit[] = [];
  // Half a metre either side of a km boundary is rounding: a 5 km run has five full
  // splits and a 5k best effort, not a sliver of a sixth.
  for (let km = 1; (km - 1) * 1_000 < movingMetres - ROUNDING_METRES; km += 1) {
    const from = (km - 1) * 1_000;
    const to = Math.min(km * 1_000, movingMetres);
    const partial = to - from < 1_000 - ROUNDING_METRES;
    const seconds = movingAt(to) - movingAt(from);
    splits.push({
      km,
      distanceMeters: round1(to - from),
      movingSeconds: round1(seconds),
      paceSecondsPerKm: paceOf(seconds, to - from, partial ? rule.splitMinimumPaceMeters : 1),
      elevationChangeMeters: hasElevation ? round1(elevationAt(to) - elevationAt(from)) : null,
      partial
    });
  }
  const fullSplits = splits.filter((split) => !split.partial && split.movingSeconds > 0);
  const fastestSplitKm = fullSplits.length
    ? fullSplits.reduce((best, split) => (split.movingSeconds < best.movingSeconds ? split : best))
        .km
    : null;

  // Best efforts: an optimal stretch starts or ends on a recorded point, so trying each
  // point as either end, with the other end interpolated, finds the exact minimum.
  const bestEfforts: RunBestEffort[] = [];
  for (const { key, distanceMeters: length } of BEST_EFFORT_DISTANCES) {
    if (length > movingMetres + ROUNDING_METRES) continue;
    // As the anchor advances, both targets only increase. Each bracket
    // traverses the trace once. At equal distances, start as late as
    // possible (<=) and finish as early as possible (<).
    let startHigh = 1;
    let finishHigh = 1;
    let best = Infinity;
    for (let index = 0; index < points.length; index += 1) {
      const at = cumulativeMetres[index]!;
      if (at >= length) {
        const from = at - length;
        while (startHigh < points.length && cumulativeMetres[startHigh]! <= from) startHigh += 1;
        const startTime = interpolate(cumulativeMetres, cumulativeMoving, from, startHigh);
        best = Math.min(best, cumulativeMoving[index]! - startTime);
      }
      const to = at + length;
      if (to <= movingMetres + ROUNDING_METRES) {
        while (finishHigh < points.length && cumulativeMetres[finishHigh]! < to) finishHigh += 1;
        const finishTime = interpolate(cumulativeMetres, cumulativeMoving, to, finishHigh);
        best = Math.min(best, finishTime - cumulativeMoving[index]!);
      }
    }
    if (Number.isFinite(best) && best > 0)
      bestEfforts.push({ key, distanceMeters: length, seconds: round1(best) });
  }

  const sampleCount = Math.min(
    rule.maximumSeriesPoints,
    Math.max(2, Math.floor(movingMetres / 10) + 1)
  );
  const samples = Array.from(
    { length: sampleCount },
    (_, index) => (movingMetres * index) / (sampleCount - 1)
  );
  const window = Math.min(rule.paceSeriesWindowMeters, movingMetres);
  const paceSeries: RunSeries = [];
  for (const at of samples) {
    const from = Math.max(0, Math.min(at - window / 2, movingMetres - window));
    const pace = paceOf(movingAt(from + window) - movingAt(from), window);
    if (pace !== null) paceSeries.push([round1(at), pace]);
  }
  const elevationSeries: RunSeries = hasElevation
    ? samples.map((at) => [round1(at), round1(elevationAt(at))])
    : [];

  return {
    metricsVersion: RUN_METRICS_VERSION,
    elapsedSeconds: round1(elapsedSeconds),
    activeSeconds: round1(activeSeconds),
    movingSeconds: round1(movingSeconds),
    distanceMeters: round1(distanceMeters),
    averagePaceSecondsPerKm: paceOf(activeSeconds, distanceMeters),
    movingPaceSecondsPerKm: paceOf(movingSeconds, movingMetres),
    splits,
    fastestSplitKm,
    bestEfforts,
    elevation,
    paceSeries,
    elevationSeries,
    heartRate: runHeartRate(points)
  };
};

/**
 * The metrics as the API sends them (`ActivityMetricsSchema`). An identity at
 * runtime; its job is to stop this file and the contract drifting apart, which
 * the compiler now catches.
 */
export const runMetricsForContract = (metrics: RunMetrics): ActivityMetrics => metrics;
