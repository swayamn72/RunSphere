import type { FastifyInstance } from 'fastify';
import {
  ActivityAuthorizationHeadersSchema,
  ActivityChunkHeadersSchema,
  ActivityChunkRequestSchema,
  ActivityChunkResponseSchema,
  ActivityCreateHeadersSchema,
  ActivityCreateRequestSchema,
  ActivityCreateResponseSchema,
  ActivityDeleteResponseSchema,
  ActivityDetailResponseSchema,
  ActivityFinalizeRequestSchema,
  ActivityFinalizeResponseSchema,
  ActivityListQuerySchema,
  ActivityListResponseSchema,
  ActivityParamsSchema,
  ActivitySyncQuerySchema,
  ActivitySyncStatusResponseSchema,
  ConnectedSourceParamsSchema,
  ErrorResponseSchema,
  SourceRunsDeleteResponseSchema,
  activityFinalizeChecksumInput,
  type ActivityChunkRequest,
  type ActivityCreateRequest,
  type ActivityFinalizeRequest,
  type ActivityListQuery,
  type ActivityMetrics,
  type ConnectedRunSource,
  type RunMode
} from '@runsphere/contracts';
import {
  assessRunVerification,
  isRunSource,
  seasonMonthFor,
  type RunSource,
  type RunVerification,
  type RunVerificationMethod
} from '@runsphere/domain';
import { sha256, withTransaction, type Database } from '@runsphere/db';
import { requireAccount } from './auth-routes.js';
import { ACTIVITY_FINALIZED_CHANNEL, chunkHash, MAX_RUN_UPLOAD_BYTES } from './activity.js';
import { ghostRaceAccess } from './ghost-race-access.js';
import { zoneClippedRouteSql } from './privacy-zone-clip.js';

const rawTraceRetentionInterval = '30 days';

export type ActivityState =
  'received' | 'validating' | 'accepted' | 'rejected' | 'derived' | 'deleted';
export type ActivityRow = {
  id: string;
  status: ActivityState;
  summary: unknown;
  rejection_reason: string | null;
  validation_errors: unknown;
  expected_chunk_count: number | null;
  movement_type?: 'run';
  created_at?: Date | string;
  verification_method?: RunVerificationMethod | null;
  verified_at?: Date | string | null;
  verification_device_id?: string | null;
  client_started_at?: Date | string | null;
  run_mode?: RunMode | null;
  quest_version_id?: string | null;
  ghost_claim_id?: string | null;
  source?: string | null;
  source_device?: string | null;
  run_started_at?: Date | string | null;
};

/** The verification columns every projection of an activity row needs, in one place. */
export const activityVerificationColumns =
  'verification_method, verified_at, verification_device_id, client_started_at';

/** The run's mode and its target (M9), projected with every read of a run. */
export const activityModeColumns = 'run_mode, quest_version_id, ghost_claim_id';

/** Where the run came from (ADR-0020, migration 070). */
export const activitySourceColumns = 'source, source_device, run_started_at';

const projectedColumns = `${activityVerificationColumns}, ${activityModeColumns}, ${activitySourceColumns}`;

/**
 * Whether a run's season has ended, so the claim route would refuse it (B32).
 * The same rule and the same start time as the claim: the first recorded
 * point, then the client's start, then the upload, for a run whose points have
 * been purged. Comparing against the page's shared Kolkata month boundary
 * avoids formatting the same dates for claimSeasonFor on every row.
 */
export const claimSeasonEndedFor = (
  row: {
    first_point_at?: string | null;
    client_started_at?: Date | string | null;
    created_at?: Date | string | null;
  },
  now: Date,
  seasonStart = currentSeasonStart(now)
): boolean => {
  const valid = (value: Date | string | null | undefined) => {
    if (!value) return undefined;
    const at = new Date(value);
    return Number.isNaN(at.getTime()) ? undefined : at;
  };
  const started =
    valid(row.first_point_at) ?? valid(row.client_started_at) ?? valid(row.created_at);
  return started !== undefined && started < seasonStart;
};

/**
 * When this Turf season began: midnight on the 1st of this month in Kolkata,
 * which keeps one offset all year (ADR-0006).
 */
export const currentSeasonStart = (now: Date): Date =>
  new Date(`${seasonMonthFor(now)}-01T00:00:00+05:30`);

/** Where a run came from, for runs not recorded by the app (ADR-0020). */
export const sourceResponse = (
  row: Pick<ActivityRow, 'source' | 'source_device'>
): { source?: RunSource; sourceDevice?: string } =>
  row.source && row.source !== 'phone' && isRunSource(row.source)
    ? { source: row.source, ...(row.source_device ? { sourceDevice: row.source_device } : {}) }
    : {};

/**
 * When a run not recorded by the app actually started (ADR-0020): its first
 * point once the worker has read it, else the start its source sent. A phone
 * run is uploaded as it ends, so its upload time already dates it.
 */
export const runStartResponse = (
  row: Pick<ActivityRow, 'source' | 'run_started_at' | 'client_started_at'>
): { runStartedAt?: string } => {
  if (!row.source || row.source === 'phone') return {};
  const value = row.run_started_at ?? row.client_started_at;
  if (!value) return {};
  const at = new Date(value);
  return Number.isNaN(at.getTime()) ? {} : { runStartedAt: at.toISOString() };
};

/** What a client is told about its own run's mode. Absent for pre-mode runs. */
export const modeResponse = (row: ActivityRow) => ({
  ...(row.run_mode ? { runMode: row.run_mode } : {}),
  ...(row.quest_version_id ? { questId: row.quest_version_id } : {}),
  ...(row.ghost_claim_id ? { ghostClaimId: row.ghost_claim_id } : {})
});

/**
 * The same columns, qualified by a table alias, for queries that join another
 * table. The detail read joins `activity_derivations`, and leaving these out
 * of it is how a verified run used to come back with no `verification` at all.
 */
export const qualifiedVerificationColumns = (alias: string): string =>
  projectedColumns
    .split(', ')
    .map((column) => `${alias}.${column}`)
    .join(', ');

export const validationErrors = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string') : [];

const iso = (value: Date | string | null | undefined): string | undefined =>
  value === null || value === undefined ? undefined : new Date(value).toISOString();

/**
 * What a client is told about its own run's verification.
 *
 * `trust` is re-derived here on every read rather than stored, so it always
 * reflects the current policy rather than whatever the policy said on the day
 * the run was uploaded. `deviceId` is never projected — see
 * `ActivityDetailResponseSchema`.
 *
 * A run with no `client_started_at` cannot have its freshness checked at all,
 * which is itself a reason not to trust the pass: it means the claim arrived
 * without the one thing that makes it checkable.
 */
export const verificationResponse = (row: ActivityRow) => {
  const verifiedAt = iso(row.verified_at);
  if (!row.verification_method || !verifiedAt) return {};
  const verification: RunVerification = {
    method: row.verification_method,
    verifiedAt,
    deviceId: row.verification_device_id ?? ''
  };
  const { trust } = assessRunVerification(verification, iso(row.client_started_at) ?? 'unknown');
  return { verification: { method: verification.method, trust, verifiedAt } };
};

// Both reads use the unique (activity_id, sequence) index in sequence order.
// Only transfer what arrived. Generating up to 10,000 missing rows per upload
// in PostgreSQL would send large arrays back even for nearly empty uploads.
const missingFromReceived = (expected: number, received: readonly number[]): number[] => {
  const missing: number[] = [];
  let index = 0;
  for (let sequence = 0; sequence < expected; sequence++) {
    if (received[index] === sequence) index++;
    else missing.push(sequence);
  }
  return missing;
};

export const missingSequences = async (
  database: Database,
  activityId: string,
  expectedChunkCount: number | null
): Promise<number[] | undefined> => {
  if (!expectedChunkCount) return undefined;
  const result = await database.query<{ sequence: number }>(
    'SELECT sequence FROM activity_chunks WHERE activity_id = $1 AND sequence < $2 ORDER BY sequence',
    [activityId, expectedChunkCount]
  );
  return missingFromReceived(
    expectedChunkCount,
    result.rows.map((row) => row.sequence)
  );
};

export const statusResponse = async (database: Database, row: ActivityRow) => {
  const missing =
    row.status === 'received'
      ? await missingSequences(database, row.id, row.expected_chunk_count)
      : undefined;
  return statusFields(row, missing);
};

const statusFields = (row: ActivityRow, missing?: number[]) => ({
  id: row.id,
  status: row.status,
  ...verificationResponse(row),
  ...modeResponse(row),
  ...sourceResponse(row),
  ...runStartResponse(row),
  ...(row.movement_type ? { movementType: row.movement_type } : {}),
  ...(row.created_at ? { createdAt: new Date(row.created_at).toISOString() } : {}),
  ...(row.summary ? { summary: row.summary } : {}),
  ...(row.rejection_reason ? { rejectionReason: row.rejection_reason } : {}),
  ...(validationErrors(row.validation_errors).length
    ? { validationErrors: validationErrors(row.validation_errors) }
    : {}),
  ...(missing ? { missingSequences: missing } : {})
});

/**
 * Why a new run can't start in the mode it asked for (M9 9.3), or nothing if
 * it can. Free and Turf runs take no target; a Quest run needs a quest the
 * runner has accepted and not yet finished; a Ghost Race run needs a rival
 * claim that passes exactly the checks the ghost-trace route applies.
 */
export const runModeRefusal = async (
  database: Database,
  accountId: string,
  body: Pick<ActivityCreateRequest, 'runMode' | 'questId' | 'ghostClaimId'>
): Promise<{ code: 400 | 403 | 404; message: string } | undefined> => {
  const { runMode, questId, ghostClaimId } = body;
  if (questId && runMode !== 'quest')
    return { code: 400, message: 'Only a quest run can be started for a quest.' };
  if (ghostClaimId && runMode !== 'ghost')
    return { code: 400, message: 'Only a Ghost Race can be started for a rival’s ground.' };
  if (runMode === 'quest') {
    if (!questId) return { code: 400, message: 'Pick a quest to start a quest run.' };
    const open = await database.query<{ open: boolean }>(
      `SELECT EXISTS (
         SELECT 1 FROM quest_acceptances acceptance
         JOIN published_quest_versions quest ON quest.id = acceptance.quest_version_id
         WHERE acceptance.account_id = $1 AND acceptance.quest_version_id = $2
           AND acceptance.abandoned_at IS NULL
           AND NOT EXISTS (SELECT 1 FROM quest_completions completion
             WHERE completion.account_id = $1 AND completion.quest_version_id = $2)
       ) AS open`,
      [accountId, questId]
    );
    if (!open.rows[0]?.open)
      return {
        code: 400,
        message: 'Take this quest on first, or choose another if it is no longer available.'
      };
  }
  if (runMode === 'ghost') {
    if (!ghostClaimId) return { code: 400, message: 'Pick a rival’s ground to race.' };
    const access = await ghostRaceAccess(database, accountId, ghostClaimId);
    if (!access.ok) return { code: access.code, message: access.message };
  }
  return undefined;
};

/**
 * Deletes one of the account's runs inside the caller's transaction, or
 * answers false if there is no such run. Shared by deleting one run and
 * deleting a disconnected source's runs (ADR-0020 decision 7), so both
 * release ground, drop the ghost and stop pending work the same way.
 */
const deleteRun = async (
  client: Pick<Database, 'query'>,
  activityId: string,
  accountId: string
): Promise<boolean> => {
  // All activity mutations take their account parent before the submission.
  // A claim takes this same parent before its FOR SHARE submission lock, so a
  // source delete cannot hold the parent while waiting for a claim-held run
  // that later needs a foreign-key KEY SHARE on the parent.
  await client.query('SELECT 1 FROM accounts WHERE id = $1 FOR KEY SHARE', [accountId]);
  return (await deleteLockedRuns(client, [activityId], accountId)) === 1;
};

// The caller holds the account lock and, for a batch, the submissions in id
// order. Drive cleanup only from rows actually updated for this account.
const deleteLockedRuns = async (
  client: Pick<Database, 'query'>,
  activityIds: string[],
  accountId: string
): Promise<number> => {
  if (!activityIds.length) return 0;
  const result = await client.query<{ id: string }>(
    `UPDATE activity_submissions SET status = 'deleted', deleted_at = coalesce(deleted_at, now()),
     summary = NULL, rejection_reason = NULL, validation_errors = '[]'::jsonb,
     raw_trace_purged_at = coalesce(raw_trace_purged_at, now())
     WHERE id = ANY($1::uuid[]) AND account_id = $2 AND deleted_at IS NULL RETURNING id`,
    [activityIds, accountId]
  );
  const deletedIds = result.rows.map((row) => row.id);
  if (!deletedIds.length) return 0;
  await client.query('DELETE FROM activity_chunks WHERE activity_id = ANY($1::uuid[])', [
    deletedIds
  ]);
  await client.query('DELETE FROM activity_derivations WHERE activity_id = ANY($1::uuid[])', [
    deletedIds
  ]);
  // Splits, pace and heart rate (ADR-0020) go with the run. The row only
  // cascades when the submission itself is deleted, and a delete here is soft.
  await client.query('DELETE FROM activity_metrics WHERE activity_id = ANY($1::uuid[])', [
    deletedIds
  ]);
  // The ground this run claimed is released, not deleted (ADR-0011
  // amendment, B26): no run backs it any more, but its history stays.
  // A claim a faster loop is taking right now is locked by that claim;
  // this waits, then skips it if it was released meanwhile.
  await client.query(
    `UPDATE territory_claims SET released_at = now(), run_deleted_at = now()
     WHERE activity_id = ANY($1::uuid[]) AND released_at IS NULL`,
    [deletedIds]
  );
  // The ghost is this run's route, so it goes with the run, whether or
  // not the claim was still held.
  await client.query(
    `DELETE FROM territory_claim_ghost_traces
     WHERE claim_id IN (SELECT id FROM territory_claims WHERE activity_id = ANY($1::uuid[]))`,
    [deletedIds]
  );
  await client.query(
    'UPDATE outbox_events SET processed_at = now(), last_error = $2 WHERE aggregate_id = ANY($1::uuid[]) AND processed_at IS NULL',
    [deletedIds, 'activity deleted']
  );
  return deletedIds.length;
};

/**
 * Deletes every run of the account from one connected source, inside the
 * caller's transaction, and answers how many (ADR-0020 decision 7). Runs
 * still uploading go too. They are locked in id order, so two of these, or
 * this and a one-run delete, can't deadlock; a failure rolls back the lot.
 */
export const deleteSourceRuns = async (
  client: Pick<Database, 'query'>,
  accountId: string,
  source: ConnectedRunSource
): Promise<number> => {
  // Keep the lock order aligned with a cloud import: account first, then the
  // exact connection/grant. `NO KEY UPDATE` blocks an import's account SHARE
  // lock but permits the KEY SHARE foreign-key checks a challenger needs for
  // a rival holder. We do not mutate the account key here, so FOR UPDATE would
  // only create a holder-delete/claim lock cycle (A36).
  await client.query('SELECT 1 FROM accounts WHERE id = $1 FOR NO KEY UPDATE', [accountId]);
  // A phone's own store has no connection on the server to lock.
  if (source !== 'health_connect' && source !== 'apple_health') {
    const connection = await client.query<{ id: string }>(
      `SELECT id FROM wearable_connections
       WHERE account_id = $1 AND provider = $2
       FOR UPDATE`,
      [accountId, source]
    );
    if (connection.rows[0])
      await client.query(
        'UPDATE wearable_connections SET grant_id = gen_random_uuid() WHERE id = $1',
        [connection.rows[0].id]
      );
  }
  const runs = await client.query<{ id: string }>(
    `SELECT id FROM activity_submissions
     WHERE account_id = $1 AND source = $2 AND deleted_at IS NULL
     ORDER BY id FOR UPDATE`,
    [accountId, source]
  );
  return deleteLockedRuns(
    client,
    runs.rows.map((row) => row.id),
    accountId
  );
};

export interface ActivityRouteDeps {
  routes: FastifyInstance;
  database: Database | undefined;
  authSecret: string;
  /** Runs from Health Connect and Apple Health (ADR-0020), on with `WEARABLES_ENABLED`. */
  syncedRuns?: boolean;
}

/**
 * Why an upload that names a source can't be taken, or nothing (ADR-0020).
 * A run synced from Health Connect or Apple Health was started on a watch, so it carries no
 * TURFR mode, quest, ghost race or phone verification. Anyone could label a
 * run as synced, but a synced run is allowed less than a phone run
 * (XP only in its own week, claims only within 72 h), so the label buys
 * nothing.
 */
export const syncedRunRefusal = (
  body: ActivityCreateRequest,
  syncedRuns: boolean
): string | undefined => {
  if (!body.source && !body.sourceActivityId && !body.sourceDevice) return undefined;
  if (!syncedRuns) return 'Runs from watches aren’t open yet.';
  if (!body.source || !body.sourceActivityId)
    return 'A synced run needs both its source and the source’s id for it.';
  if (!body.startedAt) return 'A synced run needs its start time.';
  if (body.runMode || body.questId || body.ghostClaimId || body.verification)
    return 'A synced run has no mode, quest, ghost race or phone check.';
  return undefined;
};

export const registerActivityRoutes = ({
  routes,
  database,
  authSecret,
  syncedRuns = false
}: ActivityRouteDeps) => {
  routes.post<{ Body: ActivityCreateRequest }>(
    '/v1/activities',
    {
      schema: {
        body: ActivityCreateRequestSchema,
        headers: ActivityCreateHeadersSchema,
        response: {
          201: ActivityCreateResponseSchema,
          200: ActivityCreateResponseSchema,
          400: ErrorResponseSchema,
          401: ErrorResponseSchema,
          403: ErrorResponseSchema,
          404: ErrorResponseSchema,
          409: ErrorResponseSchema,
          503: ErrorResponseSchema
        }
      }
    },
    async (request, reply) => {
      if (!database) return reply.code(503).send({ message: 'Service unavailable' });
      const accountId = requireAccount(request, reply, authSecret);
      if (!accountId) return;
      const key = request.headers['idempotency-key']!;
      // The fingerprint is what makes an idempotency key safe: replaying a key
      // with a *different* body is a client bug, and answering 200 with the
      // first activity's id would hide it.
      //
      // The verification joins it because a replay that quietly swapped
      // `unenrolled` for `biometric` under a key already spent is exactly the
      // shape a forged upgrade would take, and the 409 names it.
      const {
        verification,
        startedAt,
        runMode,
        questId,
        ghostClaimId,
        source,
        sourceActivityId,
        sourceDevice
      } = request.body;
      const sourceRefusal = syncedRunRefusal(request.body, syncedRuns);
      if (sourceRefusal) return reply.code(400).send({ message: sourceRefusal });
      // The mode joins the fingerprint only when present, so a replay from a
      // build that predates modes still matches the key it was first sent with.
      const fingerprint = sha256(
        JSON.stringify({
          movementType: request.body.movementType,
          ...(verification ? { verification } : {}),
          ...(startedAt ? { startedAt } : {}),
          ...(runMode ? { runMode } : {}),
          ...(questId ? { questId } : {}),
          ...(ghostClaimId ? { ghostClaimId } : {}),
          ...(source ? { source, sourceActivityId, sourceDevice } : {})
        })
      );
      // A run the source already gave us is answered with that run, whatever
      // the idempotency key: a phone reinstalled or a sync re-run sends the
      // same run again under a new key. One the runner deleted is answered as
      // deleted rather than added back, or every sync would bring it back.
      const synced = async () => {
        if (!source || !sourceActivityId) return undefined;
        const found = await database.query<ActivityRow>(
          `SELECT id, status, summary, rejection_reason, validation_errors, expected_chunk_count,
             movement_type, created_at, ${projectedColumns}
           FROM activity_submissions
           WHERE account_id = $1 AND source = $2 AND source_activity_id = $3
           ORDER BY (deleted_at IS NULL) DESC, created_at DESC LIMIT 1`,
          [accountId, source, sourceActivityId]
        );
        return found.rows[0];
      };
      const already = await synced();
      if (already) return reply.code(200).send(await statusResponse(database, already));
      // A replay of a key already used skips the mode checks: the quest it was
      // started for may have been completed by that very run in the meantime.
      const seen = await database.query<{ id: string }>(
        'SELECT id FROM activity_submissions WHERE account_id = $1 AND idempotency_key = $2',
        [accountId, key]
      );
      if (!seen.rows[0]) {
        const refusal = await runModeRefusal(database, accountId, request.body);
        if (refusal) return reply.code(refusal.code).send({ message: refusal.message });
      }
      let insert: { rows: { id: string; status: 'received' }[] };
      try {
        insert = await database.query<{ id: string; status: 'received' }>(
          `INSERT INTO activity_submissions (account_id, idempotency_key, movement_type, request_fingerprint,
             verification_method, verified_at, verification_device_id, client_started_at,
             run_mode, quest_version_id, ghost_claim_id, source, source_activity_id, source_device)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
           ON CONFLICT (account_id, idempotency_key) DO NOTHING RETURNING id, status`,
          [
            accountId,
            key,
            request.body.movementType,
            fingerprint,
            verification?.method ?? null,
            verification?.verifiedAt ?? null,
            verification?.deviceId ?? null,
            startedAt ?? null,
            runMode ?? null,
            questId ?? null,
            ghostClaimId ?? null,
            source ?? 'phone',
            sourceActivityId ?? null,
            sourceDevice ?? null
          ]
        );
      } catch (error) {
        // The same synced run, sent at the same moment by another request.
        const raced = (error as { code?: string }).code === '23505' ? await synced() : undefined;
        if (!raced) throw error;
        return reply.code(200).send(await statusResponse(database, raced));
      }
      // Both paths echo the verification back through the same projection the
      // reads use, so a client learns immediately that a pass it sent was read
      // as `unverified` — rather than discovering it on a leaderboard later.
      const echo = {
        verification_method: verification?.method ?? null,
        verified_at: verification?.verifiedAt ?? null,
        verification_device_id: verification?.deviceId ?? null,
        client_started_at: startedAt ?? null,
        run_mode: runMode ?? null,
        quest_version_id: questId ?? null,
        ghost_claim_id: ghostClaimId ?? null
      };
      if (insert.rows[0])
        return reply.code(201).send({
          ...insert.rows[0],
          ...verificationResponse({ ...echo } as ActivityRow),
          ...modeResponse({ ...echo } as ActivityRow),
          ...sourceResponse({ source: source ?? null, source_device: sourceDevice ?? null })
        });
      const current = await database.query<ActivityRow & { request_fingerprint: string }>(
        `SELECT id, status, request_fingerprint, ${projectedColumns}
         FROM activity_submissions WHERE account_id = $1 AND idempotency_key = $2`,
        [accountId, key]
      );
      const replayed = current.rows[0];
      if (!replayed || replayed.request_fingerprint !== fingerprint) {
        return reply
          .code(409)
          .send({ message: 'Idempotency key was used with a different request' });
      }
      return reply.code(200).send({
        id: replayed.id,
        status: replayed.status,
        ...verificationResponse(replayed),
        ...modeResponse(replayed),
        ...sourceResponse(replayed)
      });
    }
  );

  routes.put<{ Params: { activityId: string }; Body: ActivityChunkRequest }>(
    '/v1/activities/:activityId/chunks',
    {
      schema: {
        params: ActivityParamsSchema,
        headers: ActivityChunkHeadersSchema,
        body: ActivityChunkRequestSchema,
        response: {
          204: ActivityChunkResponseSchema,
          400: ErrorResponseSchema,
          401: ErrorResponseSchema,
          404: ErrorResponseSchema,
          409: ErrorResponseSchema
        }
      }
    },
    async (request, reply) => {
      if (!database) return reply.code(503).send({ message: 'Service unavailable' });
      const accountId = requireAccount(request, reply, authSecret);
      if (!accountId) return;
      if (request.headers['content-encoding'] === 'gzip')
        return reply.code(400).send({ message: 'Compressed chunks are not supported' });
      const serialized = JSON.stringify(request.body);
      if (Buffer.byteLength(serialized) > 1_048_576)
        return reply.code(400).send({ message: 'Chunk exceeds the 1 MiB limit' });
      const checksum = chunkHash(request.body);
      if (request.headers['x-chunk-checksum'] !== checksum)
        return reply.code(400).send({ message: 'Chunk checksum does not match payload' });
      const bytes = Buffer.byteLength(serialized);
      // One transaction with the run locked, so the size check and the insert
      // can't interleave with another chunk of the same run.
      const outcome = await withTransaction(database, async (client) => {
        const activity = await client.query<{ id: string; source: string }>(
          `SELECT id, source FROM activity_submissions
           WHERE id = $1 AND account_id = $2 AND status = 'received' AND deleted_at IS NULL
           FOR UPDATE`,
          [request.params.activityId, accountId]
        );
        if (!activity.rows[0]) return 'not_found' as const;
        const prior = await client.query<{ payload_hash: string }>(
          'SELECT payload_hash FROM activity_chunks WHERE activity_id = $1 AND sequence = $2',
          [request.params.activityId, request.body.sequence]
        );
        if (prior.rows[0]?.payload_hash === checksum) return 'stored' as const;
        if (prior.rows[0]) {
          // A phone run's chunks come from its own saved copy and never
          // change, so a different one is refused. A synced run is rebuilt
          // from Health Connect on each try, and its readings can change
          // between tries (ADR-0020). Until it is finalized, a changed chunk
          // replaces this one and every later one: the app sends them in
          // order, and finalize checks the whole set against its checksum.
          if (activity.rows[0].source === 'phone') return 'conflict' as const;
          await client.query(
            'DELETE FROM activity_chunks WHERE activity_id = $1 AND sequence >= $2',
            [request.params.activityId, request.body.sequence]
          );
        }
        const held = await client.query<{ bytes: string }>(
          `SELECT coalesce(sum(uncompressed_bytes), 0)::text AS bytes
           FROM activity_chunks WHERE activity_id = $1`,
          [request.params.activityId]
        );
        if (Number(held.rows[0]?.bytes ?? 0) + bytes > MAX_RUN_UPLOAD_BYTES) {
          // Settled as a rejected run rather than refused chunk by chunk: an
          // app retries a refused chunk forever, but stops once its next sync
          // reads the run as rejected. The points go now, not in 30 days.
          await client.query(
            `UPDATE activity_submissions SET status = 'rejected', processed_at = now(),
               rejection_reason = 'too_long',
               validation_errors = '["This run has more location points than one run can carry."]'::jsonb
             WHERE id = $1`,
            [request.params.activityId]
          );
          await client.query('DELETE FROM activity_chunks WHERE activity_id = $1', [
            request.params.activityId
          ]);
          return 'too_long' as const;
        }
        await client.query(
          `INSERT INTO activity_chunks (activity_id, sequence, payload, payload_hash, encoding, compressed_bytes, uncompressed_bytes)
           VALUES ($1, $2, $3, $4, 'identity', $5, $5)`,
          [request.params.activityId, request.body.sequence, serialized, checksum, bytes]
        );
        return 'stored' as const;
      });
      if (outcome === 'not_found') return reply.code(404).send({ message: 'Activity not found' });
      if (outcome === 'conflict')
        return reply.code(409).send({ message: 'Chunk sequence conflicts with prior payload' });
      if (outcome === 'too_long')
        return reply
          .code(409)
          .send({ message: 'This run is longer than one run can be, so it was not saved.' });
      return reply.code(204).send();
    }
  );

  routes.post<{ Params: { activityId: string }; Body: ActivityFinalizeRequest }>(
    '/v1/activities/:activityId/finalize',
    {
      schema: {
        params: ActivityParamsSchema,
        headers: ActivityAuthorizationHeadersSchema,
        body: ActivityFinalizeRequestSchema,
        response: {
          202: ActivityFinalizeResponseSchema,
          400: ErrorResponseSchema,
          401: ErrorResponseSchema,
          404: ErrorResponseSchema,
          409: ErrorResponseSchema
        }
      }
    },
    async (request, reply) => {
      if (!database) return reply.code(503).send({ message: 'Service unavailable' });
      const accountId = requireAccount(request, reply, authSecret);
      if (!accountId) return;
      const activity = await withTransaction(database, async (client) => {
        const owned = await client.query<
          ActivityRow & { source_checksum: string | null; finalized_checksum: string | null }
        >(
          `SELECT id, status, summary, rejection_reason, validation_errors, expected_chunk_count, source_checksum, finalized_checksum,
             ${projectedColumns}
           FROM activity_submissions WHERE id = $1 AND account_id = $2 AND deleted_at IS NULL FOR UPDATE`,
          [request.params.activityId, accountId]
        );
        const current = owned.rows[0];
        if (!current) return undefined;
        if (current.status !== 'received') {
          if (
            current.expected_chunk_count === request.body.expectedChunkCount &&
            current.finalized_checksum === request.body.checksum
          )
            return current;
          return 'conflict' as const;
        }
        // A synced run rebuilt shorter than an earlier try leaves chunks past
        // its new end; the app's count and checksum say what the run is now.
        await client.query(
          `DELETE FROM activity_chunks chunk USING activity_submissions submission
           WHERE chunk.activity_id = $1 AND chunk.sequence >= $2
             AND submission.id = chunk.activity_id AND submission.source <> 'phone'`,
          [request.params.activityId, request.body.expectedChunkCount]
        );
        const chunks = await client.query<{
          count: string;
          payload_hashes: string[];
          minimum: number | null;
          maximum: number | null;
        }>(
          `SELECT count(*)::text AS count, coalesce(array_agg(payload_hash ORDER BY sequence), ARRAY[]::text[]) AS payload_hashes,
            min(sequence) AS minimum, max(sequence) AS maximum FROM activity_chunks WHERE activity_id = $1`,
          [request.params.activityId]
        );
        const aggregateChecksum = sha256(
          activityFinalizeChecksumInput(
            chunks.rows[0]!.payload_hashes.map((checksum, sequence) => ({ sequence, checksum }))
          )
        );
        const ordered =
          Number(chunks.rows[0]?.count) === request.body.expectedChunkCount &&
          chunks.rows[0]?.minimum === 0 &&
          chunks.rows[0]?.maximum === request.body.expectedChunkCount - 1;
        if (!ordered || aggregateChecksum !== request.body.checksum) {
          const errors = [
            ...(ordered ? [] : ['Missing or non-contiguous chunks']),
            ...(aggregateChecksum === request.body.checksum
              ? []
              : ['Finalize checksum does not match chunks'])
          ];
          await client.query(
            'UPDATE activity_submissions SET expected_chunk_count = $2, validation_errors = $3 WHERE id = $1',
            [request.params.activityId, request.body.expectedChunkCount, JSON.stringify(errors)]
          );
          return null;
        }
        const updated = await client.query<ActivityRow>(
          `UPDATE activity_submissions
           SET status = 'validating', finalized_at = now(), source_checksum = $2, finalized_checksum = $3,
             expected_chunk_count = $4, validation_errors = '[]'::jsonb, raw_trace_checksum = $2,
             raw_trace_retention_until = created_at + $5::interval
           WHERE id = $1 RETURNING id, status, summary, rejection_reason, validation_errors, expected_chunk_count`,
          [
            request.params.activityId,
            aggregateChecksum,
            request.body.checksum,
            request.body.expectedChunkCount,
            rawTraceRetentionInterval
          ]
        );
        // PostgreSQL delivers the wake-up only on commit. The outbox remains
        // authoritative if no worker is listening, and a replay sends no signal.
        await client.query(
          `WITH queued AS (
             INSERT INTO outbox_events (topic, aggregate_id, payload) VALUES ($1, $2, $3)
             ON CONFLICT (topic, aggregate_id) WHERE topic = 'activity.finalized' DO NOTHING
             RETURNING 1
           )
           SELECT pg_notify($4, '') FROM queued`,
          [
            'activity.finalized',
            updated.rows[0]!.id,
            JSON.stringify({ activityId: updated.rows[0]!.id }),
            ACTIVITY_FINALIZED_CHANNEL
          ]
        );
        return updated.rows[0]!;
      });
      if (activity === undefined) return reply.code(404).send({ message: 'Activity not found' });
      if (activity === 'conflict')
        return reply.code(409).send({ message: 'Finalize request conflicts with activity state' });
      if (activity === null)
        return reply
          .code(400)
          .send({ message: 'Activity has missing chunks or a checksum mismatch' });
      return reply.code(202).send(await statusResponse(database, activity));
    }
  );

  routes.get<{ Params: { activityId: string }; Querystring: { expectedChunkCount: number } }>(
    '/v1/activities/:activityId/sync',
    {
      schema: {
        params: ActivityParamsSchema,
        querystring: ActivitySyncQuerySchema,
        headers: ActivityAuthorizationHeadersSchema,
        response: {
          200: ActivitySyncStatusResponseSchema,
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
      const result = await database.query<ActivityRow>(
        `SELECT id, status, summary, rejection_reason, validation_errors, expected_chunk_count, ${projectedColumns}
         FROM activity_submissions WHERE id = $1 AND account_id = $2 AND deleted_at IS NULL`,
        [request.params.activityId, accountId]
      );
      const row = result.rows[0];
      if (!row) return reply.code(404).send({ message: 'Activity not found' });
      // Missing chunks are counted against the client's own count, which it
      // knows before finalize stores one. `statusResponse` looks them up once.
      return statusResponse(database, {
        ...row,
        expected_chunk_count: request.query.expectedChunkCount
      });
    }
  );

  routes.get<{ Querystring: ActivityListQuery }>(
    '/v1/activities',
    {
      schema: {
        headers: ActivityAuthorizationHeadersSchema,
        querystring: ActivityListQuerySchema,
        response: {
          200: ActivityListResponseSchema,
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
      const now = new Date();
      // Home and the map only look for a run that can still claim, and a run
      // uploaded before this season began can't (B32). Asking for this season
      // alone keeps their frequent refreshes small however long the history.
      const seasonStart = currentSeasonStart(now);
      const since = request.query.season === 'current' ? seasonStart : null;
      const activities = await database.query<
        ActivityRow & {
          territory_claimed: boolean;
          first_point_at: string | null;
          received_sequences: number[] | null;
        }
      >(
        `SELECT id, status, summary, rejection_reason, validation_errors, expected_chunk_count, movement_type, created_at,
           ${projectedColumns},
           EXISTS (SELECT 1 FROM territory_claims claim WHERE claim.activity_id = activity_submissions.id)
             AS territory_claimed,
           -- Resolve all pending uploads in this same snapshot. An unknown
           -- count omits the field, while a complete upload returns [].
           CASE WHEN status = 'received' AND expected_chunk_count IS NOT NULL THEN
             ARRAY(SELECT sequence FROM activity_chunks
                   WHERE activity_id = activity_submissions.id AND sequence < expected_chunk_count
                   ORDER BY sequence)
           END AS received_sequences,
           -- runSpan stores the minimum and maximum timestamp. If both
           -- fall on one side of the season boundary, the first point must
           -- too. Only older schemas and boundary crossings need the payload.
           CASE WHEN status = 'derived' AND raw_trace_purged_at IS NULL
                  AND created_at > now() - interval '40 days' THEN
             CASE WHEN run_started_at IS NOT NULL AND
                       (run_started_at >= $3::timestamptz OR run_ended_at < $3::timestamptz)
               THEN to_jsonb(run_started_at)
               ELSE (
                 SELECT chunk.payload -> 'points' -> 0 -> 'recordedAt'
                 FROM activity_chunks chunk
                 WHERE chunk.activity_id = activity_submissions.id
                 ORDER BY chunk.sequence LIMIT 1
               )
             END
           END AS first_point_at
         FROM activity_submissions WHERE account_id = $1 AND deleted_at IS NULL
           AND ($2::timestamptz IS NULL OR created_at >= $2::timestamptz)
         ORDER BY created_at DESC LIMIT 100`,
        [accountId, since, seasonStart]
      );
      return {
        data: activities.rows.map((row) => ({
          ...statusFields(
            row,
            row.received_sequences && row.expected_chunk_count
              ? missingFromReceived(row.expected_chunk_count, row.received_sequences)
              : undefined
          ),
          territoryClaimed: row.territory_claimed,
          claimSeasonEnded: claimSeasonEndedFor(row, now, seasonStart)
        }))
      };
    }
  );

  routes.get<{ Params: { activityId: string } }>(
    '/v1/activities/:activityId',
    {
      schema: {
        params: ActivityParamsSchema,
        headers: ActivityAuthorizationHeadersSchema,
        response: {
          200: ActivityDetailResponseSchema,
          401: ErrorResponseSchema,
          404: ErrorResponseSchema
        }
      }
    },
    async (request, reply) => {
      if (!database) return reply.code(503).send({ message: 'Service unavailable' });
      const accountId = requireAccount(request, reply, authSecret);
      if (!accountId) return;
      const result = await database.query<
        ActivityRow & {
          territory_claimed: boolean;
          first_point_at: string | null;
          route: unknown;
          policy_version: string | null;
          algorithm_version: string | null;
          removed_point_count: number | null;
          outcome: string | null;
          metrics: ActivityMetrics | null;
        }
      >(
        `SELECT submission.id, submission.status, submission.summary, submission.rejection_reason,
           submission.validation_errors, submission.expected_chunk_count, submission.movement_type, submission.created_at,
           ${qualifiedVerificationColumns('submission')},
           ST_AsGeoJSON(${zoneClippedRouteSql('derivation.shareable_route', 'submission.account_id')})::jsonb
             AS route, derivation.policy_version,
           derivation.algorithm_version, derivation.removed_point_count, derivation.outcome,
           metrics.metrics,
           EXISTS (SELECT 1 FROM territory_claims claim WHERE claim.activity_id = submission.id)
             AS territory_claimed,
           (SELECT chunk.payload -> 'points' -> 0 ->> 'recordedAt'
              FROM activity_chunks chunk WHERE chunk.activity_id = submission.id
              ORDER BY chunk.sequence LIMIT 1) AS first_point_at
         FROM activity_submissions submission LEFT JOIN activity_derivations derivation ON derivation.activity_id = submission.id
         LEFT JOIN activity_metrics metrics ON metrics.activity_id = submission.id
         WHERE submission.id = $1 AND submission.account_id = $2 AND submission.deleted_at IS NULL`,
        [request.params.activityId, accountId]
      );
      if (!result.rows[0]) return reply.code(404).send({ message: 'Activity not found' });
      const row = result.rows[0];
      return {
        ...(await statusResponse(database, row)),
        ...(row.status === 'derived'
          ? {
              territoryClaimed: row.territory_claimed,
              claimSeasonEnded: claimSeasonEndedFor(row, new Date()),
              geometry: row.route ?? null,
              provenance: {
                policyVersion: row.policy_version!,
                algorithmVersion: row.algorithm_version!,
                removedPointCount: row.removed_point_count!,
                outcome: row.outcome!
              },
              ...(row.metrics ? { metrics: row.metrics } : {})
            }
          : {})
      };
    }
  );

  routes.delete<{ Params: { activityId: string } }>(
    '/v1/activities/:activityId',
    {
      schema: {
        params: ActivityParamsSchema,
        headers: ActivityAuthorizationHeadersSchema,
        response: {
          204: ActivityDeleteResponseSchema,
          401: ErrorResponseSchema,
          404: ErrorResponseSchema
        }
      }
    },
    async (request, reply) => {
      if (!database) return reply.code(503).send({ message: 'Service unavailable' });
      const accountId = requireAccount(request, reply, authSecret);
      if (!accountId) return;
      const deleted = await withTransaction(database, (client) =>
        deleteRun(client, request.params.activityId, accountId)
      );
      return deleted
        ? reply.code(204).send()
        : reply.code(404).send({ message: 'Activity not found' });
    }
  );

  // Disconnecting a source can delete the runs it added, if the runner
  // chooses to (ADR-0020 decision 7). Like the other wearables routes, it
  // doesn't exist while WEARABLES_ENABLED is off.
  if (!syncedRuns) return;
  routes.delete<{ Params: { source: ConnectedRunSource } }>(
    '/v1/activity-sources/:source/runs',
    {
      schema: {
        params: ConnectedSourceParamsSchema,
        headers: ActivityAuthorizationHeadersSchema,
        response: {
          200: SourceRunsDeleteResponseSchema,
          401: ErrorResponseSchema
        }
      }
    },
    async (request, reply) => {
      if (!database) return reply.code(503).send({ message: 'Service unavailable' });
      const accountId = requireAccount(request, reply, authSecret);
      if (!accountId) return;
      const { source } = request.params;
      const deleted = await withTransaction(database, (client) =>
        deleteSourceRuns(client, accountId, source)
      );
      return reply.code(200).send({ source, deleted });
    }
  );
};
