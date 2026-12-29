import type { PhoneHealthSource } from '@runsphere/contracts';

/**
 * Reading runs a watch synced into Health Connect on Android (ADR-0020,
 * step 4b). This is the shape the app sees; the native module is behind it
 * in `health-connect.native.ts`, and tests and iOS get `health-connect.ts`,
 * which has none.
 *
 * Nothing here asks for anything on its own: permission is asked only from
 * the connect step the runner starts (ADR-0020 decision 7, step 4c).
 */

/** Health Connect's own exercise types for running (`ExerciseSessionRecord`). */
export const HEALTH_CONNECT_RUNNING = 56;
export const HEALTH_CONNECT_TREADMILL = 57;

/** What a phone offers: Health Connect ready, there but needing an update, or none. */
export type HealthConnectAvailability = 'available' | 'needs-update' | 'unavailable';

/** Health Connect's `SdkAvailabilityStatus` codes, as the library returns them. */
export const availabilityFromSdkStatus = (status: number): HealthConnectAvailability =>
  status === 3 ? 'available' : status === 2 ? 'needs-update' : 'unavailable';

/** What the runner allowed when asked. Runs can't be read without `exercise`. */
export interface HealthConnectAccess {
  readonly exercise: boolean;
  readonly heartRate: boolean;
}

/** One point of a session's route, cleaned up for upload. */
export interface HealthConnectRoutePoint {
  readonly recordedAt: string;
  readonly latitude: number;
  readonly longitude: number;
  readonly accuracyMeters?: number;
  readonly altitudeMeters?: number;
}

/**
 * A session's route: there, needing the runner's say-so for this one run
 * (Android asks per run unless they chose "always"), or none at all.
 */
export type HealthConnectRoute =
  /** There may be one; `requestRoute` reads it without asking anything (Apple Health). */
  | { readonly kind: 'later' }
  | { readonly kind: 'route'; readonly points: readonly HealthConnectRoutePoint[] }
  | { readonly kind: 'ask' }
  | { readonly kind: 'none' };

/** One running session as Health Connect holds it. */
export interface HealthConnectSession {
  /** Health Connect's id for it; the server's `sourceActivityId`. */
  readonly id: string;
  readonly startTime: string;
  readonly endTime: string;
  readonly treadmill: boolean;
  /** "Galaxy Watch6", from the record's device, or the app that wrote it. */
  readonly device?: string;
  readonly route: HealthConnectRoute;
}

export interface HeartRateSample {
  readonly at: number;
  readonly bpm: number;
}

export interface HealthConnectSource {
  /** Which store this is; absent means Health Connect. */
  readonly kind?: PhoneHealthSource;
  /**
   * False on a phone that can never have Health Connect (iPhone): the screen
   * leaves it out rather than pointing to the Play Store. Absent means true.
   */
  readonly supported?: boolean;
  availability(): Promise<HealthConnectAvailability>;
  /** Shows Android's own permission sheet. Only from a tap on "Connect". */
  requestAccess(): Promise<HealthConnectAccess>;
  /**
   * What is allowed now, without asking. After `disconnect` Android keeps
   * reporting the old answer until the app restarts, so the app's own
   * connected flag decides, never this alone.
   */
  grantedAccess(): Promise<HealthConnectAccess>;
  /** Running sessions (not walks or rides) that started in the window, oldest first. */
  runningSessions(from: Date, to: Date): Promise<HealthConnectSession[]>;
  /**
   * Android's own "allow this route?" sheet for one run. Only from a tap,
   * unless the route was `later`, which asks nothing.
   */
  requestRoute(sessionId: string): Promise<HealthConnectRoute>;
  /** Heart rate between two times, oldest first. */
  heartRate(from: Date, to: Date): Promise<HeartRateSample[]>;
  /** Hands back every permission TURFR was given. */
  disconnect(): Promise<void>;
}

/** A record's device, as a short name for the run's badge, or nothing. */
export const deviceName = (device?: {
  readonly manufacturer?: string;
  readonly model?: string;
}): string | undefined => {
  const manufacturer = device?.manufacturer?.trim() || undefined;
  const model = device?.model?.trim() || undefined;
  const name =
    manufacturer && model && !model.toLowerCase().startsWith(manufacturer.toLowerCase())
      ? `${manufacturer} ${model}`
      : (model ?? manufacturer);
  return name ? name.slice(0, 80) : undefined;
};

/** Which permissions came back granted, from the record types the library reports. */
export const accessFromGranted = (
  granted: ReadonlyArray<{ readonly accessType: string; readonly recordType: string }>
): HealthConnectAccess => ({
  exercise: granted.some(
    (permission) => permission.accessType === 'read' && permission.recordType === 'ExerciseSession'
  ),
  heartRate: granted.some(
    (permission) => permission.accessType === 'read' && permission.recordType === 'HeartRate'
  )
});

const isoTime = (value: unknown): string | undefined => {
  if (typeof value !== 'string') return undefined;
  const at = new Date(value);
  return Number.isNaN(at.getTime()) ? undefined : at.toISOString();
};

/** A length as the library sends it (`{ inMeters }`); 0 is what it sends for "not known". */
const metres = (value: unknown): number | undefined => {
  const inMeters = (value as { inMeters?: unknown } | null | undefined)?.inMeters;
  return typeof inMeters === 'number' && Number.isFinite(inMeters) && inMeters !== 0
    ? inMeters
    : undefined;
};

/** Route points on their own, as `requestExerciseRoute` hands them back. */
export const routeFromPoints = (value: unknown): HealthConnectRoute => {
  if (!Array.isArray(value)) return { kind: 'none' };
  const points: HealthConnectRoutePoint[] = [];
  for (const raw of value as Array<Record<string, unknown> | null>) {
    const recordedAt = isoTime(raw?.['time']);
    const latitude = raw?.['latitude'];
    const longitude = raw?.['longitude'];
    if (
      !raw ||
      !recordedAt ||
      typeof latitude !== 'number' ||
      typeof longitude !== 'number' ||
      Math.abs(latitude) > 90 ||
      Math.abs(longitude) > 180
    )
      continue;
    const accuracy = metres(raw['horizontalAccuracy']);
    const altitude = metres(raw['altitude']);
    points.push({
      recordedAt,
      latitude,
      longitude,
      ...(accuracy !== undefined && accuracy > 0 && accuracy <= 10_000
        ? { accuracyMeters: accuracy }
        : {}),
      ...(altitude !== undefined && altitude >= -1_000 && altitude <= 10_000
        ? { altitudeMeters: altitude }
        : {})
    });
  }
  points.sort((left, right) => Date.parse(left.recordedAt) - Date.parse(right.recordedAt));
  const unique = points.filter(
    (point, index) => index === 0 || point.recordedAt !== points[index - 1]?.recordedAt
  );
  return unique.length ? { kind: 'route', points: unique } : { kind: 'none' };
};

/**
 * A route as the library hands it over at runtime. Its TypeScript types say a
 * numeric enum and `{ value, unit }` lengths; the Kotlin side sends the strings
 * "DATA" / "NO_DATA" / "CONSENT_REQUIRED" and `{ inMeters, … }`. Points are
 * sorted, given one time format, and a repeated time keeps its first point.
 * A zero accuracy or altitude means the watch didn't say, so it is left out
 * (Mumbai sits near sea level, so a real 0 m altitude is lost too; that only
 * touches elevation, which never scores).
 */
export const routeFromLibrary = (value: unknown): HealthConnectRoute => {
  const route = value as { type?: unknown; route?: unknown } | null | undefined;
  if (route?.type === 'CONSENT_REQUIRED' || route?.type === 2) return { kind: 'ask' };
  return routeFromPoints(route?.route);
};

/** Heart-rate records as the library hands them over, flattened and sorted. */
export const heartRateFromLibrary = (records: unknown): HeartRateSample[] => {
  if (!Array.isArray(records)) return [];
  const samples: HeartRateSample[] = [];
  for (const record of records as Array<{ samples?: unknown } | null>) {
    const list = Array.isArray(record?.samples)
      ? (record.samples as Array<Record<string, unknown> | null>)
      : [];
    for (const sample of list) {
      const time = isoTime(sample?.['time']);
      const bpm = sample?.['beatsPerMinute'];
      if (time && typeof bpm === 'number' && Number.isFinite(bpm))
        samples.push({ at: Date.parse(time), bpm });
    }
  }
  return samples.sort((left, right) => left.at - right.at);
};

/** How far a heart-rate reading may be from a point and still belong to it. */
export const HEART_RATE_MATCH_MS = 15_000;

/** The server's range for `heartRateBpm` (contracts). Outside it a reading is dropped, not clamped. */
const MIN_BPM = 25;
const MAX_BPM = 250;

/** Health Connect rebuilds its own chunks independently of the phone recorder. */
const CHUNK_POINTS = 250;

export interface SyncedPoint {
  latitude: number;
  longitude: number;
  recordedAt: string;
  accuracyMeters?: number;
  altitudeMeters?: number;
  heartRateBpm?: number;
}

/**
 * A synced run's route in upload chunks, each point carrying the nearest
 * heart-rate reading within 15 s. Heart rate is the runner's own and never
 * scores (ADR-0005); a reading the server wouldn't take is left off rather
 * than failing the whole run.
 */
export const syncedRunChunks = (
  points: readonly HealthConnectRoutePoint[],
  heartRate: readonly HeartRateSample[]
): Array<{ sequence: number; points: SyncedPoint[] }> => {
  let next = 0;
  const withHeartRate = points.map((point): SyncedPoint => {
    const at = Date.parse(point.recordedAt);
    while (
      next + 1 < heartRate.length &&
      Math.abs((heartRate[next + 1]?.at ?? Infinity) - at) <=
        Math.abs((heartRate[next]?.at ?? Infinity) - at)
    )
      next += 1;
    const reading = heartRate[next];
    const bpm =
      reading && Math.abs(reading.at - at) <= HEART_RATE_MATCH_MS
        ? Math.round(reading.bpm)
        : undefined;
    return {
      ...point,
      ...(bpm !== undefined && bpm >= MIN_BPM && bpm <= MAX_BPM ? { heartRateBpm: bpm } : {})
    };
  });
  const chunks: Array<{ sequence: number; points: SyncedPoint[] }> = [];
  for (let index = 0; index < withHeartRate.length; index += CHUNK_POINTS)
    chunks.push({
      sequence: chunks.length,
      points: withHeartRate.slice(index, index + CHUNK_POINTS)
    });
  return chunks;
};
