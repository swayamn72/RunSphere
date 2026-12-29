import FitParser from 'fit-file-parser';
import { XMLParser } from 'fast-xml-parser';
import { MAX_RUN_POINTS, type TracePoint } from '../activity.js';

/**
 * Read a run from a GPX, TCX or FIT file into the points a phone upload
 * carries (ADR-0020), so the worker processes it exactly like a phone run.
 *
 * The file decides nothing that counts: distance, time and everything else
 * are worked out later from these points. This only reads what was recorded:
 * where, when, height and heart rate, and where the runner paused. Points
 * without a time or a position are dropped, because the trace can't place
 * them.
 *
 * Server-only on purpose: the app imports `packages/domain`, and these parsers
 * have no business in the phone's bundle.
 */

export type RunFileFormat = 'gpx' | 'tcx' | 'fit';

export interface ImportedPoint extends TracePoint {
  heartRateBpm?: number;
}

export interface ImportedRun {
  readonly format: RunFileFormat;
  readonly points: ImportedPoint[];
  /** What made the file (a watch model or an app), for the runner's own run page. */
  readonly device?: string;
}

/**
 * Why a file can't become a run. Each one has words for the runner in
 * `importRefusalMessage`.
 */
export type RunFileRefusal = 'unreadable' | 'not_a_run' | 'no_route' | 'too_long';

export type RunFileResult = ImportedRun | { readonly refusal: RunFileRefusal };

export const importRefusalMessage: Record<RunFileRefusal, string> = {
  unreadable: "We couldn't read that file. Try a GPX, TCX or FIT file of one run.",
  not_a_run: "That file isn't a run, so there's nothing to add.",
  no_route: "That run has no route (a treadmill run, maybe), so there's nothing to add yet.",
  too_long: 'That file is longer than one run can be.'
};

/** What the bytes are, from their own markers rather than a file name. */
export const runFileFormat = (bytes: Uint8Array): RunFileFormat | undefined => {
  // A FIT file says ".FIT" at bytes 8 to 11 of its header.
  if (
    bytes.length >= 12 &&
    bytes[8] === 0x2e &&
    bytes[9] === 0x46 &&
    bytes[10] === 0x49 &&
    bytes[11] === 0x54
  )
    return 'fit';
  const head = new TextDecoder('utf-8', { fatal: false })
    .decode(bytes.subarray(0, 4096))
    .toLowerCase();
  if (head.includes('<trainingcenterdatabase')) return 'tcx';
  if (head.includes('<gpx')) return 'gpx';
  return undefined;
};

export const readRunFile = async (bytes: Uint8Array): Promise<RunFileResult> => {
  const format = runFileFormat(bytes);
  try {
    if (format === 'fit') return await readFit(bytes);
    if (format === 'gpx') return readGpx(bytes);
    if (format === 'tcx') return readTcx(bytes);
  } catch {
    // A broken file is the runner's to fix, not a server error.
  }
  return { refusal: 'unreadable' };
};

interface RawPoint {
  time: unknown;
  latitude: unknown;
  longitude: unknown;
  altitude?: unknown;
  heartRate?: unknown;
  afterPause?: boolean;
}

const finite = (value: unknown): number | undefined => {
  const number = typeof value === 'string' ? Number(value) : value;
  return typeof number === 'number' && Number.isFinite(number) ? number : undefined;
};

const instant = (value: unknown): Date | undefined => {
  const date =
    value instanceof Date ? value : typeof value === 'string' ? new Date(value) : undefined;
  return date && !Number.isNaN(date.getTime()) ? date : undefined;
};

/** Shared by every format: drop what can't be placed, keep what the contract allows. */
const finish = (format: RunFileFormat, raw: RawPoint[], device?: string): RunFileResult => {
  const points: ImportedPoint[] = [];
  let pauseCarried = false;
  for (const entry of raw) {
    pauseCarried ||= entry.afterPause === true;
    const time = instant(entry.time);
    const latitude = finite(entry.latitude);
    const longitude = finite(entry.longitude);
    if (
      !time ||
      latitude === undefined ||
      longitude === undefined ||
      Math.abs(latitude) > 90 ||
      Math.abs(longitude) > 180 ||
      // 0,0 is how some devices write "no fix yet".
      (latitude === 0 && longitude === 0)
    )
      continue;
    const altitude = finite(entry.altitude);
    const heartRate = finite(entry.heartRate);
    points.push({
      latitude,
      longitude,
      recordedAt: time.toISOString(),
      ...(altitude !== undefined && altitude >= -1000 && altitude <= 10000
        ? { altitudeMeters: altitude }
        : {}),
      ...(heartRate !== undefined && heartRate >= 25 && heartRate <= 250
        ? { heartRateBpm: Math.round(heartRate) }
        : {}),
      // The first point never follows a pause: there's no step into it to drop.
      ...(pauseCarried && points.length > 0 ? { afterPause: true } : {})
    });
    pauseCarried = false;
    if (points.length > MAX_RUN_POINTS) return { refusal: 'too_long' };
  }
  if (points.length < 2) return { refusal: 'no_route' };
  const name = device?.trim().replace(/\s+/g, ' ').slice(0, 80);
  return { format, points, ...(name ? { device: name } : {}) };
};

const xml = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  // Garmin writes `ns3:hr`, others `gpxtpx:hr`: compare names without prefixes.
  removeNSPrefix: true,
  // Nothing in a run needs entities, and expanding them is how XML files attack parsers.
  processEntities: false,
  parseTagValue: false,
  isArray: (name) =>
    ['trk', 'trkseg', 'trkpt', 'Activity', 'Lap', 'Track', 'Trackpoint'].includes(name)
});

const list = <T>(value: T | T[] | undefined): T[] =>
  value === undefined ? [] : Array.isArray(value) ? value : [value];

const text = (value: unknown): string | undefined =>
  typeof value === 'string'
    ? value
    : value && typeof value === 'object' && '#text' in value
      ? String((value as { '#text': unknown })['#text'])
      : undefined;

type Node = Record<string, unknown>;

/**
 * A GPX track's type, where the app that wrote it set one. Untyped tracks are
 * taken as runs: most watches and apps don't write a type at all. Strava writes
 * its own numbers, and 9 is its "run".
 */
const gpxRunTypes = new Set(['running', 'run', 'trail_running', 'trail running', '9']);

const readGpx = (bytes: Uint8Array): RunFileResult => {
  const document = xml.parse(new TextDecoder().decode(bytes)) as Node;
  const gpx = document.gpx as Node | undefined;
  if (!gpx) return { refusal: 'unreadable' };
  const tracks = list(gpx.trk as Node[] | undefined);
  if (tracks.length === 0) return { refusal: 'no_route' };
  const typed = tracks.map((track) => text(track.type)?.trim().toLowerCase()).filter(Boolean);
  // Points do not carry a track identity once flattened. A declared non-run
  // therefore makes the whole multi-track export ambiguous rather than a run.
  if (typed.some((type) => !gpxRunTypes.has(type!))) return { refusal: 'not_a_run' };
  const raw: RawPoint[] = [];
  for (const track of tracks)
    for (const segment of list(track.trkseg as Node[] | undefined))
      for (const [position, point] of list(segment.trkpt as Node[] | undefined).entries()) {
        const extension = (point.extensions as Node | undefined)?.TrackPointExtension as
          Node | undefined;
        raw.push({
          time: text(point.time),
          latitude: point['@_lat'],
          longitude: point['@_lon'],
          altitude: text(point.ele),
          heartRate: text(extension?.hr),
          // A new segment is where the recording stopped and started again.
          afterPause: raw.length > 0 && position === 0
        });
      }
  return finish('gpx', raw, typeof gpx['@_creator'] === 'string' ? gpx['@_creator'] : undefined);
};

const readTcx = (bytes: Uint8Array): RunFileResult => {
  const document = xml.parse(new TextDecoder().decode(bytes)) as Node;
  const root = document.TrainingCenterDatabase as Node | undefined;
  const activities = list((root?.Activities as Node | undefined)?.Activity as Node[] | undefined);
  if (activities.length === 0) return { refusal: 'unreadable' };
  // One run per import: the first activity, which is the whole file for a watch export.
  const activity = activities[0]!;
  const sport = String(activity['@_Sport'] ?? '').toLowerCase();
  if (sport && sport !== 'running') return { refusal: 'not_a_run' };
  const raw: RawPoint[] = [];
  for (const lap of list(activity.Lap as Node[] | undefined))
    for (const track of list(lap.Track as Node[] | undefined))
      for (const [position, point] of list(track.Trackpoint as Node[] | undefined).entries()) {
        const where = point.Position as Node | undefined;
        raw.push({
          time: text(point.Time),
          latitude: text(where?.LatitudeDegrees),
          longitude: text(where?.LongitudeDegrees),
          altitude: text(point.AltitudeMeters),
          heartRate: text((point.HeartRateBpm as Node | undefined)?.Value),
          // Garmin starts a new Track after a pause.
          afterPause: raw.length > 0 && position === 0
        });
      }
  const creator = activity.Creator as Node | undefined;
  return finish('tcx', raw, text(creator?.Name));
};

interface FitRecord {
  timestamp?: Date;
  position_lat?: number;
  position_long?: number;
  altitude?: number;
  enhanced_altitude?: number;
  heart_rate?: number;
}
interface FitEvent {
  timestamp?: Date;
  event?: string;
  event_type?: string;
}
interface FitData {
  sessions?: { sport?: string; sub_sport?: string }[];
  records?: FitRecord[];
  events?: FitEvent[];
  file_ids?: { manufacturer?: string; product_name?: string; garmin_product?: string }[];
}

const readFit = async (bytes: Uint8Array): Promise<RunFileResult> => {
  // CRCs checked: a FIT file with a bad checksum is damaged, not a run.
  const data = (await new FitParser({ force: false }).parseAsync(
    bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
  )) as FitData;
  // FIT records have no reliable session foreign key after this parser reads
  // them. Taking a running first session would silently count later cycling.
  if ((data.sessions?.length ?? 0) > 1) return { refusal: 'not_a_run' };
  const session = data.sessions?.[0];
  if (session?.sport && session.sport !== 'running') return { refusal: 'not_a_run' };
  if (session?.sub_sport === 'treadmill' || session?.sub_sport === 'indoor_running')
    return { refusal: 'no_route' };
  // Timer stops, in time order: the next record after each one starts a new stretch.
  const stops = (data.events ?? [])
    .filter(
      (event) =>
        event.event === 'timer' &&
        (event.event_type === 'stop_all' || event.event_type === 'stop') &&
        event.timestamp instanceof Date
    )
    .map((event) => event.timestamp!.getTime())
    .sort((a, b) => a - b);
  let nextStop = 0;
  let previous: number | undefined;
  const raw: RawPoint[] = (data.records ?? []).map((record) => {
    const at = record.timestamp instanceof Date ? record.timestamp.getTime() : undefined;
    let afterPause = false;
    while (at !== undefined && nextStop < stops.length && stops[nextStop]! < at) {
      if (previous !== undefined && stops[nextStop]! >= previous) afterPause = true;
      nextStop += 1;
    }
    if (at !== undefined) previous = at;
    return {
      time: record.timestamp,
      latitude: record.position_lat,
      longitude: record.position_long,
      altitude: record.enhanced_altitude ?? record.altitude,
      heartRate: record.heart_rate,
      afterPause
    };
  });
  const maker = data.file_ids?.[0];
  const device = [maker?.manufacturer, maker?.product_name ?? maker?.garmin_product]
    .filter((part): part is string => typeof part === 'string' && part.length > 0)
    .join(' ');
  return finish('fit', raw, device || undefined);
};
