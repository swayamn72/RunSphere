import type { ActivityMetrics } from '@runsphere/contracts';
import { computeRunMetrics, type RunMetricsPoint } from '@runsphere/domain';
import type { LocationSample } from '../activity-recorder-core';
import type { ActivityResultPresentation } from './activity-results-model';

/**
 * The splits panel on the finish screen (M9 9.12).
 *
 * The moment a run ends, the phone works out the same metrics the server will,
 * with the same function (`computeRunMetrics`) over its own samples, so splits
 * show at once rather than after the upload. The numbers are labelled
 * "Checking…" until the server has counted the run, then replaced by the
 * server's. They are the runner's own numbers either way and never decide
 * anything (the server is authoritative, ADR-0005).
 *
 * A run that didn't count, or was deleted, shows no panel: its result is
 * settled, and splits next to "doesn't count" would read as a contradiction.
 */

export const METRICS_CHECKING_NOTE = 'Checking…';
/** A counted run from before metrics, whose numbers only the phone still has. */
export const METRICS_DEVICE_NOTE = 'From your phone';

export interface RunMetricsStat {
  label: string;
  value: string;
}

export interface RunMetricsSplitRow {
  label: string;
  pace: string;
  climb: string | null;
  fastest: boolean;
}

/**
 * The three numbers a runner reads first. Time and pace are *moving* time and
 * pace: a run with a five-minute stop at a signal showed 5:43/km here against
 * 5:14/km on run detail, for the same run.
 */
export interface RunMetricsHeadline {
  distanceKm: string;
  elapsedTime: string;
  pace: string;
}

export interface RunMetricsPanel {
  source: 'device' | 'server';
  /** Shown under the panel; null once the server's numbers are in. */
  note: string | null;
  headline: RunMetricsHeadline;
  stats: RunMetricsStat[];
  /** This run's fastest stretch over each standard distance it covered. */
  efforts: RunMetricsStat[];
  splits: RunMetricsSplitRow[];
  /** The numbers behind the panel, for the share card. */
  metrics: ActivityMetrics;
}

const EFFORT_LABEL: Readonly<Record<ActivityMetrics['bestEfforts'][number]['key'], string>> = {
  '400m': '400 m',
  '1k': '1 km',
  '1mile': '1 mile',
  '5k': '5 km',
  '10k': '10 km',
  half: 'Half marathon'
};

/** `25:00`, or `1:02:05` past the hour: a best effort is a time, not a clock. */
export const effortTime = (seconds: number): string => {
  const whole = Math.round(seconds);
  const hours = Math.floor(whole / 3_600);
  const minutes = Math.floor((whole % 3_600) / 60);
  const rest = (whole % 60).toString().padStart(2, '0');
  return hours ? `${hours}:${minutes.toString().padStart(2, '0')}:${rest}` : `${minutes}:${rest}`;
};

/** The samples as the server receives them: every fix, so both sides drop the same ones. */
export const metricsPointsFromSamples = (samples: readonly LocationSample[]): RunMetricsPoint[] =>
  samples.map((sample) => ({
    latitude: sample.latitude,
    longitude: sample.longitude,
    recordedAt: sample.recordedAt,
    accuracyMeters: sample.accuracy,
    altitudeMeters: sample.altitude,
    ...(sample.afterPause === true ? { afterPause: true } : {})
  }));

const two = (value: number) => Math.floor(value).toString().padStart(2, '0');

/** `00:25:00`, as the rest of the result screen shows time. */
export const clock = (seconds: number): string =>
  `${two(seconds / 3_600)}:${two((seconds / 60) % 60)}:${two(seconds % 60)}`;

/** `5:00`, minutes per km. */
export const paceClock = (secondsPerKm: number | null): string => {
  if (secondsPerKm === null || !Number.isFinite(secondsPerKm)) return '—';
  const rounded = Math.round(secondsPerKm);
  return `${Math.floor(rounded / 60)}:${(rounded % 60).toString().padStart(2, '0')}`;
};

const climbLabel = (metres: number | null): string | null => {
  if (metres === null) return null;
  const rounded = Math.round(metres);
  return rounded > 0 ? `+${rounded} m` : rounded < 0 ? `−${-rounded} m` : '0 m';
};

const panelFrom = (
  metrics: ActivityMetrics,
  source: RunMetricsPanel['source'],
  note: string | null
): RunMetricsPanel | null => {
  if (metrics.distanceMeters <= 0 || metrics.splits.length === 0) return null;
  const fastest = metrics.splits.find((split) => split.km === metrics.fastestSplitKm);
  const stats: RunMetricsStat[] = [];
  if (metrics.elevation)
    stats.push({ label: 'Climb', value: `${Math.round(metrics.elevation.gainMeters)} m` });
  if (fastest) stats.push({ label: 'Best km', value: paceClock(fastest.paceSecondsPerKm) });
  return {
    source,
    note,
    headline: {
      distanceKm: (metrics.distanceMeters / 1_000).toFixed(2),
      elapsedTime: clock(metrics.elapsedSeconds),
      pace: paceClock(metrics.movingPaceSecondsPerKm)
    },
    stats,
    efforts: metrics.bestEfforts.map((effort) => ({
      label: EFFORT_LABEL[effort.key],
      value: effortTime(effort.seconds)
    })),
    metrics,
    splits: metrics.splits.map((split) => ({
      label: split.partial
        ? `Last ${(split.distanceMeters / 1_000).toFixed(2)} km`
        : `Km ${split.km}`,
      pace: paceClock(split.paceSecondsPerKm),
      climb: climbLabel(split.elevationChangeMeters),
      fastest: split.km === metrics.fastestSplitKm
    }))
  };
};

export const runMetricsPanel = (
  presentation: ActivityResultPresentation,
  samples: readonly LocationSample[],
  savedMetrics?: ActivityMetrics
): RunMetricsPanel | null => {
  if (presentation.state === 'rejected' || presentation.state === 'deleted') return null;
  if (presentation.state === 'validated' && presentation.detail.metrics)
    return panelFrom(presentation.detail.metrics, 'server', null);
  if (!savedMetrics && samples.length < 2) return null;
  const local = savedMetrics ?? computeRunMetrics(metricsPointsFromSamples(samples));
  return panelFrom(
    local,
    'device',
    presentation.state === 'validated' ? METRICS_DEVICE_NOTE : METRICS_CHECKING_NOTE
  );
};
