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
