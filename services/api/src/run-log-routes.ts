import type { FastifyInstance } from 'fastify';
import {
  ActivityAuthorizationHeadersSchema,
  ErrorResponseSchema,
  ProfileRunsResponseSchema,
  ProfileTrainingResponseSchema,
  TRAINING_WEEKS,
  type ProfileTrainingResponse,
  RUN_LOG_PAGE_SIZE,
  RunLogQuerySchema,
  RunLogResponseSchema,
  UsernameParamsSchema,
  type RunLogItem,
  type RunMode
} from '@runsphere/contracts';
import type { Database } from '@runsphere/db';
import { routeThumbnail, trimRouteEnds } from '@runsphere/domain';
import { requireAccount } from './auth-routes.js';
import { sourceResponse } from './activity-routes.js';
import { zoneClippedRouteSql } from './privacy-zone-clip.js';
import { PROFILE_SELECT, canSeeProfile, type ProfileRow } from './social-identity-routes.js';
import { kolkataDate, normalizeUsername, weeklyPeriodStart } from '@runsphere/domain';

/**
 * The run log (M9 9.13): counted runs, newest first, 20 a page.
 *
 * Only `derived` runs are listed. A run still uploading or being checked lives
 * on the phone, which already shows it; a run that didn't count is the
 * runner's business and never appears in a log someone else could read.
 *
 * `runLogPage` is shared with the profile run log (9.14), which passes the
 * viewer rules from the runner's privacy settings (ADR-0015). The owner's own
 * log uses `OWNER_VIEW`: start times shown, route shown, ends not trimmed.
 * Either way the route is the privacy-trimmed shareable route: zones are
 * always cut, for everyone, the owner included.
 */

export interface RunLogView {
  showStartTimes: boolean;
  showRoute: boolean;
  /** Metres cut from each end of the route, on top of privacy zones. */
  trimEndsMetres: number;
  /**
   * The watch or app an imported run came from. Only the owner sees it: the
   * badge tells others a run came from elsewhere, not which watch they wear.
   */
  showSourceDevice: boolean;
}

export const OWNER_VIEW: RunLogView = {
  showStartTimes: true,
  showRoute: true,
  trimEndsMetres: 0,
  showSourceDevice: true
};

/** "Hide start and finish" cuts this much from each end for viewers (ADR-0015). */
export const TRIM_START_FINISH_METRES = 200;

interface RunSettingsRow {
  runs_visibility: 'everyone' | 'friends' | 'only_me';
  show_route_maps: boolean;
  show_start_times: boolean;
  trim_start_finish: boolean;
}

/**
 * What `reader` may see of a runner's runs, or `hidden` when nothing. The
 * caller has already checked the profile itself is visible, which covers
 * blocks both ways (`canSeeProfile`).
 */
export const runLogViewFor = (
  relationship: ProfileRow['relationship'],
  settings: RunSettingsRow
): RunLogView | 'hidden' => {
  if (relationship === 'self') return OWNER_VIEW;
  const allowed =
    settings.runs_visibility === 'everyone' ||
    (settings.runs_visibility === 'friends' && relationship === 'friend');
  if (!allowed) return 'hidden';
  return {
    showStartTimes: settings.show_start_times,
    showRoute: settings.show_route_maps,
    trimEndsMetres: settings.trim_start_finish ? TRIM_START_FINISH_METRES : 0,
    showSourceDevice: false
  };
};

interface Cursor {
  createdAt: string;
  id: string;
}

const encodeCursor = (cursor: Cursor) =>
  Buffer.from(JSON.stringify([cursor.createdAt, cursor.id])).toString('base64url');

/** Undefined for a cursor this server didn't write. */
export const decodeCursor = (value: string): Cursor | undefined => {
  try {
    const parsed = JSON.parse(Buffer.from(value, 'base64url').toString('utf8')) as unknown;
    if (!Array.isArray(parsed) || parsed.length !== 2) return undefined;
    const [createdAt, id] = parsed as unknown[];
    if (typeof createdAt !== 'string' || Number.isNaN(Date.parse(createdAt))) return undefined;
    if (typeof id !== 'string' || !/^[0-9a-f-]{36}$/i.test(id)) return undefined;
    return { createdAt, id };
  } catch {
    return undefined;
  }
};

interface RunLogRow {
  id: string;
  created_at: Date;
  cursor_at: string;
  started_at: Date;
  started_on: string;
  summary: { distanceMeters?: number; durationSeconds?: number } | null;
  run_mode: RunMode | null;
  source: string | null;
  source_device: string | null;
  moving_seconds: number | null;
  moving_pace: number | null;
  elevation_gain_meters: number | null;
  route: { type: string; coordinates: unknown } | null;
  claimed_area_sqm: number | null;
  quest_completed: boolean | null;
  quest_title: string | null;
  ghost_won: boolean | null;
}

const routeLines = (route: RunLogRow['route']): [number, number][][] | null => {
  if (!route || !Array.isArray(route.coordinates)) return null;
  if (route.type === 'MultiLineString') return route.coordinates as [number, number][][];
  if (route.type === 'LineString') return [route.coordinates as [number, number][]];
  return null;
};

const itemFrom = (row: RunLogRow, view: RunLogView): RunLogItem => {
  const distanceMeters = Number(row.summary?.distanceMeters ?? 0);
  const durationSeconds = Number(row.summary?.durationSeconds ?? 0);
  const pace =
    row.moving_pace !== null
      ? Number(row.moving_pace)
      : distanceMeters > 0
        ? Math.round((durationSeconds / distanceMeters) * 10_000) / 10
        : null;
  let lines = view.showRoute ? routeLines(row.route) : null;
  if (lines && view.trimEndsMetres > 0) lines = trimRouteEnds(lines, view.trimEndsMetres);
  const result: RunLogItem['result'] = {};
  if (row.claimed_area_sqm !== null) result.claimedAreaSqm = Number(row.claimed_area_sqm);
  if (row.run_mode === 'quest') {
    result.questCompleted = Boolean(row.quest_completed);
    if (row.quest_title) result.questTitle = row.quest_title;
  }
  if (row.run_mode === 'ghost') result.ghostWon = Boolean(row.ghost_won);
  const { source, sourceDevice } = sourceResponse(row);
  return {
    id: row.id,
    startedOn: row.started_on,
    ...(view.showStartTimes ? { startedAt: new Date(row.started_at).toISOString() } : {}),
    distanceMeters,
    durationSeconds,
    movingSeconds: row.moving_seconds === null ? null : Number(row.moving_seconds),
    paceSecondsPerKm: pace,
    elevationGainMeters:
      row.elevation_gain_meters === null ? null : Number(row.elevation_gain_meters),
    ...(row.run_mode ? { runMode: row.run_mode } : {}),
    ...(source ? { source } : {}),
    ...(view.showSourceDevice && sourceDevice ? { sourceDevice } : {}),
    result,
    route: lines ? routeThumbnail(lines) : null
  };
};

// Keep chart dates and run cards on the same calendar day for delayed imports.
const runStartedAtSql = `CASE WHEN submission.source <> 'phone' AND submission.run_started_at IS NOT NULL
  THEN submission.run_started_at ELSE coalesce(submission.client_started_at, submission.created_at) END`;

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

export async function profileTraining(
  database: Pick<Database, 'query'>,
  accountId: string,
  now: Date
): Promise<ProfileTrainingResponse> {
  const first = weeklyPeriodStart(now).getTime() - (TRAINING_WEEKS - 1) * WEEK_MS;
  // Older runs contribute to the personal best in a single extra group.
  // No GPS points, route shapes or paginated run cards are loaded here.
  const result = await database.query<{
    week: string | null;
    metres: number;
    seconds: number;
    runs: number;
    best: number | null;
  }>(
    `SELECT CASE WHEN timing.started_at >= $2::timestamptz
       THEN to_char(date_trunc('week', timing.started_at AT TIME ZONE 'Asia/Kolkata'), 'YYYY-MM-DD')
       END AS week,
       coalesce(sum((submission.summary->>'distanceMeters')::double precision), 0) AS metres,
       coalesce(sum((submission.summary->>'durationSeconds')::double precision), 0) AS seconds,
       count(*)::integer AS runs,
       min(nullif((jsonb_path_query_first(metrics.metrics,
         '$.bestEfforts[*] ? (@.key == "5k").seconds'))::double precision, 0)) AS best
     FROM activity_submissions submission
     CROSS JOIN LATERAL (SELECT ${runStartedAtSql} AS started_at) timing
     JOIN activity_derivations derivation ON derivation.activity_id = submission.id
     LEFT JOIN activity_metrics metrics ON metrics.activity_id = submission.id
     WHERE submission.account_id = $1 AND submission.status = 'derived'
       AND submission.deleted_at IS NULL AND timing.started_at <= $3
     GROUP BY 1`,
    [accountId, new Date(first), now]
  );
  const byWeek = new Map(result.rows.map((row) => [row.week, row]));
  const best = result.rows.flatMap((row) => (row.best === null ? [] : [row.best]));
  return {
    weeks: Array.from({ length: TRAINING_WEEKS }, (_, i) => {
      const startsOn = kolkataDate(new Date(first + i * WEEK_MS));
      const row = byWeek.get(startsOn);
      return {
        startsOn,
        distanceMeters: row?.metres ?? 0,
        activeSeconds: row?.seconds ?? 0,
        runCount: row?.runs ?? 0
      };
    }),
    best5kSeconds: best.length ? Math.min(...best) : null
  };
}

export const runLogPage = async (
  database: Pick<Database, 'query'>,
  accountId: string,
  cursor: Cursor | undefined,
  view: RunLogView,
  size: number = RUN_LOG_PAGE_SIZE
): Promise<{ data: RunLogItem[]; nextCursor: string | null }> => {
  const rows = await database.query<RunLogRow>(
    `SELECT submission.id, submission.created_at,
       -- The cursor carries the full microseconds. A JavaScript Date keeps only
       -- milliseconds, and a cursor cut to them skipped any run created later
       -- in the same millisecond as the last one on the page.
       to_char(timing.listed_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')
         AS cursor_at,
       timing.started_at,
       to_char(timing.started_at AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD') AS started_on,
       submission.summary, submission.run_mode, submission.source, submission.source_device,
       metrics.moving_seconds, metrics.elevation_gain_meters,
       (metrics.metrics->>'movingPaceSecondsPerKm')::double precision AS moving_pace,
       -- A thumbnail needs the shape, not every GPS point: simplified to about
       -- 2 m before it leaves the database. Trimming the ends afterwards
       -- measures along the simplified line, which is never longer than the
       -- real one, so the trim covers at least as much of the real route.
       -- Then cut by the runner's zones as they are now, after simplifying, so
       -- a zone added since the run hides it too and no vertex lands in one.
       ST_AsGeoJSON(${zoneClippedRouteSql(
         'ST_Simplify(derivation.shareable_route, 0.00002, true)',
         'submission.account_id'
       )})::jsonb AS route,
       (SELECT claim.area_sqm FROM territory_claims claim WHERE claim.activity_id = submission.id
         ORDER BY claim.claimed_at LIMIT 1) AS claimed_area_sqm,
       EXISTS (SELECT 1 FROM quest_completions completion
         WHERE completion.activity_submission_id = submission.id) AS quest_completed,
       quest.title AS quest_title,
       EXISTS (SELECT 1 FROM territory_claims raced
         JOIN territory_claims mine ON mine.id = raced.released_to_claim_id
         WHERE raced.id = submission.ghost_claim_id AND mine.activity_id = submission.id) AS ghost_won
     FROM activity_submissions submission
     -- A phone run is uploaded as it finishes, so its upload time places it.
     -- A run from a file or a watch can arrive months later (ADR-0020): it is
     -- dated and placed by its own first point, or last year's run would sit
     -- under "This week".
     CROSS JOIN LATERAL (SELECT
       CASE WHEN submission.source <> 'phone' AND submission.run_started_at IS NOT NULL
         THEN submission.run_started_at ELSE submission.created_at END AS listed_at,
       ${runStartedAtSql} AS started_at
     ) timing
     JOIN activity_derivations derivation ON derivation.activity_id = submission.id
     LEFT JOIN activity_metrics metrics ON metrics.activity_id = submission.id
     LEFT JOIN quest_versions quest ON quest.id = submission.quest_version_id
     WHERE submission.account_id = $1 AND submission.status = 'derived'
       AND submission.deleted_at IS NULL
       AND ($2::timestamptz IS NULL OR (timing.listed_at, submission.id) < ($2::timestamptz, $3::uuid))
     ORDER BY timing.listed_at DESC, submission.id DESC
     LIMIT $4`,
    [accountId, cursor?.createdAt ?? null, cursor?.id ?? null, size + 1]
  );
  const page = rows.rows.slice(0, size);
  const last = page[page.length - 1];
  return {
    data: page.map((row) => itemFrom(row, view)),
    nextCursor:
      rows.rows.length > size && last
        ? encodeCursor({ createdAt: last.cursor_at, id: last.id })
        : null
  };
};

export const registerRunLogRoutes = ({
  routes,
  database,
  authSecret
}: {
  routes: FastifyInstance;
  database?: Database | undefined;
  authSecret: string;
}): void => {
  routes.get(
    '/v1/runs/training',
    {
      schema: {
        headers: ActivityAuthorizationHeadersSchema,
        response: {
          200: ProfileTrainingResponseSchema,
          401: ErrorResponseSchema,
          503: ErrorResponseSchema
        }
      }
    },
    async (request, reply) => {
      if (!database) return reply.code(503).send({ message: 'Service unavailable' });
      const accountId = requireAccount(request, reply, authSecret);
      if (!accountId) return;
      return profileTraining(database, accountId, new Date());
    }
  );

  routes.get<{ Querystring: { cursor?: string; limit?: number } }>(
    '/v1/runs',
    {
      schema: {
        headers: ActivityAuthorizationHeadersSchema,
        querystring: RunLogQuerySchema,
        response: {
          200: RunLogResponseSchema,
          400: ErrorResponseSchema,
          401: ErrorResponseSchema,
          503: ErrorResponseSchema
        }
      }
    },
    async (request, reply) => {
      if (!database) return reply.code(503).send({ message: 'Service unavailable' });
      const accountId = requireAccount(request, reply, authSecret);
      if (!accountId) return;
      const cursor = request.query.cursor ? decodeCursor(request.query.cursor) : undefined;
      if (request.query.cursor && !cursor)
        return reply.code(400).send({ message: 'That page link has expired. Reload your runs.' });
      return runLogPage(database, accountId, cursor, OWNER_VIEW, request.query.limit);
    }
  );

  /**
   * Someone's runs from their profile (M9 9.14), as their settings allow
   * (ADR-0015). A runner you can't see, blocked either way or missing, reads
   * as not found, the same as their profile does.
   */
  routes.get<{ Params: { username: string }; Querystring: { cursor?: string; limit?: number } }>(
    '/v1/profiles/by-username/:username/runs',
    {
      schema: {
        headers: ActivityAuthorizationHeadersSchema,
        params: UsernameParamsSchema,
        querystring: RunLogQuerySchema,
        response: {
          200: ProfileRunsResponseSchema,
          400: ErrorResponseSchema,
          401: ErrorResponseSchema,
          404: ErrorResponseSchema,
          503: ErrorResponseSchema
        }
      }
    },
    async (request, reply) => {
      if (!database) return reply.code(503).send({ message: 'Service unavailable' });
      const accountId = requireAccount(request, reply, authSecret);
      if (!accountId) return;
      const cursor = request.query.cursor ? decodeCursor(request.query.cursor) : undefined;
      if (request.query.cursor && !cursor)
        return reply.code(400).send({ message: 'That page link has expired. Reload their runs.' });
      const rows = await database.query<ProfileRow & RunSettingsRow>(
        `SELECT profile_row.*,
           COALESCE(settings.runs_visibility, 'friends') AS runs_visibility,
           COALESCE(settings.show_route_maps, true) AS show_route_maps,
           COALESCE(settings.show_start_times, false) AS show_start_times,
           COALESCE(settings.trim_start_finish, false) AS trim_start_finish
         FROM (${PROFILE_SELECT} AND lower(target.username) = lower($2)) profile_row
         LEFT JOIN privacy_settings settings ON settings.account_id = profile_row.id`,
        [accountId, normalizeUsername(request.params.username)]
      );
      const row = rows.rows[0];
      if (!row || !canSeeProfile(row)) return reply.code(404).send({ message: 'Runner not found' });
      const view = runLogViewFor(row.relationship, row);
      if (view === 'hidden') return { visible: false, data: [], nextCursor: null };
      return {
        visible: true,
        ...(await runLogPage(database, row.id, cursor, view, request.query.limit))
      };
    }
  );
};
