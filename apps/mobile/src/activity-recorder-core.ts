import type { ActivityLifecycleStatus, ActivityMetrics, RunMode } from '@runsphere/contracts';
import type { RunVerification, RunVerificationMethod } from '@runsphere/domain';
import { purgeExpiredSamples } from './activity-retention';
import { createSafetyShareStore, safetyShareSchema } from './safety-share-store';
import { runStartFields, runStartFromColumns, type RunStart } from './run-start';

/**
 * RunSphere is running-only (`product.md`, 2026-09-06). Walking and hiking were
 * legal values until then.
 *
 * Kept as a named single-member type rather than deleted: it names what the
 * field means at every call site, and a second approved activity type is a
 * change here instead of a change to the shape of a recorded session.
 */
export type MovementType = 'run';
export type RecordingState =
  | 'prepare'
  | 'acquiring'
  | 'active'
  | 'paused'
  | 'resumed'
  | 'finishing'
  | 'completed-local'
  | 'queued'
  | 'syncing'
  | 'processed'
  | 'failed'
  | 'discarded';

export interface LocationSample {
  recordedAt: string;
  latitude: number;
  longitude: number;
  accuracy: number | null;
  altitude: number | null;
  /**
   * From a Bluetooth strap, when one was connected (ADR-0020 plan 6b). Only
   * points recorded with a strap carry it, so an older run's chunks upload
   * exactly as before.
   */
  heartRateBpm?: number | null;
  /**
   * Android said this fix came from a mock-location app (B100). Kept only
   * when true, and uploaded only when true, so an older run's chunks upload
   * exactly as before.
   */
  mocked?: boolean;
  /**
   * First clear point after a pause (B38): the step into it doesn't count.
   * Read back only when true, and only on runs recorded with
   * `ActivitySession.uploadsAfterPause`, so an older run's chunks upload
   * exactly as before.
   */
  afterPause?: boolean;
}

export type SampleDisposition =
  'usable' | 'weak-accuracy' | 'gap-anchor' | 'resume-anchor' | 'impossible-segment';

export interface RecordedLocationSample extends LocationSample {
  disposition: SampleDisposition;
  segmentBreak: boolean;
}

export interface ActivitySession {
  id: string;
  /** A history entry backed by the server with no recording on this device. */
  serverOnly?: true;
  accountId: string;
  movementType: MovementType;
  state: RecordingState;
  startedAt: string;
  updatedAt: string;
  pausedAt?: string | undefined;
  pauseReason?: 'manual' | 'recovered' | undefined;
  completedAt?: string | undefined;
  durationSeconds: number;
  distanceMeters: number;
  acceptedSamples: number;
  lastHeartbeatAt: string;
  remoteId?: string | undefined;
  /** Last server lifecycle status; null/undefined is deliberately unknown until refreshed. */
  remoteStatus?: RemoteActivityStatus | undefined;
  syncError?: string | undefined;
  /**
   * Who the device confirmed at the start of this run.
   *
   * Written once, at creation, and never updated: it is evidence about a moment
   * that has already passed. Absent on every row recorded before the
   * verification gate shipped, which is a real state and not a failure — see
   * `run-verification.ts`.
   *
   * Carries no biometric data. The OS returns a boolean; what is stored is
   * which kind of check ran, when, and an opaque per-installation id.
   */
  verification?: RunVerification | undefined;
  /**
   * The mode this run was started as (M9). Written with the row; changed only
   * when the server refuses it at upload and the run is kept in a fallback
   * mode (`runStartFallback`). Absent on rows older than schema 10, which
   * upload with no mode and keep the server's pre-mode behaviour.
   */
  runStart?: RunStart | undefined;
  /** The mode the server refused, when `runStart` is its fallback (9.7 says so). */
  refusedRunMode?: RunMode | undefined;
  /**
   * Upload altitude with the points (schema 11, M9 9.9), for elevation in the
   * run's metrics. False on rows recorded before it: one of those may be part
   * uploaded already, and adding a field to its chunks now would change their
   * checksums, so the server would refuse to finalize it.
   */
  uploadsAltitude?: boolean | undefined;
  /**
   * Mark the first clear point after each pause in uploads and metrics (B38).
   * Set at creation and never changed. False on rows recorded before it, for
   * the same reason as `uploadsAltitude`.
   */
  uploadsAfterPause?: boolean | undefined;
  /** Immutable for the life of the recording, including retries after an app upgrade. */
  uploadChunkSize?: 250 | 500;
  /**
   * The run's stopwatch (schema 12): seconds recorded in stretches already
   * ended by a pause or finish, and when the current stretch began. Real time,
   * unlike `durationSeconds`, which counts only time the GPS could vouch for.
   * `activeSince` is absent while paused, and on runs started before schema 12.
   */
  activeSeconds?: number | undefined;
  activeSince?: string | undefined;
}

export type RemoteActivityStatus = ActivityLifecycleStatus;

export interface RecorderDatabase {
  execAsync(sql: string): Promise<void>;
  runAsync(sql: string, ...params: unknown[]): Promise<{ changes: number }>;
  getFirstAsync<T>(sql: string, ...params: unknown[]): Promise<T | null>;
  getAllAsync<T>(sql: string, ...params: unknown[]): Promise<T[]>;
}

export const ACTIVITY_RECORDER_SCHEMA_VERSION = 12;
export const SYNC_CHUNK_SIZE = 500;
export const MAX_SAMPLE_ACCURACY_METERS = 50;
export const MAX_SEGMENT_SPEED_METERS_PER_SECOND = 25_000 / 3_600;
export const EXCLUDED_GAP_SECONDS = 60;
/** A live projection owns small ordered pages; raw samples remain complete in SQLite. */
export const LIVE_SAMPLE_PAGE_SIZE = 256;

export const activityRecorderSchema = `
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;
  CREATE TABLE IF NOT EXISTS recorded_activities (
    id TEXT PRIMARY KEY NOT NULL,
    account_id TEXT NOT NULL,
    -- Running only. A device that already has this table keeps its original,
    -- wider constraint — the schema is created IF NOT EXISTS — which is
    -- harmless, because nothing writes anything but 'run' any more.
    movement_type TEXT NOT NULL CHECK (movement_type = 'run'),
    state TEXT NOT NULL CHECK (state IN ('prepare', 'acquiring', 'active', 'paused', 'resumed', 'finishing', 'completed-local', 'queued', 'syncing', 'processed', 'failed', 'discarded')),
    started_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    paused_at TEXT,
    pause_reason TEXT CHECK (pause_reason IN ('manual', 'recovered')),
    completed_at TEXT,
    duration_seconds INTEGER NOT NULL DEFAULT 0,
    distance_meters REAL NOT NULL DEFAULT 0,
    accepted_samples INTEGER NOT NULL DEFAULT 0,
    last_heartbeat_at TEXT NOT NULL,
    remote_id TEXT,
    remote_status TEXT CHECK (remote_status IN ('received', 'validating', 'accepted', 'rejected', 'derived', 'deleted')),
    sync_error TEXT,
    device_metrics TEXT,
    -- Run verification. Null together on every row older than schema 9, and on
    -- any row whose device could not be asked; run-verification.ts explains
    -- why "nothing to ask" still produces a run.
    verification_method TEXT CHECK (verification_method IN ('biometric', 'device-credential', 'unenrolled', 'unsupported')),
    verified_at TEXT,
    verification_device_id TEXT,
    -- Run mode (M9). Null together on rows older than schema 10. The target
    -- columns sit only on their own mode, as on the server (migration 054).
    run_mode TEXT CHECK (run_mode IN ('free', 'turf', 'quest', 'ghost')),
    quest_id TEXT,
    ghost_claim_id TEXT,
    refused_run_mode TEXT CHECK (refused_run_mode IN ('quest', 'ghost')),
    upload_chunk_size INTEGER NOT NULL DEFAULT 250,
    -- 1 on runs recorded from schema 11, whose chunks carry altitude.
    upload_altitude INTEGER NOT NULL DEFAULT 0,
    -- 1 on runs whose chunks mark the first clear point after a pause (B38).
    upload_after_pause INTEGER NOT NULL DEFAULT 0,
    -- The stopwatch (schema 12): see ActivitySession.activeSeconds.
    active_seconds REAL NOT NULL DEFAULT 0,
    active_since TEXT
  );
  CREATE TABLE IF NOT EXISTS activity_location_samples (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    activity_id TEXT NOT NULL REFERENCES recorded_activities(id) ON DELETE CASCADE,
    recorded_at TEXT NOT NULL,
    latitude REAL NOT NULL,
    longitude REAL NOT NULL,
    accuracy REAL,
    altitude REAL,
    disposition TEXT NOT NULL DEFAULT 'usable' CHECK (disposition IN ('usable', 'weak-accuracy', 'gap-anchor', 'resume-anchor', 'impossible-segment')),
    segment_break INTEGER NOT NULL DEFAULT 0,
    -- A strap's reading for this point (ADR-0020 plan 6b); see LocationSample.heartRateBpm.
    heart_rate_bpm INTEGER,
    -- 1 when Android marked the fix as mock location, else null (B100).
    mocked INTEGER
  );
  CREATE INDEX IF NOT EXISTS activity_samples_by_activity ON activity_location_samples(activity_id, recorded_at);
  CREATE UNIQUE INDEX IF NOT EXISTS unique_activity_sample ON activity_location_samples(activity_id, recorded_at, latitude, longitude);
  CREATE INDEX IF NOT EXISTS activities_by_account_state ON recorded_activities(account_id, state, updated_at);
  ${safetyShareSchema}
  PRAGMA user_version = ${ACTIVITY_RECORDER_SCHEMA_VERSION};
`;

const rowToSession = (row: Record<string, unknown>): ActivitySession => ({
  id: row.id as string,
  accountId: row.accountId as string,
  movementType: row.movementType as MovementType,
  state: row.state as RecordingState,
  startedAt: row.startedAt as string,
  updatedAt: row.updatedAt as string,
  pausedAt: (row.pausedAt as string | null) ?? undefined,
  pauseReason: (row.pauseReason as 'manual' | 'recovered' | null) ?? undefined,
  completedAt: (row.completedAt as string | null) ?? undefined,
  durationSeconds: Number(row.durationSeconds),
  distanceMeters: Number(row.distanceMeters),
  acceptedSamples: Number(row.acceptedSamples),
  lastHeartbeatAt: row.lastHeartbeatAt as string,
  remoteId: (row.remoteId as string | null) ?? undefined,
  remoteStatus: (row.remoteStatus as RemoteActivityStatus | null) ?? undefined,
  syncError: (row.syncError as string | null) ?? undefined,
  // All three or none: the schema writes them together and a half-row could
  // not be checked for freshness anyway.
  verification:
    row.verificationMethod && row.verifiedAt && row.verificationDeviceId
      ? {
          method: row.verificationMethod as RunVerificationMethod,
          verifiedAt: row.verifiedAt as string,
          deviceId: row.verificationDeviceId as string
        }
      : undefined,
  runStart: runStartFromColumns(row.runMode, row.questId, row.ghostClaimId),
  refusedRunMode: (row.refusedRunMode as RunMode | null) ?? undefined,
  uploadsAltitude: Boolean(row.uploadAltitude),
  uploadsAfterPause: Boolean(row.uploadAfterPause),
  uploadChunkSize: row.uploadChunkSize === 500 ? 500 : 250,
  activeSeconds: row.activeSeconds === undefined ? undefined : Number(row.activeSeconds),
  activeSince: (row.activeSince as string | null | undefined) ?? undefined
});

export const distanceBetween = (a: LocationSample, b: LocationSample): number => {
  const radius = 6_371_000;
  const radians = Math.PI / 180;
  const latDelta = (b.latitude - a.latitude) * radians;
  const lonDelta = (b.longitude - a.longitude) * radians;
  const x =
    Math.sin(latDelta / 2) ** 2 +
    Math.cos(a.latitude * radians) * Math.cos(b.latitude * radians) * Math.sin(lonDelta / 2) ** 2;
  return radius * 2 * Math.atan2(Math.sqrt(x), Math.sqrt(1 - x));
};

const elapsedSeconds = (earlier: string, later: string): number =>
  Math.max(0, (Date.parse(later) - Date.parse(earlier)) / 1000);

export const isUsableSample = (sample: LocationSample): boolean =>
  sample.accuracy !== null && sample.accuracy >= 0 && sample.accuracy <= MAX_SAMPLE_ACCURACY_METERS;

export const isWeakGpsSample = (sample: LocationSample): boolean => !isUsableSample(sample);

export const acceptedSegment = (
  previous: LocationSample | undefined,
  sample: LocationSample
): { distanceMeters: number; durationSeconds: number } => {
  if (!previous) return { distanceMeters: 0, durationSeconds: 0 };
  const elapsed = elapsedSeconds(previous.recordedAt, sample.recordedAt);
  const distance = distanceBetween(previous, sample);
  if (
    elapsed <= 0 ||
    elapsed > EXCLUDED_GAP_SECONDS ||
    // Over the real interval, as the server measures it.
    distance / elapsed > MAX_SEGMENT_SPEED_METERS_PER_SECOND
  )
    return { distanceMeters: 0, durationSeconds: 0 };
  return { distanceMeters: distance, durationSeconds: elapsed };
};

const RECORDING: readonly RecordingState[] = ['active', 'resumed'];

/** Whether a transition starts or stops the stopwatch. */
const stopwatchMoves = (from: RecordingState, to: RecordingState): boolean =>
  RECORDING.includes(to) !== RECORDING.includes(from);

/**
 * The stopwatch after a transition. A stretch ends at the pause or finish, or,
 * for a run the app was closed in (paused as 'recovered' when reopened), at
 * its last heartbeat: the time the app wasn't running isn't time on the run.
 */
export const nextStopwatch = (
  before: Pick<ActivitySession, 'activeSeconds' | 'activeSince' | 'lastHeartbeatAt'>,
  to: RecordingState,
  at: string,
  pauseReason?: 'manual' | 'recovered'
): { activeSeconds: number; activeSince?: string } => {
  const total = before.activeSeconds ?? 0;
  if (RECORDING.includes(to)) return { activeSeconds: total, activeSince: at };
  if (!before.activeSince) return { activeSeconds: total };
  const end = pauseReason === 'recovered' ? before.lastHeartbeatAt : at;
  return { activeSeconds: total + elapsedSeconds(before.activeSince, end) };
};

/** The recorder's lifecycle; exported so test doubles keep to it. */
export const canTransition = (from: RecordingState, to: RecordingState): boolean => {
  const transitions: Record<RecordingState, readonly RecordingState[]> = {
    prepare: ['acquiring', 'discarded'],
    acquiring: ['active', 'failed', 'discarded'],
    active: ['paused', 'finishing', 'failed'],
    paused: ['resumed', 'finishing', 'discarded'],
    resumed: ['active', 'paused', 'finishing', 'failed'],
    finishing: ['completed-local', 'failed'],
    'completed-local': ['queued', 'discarded'],
    queued: ['syncing', 'processed', 'discarded'],
    syncing: ['processed', 'queued', 'failed'],
    processed: [],
    failed: ['queued', 'processed', 'discarded'],
    discarded: []
  };
  return transitions[from].includes(to);
};

const sessionSelect = `SELECT id, account_id AS accountId, movement_type AS movementType, state, started_at AS startedAt, updated_at AS updatedAt,
  paused_at AS pausedAt, pause_reason AS pauseReason, completed_at AS completedAt, duration_seconds AS durationSeconds, distance_meters AS distanceMeters,
  accepted_samples AS acceptedSamples, last_heartbeat_at AS lastHeartbeatAt, remote_id AS remoteId, remote_status AS remoteStatus, sync_error AS syncError,
  verification_method AS verificationMethod, verified_at AS verifiedAt, verification_device_id AS verificationDeviceId,
  run_mode AS runMode, quest_id AS questId, ghost_claim_id AS ghostClaimId, refused_run_mode AS refusedRunMode,
  upload_chunk_size AS uploadChunkSize, upload_altitude AS uploadAltitude,
  upload_after_pause AS uploadAfterPause,
  active_seconds AS activeSeconds, active_since AS activeSince FROM recorded_activities`;

/** Totals from the phone's own points must skip paused steps, as the server does (B38). */
const liveSample = (
  session: ActivitySession,
  row: RecordedLocationSample
): RecordedLocationSample => ({
  ...row,
  segmentBreak: Boolean(row.segmentBreak),
  ...(session.uploadsAfterPause && row.disposition === 'resume-anchor' ? { afterPause: true } : {})
});

const migrationChecksum = (
  rows: readonly Pick<ActivitySession, 'id' | 'remoteId' | 'updatedAt'>[]
): string => {
  let hash = 2_166_136_261;
  for (const character of rows
    .map((row) => `${row.id}:${row.remoteId ?? ''}:${row.updatedAt}`)
    .sort()
    .join('|'))
    hash = Math.imul(hash ^ character.charCodeAt(0), 16_777_619);
  return (hash >>> 0).toString(16);
};

/** The contract's range for `heartRateBpm`; anything else is kept as none. */
const storedHeartRate = (bpm: number | null | undefined): number | null =>
  typeof bpm === 'number' && Number.isInteger(bpm) && bpm >= 25 && bpm <= 250 ? bpm : null;

export const createActivityRecorder = (database: RecorderDatabase) => {
  let appendQueue: Promise<unknown> = Promise.resolve();
  // Maintenance must never turn a confirmed upload into a failed retry or
  // prevent recovery of a live recording. The next sweep can retry safely.
  const cleanUp = (run?: Pick<ActivitySession, 'id' | 'accountId'>) =>
    purgeExpiredSamples(database, run).catch(() => {
      console.warn('Could not clear expired run samples. Will retry on the next sweep.');
    });
  /**
   * A live reader joins the same queue as appends. A paused/finished transition
   * can make a just-inserted point roll back, so exposing it before that repair
   * completes would leave a private projection with a point SQLite no longer has.
   */
  const committedRead = <T>(read: () => Promise<T>): Promise<T> => {
    const result = appendQueue.then(read);
    appendQueue = result.catch(() => undefined);
    return result;
  };
  /** The run's points first, so nothing depends on foreign keys being on. */
  const eraseRun = async (id: string, accountId: string): Promise<void> => {
    await database.runAsync(
      `DELETE FROM activity_location_samples WHERE activity_id IN
         (SELECT id FROM recorded_activities WHERE id = ? AND account_id = ?)`,
      id,
      accountId
    );
    await database.runAsync(
      'DELETE FROM recorded_activities WHERE id = ? AND account_id = ?',
      id,
      accountId
    );
  };
  return {
    safety: createSafetyShareStore(database),
    async initialize(): Promise<void> {
      const version = await database.getFirstAsync<{ user_version: number }>('PRAGMA user_version');
      const current = version?.user_version ?? 0;
      if (current > 0 && current < 5) {
        const activityColumns = await database.getAllAsync<{ name: string }>(
          'PRAGMA table_info(recorded_activities)'
        );
        // A prior upgrade can stop after the first ADD COLUMN, before its
        // version advances. Each addition therefore proves its own precondition.
        if (!activityColumns.some((column) => column.name === 'remote_id'))
          await database.execAsync('ALTER TABLE recorded_activities ADD COLUMN remote_id TEXT;');
        if (!activityColumns.some((column) => column.name === 'sync_error'))
          await database.execAsync('ALTER TABLE recorded_activities ADD COLUMN sync_error TEXT;');
      }
      if (current > 0 && current < 7) {
        const sampleColumns = await database.getAllAsync<{ name: string }>(
          'PRAGMA table_info(activity_location_samples)'
        );
        const activityColumns = await database.getAllAsync<{ name: string }>(
          'PRAGMA table_info(recorded_activities)'
        );
        if (!sampleColumns.some((column) => column.name === 'disposition'))
          await database.execAsync(
            // SQLite cannot add this CHECK without rebuilding the table; keep the legacy data
            // additive and validate all new writes through the typed recorder disposition.
            "ALTER TABLE activity_location_samples ADD COLUMN disposition TEXT NOT NULL DEFAULT 'usable';"
          );
        if (!sampleColumns.some((column) => column.name === 'segment_break'))
          await database.execAsync(
            'ALTER TABLE activity_location_samples ADD COLUMN segment_break INTEGER NOT NULL DEFAULT 0;'
          );
        if (!activityColumns.some((column) => column.name === 'pause_reason'))
          await database.execAsync(
            "ALTER TABLE recorded_activities ADD COLUMN pause_reason TEXT CHECK (pause_reason IN ('manual', 'recovered'));"
          );
      }
      if (current > 0 && current < 8) {
        const activityColumns = await database.getAllAsync<{ name: string }>(
          'PRAGMA table_info(recorded_activities)'
        );
        // Additive and metadata-checked so an interrupted upgrade can safely run again.
        // Existing processed rows intentionally remain unknown until a server refresh.
        if (!activityColumns.some((column) => column.name === 'remote_status'))
          await database.execAsync(
            "ALTER TABLE recorded_activities ADD COLUMN remote_status TEXT CHECK (remote_status IN ('received', 'validating', 'accepted', 'rejected', 'derived', 'deleted'));"
          );
      }
      if (current > 0 && current < 9) {
        const activityColumns = await database.getAllAsync<{ name: string }>(
          'PRAGMA table_info(recorded_activities)'
        );
        // Additive and metadata-checked, so an interrupted upgrade re-runs safely.
        // Rows already here stay unverified, which is the truth about them: they
        // were recorded by a build that never asked.
        if (!activityColumns.some((column) => column.name === 'verification_method'))
          await database.execAsync(
            "ALTER TABLE recorded_activities ADD COLUMN verification_method TEXT CHECK (verification_method IN ('biometric', 'device-credential', 'unenrolled', 'unsupported'));"
          );
        if (!activityColumns.some((column) => column.name === 'verified_at'))
          await database.execAsync('ALTER TABLE recorded_activities ADD COLUMN verified_at TEXT;');
        if (!activityColumns.some((column) => column.name === 'verification_device_id'))
          await database.execAsync(
            'ALTER TABLE recorded_activities ADD COLUMN verification_device_id TEXT;'
          );
      }
      if (current > 0 && current < 10) {
        const activityColumns = await database.getAllAsync<{ name: string }>(
          'PRAGMA table_info(recorded_activities)'
        );
        // Additive and metadata-checked, so an interrupted upgrade re-runs safely.
        // Rows already here keep no mode: they were started before modes existed
        // and upload exactly as they would have.
        if (!activityColumns.some((column) => column.name === 'run_mode'))
          await database.execAsync(
            "ALTER TABLE recorded_activities ADD COLUMN run_mode TEXT CHECK (run_mode IN ('free', 'turf', 'quest', 'ghost'));"
          );
        if (!activityColumns.some((column) => column.name === 'quest_id'))
          await database.execAsync('ALTER TABLE recorded_activities ADD COLUMN quest_id TEXT;');
        if (!activityColumns.some((column) => column.name === 'ghost_claim_id'))
          await database.execAsync(
            'ALTER TABLE recorded_activities ADD COLUMN ghost_claim_id TEXT;'
          );
        if (!activityColumns.some((column) => column.name === 'refused_run_mode'))
          await database.execAsync(
            "ALTER TABLE recorded_activities ADD COLUMN refused_run_mode TEXT CHECK (refused_run_mode IN ('quest', 'ghost'));"
          );
      }
      if (current > 0 && current < 11) {
        const activityColumns = await database.getAllAsync<{ name: string }>(
          'PRAGMA table_info(recorded_activities)'
        );
        // Additive and metadata-checked, so an interrupted upgrade re-runs safely.
        // Rows already here default to 0 and keep uploading exactly as before.
        if (!activityColumns.some((column) => column.name === 'upload_altitude'))
          await database.execAsync(
            'ALTER TABLE recorded_activities ADD COLUMN upload_altitude INTEGER NOT NULL DEFAULT 0;'
          );
      }
      if (current > 0 && current < 12) {
        const activityColumns = await database.getAllAsync<{ name: string }>(
          'PRAGMA table_info(recorded_activities)'
        );
        // Additive and metadata-checked, so an interrupted upgrade re-runs safely.
        // A run in progress during the upgrade has no stopwatch and shows its
        // counted time instead, as every run did before.
        if (!activityColumns.some((column) => column.name === 'active_seconds'))
          await database.execAsync(
            'ALTER TABLE recorded_activities ADD COLUMN active_seconds REAL NOT NULL DEFAULT 0;'
          );
        if (!activityColumns.some((column) => column.name === 'active_since'))
          await database.execAsync('ALTER TABLE recorded_activities ADD COLUMN active_since TEXT;');
      }
      if (current > 0) {
        // Existing rows may have chunks on the server. Their sequence numbers
        // and checksums must still refer to the original groups of 250 points.
        const activityColumns = await database.getAllAsync<{ name: string }>(
          'PRAGMA table_info(recorded_activities)'
        );
        if (!activityColumns.some((column) => column.name === 'upload_chunk_size'))
          await database.execAsync(
            'ALTER TABLE recorded_activities ADD COLUMN upload_chunk_size INTEGER NOT NULL DEFAULT 250;'
          );
        if (!activityColumns.some((column) => column.name === 'device_metrics'))
          await database.execAsync(
            'ALTER TABLE recorded_activities ADD COLUMN device_metrics TEXT;'
          );
        // Runs already here, including one in progress, stay at 0: a chunk of
        // theirs may be on the server without the marker (B38).
        if (!activityColumns.some((column) => column.name === 'upload_after_pause'))
          await database.execAsync(
            'ALTER TABLE recorded_activities ADD COLUMN upload_after_pause INTEGER NOT NULL DEFAULT 0;'
          );
        // No schema version of its own: version 13 is already taken by
        // another branch (feat/ios-app), and a metadata check on every start
        // is cheap and safe to repeat. Points saved before it have none.
        const sampleColumns = await database.getAllAsync<{ name: string }>(
          'PRAGMA table_info(activity_location_samples)'
        );
        if (!sampleColumns.some((column) => column.name === 'heart_rate_bpm'))
          await database.execAsync(
            'ALTER TABLE activity_location_samples ADD COLUMN heart_rate_bpm INTEGER;'
          );
        // Same reason, same check (B100).
        if (!sampleColumns.some((column) => column.name === 'mocked'))
          await database.execAsync(
            'ALTER TABLE activity_location_samples ADD COLUMN mocked INTEGER;'
          );
      }
      await database.execAsync(activityRecorderSchema);
      // Preparation is now in-memory. Safely discard pre-route rows left by older builds so they
      // cannot become orphaned recovery/history entries; recording never reached route retention.
      await database.runAsync(
        "DELETE FROM recorded_activities WHERE state IN ('prepare', 'acquiring')"
      );
      // Runs discarded by older builds kept their points; erase them now.
      await database.runAsync(
        `DELETE FROM activity_location_samples WHERE activity_id IN
           (SELECT id FROM recorded_activities WHERE state = 'discarded')`
      );
      await database.runAsync("DELETE FROM recorded_activities WHERE state = 'discarded'");
      await cleanUp();
    },
    purgeExpiredSamples: () => cleanUp(),
    /** Read on demand so listing runs never loads every split and chart. */
    async deviceMetrics(id: string, accountId: string): Promise<ActivityMetrics | undefined> {
      const row = await database.getFirstAsync<{ metrics: string | null }>(
        `SELECT device_metrics AS metrics FROM recorded_activities
         WHERE id = ? AND account_id = ? AND state = 'processed' AND remote_status = 'derived'`,
        id,
        accountId
      );
      return row?.metrics ? (JSON.parse(row.metrics) as ActivityMetrics) : undefined;
    },
    async discardLegacyPreparation(accountId: string): Promise<number> {
      const result = await database.runAsync(
        "DELETE FROM recorded_activities WHERE account_id = ? AND state IN ('prepare', 'acquiring')",
        accountId
      );
      return result.changes;
    },
    async create(
      session: Omit<ActivitySession, 'durationSeconds' | 'distanceMeters' | 'acceptedSamples'>
    ): Promise<void> {
      const mode = session.runStart ? runStartFields(session.runStart) : undefined;
      await database.runAsync(
        `INSERT INTO recorded_activities (id, account_id, movement_type, state, started_at, updated_at, paused_at, pause_reason, completed_at, duration_seconds, distance_meters, accepted_samples, last_heartbeat_at,
         verification_method, verified_at, verification_device_id, run_mode, quest_id, ghost_claim_id, upload_chunk_size, upload_after_pause, upload_altitude)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 0, ?, ?, ?, ?, ?, ?, ?, ${SYNC_CHUNK_SIZE}, 1, 1)`,
        session.id,
        session.accountId,
        session.movementType,
        session.state,
        session.startedAt,
        session.updatedAt,
        session.pausedAt ?? null,
        session.pauseReason ?? null,
        session.completedAt ?? null,
        session.lastHeartbeatAt,
        session.verification?.method ?? null,
        session.verification?.verifiedAt ?? null,
        session.verification?.deviceId ?? null,
        mode?.runMode ?? null,
        mode?.questId ?? null,
        mode?.ghostClaimId ?? null
      );
      // A run is created already recording, so its stopwatch starts with it.
      if (session.state === 'active')
        await database.runAsync(
          'UPDATE recorded_activities SET active_since = ? WHERE id = ? AND account_id = ?',
          session.startedAt,
          session.id,
          session.accountId
        );
    },
    async get(id: string, accountId: string): Promise<ActivitySession | undefined> {
      const row = await database.getFirstAsync<Record<string, unknown>>(
        `${sessionSelect} WHERE id = ? AND account_id = ?`,
        id,
        accountId
      );
      return row ? rowToSession(row) : undefined;
    },
    async recover(accountId: string): Promise<ActivitySession | undefined> {
      const row = await database.getFirstAsync<Record<string, unknown>>(
        `${sessionSelect} WHERE account_id = ? AND state IN ('active', 'paused', 'resumed', 'finishing', 'completed-local')
         ORDER BY CASE WHEN state = 'completed-local' THEN 1 ELSE 0 END, updated_at DESC LIMIT 1`,
        accountId
      );
      return row ? rowToSession(row) : undefined;
    },
    async recoverPaused(accountId: string, at: string): Promise<ActivitySession | undefined> {
      const recovered = await this.recover(accountId);
      if (!recovered) return undefined;
      if (recovered.state === 'active' || recovered.state === 'resumed')
        await this.transition(recovered.id, accountId, recovered.state, 'paused', at, 'recovered');
      return this.get(recovered.id, accountId);
    },
    async transition(
      id: string,
      accountId: string,
      from: RecordingState,
      to: RecordingState,
      at: string,
      pauseReason?: 'manual' | 'recovered'
    ): Promise<boolean> {
      if (!canTransition(from, to))
        throw new Error(`Invalid recording transition: ${from} -> ${to}`);
      const before = stopwatchMoves(from, to) ? await this.get(id, accountId) : undefined;
      const result = await database.runAsync(
        `UPDATE recorded_activities SET state = ?, updated_at = CASE WHEN updated_at > ? THEN updated_at ELSE ? END, paused_at = CASE WHEN ? = 'paused' THEN ? ELSE paused_at END,
       pause_reason = CASE WHEN ? = 'paused' THEN ? WHEN ? = 'resumed' THEN NULL ELSE pause_reason END, completed_at = CASE WHEN ? = 'completed-local' THEN ? ELSE completed_at END WHERE id = ? AND account_id = ? AND state = ?`,
        to,
        at,
        at,
        to,
        at,
        to,
        pauseReason ?? 'manual',
        to,
        to,
        at,
        id,
        accountId,
        from
      );
      // A discarded run is gone, points and all. It used to stay as a hidden
      // row with every GPS point kept in the database; nothing reads a
      // discarded run, so nothing is lost by erasing it here.
      if (result.changes === 1 && to === 'discarded') {
        await eraseRun(id, accountId);
        return true;
      }
      if (result.changes === 1 && to === 'processed') await cleanUp({ id, accountId });
      if (result.changes === 1 && before) {
        const stopwatch = nextStopwatch(before, to, at, pauseReason);
        await database.runAsync(
          'UPDATE recorded_activities SET active_seconds = ?, active_since = ? WHERE id = ? AND account_id = ?',
          stopwatch.activeSeconds,
          stopwatch.activeSince ?? null,
          id,
          accountId
        );
      }
      return result.changes === 1;
    },
    async heartbeat(id: string, accountId: string, at: string): Promise<void> {
      await database.runAsync(
        'UPDATE recorded_activities SET updated_at = CASE WHEN updated_at > ? THEN updated_at ELSE ? END, last_heartbeat_at = CASE WHEN last_heartbeat_at > ? THEN last_heartbeat_at ELSE ? END WHERE id = ? AND account_id = ?',
        at,
        at,
        at,
        at,
        id,
        accountId
      );
    },
    /**
     * Saves points one at a time, in arrival order. Each point is measured from
     * the one saved before it, and Android hands a locked phone's points over in
     * a batch without waiting, so unqueued saves all measured from the same
     * earlier point and counted the time and distance more than once.
     */
    appendSample(id: string, accountId: string, sample: LocationSample): Promise<boolean> {
      const saved = appendQueue.then(() => this.appendSampleInOrder(id, accountId, sample));
      appendQueue = saved.catch(() => undefined);
      return saved;
    },
    /** One point, saved after the one before it; call `appendSample` instead. */
    async appendSampleInOrder(
      id: string,
      accountId: string,
      sample: LocationSample
    ): Promise<boolean> {
      const session = await this.get(id, accountId);
      if (!session || !['active', 'resumed'].includes(session.state)) return false;
      const previousRow = await database.getFirstAsync<RecordedLocationSample>(
        'SELECT recorded_at AS recordedAt, latitude, longitude, accuracy, altitude, disposition, segment_break AS segmentBreak FROM activity_location_samples WHERE activity_id = ? ORDER BY recorded_at DESC LIMIT 1',
        id
      );
      const previous = previousRow && {
        ...previousRow,
        disposition: previousRow.disposition ?? 'usable',
        segmentBreak: Boolean(previousRow.segmentBreak)
      };
      if (
        previous &&
        previous.recordedAt === sample.recordedAt &&
        previous.latitude === sample.latitude &&
        previous.longitude === sample.longitude
      )
        return false;

      if (
        sample.accuracy === null ||
        sample.accuracy < 0 ||
        sample.accuracy > 100 ||
        (sample.altitude !== null && !Number.isFinite(sample.altitude))
      )
        return false;
      if (previous && Date.parse(sample.recordedAt) <= Date.parse(previous.recordedAt))
        return false;
      const weak = sample.accuracy > MAX_SAMPLE_ACCURACY_METERS;
      const elapsed = previous ? elapsedSeconds(previous.recordedAt, sample.recordedAt) : 0;
      // Any clear fix is a point the next one connects to, as `validateTrace`
      // on the server judges each pair on its own: an anchor only starts a new
      // stretch, and a point whose step from the one before was too fast still
      // starts the next one. Counting only 'usable' here made every point after
      // the first weak fix, gap or resume another anchor, and the run stopped
      // adding time and distance for good.
      const previousCanConnect = Boolean(previous) && previous?.disposition !== 'weak-accuracy';
      const segment =
        previousCanConnect && !weak
          ? acceptedSegment(previous ?? undefined, sample)
          : { distanceMeters: 0, durationSeconds: 0 };
      const impossible = Boolean(
        !weak &&
        previousCanConnect &&
        elapsed <= EXCLUDED_GAP_SECONDS &&
        segment.durationSeconds === 0
      );
      const gapAnchor = Boolean(
        !weak && previous && (elapsed > EXCLUDED_GAP_SECONDS || !previousCanConnect)
      );
      const resumeAnchor = Boolean(!weak && session.state === 'resumed');
      // Resume goes before impossible: someone may travel while paused, and
      // that step isn't a GPS spike. A weak point stays weak, since no step
      // touching one counts here or on the server, with or without a pause.
      const disposition: SampleDisposition = weak
        ? 'weak-accuracy'
        : resumeAnchor
          ? 'resume-anchor'
          : impossible
            ? 'impossible-segment'
            : gapAnchor
              ? 'gap-anchor'
              : 'usable';
      const segmentBreak = disposition !== 'usable';
      // The state was read before the awaits above, and a pause or finish can
      // land in between (B67). Both writes check it again, so a late fix
      // never joins a paused or finished run.
      const inserted = await database.runAsync(
        `INSERT OR IGNORE INTO activity_location_samples (activity_id, recorded_at, latitude, longitude,
           accuracy, altitude, disposition, segment_break, heart_rate_bpm, mocked)
         SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM recorded_activities
           WHERE id = ? AND account_id = ? AND state IN ('active', 'resumed'))`,
        id,
        sample.recordedAt,
        sample.latitude,
        sample.longitude,
        sample.accuracy,
        sample.altitude === null ? null : sample.altitude,
        disposition,
        segmentBreak ? 1 : 0,
        storedHeartRate(sample.heartRateBpm),
        sample.mocked === true ? 1 : null,
        id,
        accountId
      );
      if (inserted.changes !== 1) return false;
      const contributes = disposition === 'usable';
      const counted = await database.runAsync(
        "UPDATE recorded_activities SET state = CASE WHEN state = 'resumed' THEN 'active' ELSE state END, distance_meters = distance_meters + ?, duration_seconds = duration_seconds + ?, accepted_samples = accepted_samples + ?, updated_at = CASE WHEN updated_at > ? THEN updated_at ELSE ? END, last_heartbeat_at = CASE WHEN last_heartbeat_at > ? THEN last_heartbeat_at ELSE ? END WHERE id = ? AND account_id = ? AND state IN ('active', 'resumed')",
        contributes ? segment.distanceMeters : 0,
        contributes ? segment.durationSeconds : 0,
        contributes ? 1 : 0,
        sample.recordedAt,
        sample.recordedAt,
        sample.recordedAt,
        sample.recordedAt,
        id,
        accountId
      );
      if (counted.changes !== 1) {
        // Paused or finished between the two writes: take the point back out.
        await database.runAsync(
          'DELETE FROM activity_location_samples WHERE activity_id = ? AND recorded_at = ?',
          id,
          sample.recordedAt
        );
        return false;
      }
      return true;
    },
    /** Legacy unbounded read for non-live callers (upload/recovery keep every sample). */
    async liveSamples(id: string, accountId: string): Promise<RecordedLocationSample[]> {
      const session = await this.get(id, accountId);
      if (!session) return [];
      return committedRead(async () => {
        const rows = await database.getAllAsync<RecordedLocationSample>(
          `SELECT sample.recorded_at AS recordedAt, sample.latitude, sample.longitude, sample.accuracy,
                  sample.altitude, sample.disposition, sample.segment_break AS segmentBreak
           FROM activity_location_samples sample
           WHERE sample.activity_id = ? AND EXISTS (
             SELECT 1 FROM recorded_activities activity
             WHERE activity.id = sample.activity_id AND activity.account_id = ?
           )
           ORDER BY sample.recorded_at ASC`,
          id,
          accountId
        );
        return rows.map((row) => liveSample(session, row));
      });
    },
    /** A bounded, account-owned page for the live screen's incremental projection. */
    async liveSamplePage(
      id: string,
      accountId: string,
      after?: string
    ): Promise<RecordedLocationSample[]> {
      const session = await this.get(id, accountId);
      if (!session) return [];
      return committedRead(async () => {
        // Avoid an OR around the cursor: it prevents SQLite from using the
        // activity_id, recorded_at range index on every live append.
        const cursor = after ?? '';
        const rows = await database.getAllAsync<RecordedLocationSample>(
          `SELECT sample.recorded_at AS recordedAt, sample.latitude, sample.longitude, sample.accuracy,
                  sample.altitude, sample.disposition, sample.segment_break AS segmentBreak
           FROM activity_location_samples sample
           WHERE sample.activity_id = ? AND sample.recorded_at > ?
             AND EXISTS (
               SELECT 1 FROM recorded_activities activity
               WHERE activity.id = sample.activity_id AND activity.account_id = ?
             )
           ORDER BY sample.recorded_at ASC
           LIMIT ?`,
          id,
          cursor,
          accountId,
          LIVE_SAMPLE_PAGE_SIZE
        );
        return rows.map((row) => liveSample(session, row));
      });
    },
    /** Incremental live route reads avoid reparsing the full route every GPS fix. */
    async liveSamplesAfter(
      id: string,
      accountId: string,
      after: string
    ): Promise<RecordedLocationSample[]> {
      const session = await this.get(id, accountId);
      if (!session) return [];
      const rows = await committedRead(() =>
        database.getAllAsync<RecordedLocationSample>(
          `SELECT sample.recorded_at AS recordedAt, sample.latitude, sample.longitude, sample.accuracy,
                sample.altitude, sample.disposition, sample.segment_break AS segmentBreak
         FROM activity_location_samples sample
         WHERE sample.activity_id = ? AND sample.recorded_at > ?
           AND EXISTS (
             SELECT 1 FROM recorded_activities activity
             WHERE activity.id = sample.activity_id AND activity.account_id = ?
           )
         ORDER BY sample.recorded_at ASC`,
          id,
          after,
          accountId
        )
      );
      return rows.map((row) => liveSample(session, row));
    },
    async samples(id: string, accountId: string): Promise<LocationSample[]> {
      const session = await this.get(id, accountId);
      if (!session) return [];
      const rows = await database.getAllAsync<
        Omit<LocationSample, 'mocked' | 'afterPause'> & {
          mocked: number | null;
          disposition: SampleDisposition;
        }
      >(
        'SELECT recorded_at AS recordedAt, latitude, longitude, accuracy, altitude, heart_rate_bpm AS heartRateBpm, mocked, disposition FROM activity_location_samples WHERE activity_id = ? ORDER BY recorded_at ASC',
        id
      );
      // Each mark only when set, so a sample reads exactly as it did before.
      return rows.map(({ mocked, disposition, ...sample }) => ({
        ...sample,
        ...(mocked === 1 ? { mocked: true } : {}),
        ...(session.uploadsAfterPause && disposition === 'resume-anchor'
          ? { afterPause: true }
          : {})
      }));
    },
    async list(accountId: string): Promise<ActivitySession[]> {
      const rows = await database.getAllAsync<Record<string, unknown>>(
        `${sessionSelect} WHERE account_id = ? AND state NOT IN ('prepare', 'acquiring', 'discarded') ORDER BY updated_at DESC`,
        accountId
      );
      return rows.map(rowToSession);
    },
    /**
     * Runs still to upload, so a sync never loads the whole history. `syncing`
     * is included because that is how a run killed mid-upload is found again.
     */
    async listPending(accountId: string): Promise<ActivitySession[]> {
      const rows = await database.getAllAsync<Record<string, unknown>>(
        `${sessionSelect} WHERE account_id = ? AND state IN ('queued', 'failed', 'syncing')
         AND (remote_status IS NULL OR remote_status NOT IN ('rejected', 'deleted', 'derived'))
         ORDER BY updated_at DESC`,
        accountId
      );
      return rows.map(rowToSession);
    },
    async findByRemoteId(
      accountId: string,
      remoteId: string
    ): Promise<ActivitySession | undefined> {
      const row = await database.getFirstAsync<Record<string, unknown>>(
        `${sessionSelect} WHERE account_id = ? AND remote_id = ?`,
        accountId,
        remoteId
      );
      return row ? rowToSession(row) : undefined;
    },
    async rekeyLegacyScopes(accountId: string, legacyScopes: readonly string[]): Promise<number> {
      const scopes = [...new Set(legacyScopes.filter((scope) => scope !== accountId))];
      let moved = 0;
      for (const scope of scopes) {
        const sourceRows = await database.getAllAsync<Record<string, unknown>>(
          `${sessionSelect} WHERE account_id = ? ORDER BY id`,
          scope
        );
        if (!sourceRows.length) continue;
        const sourceChecksum = migrationChecksum(sourceRows.map(rowToSession));
        const result = await database.runAsync(
          'UPDATE recorded_activities SET account_id = ? WHERE account_id = ?',
          accountId,
          scope
        );
        const sourceRemaining = await database.getFirstAsync<{ count: number | string }>(
          'SELECT count(*) AS count FROM recorded_activities WHERE account_id = ?',
          scope
        );
        const destinationRows = await database.getAllAsync<Record<string, unknown>>(
          `${sessionSelect} WHERE account_id = ? ORDER BY id`,
          accountId
        );
        const destinationChecksum = migrationChecksum(
          destinationRows
            .map(rowToSession)
            .filter((row) => sourceRows.some((source) => source.id === row.id))
        );
        if (
          result.changes !== sourceRows.length ||
          Number(sourceRemaining?.count ?? 0) !== 0 ||
          destinationChecksum !== sourceChecksum
        )
          throw new Error(
            'Local activity account-scope migration count/checksum verification failed.'
          );
        moved += result.changes;
      }
      return moved;
    },
    async setRemote(
      id: string,
      accountId: string,
      remoteId: string,
      remoteStatus?: RemoteActivityStatus
    ): Promise<void> {
      await database.runAsync(
        'UPDATE recorded_activities SET remote_id = ?, remote_status = coalesce(?, remote_status), sync_error = NULL WHERE id = ? AND account_id = ?',
        remoteId,
        remoteStatus ?? null,
        id,
        accountId
      );
    },
    /**
     * Re-save a run in its fallback mode after the server refused the one it
     * started with (`runStartFallback`). Only before the run exists remotely:
     * once created, the server's copy holds the mode and this one must match.
     */
    async setRunStart(
      id: string,
      accountId: string,
      start: RunStart,
      refused: 'quest' | 'ghost'
    ): Promise<void> {
      const mode = runStartFields(start);
      await database.runAsync(
        'UPDATE recorded_activities SET run_mode = ?, quest_id = ?, ghost_claim_id = ?, refused_run_mode = ? WHERE id = ? AND account_id = ? AND remote_id IS NULL',
        mode.runMode,
        mode.questId ?? null,
        mode.ghostClaimId ?? null,
        refused,
        id,
        accountId
      );
    },
    async setRemoteStatus(
      id: string,
      accountId: string,
      remoteStatus: RemoteActivityStatus
    ): Promise<void> {
      await database.runAsync(
        'UPDATE recorded_activities SET remote_status = ? WHERE id = ? AND account_id = ?',
        remoteStatus,
        id,
        accountId
      );
    },
    async applyRemoteStatus(
      session: ActivitySession,
      remoteStatus: RemoteActivityStatus
    ): Promise<ActivitySession | undefined> {
      await this.setRemoteStatus(session.id, session.accountId, remoteStatus);
      if (session.state === 'processed' && session.remoteStatus !== remoteStatus)
        await cleanUp(session);
      if (
        ['derived', 'rejected', 'deleted'].includes(remoteStatus) &&
        ['queued', 'failed', 'syncing'].includes(session.state)
      )
        await this.transition(
          session.id,
          session.accountId,
          session.state,
          'processed',
          new Date().toISOString()
        );
      return this.get(session.id, session.accountId);
    },
    async markSyncFailure(
      id: string,
      accountId: string,
      at: string,
      message: string
    ): Promise<void> {
      await database.runAsync(
        "UPDATE recorded_activities SET state = 'failed', updated_at = ?, sync_error = ? WHERE id = ? AND account_id = ?",
        at,
        message.slice(0, 160),
        id,
        accountId
      );
    },
    async remove(id: string, accountId: string): Promise<void> {
      await eraseRun(id, accountId);
    },
    async clearAccount(accountId: string): Promise<void> {
      await this.safety.clearAccount(accountId);
      await database.runAsync('DELETE FROM recorded_activities WHERE account_id = ?', accountId);
    }
  };
};

export type ActivityRecorder = ReturnType<typeof createActivityRecorder>;
