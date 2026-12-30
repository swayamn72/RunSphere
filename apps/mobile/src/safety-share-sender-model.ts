/**
 * When a run sends its position to an active safety share (review, 2026-12-07).
 *
 * The contact only ever sees a 500 m tile, 15 minutes late, so a fix every
 * second would add nothing but radio and battery. A share gets one update a
 * minute, and one straight away when the runner crosses into a new tile.
 *
 * `tileKey` mirrors `coarseTile` in the API's safety routes (equirectangular
 * tiles, columns scaled by the cosine of the latitude), so "a new tile" here
 * means the same thing it does on the server.
 */
export const SAFETY_SEND_INTERVAL_MS = 60_000;
/** Never replay a fix more than two normal update intervals old. */
export const SAFETY_STALE_MS = 2 * SAFETY_SEND_INTERVAL_MS;
/** A fix this vague can land in the wrong tile; the next good one goes instead. */
export const SAFETY_MAX_ACCURACY_METERS = 200;

const METRES_PER_DEGREE_LAT = 110_574;
const METRES_PER_DEGREE_LNG = 111_320;

export const tileKey = (latitude: number, longitude: number, tileSizeMeters: number): string => {
  const scale = Math.max(Math.cos((latitude * Math.PI) / 180), 0.01);
  const x = Math.floor((longitude * METRES_PER_DEGREE_LNG * scale) / tileSizeMeters);
  const y = Math.floor((latitude * METRES_PER_DEGREE_LAT) / tileSizeMeters);
  return `${x}:${y}`;
};

export interface SentState {
  readonly lastSentAtMs?: number;
  readonly lastTile?: string;
}

export interface SampleForShare {
  readonly latitude: number;
  readonly longitude: number;
  readonly accuracy: number | null;
  readonly recordedAt: string;
}

export const usableForShare = (sample: SampleForShare): boolean =>
  sample.accuracy === null || sample.accuracy <= SAFETY_MAX_ACCURACY_METERS;

export const shouldSendSample = (
  sent: SentState,
  sample: SampleForShare,
  tileSizeMeters: number
): boolean => {
  if (!usableForShare(sample)) return false;
  if (sent.lastSentAtMs === undefined) return true;
  if (tileKey(sample.latitude, sample.longitude, tileSizeMeters) !== sent.lastTile) return true;
  return Date.parse(sample.recordedAt) - sent.lastSentAtMs >= SAFETY_SEND_INTERVAL_MS;
};

export interface SafetyShareStatus {
  readonly label: string;
  readonly warning: boolean;
  readonly ended?: boolean;
  readonly lastQueuedAtMs: number | undefined;
}

export interface DeliveryState extends SentState {
  readonly lastQueuedAtMs?: number;
  readonly hidden?: boolean;
  readonly retry?: Retry | undefined;
}

export interface Retry {
  readonly at: number;
  readonly delay: number;
}

export const retryAfterFailure = (now: number, previous?: Retry): Retry => {
  const delay = previous ? Math.min(previous.delay * 2, 60_000) : 5_000;
  return { at: now + delay, delay };
};

/** The least recent acknowledgement keeps one healthy contact from masking another. */
export const safetyShareStatus = (
  active: readonly DeliveryState[],
  checkingFailed: boolean,
  startedAt: number,
  now: number
): SafetyShareStatus => {
  const lastQueuedAtMs =
    active.length && active.every((s) => s.lastQueuedAtMs !== undefined)
      ? Math.min(...active.map((s) => s.lastQueuedAtMs!))
      : undefined;
  const status = (label: string, warning = false): SafetyShareStatus => ({
    label,
    warning,
    lastQueuedAtMs
  });
  if (checkingFailed) return status('Safety · Retrying contact check', true);
  if (!active.length) return { ...status('Safety sharing ended', true), ended: true };
  const failed = active.filter((s) => s.retry).length;
  if (failed)
    return status(
      active.length === 1
        ? 'Safety · Retrying update'
        : `Safety · Retrying ${failed} of ${active.length} contacts`,
      true
    );
  if (active.some((s) => now - (s.lastSentAtMs ?? startedAt) >= SAFETY_STALE_MS)) {
    return status('Safety · No recent update', true);
  }
  if (active.some((s) => s.hidden)) return status('Safety · In a hidden place, not shown');
  if (lastQueuedAtMs === undefined) return status('Safety · Waiting for first update');
  return status('Safety');
};
