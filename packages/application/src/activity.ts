import { createHash } from 'node:crypto';
import { canonicalJson, type ActivityChunkRequest } from '@runsphere/contracts';
import { withTransaction, type Database } from '@runsphere/db';
import {
  assessRunIntegrity,
  type RunIntegrityAssessment,
  computeRunMetrics,
  detectLoopClaim,
  duplicateDecision,
  isRunSource,
  runMetricsForContract,
  type RunSource
} from '@runsphere/domain';
import { PRIVACY_ZONE_LINE_MARGIN_METRES, zoneClippedRouteSql } from './privacy-zone-clip.js';

type Queryable = Pick<Database, 'query'>;

/** A payload-free hint to check the activity.finalized outbox after commit. */
export const ACTIVITY_FINALIZED_CHANNEL = 'runsphere_activity_finalized';

export interface TracePoint {
  latitude: number;
  longitude: number;
  recordedAt: string;
  accuracyMeters?: number;
  mocked?: boolean;
  altitudeMeters?: number;
  /** First point after a pause: the step into it doesn't count. */
  afterPause?: boolean;
  /** From a watch or band (ADR-0020); the runner's own, in their metrics only. */
  heartRateBpm?: number;
}
interface ZoneProvenance {
  id: string;
  geometry_version: number;
}

export const chunkHash = (chunk: ActivityChunkRequest) =>
  createHash('sha256').update(canonicalJson(chunk)).digest('hex');
const radians = (degrees: number) => degrees * (Math.PI / 180);
export const distanceMeters = (a: TracePoint, b: TracePoint) => {
  const earth = 6_371_000;
  const lat = radians(b.latitude - a.latitude);
  const lon = radians(b.longitude - a.longitude);
  const x =
    Math.sin(lat / 2) ** 2 +
    Math.cos(radians(a.latitude)) * Math.cos(radians(b.latitude)) * Math.sin(lon / 2) ** 2;
  return 2 * earth * Math.asin(Math.sqrt(x));
};
export interface ValidationOutput {
  activeDurationSeconds: number;
  distanceMeters: number;
  acceptedPointCount: number;
  rejectedPointCount: number;
  rejectedGapCount: number;
}

/** Worse than this, a fix is ignored: by run checks here and by Turf claims (B66). */
export const maximumAcceptedAccuracyMeters = 50;
const maximumContinuousGapSeconds = 60;
const maximumMovementMetersPerSecond = 25_000 / 3_600;

const isAccurate = (point: TracePoint): boolean =>
  (point.accuracyMeters ?? maximumAcceptedAccuracyMeters) <= maximumAcceptedAccuracyMeters;

type Step =
  | { kind: 'counted'; seconds: number; meters: number }
  | { kind: 'rejected_gap' }
  | { kind: 'not_counted' };

const classifyStep = (prior: TracePoint, current: TracePoint): Step => {
  if (current.afterPause || !isAccurate(prior) || !isAccurate(current))
    return { kind: 'not_counted' };
  const seconds = (Date.parse(current.recordedAt) - Date.parse(prior.recordedAt)) / 1_000;
  const meters = distanceMeters(prior, current);
  if (
    !Number.isFinite(seconds) ||
    seconds <= 0 ||
    seconds > maximumContinuousGapSeconds ||
    meters / seconds > maximumMovementMetersPerSecond
  )
    return { kind: 'rejected_gap' };
  return { kind: 'counted', seconds, meters };
};

/**
 * Builds the activity totals from accepted validation segments. Time while paused,
 * invalid, or separated by a rejected gap never contributes to active duration.
 */
export const validateTrace = (points: TracePoint[]): ValidationOutput => {
  let activeDurationSeconds = 0;
  let distance = 0;
  let rejectedGapCount = 0;
  for (let index = 1; index < points.length; index += 1) {
    const step = classifyStep(points[index - 1]!, points[index]!);
    if (step.kind === 'rejected_gap') rejectedGapCount += 1;
    if (step.kind !== 'counted') continue;
    activeDurationSeconds += step.seconds;
    distance += step.meters;
  }
  const acceptedPointCount = points.filter(isAccurate).length;
  return {
    activeDurationSeconds,
    distanceMeters: distance,
    acceptedPointCount,
    rejectedPointCount: points.length - acceptedPointCount,
    rejectedGapCount
  };
};

/** Lines that can be shared: joined only by validation-counted steps. */
export const routeSegmentsFor = (
  points: readonly TracePoint[],
  kept: ReadonlySet<number>
): TracePoint[][] => {
  const segments: TracePoint[][] = [];
  let current: TracePoint[] = [];
  const close = () => {
    if (current.length >= 2) segments.push(current);
    current = [];
  };
  for (const [index, point] of points.entries()) {
    if (!kept.has(index)) {
      close();
      continue;
    }
    const prior = points[index - 1];
    if (current.length > 0 && prior && classifyStep(prior, point).kind !== 'counted') close();
    current.push(point);
  }
  close();
  return segments;
};
export const summarize = (points: TracePoint[], validation = validateTrace(points)) => {
  return {
    distanceMeters: validation.distanceMeters,
    durationSeconds: validation.activeDurationSeconds,
    pointCount: validation.acceptedPointCount,
    rejectedPointCount: validation.rejectedPointCount,
    rejectedGapCount: validation.rejectedGapCount,
    privacyTrimmed: false
  };
};
/**
 * The most points one run may carry: about 16 hours at one a second, well
 * past any real run. Upload limits allow far more (10,000 chunks of 500), and
 * validation, privacy trimming and claiming all hold every point in memory at
 * once, so one oversized upload could stall or crash the worker. A run over
 * the limit is rejected with a reason before its points are loaded.
 */
export const MAX_RUN_POINTS = 60_000;

/**
 * The most one run's chunks may hold in total, as stored JSON. Sixty thousand
 * points come to about 12 MiB, so a real run never comes near this; without it
 * one run could store 10,000 chunks of 1 MiB until the 30-day purge.
 */
export const MAX_RUN_UPLOAD_BYTES = 24 * 1_048_576;

export const countPoints = async (db: Queryable, activityId: string): Promise<number> => {
  const counted = await db.query<{ points: string }>(
    `SELECT coalesce(sum(jsonb_array_length(payload->'points')), 0)::text AS points
     FROM activity_chunks WHERE activity_id = $1`,
    [activityId]
  );
  return Number(counted.rows[0]?.points ?? 0);
};

export const loadPoints = async (db: Queryable, activityId: string): Promise<TracePoint[]> => {
  const chunks = await db.query<{ payload: ActivityChunkRequest }>(
    'SELECT payload FROM activity_chunks WHERE activity_id = $1 ORDER BY sequence',
    [activityId]
  );
  return chunks.rows.flatMap((chunk) => chunk.payload.points);
};

/** One finding set per run, shared by upload processing and older runs claimed later. */
export const recordIntegrityFlag = async (
  database: Queryable,
  activityId: string,
  accountId: string,
  integrity: RunIntegrityAssessment
) => {
  if (integrity.verdict !== 'clean') {
    await database.query(
      `INSERT INTO run_integrity_flags (activity_id, account_id, verdict, findings,
             peak_speed_mps, average_speed_mps, distance_metres, straightness)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
           ON CONFLICT (activity_id) DO NOTHING`,
      [
        activityId,
        accountId,
        integrity.verdict,
        integrity.findings,
        integrity.peakSpeedMps,
        integrity.averageSpeedMps,
        integrity.distanceMetres,
        Math.min(1, Math.max(0, integrity.straightness))
      ]
    );
  }
};

/**
 * Validate, privacy-trim and derive one finalized activity.
 *
 * All of it happens in one transaction with the submission row locked (B9):
 * previously four separate writes meant a crash between them left
 * derivations behind with the status still `validating`, and a retry then
 * duplicated `activity_validation_runs`. Now a failure rolls everything back,
 * the outbox retry starts clean, and once committed the status is no longer
 * `validating`, so a replay is a no-op.
 */
export const processActivity = async (db: Database, activityId: string): Promise<void> =>
  withTransaction(db, (client) => deriveActivity(client, activityId));

const deriveActivity = async (db: Queryable, activityId: string): Promise<void> => {
  const owner = await db.query<{ account_id: string }>(
    `SELECT account_id FROM activity_submissions
     WHERE id = $1 AND status = 'validating' AND deleted_at IS NULL`,
    [activityId]
  );
  if (!owner.rows[0]) return;
  // A concurrent copy must see which run was derived before it checks for
  // duplicates. Lock the account before taking any submission row locks.
  await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [
    `activity-derivation:${owner.rows[0].account_id}`
  ]);
  // Keep the parent-before-submission row-lock hierarchy used by claims and
  // deletes. The advisory gate above remains first for duplicate settlement;
  // both claim and derivation take it before this account row.
  await db.query('SELECT 1 FROM accounts WHERE id = $1 FOR KEY SHARE', [owner.rows[0].account_id]);
  const activity = await db.query<{
    account_id: string;
    source_checksum: string;
    source: string;
    run_mode: string | null;
  }>(
    `SELECT account_id, source_checksum, source, run_mode FROM activity_submissions
     WHERE id = $1 AND status = $2 AND deleted_at IS NULL
     FOR UPDATE`,
    [activityId, 'validating']
  );
  if (!activity.rows[0]) return;
  if ((await countPoints(db, activityId)) > MAX_RUN_POINTS) {
    await db.query(
      `UPDATE activity_submissions SET status = 'rejected', processed_at = now(),
         rejection_reason = 'too_long',
         validation_errors = '["This run has more location points than one run can carry."]'::jsonb
       WHERE id = $1 AND status = 'validating'`,
      [activityId]
    );
    return;
  }
  const points = await loadPoints(db, activityId);
  if (points.length === 0) {
    // Chunks always carry at least one point, so an empty trace means they
    // were removed before validation ran (retention purge, or a race with
    // deletion). It used to return here and leave the run in `validating`
    // forever (B8); it is now a terminal, explained rejection the app shows.
    await db.query(
      `UPDATE activity_submissions SET status = 'rejected', processed_at = now(),
         rejection_reason = 'no_points',
         validation_errors = '["No location points were available to validate."]'::jsonb
       WHERE id = $1 AND status = 'validating'`,
      [activityId]
    );
    return;
  }
  const span = runSpan(points);
  if (span) {
    const source: RunSource = isRunSource(activity.rows[0].source)
      ? activity.rows[0].source
      : 'phone';
    const duplicate = await settleDuplicates(db, {
      id: activityId,
      accountId: activity.rows[0].account_id,
      source,
      ...span
    });
    if (duplicate) return;
  }
  const candidate = JSON.stringify({
    type: 'MultiPoint',
    coordinates: points.map((point) => [point.longitude, point.latitude])
  });
  // A zone is the circle of `radius_meters` (200 m) round its centre, as the
  // app tells the runner. Measuring 200 m out from `geometry`, which is that
  // circle already, trimmed to about 400 m (review, 2026-12-07; v2). Runs
  // derived before stay trimmed at the wider reach.
  const trim = await db.query<{ kept_indexes: number[]; applied_zones: ZoneProvenance[] }>(
    `WITH input AS (SELECT ST_SetSRID(ST_GeomFromGeoJSON($1), 4326) AS points),
      numbered AS (SELECT dumped.geom AS point, (dumped.path)[1] - 1 AS point_index FROM input CROSS JOIN LATERAL ST_DumpPoints(points) AS dumped),
      removed AS (
        SELECT numbered.point_index, zone.id, zone.geometry_version
        FROM numbered JOIN privacy_zones zone ON zone.account_id = $2
        WHERE ST_DWithin(numbered.point::geography, zone.center::geography, zone.radius_meters)
      )
      SELECT coalesce(array_agg(numbered.point_index ORDER BY numbered.point_index) FILTER (WHERE removed.point_index IS NULL), ARRAY[]::integer[]) AS kept_indexes,
        coalesce(jsonb_agg(DISTINCT jsonb_build_object('id', removed.id, 'geometryVersion', removed.geometry_version)) FILTER (WHERE removed.id IS NOT NULL), '[]'::jsonb) AS applied_zones
      FROM numbered LEFT JOIN removed ON removed.point_index = numbered.point_index`,
    [candidate, activity.rows[0].account_id]
  );
  const rawIndexes = trim.rows[0]?.kept_indexes ?? [];
  const indexes = Array.isArray(rawIndexes)
    ? rawIndexes
    : String(rawIndexes).replace(/[{}]/g, '').split(',').filter(Boolean);
  const keptIndexes = new Set(indexes.map(Number));
  const routeSegments = routeSegmentsFor(points, keptIndexes);
  const clipped = await db.query<{
    route: string | null;
    segment_count: number;
    crossed_zones: ZoneProvenance[];
  }>(
    `WITH input AS (SELECT CASE WHEN $1::text IS NULL THEN NULL
         ELSE ST_SetSRID(ST_GeomFromGeoJSON($1::text), 4326) END AS route),
      clipped AS (SELECT ${zoneClippedRouteSql('input.route', '$2::uuid')} AS route FROM input)
     SELECT ST_AsGeoJSON(clipped.route) AS route,
       coalesce(ST_NumGeometries(clipped.route), 0)::integer AS segment_count,
       coalesce((SELECT jsonb_agg(jsonb_build_object('id', zone.id, 'geometryVersion', zone.geometry_version))
         FROM privacy_zones zone, input
         WHERE zone.account_id = $2::uuid
           AND ST_DWithin(input.route::geography, zone.center::geography,
             zone.radius_meters + ${PRIVACY_ZONE_LINE_MARGIN_METRES})), '[]'::jsonb) AS crossed_zones
     FROM clipped`,
    [
      routeSegments.length
        ? JSON.stringify({
            type: 'MultiLineString',
            coordinates: routeSegments.map((segment) =>
              segment.map((point) => [point.longitude, point.latitude])
            )
          })
        : null,
      activity.rows[0].account_id
    ]
  );
  const route = clipped.rows[0]?.route ?? null;
  const segmentCount = clipped.rows[0]?.segment_count ?? 0;
  const appliedZones = [...(trim.rows[0]?.applied_zones ?? [])];
  for (const zone of clipped.rows[0]?.crossed_zones ?? [])
    if (!appliedZones.some((applied) => applied.id === zone.id)) appliedZones.push(zone);
  // Record suspicious traces even if the runner never tries to claim ground.
  // This is advisory for the run itself and never changes its saved status.
  const accuratePoints = points.filter(isAccurate).map((point) => ({
    latitude: point.latitude,
    longitude: point.longitude,
    at: new Date(point.recordedAt),
    ...(point.mocked === true ? { mocked: true } : {})
  }));
  const integrity = assessRunIntegrity(accuratePoints);
  await recordIntegrityFlag(db, activityId, activity.rows[0].account_id, integrity);
  const validation = validateTrace(points);
  const summary = {
    ...summarize(points, validation),
    // Detect once on the same accurate fixes as the claim endpoint, including
    // loops closed before the finish. Never store an untrimmed outline here.
    // Ownership, privacy and season checks still run at claim time.
    ...(activity.rows[0].run_mode === 'turf' && activity.rows[0].source === 'phone'
      ? {
          loopDetected:
            integrity.verdict !== 'rejected' && 'claim' in detectLoopClaim(accuratePoints)
        }
      : {}),
    privacyTrimmed: keptIndexes.size !== points.length || appliedZones.length > 0
  };
  await db.query(
    `INSERT INTO activity_derivations (activity_id, shareable_route, source_checksum, route_checksum, policy_version, algorithm_version, applied_zone_ids, applied_zones, removed_point_count, outcome)
     SELECT $1, CASE WHEN $2::jsonb IS NULL THEN NULL ELSE ST_SetSRID(ST_GeomFromGeoJSON($2), 4326) END,
       $3, $4, 'm2-privacy-200m', 'm2-canonical-v2', $5::uuid[], $6::jsonb, $7, $8
     WHERE EXISTS (SELECT 1 FROM activity_submissions WHERE id = $1 AND status = 'validating' AND deleted_at IS NULL)
     ON CONFLICT (activity_id) DO NOTHING`,
    [
      activityId,
      route,
      activity.rows[0].source_checksum,
      createHash('sha256')
        .update(route ?? '')
        .digest('hex'),
      appliedZones.map((zone) => zone.id),
      JSON.stringify(appliedZones),
      points.length - keptIndexes.size,
      route ? 'trimmed' : 'no-shareable-route'
    ]
  );
  await db.query(
    `INSERT INTO activity_validation_outputs
      (activity_id, active_duration_seconds, distance_meters, accepted_point_count, rejected_point_count, rejected_gap_count, validation_algorithm_version)
     VALUES ($1, $2, $3, $4, $5, $6, 'product-core-validation-v1')
     ON CONFLICT (activity_id) DO NOTHING`,
    [
      activityId,
      Math.round(validation.activeDurationSeconds),
      validation.distanceMeters,
      validation.acceptedPointCount,
      validation.rejectedPointCount,
      validation.rejectedGapCount
    ]
  );
  await db.query(
    `INSERT INTO activity_validation_runs
      (activity_id, source_checksum, validation_policy_version, validation_algorithm_version, outcome,
       accepted_segment_count, excluded_gap_seconds, details)
     VALUES ($1, $2, 'm2-privacy-200m', 'product-core-validation-v1', $3, $4, $5, $6::jsonb)`,
    [
      activityId,
      activity.rows[0].source_checksum,
      route ? 'accepted' : 'partial',
      segmentCount,
      validation.rejectedGapCount * maximumContinuousGapSeconds,
      JSON.stringify({
        acceptedPointCount: validation.acceptedPointCount,
        rejectedPointCount: validation.rejectedPointCount,
        rejectedGapCount: validation.rejectedGapCount,
        removedPointCount: points.length - keptIndexes.size
      })
    ]
  );
  await writeActivityMetrics(db, activityId, points);
  await db.query(
    `UPDATE activity_submissions SET status = $1, processed_at = now(), summary = $2,
       run_started_at = $4, run_ended_at = $5
     WHERE id = $3 AND status = 'validating' AND deleted_at IS NULL`,
    ['derived', JSON.stringify(summary), activityId, span?.startedAt ?? null, span?.endedAt ?? null]
  );
};

/** When a run really happened: its earliest and latest recorded point. */
export const runSpan = (
  points: readonly TracePoint[]
): { startedAt: Date; endedAt: Date } | undefined => {
  let first = Infinity;
  let last = -Infinity;
  for (const point of points) {
    const at = Date.parse(point.recordedAt);
    if (!Number.isFinite(at)) continue;
    if (at < first) first = at;
    if (at > last) last = at;
  }
  return Number.isFinite(first)
    ? { startedAt: new Date(first), endedAt: new Date(last) }
    : undefined;
};

export const DUPLICATE_RUN_MESSAGE = 'You already have this run from another device or file.';

/**
 * Keep one copy of a run recorded twice, such as on the phone and on a watch
 * (ADR-0020). Returns true when the run being derived is the copy that gives
 * way: it's then rejected as a duplicate, with its points kept for the usual
 * 30 days so the choice can be reversed. When it's the better copy, the older
 * ones are rejected instead (`duplicateDecision` decides which).
 *
 * Two phone runs are never compared: the app records one run at a time, and
 * this must not change what an existing phone run does. Runs derived before
 * migration 070 have no span and are never compared either.
 */
const settleDuplicates = async (
  db: Queryable,
  run: { id: string; accountId: string; source: RunSource; startedAt: Date; endedAt: Date }
): Promise<boolean> => {
  const others = await db.query<{
    id: string;
    source: string;
    run_started_at: Date;
    run_ended_at: Date;
    claimed: boolean;
  }>(
    `SELECT submission.id, submission.source, submission.run_started_at, submission.run_ended_at,
       EXISTS (SELECT 1 FROM territory_claims claim WHERE claim.activity_id = submission.id) AS claimed
     FROM activity_submissions submission
     WHERE submission.account_id = $1 AND submission.id <> $2
       AND submission.status = 'derived' AND submission.deleted_at IS NULL
       AND submission.run_started_at < $4 AND submission.run_ended_at > $3
       AND ($5 <> 'phone' OR submission.source <> 'phone')`,
    [run.accountId, run.id, run.startedAt, run.endedAt, run.source]
  );
  if (others.rows.length === 0) return false;
  const decision = duplicateDecision(
    run,
    others.rows.map((row) => ({
      id: row.id,
      source: isRunSource(row.source) ? row.source : 'phone',
      startedAt: new Date(row.run_started_at),
      endedAt: new Date(row.run_ended_at),
      claimed: row.claimed
    }))
  );
  const reject = async (ids: readonly string[], from: string) =>
    db.query(
      `WITH rejected AS (
         UPDATE activity_submissions SET status = 'rejected', processed_at = now(),
           rejection_reason = 'duplicate', validation_errors = $2::jsonb
         WHERE id = ANY($1::uuid[]) AND status = $3 AND deleted_at IS NULL
         RETURNING id
       )
       DELETE FROM activity_metrics metrics USING rejected
       WHERE metrics.activity_id = rejected.id`,
      [ids, JSON.stringify([DUPLICATE_RUN_MESSAGE]), from]
    );
  if (decision.keep === 'existing') {
    await reject([run.id], 'validating');
    return true;
  }
  if ('replaces' in decision) await reject(decision.replaces, 'derived');
  return false;
};

/**
 * Compute and store a run's metrics (M9 9.9) from its raw points.
 *
 * Runs inside the derivation transaction, and by the backfill (9.10) for runs
 * derived before metrics existed. A row is replaced only by a newer
 * `metricsVersion`, so a replay is a no-op and old code never overwrites new
 * numbers. The metrics carry no coordinates (see `run-metrics.ts`).
 */
export const writeActivityMetrics = async (
  db: Queryable,
  activityId: string,
  points: readonly TracePoint[]
): Promise<void> => {
  const metrics = runMetricsForContract(computeRunMetrics(points));
  await db.query(
    `INSERT INTO activity_metrics (activity_id, metrics_version, metrics, moving_seconds, elevation_gain_meters)
     VALUES ($1, $2, $3::jsonb, $4, $5)
     ON CONFLICT (activity_id) DO UPDATE SET metrics_version = EXCLUDED.metrics_version,
       metrics = EXCLUDED.metrics, moving_seconds = EXCLUDED.moving_seconds,
       elevation_gain_meters = EXCLUDED.elevation_gain_meters, computed_at = now()
     WHERE activity_metrics.metrics_version < EXCLUDED.metrics_version`,
    [
      activityId,
      metrics.metricsVersion,
      JSON.stringify(metrics),
      metrics.movingSeconds,
      metrics.elevation?.gainMeters ?? null
    ]
  );
};
