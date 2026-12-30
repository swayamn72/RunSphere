import {
  createDatabase,
  defaultDatabaseUrl,
  prepareSchema,
  withTransaction,
  type Database
} from '@runsphere/db';
import { createLogger, type Logger } from '@runsphere/observability';
import { processActivity } from '@runsphere/application/activity';
import { syncAchievementsForActivity } from '@runsphere/application/achievements';
import {
  LATE_IMPORT_PROGRESSION_TOPIC,
  finalizeProgressionForLateImport
} from '@runsphere/application/progression';
import { completeQuestsForActivity } from '@runsphere/application/quests';
import {
  WEARABLE_IMPORT_TOPIC,
  WEARABLE_REVOKE_TOPIC,
  queueBrandRevokes,
  queueExpiredCompletionRevokes
} from '@runsphere/application/wearables';
import {
  CHALLENGE_FINISHED_TOPIC,
  cancelExpiredChallengeInvites,
  enqueueDueChallenges,
  scoreChallenge
} from './challenge-scoring.js';
import { processClubChallenges } from './club-challenges.js';
import { processClubRelays } from './club-relays.js';
import { CAMPAIGN_TOPIC, processCampaigns } from './campaigns.js';
import { processCompetitions } from './competitions.js';
import { processGlobalBoards } from './global-boards.js';
import { processTerritory } from './territory-scoring.js';
import { processTerritorySeasons } from './territory-season.js';
import { processTerritoryGeoTags } from './territory-geo-backfill.js';
import { processTerritoryRanks } from './territory-rank-job.js';
import { processTerritorySeasonReset } from './territory-season-reset-job.js';
import { processTerritorySeasonEnding } from './territory-season-ending-job.js';
import { processMlFeatureExtraction } from './ml-feature-extractor-job.js';
import { processProgressionWeekClose } from './progression-week-close.js';
import { processActivityMetricsBackfill } from './activity-metrics-backfill.js';
import {
  processAnticheatRetrain,
  processQuestRecommendRetrain,
  readMlTrainerConfig
} from './ml-retrain-job.js';
import { createWakeSignal, startActivityListener, type WakeSignal } from './activity-wake.js';
import { APPLE_REVOKE_TOPIC, queueAppleRevoke } from '@runsphere/application/apple-sign-in';
import { createConfiguredDelivery } from './delivery.js';
import type { DeliveryHandler } from './push-delivery.js';

const maxAttempts = 5;
const staleClaimSeconds = 300;
const pollMilliseconds = 5_000;

/**
 * How long a failed job waits before its next try (B27): after try 1, 2, 3
 * and 4. Five tries then span about 80 minutes, long enough to ride out a
 * provider outage, a database restart or a redeploy. Retrying at once spent
 * all five within milliseconds of each other, so a 30-second outage failed
 * every job in it for good.
 */
export const retryDelays = ['1 minute', '5 minutes', '15 minutes', '60 minutes'] as const;

/**
 * Watch-brand jobs (ADR-0020 5b) get about a day of tries, hourly after the
 * fourth. A brand announces a run once and is already answered, so a job
 * given up after 80 minutes of a brand outage loses the runner's run, or
 * leaves an erased account's access unrevoked (Polar's agreement, 3.3). Apple
 * requires the same of an erased Apple sign-in (ADR-0035).
 */
export const longRetryTopics = ['wearable.import', 'wearable.revoke', 'apple.revoke'] as const;
export const longRetryAttempts = 30;
/** The SQL for a job's try budget, by its topic column; params `$long` and `$longAttempts`. */
const attemptBudget = (column: string, max: string, long: string, longAttempts: string) =>
  `CASE WHEN ${column} = ANY(${long}::text[]) THEN ${longAttempts}::int ELSE ${max}::int END`;

/** Added to every queue's claim, so a failed job is not taken again before its wait is over. */
const dueNow = 'AND (event.next_attempt_at IS NULL OR event.next_attempt_at <= now())';

/**
 * A run whose check failed for good is told so (B28): rejected as
 * `processing_failed`, which the app shows in words, instead of staying
 * `validating` ("checking") forever. Reads the `failed` CTE of the statement
 * it is part of, so the run and its job change together.
 */
const rejectRunsOfFailedChecks = `rejected AS (
       UPDATE activity_submissions submission
       SET status = 'rejected', rejection_reason = 'processing_failed', processed_at = now(),
         validation_errors = '["This run could not be checked after several tries."]'::jsonb
       WHERE submission.id IN (SELECT aggregate_id FROM failed
           WHERE topic = 'activity.finalized' AND failed_at IS NOT NULL)
         AND submission.status = 'validating' AND submission.deleted_at IS NULL
       RETURNING submission.id
     )`;

/**
 * Record one failed try of a claimed job, for every queue alike. Before the
 * last try it schedules the next one after its wait; on the last it fails the
 * job. Guarded on `attempts`, so a job reclaimed after its lease expired is
 * never updated by the try that lost it.
 */
const recordFailedTry = (
  db: Database,
  job: { id: string; attempts: number },
  error: unknown
): Promise<unknown> =>
  db.query(
    `WITH failed AS (
       UPDATE outbox_events SET claimed_at = NULL, last_error = $2,
         failed_at = CASE WHEN attempts >= ${attemptBudget('topic', '$3', '$6', '$7')} THEN now() END,
         next_attempt_at = CASE WHEN attempts >= ${attemptBudget('topic', '$3', '$6', '$7')} THEN NULL
           ELSE now() + ($4::text[])[least(attempts, cardinality($4::text[]))]::interval END
       WHERE id = $1 AND attempts = $5 AND processed_at IS NULL AND failed_at IS NULL
       RETURNING topic, aggregate_id, failed_at
     ), ${rejectRunsOfFailedChecks}
     SELECT (SELECT count(*) FROM failed)::int AS updated`,
    [
      job.id,
      safeWorkerError(error),
      maxAttempts,
      retryDelays,
      job.attempts,
      longRetryTopics,
      longRetryAttempts
    ]
  );
/**
 * A paged delivery made durable progress and deliberately yielded before its
 * provider budget expired. Undo the claim increment: this is continuation, not
 * a failed provider attempt, and must never exhaust the retry budget.
 */
const recordDeferredDelivery = (
  db: Database,
  job: { id: string; attempts: number }
): Promise<unknown> =>
  db.query(
    `UPDATE outbox_events
     SET claimed_at = NULL, attempts = attempts - 1, next_attempt_at = now(),
       last_error = 'delivery deferred: next device page'
     WHERE id = $1 AND attempts = $2 AND processed_at IS NULL AND failed_at IS NULL`,
    [job.id, job.attempts]
  );

export interface WorkerStartupResult {
  service: 'worker';
  status: 'ready';
  queuedJobs: number;
}
const safeWorkerError = (error: unknown): string => {
  const message = error instanceof Error ? error.message : 'unknown worker error';
  return message
    .replace(/(password|token|authorization|cookie)\s*[=:]\s*[^\s,]+/gi, '$1=[REDACTED]')
    .replace(/-?\d{1,3}\.\d{3,}/g, '[REDACTED]')
    .slice(0, 500);
};

export const purgeExpiredRawTraces = async (db: Database): Promise<number> => {
  const expired = await db.query<{ id: string }>(
    `WITH due AS (
       SELECT id FROM activity_submissions
       WHERE deleted_at IS NULL AND raw_trace_purged_at IS NULL AND raw_trace_retention_until <= now()
     ), purged AS (
       DELETE FROM activity_chunks WHERE activity_id IN (SELECT id FROM due)
     ), raw_objects AS (
       UPDATE raw_trace_objects SET purged_at = now()
       WHERE activity_id IN (SELECT id FROM due) AND purged_at IS NULL
     )
     UPDATE activity_submissions submission SET raw_trace_purged_at = now()
     WHERE submission.id IN (SELECT id FROM due)
     RETURNING submission.id`
  );
  return expired.rows.length;
};

/** How long a processed outbox event is kept, for tracing a delivery after the fact. */
export const processedOutboxRetention = '30 days';

/**
 * Delete outbox events processed more than 30 days ago (B33). Nothing read
 * them once processed, and the table grew with every run, notification and
 * email. Failed and pending events are kept. One exception is kept too: a
 * `challenge.finished` event whose challenge is still active, because the
 * challenge enqueue treats any existing event as "already queued" and would
 * otherwise queue that challenge again. Batched, so a first run over a large
 * backlog can't hold one long delete.
 */
export const pruneProcessedOutbox = async (db: Database): Promise<number> => {
  const pruned = await db.query<{ id: string }>(
    `DELETE FROM outbox_events WHERE id IN (
       SELECT event.id FROM outbox_events event
       WHERE event.processed_at IS NOT NULL AND event.processed_at < now() - $1::interval
         AND NOT (event.topic = $2 AND EXISTS (
           SELECT 1 FROM challenges challenge
           WHERE challenge.id = event.aggregate_id AND challenge.status = 'active'))
       LIMIT 5000)
     RETURNING id`,
    [processedOutboxRetention, CHALLENGE_FINISHED_TOPIC]
  );
  return pruned.rows.length;
};

/**
 * Delete sessions that ended more than a week ago, expired or revoked. The API
 * used to do this on every sign-in, which put a table-wide delete on the path
 * a runner is waiting on. Their refresh tokens go with them (cascade), and a
 * session that is gone reads as signed out everywhere it is checked. Batched,
 * like the outbox prune.
 */
export const pruneEndedSessions = async (db: Database): Promise<number> => {
  const pruned = await db.query<{ id: string }>(
    `DELETE FROM refresh_token_families WHERE id IN (
       SELECT id FROM refresh_token_families
       WHERE expires_at < now() - interval '7 days'
          OR revoked_at < now() - interval '7 days'
       LIMIT 5000)
     RETURNING id`
  );
  return pruned.rows.length;
};

/**
 * Idle deployments still expire callback completions. The wearable helper
 * transactionally queues each sealed revoke before deleting its completion.
 */
export const pruneExpiredWearableConnectCompletions = (db: Database): Promise<number> =>
  queueExpiredCompletionRevokes(db);

/** How long an upload may stay unfinished before its points are removed. */
export const abandonedUploadRetention = '30 days';

/**
 * Remove the points of uploads that never finished.
 *
 * The 30-day raw-trace promise was kept only for finished uploads: finalize
 * is what sets `raw_trace_retention_until`, so a run whose phone died or
 * whose app was removed mid-upload kept its raw GPS for good. An upload still
 * unfinished after the same 30 days loses its points and becomes a rejected
 * run with a reason the app can show. A phone that comes back later finds
 * the run rejected, and finalize refuses it, because it is no longer
 * `received`. Batched, so a backlog can't hold one long transaction.
 */
export const expireAbandonedUploads = async (db: Database): Promise<number> => {
  return withTransaction(db, async (client) => {
    const due = await client.query<{ id: string }>(
      `SELECT id FROM activity_submissions
       WHERE status = 'received' AND deleted_at IS NULL AND created_at < now() - $1::interval
       ORDER BY created_at LIMIT 500 FOR UPDATE SKIP LOCKED`,
      [abandonedUploadRetention]
    );
    const ids = due.rows.map((row) => row.id);
    if (!ids.length) return 0;
    // A new statement takes a fresh snapshot after the submission locks are held.
    await client.query('DELETE FROM activity_chunks WHERE activity_id = ANY($1::uuid[])', [ids]);
    await client.query(
      'UPDATE raw_trace_objects SET purged_at = now() WHERE activity_id = ANY($1::uuid[]) AND purged_at IS NULL',
      [ids]
    );
    const expired = await client.query<{ id: string }>(
      `UPDATE activity_submissions submission
     SET status = 'rejected', rejection_reason = 'upload_incomplete', processed_at = now(),
       raw_trace_purged_at = coalesce(raw_trace_purged_at, now()),
       validation_errors = '["The upload never finished, so its location points were removed."]'::jsonb
     WHERE submission.id = ANY($1::uuid[])
     RETURNING submission.id`,
      [ids]
    );
    return expired.rows.length;
  });
};

/**
 * Converges user-requested deletion by removing all personal records and
 * retaining only an abuse tombstone.
 *
 * Each account is erased in its own transaction, and a failure stays with
 * that account (B29). The loop used to stop at the first failure, and since
 * the next sweep started from the same oldest account, one account that could
 * not be erased stopped everyone queued behind it, against ADR-0012's "within
 * minutes". A failed account waits before its next try, on the same schedule
 * as queued jobs, and is never given up: erasure is owed, so after the last
 * delay it keeps trying hourly. The log names only the account id and the
 * database error's code and constraint, never its message, which can quote
 * the very values being erased.
 */
export const convergeAccountDeletion = async (
  db: Database,
  logger: Logger = createLogger('worker')
): Promise<number> => {
  const accounts = await db.query<{ id: string }>(
    `SELECT id FROM accounts WHERE deletion_requested_at IS NOT NULL AND deleted_at IS NULL
       AND (erasure_next_attempt_at IS NULL OR erasure_next_attempt_at <= now())
     ORDER BY deletion_requested_at LIMIT 25`
  );
  let erased = 0;
  for (const account of accounts.rows) {
    try {
      await eraseAccount(db, account.id);
      erased += 1;
    } catch (error) {
      const failure = error as { code?: unknown; constraint?: unknown };
      logger.error('worker.account_erasure_failed', {
        accountId: account.id,
        ...(typeof failure.code === 'string' ? { code: failure.code } : {}),
        ...(typeof failure.constraint === 'string' ? { constraint: failure.constraint } : {})
      });
      try {
        await db.query(
          `UPDATE accounts SET erasure_attempts = erasure_attempts + 1,
             erasure_next_attempt_at = now()
               + ($2::text[])[least(erasure_attempts + 1, cardinality($2::text[]))]::interval
           WHERE id = $1`,
          [account.id, retryDelays]
        );
      } catch {
        // The account is retried next sweep regardless; never let this stop the rest.
      }
    }
  }
  return erased;
};

/** Erase one account, all or nothing; see `convergeAccountDeletion`. */
const eraseAccount = (db: Database, accountId: string): Promise<void> => {
  const account = { id: accountId };
  return withTransaction(db, async (client) => {
    const owned = await client.query<{ id: string }>(
      `SELECT id FROM accounts WHERE id = $1 AND deletion_requested_at IS NOT NULL
         AND deleted_at IS NULL FOR UPDATE`,
      [account.id]
    );
    if (!owned.rows[0]) return;
    await client.query(
      `INSERT INTO account_deletion_tombstones (account_id, deleted_at)
         VALUES ($1, now()) ON CONFLICT (account_id) DO NOTHING`,
      [account.id]
    );
    await client.query(
      `DELETE FROM outbox_events WHERE aggregate_id IN
         (SELECT id FROM activity_submissions WHERE account_id = $1)`,
      [account.id]
    );
    await client.query('DELETE FROM activity_submissions WHERE account_id = $1', [account.id]);
    await client.query(
      `DELETE FROM safety_share_updates WHERE share_session_id IN
         (SELECT id FROM safety_share_sessions WHERE account_id = $1)`,
      [account.id]
    );
    await client.query('DELETE FROM safety_share_sessions WHERE account_id = $1', [account.id]);
    await client.query(
      `DELETE FROM safety_contacts
         WHERE account_id = $1 OR contact_account_id = $1
           OR lower(email) = (SELECT lower(email) FROM accounts WHERE id = $1)`,
      [account.id]
    );
    // Keyed by address rather than account, so nothing cascades to it. The
    // request has done its job once erasure runs, and keeping the address
    // afterwards would retain exactly the identifier erasure exists to
    // remove (ADR-0012). `email_suppressions` is deliberately left alone: a
    // do-not-email list is how a past complaint or bounce stays honoured.
    await client.query(
      `DELETE FROM public_deletion_requests
         WHERE lower(email) = (SELECT lower(email) FROM accounts WHERE id = $1)`,
      [account.id]
    );
    await client.query('DELETE FROM account_export_requests WHERE account_id = $1', [account.id]);
    await client.query(
      'DELETE FROM account_audit_events WHERE account_id = $1 OR actor_account_id = $1',
      [account.id]
    );
    await client.query(
      'DELETE FROM privacy_audit_events WHERE account_id = $1 OR actor_account_id = $1',
      [account.id]
    );
    await client.query('DELETE FROM privacy_zones WHERE account_id = $1', [account.id]);
    await client.query(
      "UPDATE territory_claim_hall_of_fame SET display_name = 'Deleted runner' WHERE account_id = $1",
      [account.id]
    );
    // A club whose owner is erased would otherwise be left with members and
    // nobody able to appoint an admin or archive it, because the membership
    // row cascades away with the account. Archiving ends access for everyone
    // while the remaining membership rows stay as the audited record.
    await client.query(
      `UPDATE clubs SET archived_at = now()
         WHERE archived_at IS NULL AND id IN (
           SELECT club_id FROM club_memberships
           WHERE account_id = $1 AND role = 'owner' AND left_at IS NULL)`,
      [account.id]
    );
    // Watch brands are told the runner is gone, by a job that can wait out a
    // brand's outage; the connections themselves go with the account below.
    await queueBrandRevokes(client, account.id);
    await queueAppleRevoke(client, account.id);
    await client.query("SELECT set_config('runsphere.account_erasure', 'on', true)");
    await client.query('DELETE FROM accounts WHERE id = $1', [account.id]);
  });
};

export const expireSafetyShares = async (db: Database): Promise<number> => {
  const expired = await db.query<{ id: string }>(
    `UPDATE safety_share_sessions SET status = 'expired'
     WHERE status = 'active' AND expires_at <= now() RETURNING id`
  );
  return expired.rows.length;
};

/**
 * Close out sanctions the clock has ended (milestone 3.7).
 *
 * A sanction with an `expires_at` in the past no longer applies, and the read
 * paths already treat it that way. Recording the expiry gives the account and
 * any later audit one unambiguous end time instead of a row that has to be
 * re-derived from the clock every time it is read. Warnings never expire, so
 * they are never touched here.
 */
export const expireSanctions = async (db: Database): Promise<number> => {
  const expired = await db.query<{ id: string }>(
    `UPDATE sanctions SET revoked_at = expires_at, revoked_reason = 'expired'
     WHERE revoked_at IS NULL AND expires_at IS NOT NULL AND expires_at <= now()
     RETURNING id`
  );
  return expired.rows.length;
};

/**
 * One maintenance job: a name for the logs and a function returning how much
 * it did. Order in `maintenanceJobs` is the order a sweep runs them in.
 */
export interface MaintenanceJob {
  readonly name: string;
  readonly run: (db: Database, now: Date) => Promise<number>;
  /**
   * Run at most this often, for a job too costly for every sweep. Unset runs
   * every sweep. Only the worker loop tracks it; a direct call to
   * `processMaintenance` without `lastRunAt` runs every job.
   */
  readonly everyMs?: number;
}

/**
 * The global board is rebuilt from scratch: two weeks of runs for every
 * opted-in runner, deleted and written again. Every 30 seconds that was most
 * of the worker's database writes for a board people look at a few times a
 * day; five minutes behind is still fresh.
 */
export const globalBoardIntervalMs = 5 * 60_000;

/**
 * Pruning keeps weeks of finished sessions and events, so ten minutes sooner
 * or later changes nothing. Erasure, raw GPS removal and share expiry are
 * promises with a clock on them and stay on every sweep.
 */
export const pruneIntervalMs = 10 * 60_000;

/**
 * The scheduled jobs, in sweep order. The order still matters and is unchanged:
 *
 * - Deletion settles before challenge windows are queued, so an erased
 *   participant is never scored.
 * - Relays, club challenges, the global board and competitions recompute after
 *   deletions and departures, so they reflect them.
 * - Sanctions close after erasure; an expired sanction on a deleted account is
 *   nothing to record.
 * - Territory (H3 seasons) is wired in but refuses on
 *   `TERRITORY_CAPTURE_ENABLED` before its first query.
 * - Turf runs in the order a month happens: geo-tag, weekly rank, ending
 *   warning, reset. All four are state-driven, so an idle sweep is a handful of
 *   indexed reads.
 * - Run metrics backfill first, while raw points still exist (M9 9.10).
 * - ML feature extraction runs while raw traces still exist (30 days); the
 *   retrain proposals no-op without a training service.
 * - Campaigns resolve their audience last, so consent revoked anywhere in the
 *   sweep is already reflected.
 */
export const maintenanceJobs: readonly MaintenanceJob[] = [
  // Before the purge, so a run on its last day of raw points still gets metrics.
  { name: 'activity_metrics_backfill', run: (db) => processActivityMetricsBackfill(db) },
  { name: 'raw_trace_purge', run: (db) => purgeExpiredRawTraces(db) },
  { name: 'abandoned_upload_expiry', run: (db) => expireAbandonedUploads(db) },
  { name: 'final_attempt_expiry', run: (db) => failExpiredFinalAttempts(db) },
  { name: 'account_deletion', run: (db) => convergeAccountDeletion(db) },
  {
    name: 'wearable_connect_completion_prune',
    run: (db) => pruneExpiredWearableConnectCompletions(db)
  },
  { name: 'safety_share_expiry', run: (db) => expireSafetyShares(db) },
  { name: 'challenge_invite_expiry', run: (db) => cancelExpiredChallengeInvites(db) },
  { name: 'challenge_enqueue', run: (db) => enqueueDueChallenges(db) },
  { name: 'club_relays', run: (db) => processClubRelays(db) },
  { name: 'club_challenges', run: (db) => processClubChallenges(db) },
  { name: 'global_boards', run: (db) => processGlobalBoards(db), everyMs: globalBoardIntervalMs },
  { name: 'competitions', run: (db) => processCompetitions(db) },
  { name: 'sanction_expiry', run: (db) => expireSanctions(db) },
  { name: 'session_prune', run: (db) => pruneEndedSessions(db), everyMs: pruneIntervalMs },
  {
    // After account deletion, so an erased account is never granted XP (B2).
    name: 'progression_week_close',
    run: async (db, now) => (await processProgressionWeekClose({ db }, now)).accountsFinalized
  },
  {
    name: 'territory_scoring',
    run: async (db, now) => (await processTerritory({ db }, now)).contributionsWritten
  },
  {
    name: 'territory_seasons',
    run: async (db, now) => (await processTerritorySeasons({ db }, now)).weeksFinalized
  },
  {
    name: 'turf_geo_tags',
    run: async (db, now) => (await processTerritoryGeoTags({ db }, now)).tagged
  },
  {
    name: 'turf_weekly_ranks',
    run: async (db, now) => (await processTerritoryRanks({ db }, now)).rowsWritten
  },
  {
    name: 'turf_season_ending',
    run: async (db, now) =>
      (await processTerritorySeasonEnding({ db }, now))?.notificationsQueued ?? 0
  },
  {
    name: 'turf_season_reset',
    run: async (db, now) => (await processTerritorySeasonReset({ db }, now)).claimsArchived
  },
  {
    name: 'ml_feature_extraction',
    run: async (db) => (await processMlFeatureExtraction({ db })).extracted
  },
  {
    name: 'ml_retrain_proposals',
    run: async (db, now) => {
      const trainer = readMlTrainerConfig(process.env);
      const deps = { db, ...(trainer ? { trainer } : {}) };
      await processAnticheatRetrain(deps, now);
      await processQuestRecommendRetrain(deps, now);
      return 0;
    }
  },
  { name: 'campaigns', run: (db) => processCampaigns(db) },
  // Last: everything above has finished with this sweep's events.
  { name: 'outbox_prune', run: (db) => pruneProcessedOutbox(db), everyMs: pruneIntervalMs }
];

/**
 * Run every maintenance job once, in order, each in isolation.
 *
 * A job that throws is logged and skipped; the rest still run. Previously one
 * failing job (a geocode, a campaign) aborted the whole sweep and, because the
 * sweep ran before every activity, stopped all activity processing with it
 * (B3). Each job is already idempotent and state-driven, so a skipped job
 * simply catches up on the next sweep.
 */
export const processMaintenance = async (
  db: Database,
  now: Date = new Date(),
  logger?: Logger,
  jobs: readonly MaintenanceJob[] = maintenanceJobs,
  /** When each job last ran (epoch ms), for jobs with `everyMs`. */
  lastRunAt?: Map<string, number>
): Promise<number> => {
  let total = 0;
  for (const job of jobs) {
    if (job.everyMs !== undefined && lastRunAt) {
      const last = lastRunAt.get(job.name);
      if (last !== undefined && now.getTime() - last < job.everyMs) continue;
      lastRunAt.set(job.name, now.getTime());
    }
    try {
      total += await job.run(db, now);
    } catch (error) {
      // A failed run doesn't count as one: try again next sweep, not after
      // the whole interval.
      lastRunAt?.delete(job.name);
      logger?.error('worker.maintenance_job_failed', {
        job: job.name,
        error: safeWorkerError(error)
      });
    }
  }
  return total;
};

/**
 * Score one challenge whose window has closed. Scoring is separate from
 * delivery so a provider outage never blocks results, and a scoring failure
 * retries under the same attempt budget as activity validation.
 */
export const processNextChallengeFinish = async (db: Database): Promise<boolean> => {
  const event = await db.query<{ id: string; aggregate_id: string; attempts: number }>(
    `UPDATE outbox_events SET claimed_at = now(), attempts = attempts + 1, last_error = NULL
     WHERE id = (SELECT event.id FROM outbox_events event
       WHERE event.topic = $1 AND event.processed_at IS NULL AND event.failed_at IS NULL
         AND event.attempts < $2
         AND (event.claimed_at IS NULL OR event.claimed_at < now() - $3::interval)
         ${dueNow}
       ORDER BY event.created_at FOR UPDATE OF event SKIP LOCKED LIMIT 1)
     RETURNING id, aggregate_id, attempts`,
    [CHALLENGE_FINISHED_TOPIC, maxAttempts, `${staleClaimSeconds} seconds`]
  );
  const claimed = event.rows[0];
  if (!claimed) return false;
  try {
    await scoreChallenge(db, claimed.aggregate_id);
    await db.query('UPDATE outbox_events SET processed_at = now() WHERE id = $1', [claimed.id]);
  } catch (error) {
    await recordFailedTry(db, claimed, error);
  }
  return true;
};

/**
 * Claims runs whatever their status. A run's derivation commits before its
 * event is marked processed, so a worker stopped between the two left a
 * derived run behind a pending event; filtering on `validating` meant nothing
 * claimed it again and it stayed in the queue for good. `processActivity` is a
 * no-op for a run no longer `validating` (or deleted), so such an event is now
 * claimed and closed.
 */
export const processNextActivity = async (db: Database): Promise<boolean> => {
  const event = await db.query<{ id: string; aggregate_id: string; attempts: number }>(
    `UPDATE outbox_events SET claimed_at = now(), attempts = attempts + 1, last_error = NULL
     WHERE id = (SELECT event.id FROM outbox_events event
       JOIN activity_submissions submission ON submission.id = event.aggregate_id
       WHERE event.topic = 'activity.finalized' AND event.processed_at IS NULL AND event.failed_at IS NULL AND event.attempts < $1
       AND (event.claimed_at IS NULL OR event.claimed_at < now() - $2::interval)
       ${dueNow}
       ORDER BY event.created_at FOR UPDATE OF event SKIP LOCKED LIMIT 1)
     RETURNING id, aggregate_id, attempts`,
    [maxAttempts, `${staleClaimSeconds} seconds`]
  );
  const claimed = event.rows[0];
  if (!claimed) return false;
  try {
    await processActivity(db, claimed.aggregate_id);
    await db.query('UPDATE outbox_events SET processed_at = now() WHERE id = $1', [claimed.id]);
  } catch (error) {
    // On the last try this also rejects the run, so it never sits at "checking".
    await recordFailedTry(db, claimed, error);
  }
  return true;
};
export type { DeliveryHandler };

const activityFollowUpJobs = new Map<
  string,
  (db: Database, activityId: string) => Promise<unknown>
>([
  ['quest.completion_requested', (db, activityId) => completeQuestsForActivity(db, activityId)],
  ['achievement.sync_requested', (db, activityId) => syncAchievementsForActivity(db, activityId)],
  [
    LATE_IMPORT_PROGRESSION_TOPIC,
    async (db, activityId) => {
      if ((await finalizeProgressionForLateImport(db, activityId)) !== undefined) {
        await syncAchievementsForActivity(db, activityId);
      }
    }
  ]
]);
const deliveryTopics = [
  'notification.created',
  'email.transactional',
  CAMPAIGN_TOPIC,
  // Runs a watch brand said are new (ADR-0020 5b), fetched and stored.
  WEARABLE_IMPORT_TOPIC,
  // Watch brands told an erased account is gone.
  WEARABLE_REVOKE_TOPIC,
  // The same for an erased Apple sign-in (ADR-0035).
  APPLE_REVOKE_TOPIC,
  ...activityFollowUpJobs.keys()
] as const;

/**
 * Fail jobs whose last try never reported back (the worker stopped mid-try,
 * a redeploy, a crash). No queue reclaims a job that has used all its tries,
 * so without this it would stay claimed forever, and a run behind it would
 * stay "checking" (B28). Covers every queue, not only the activity
 * follow-ups it was written for.
 */
export const failExpiredFinalAttempts = async (db: Database): Promise<number> => {
  const result = await db.query<{ updated: number }>(
    `WITH failed AS (
       UPDATE outbox_events
       SET failed_at = now(), last_error = 'Worker claim expired on the final attempt'
       WHERE processed_at IS NULL AND failed_at IS NULL
         AND attempts >= ${attemptBudget('topic', '$1', '$3', '$4')} AND claimed_at < now() - $2::interval
       RETURNING topic, aggregate_id, failed_at
     ), ${rejectRunsOfFailedChecks}
     SELECT (SELECT count(*) FROM failed)::int AS updated`,
    [maxAttempts, `${staleClaimSeconds} seconds`, longRetryTopics, longRetryAttempts]
  );
  return result.rows[0]?.updated ?? 0;
};

// Push (FCM) and transactional email providers are a gated dependency: the
// Foundation gate proves inbox -> outbox -> worker end to end, but real
// delivery is wired in later. This default no-ops rather than dropping events.
const deferredDelivery: DeliveryHandler = (_topic, _aggregateId, _payload) => Promise.resolve();

/**
 * `aggregateId` limits the claim to one aggregate's events. The worker loop
 * never passes it; integration suites do, because they share one database and
 * the oldest pending event there may belong to another suite.
 */
export const processNextDelivery = async (
  db: Database,
  deliver: DeliveryHandler = deferredDelivery,
  aggregateId?: string
): Promise<boolean> => {
  const event = await db.query<{
    id: string;
    topic: string;
    aggregate_id: string;
    payload: unknown;
    attempts: number;
  }>(
    `UPDATE outbox_events SET claimed_at = now(), attempts = attempts + 1, last_error = NULL
     WHERE id = (SELECT event.id FROM outbox_events event
       WHERE event.topic = ANY($1::text[]) AND event.processed_at IS NULL AND event.failed_at IS NULL
       AND event.attempts < ${attemptBudget('event.topic', '$2', '$5', '$6')}
       AND (event.claimed_at IS NULL OR event.claimed_at < now() - $3::interval)
       AND ($4::uuid IS NULL OR event.aggregate_id = $4::uuid)
       ${dueNow}
       ORDER BY event.created_at FOR UPDATE OF event SKIP LOCKED LIMIT 1)
     RETURNING id, topic, aggregate_id, payload, attempts`,
    [
      deliveryTopics,
      maxAttempts,
      `${staleClaimSeconds} seconds`,
      aggregateId ?? null,
      longRetryTopics,
      longRetryAttempts
    ]
  );
  const claimed = event.rows[0];
  if (!claimed) return false;
  const activityFollowUp = activityFollowUpJobs.get(claimed.topic);
  try {
    const outcome = activityFollowUp
      ? await activityFollowUp(db, claimed.aggregate_id)
      : await deliver(claimed.topic, claimed.aggregate_id, claimed.payload, {
          attempt: claimed.attempts
        });
    if (outcome === 'deferred') await recordDeferredDelivery(db, claimed);
    else
      await db.query(
        'UPDATE outbox_events SET processed_at = now(), failed_at = NULL, last_error = NULL WHERE id = $1 AND attempts = $2 AND processed_at IS NULL',
        [claimed.id, claimed.attempts]
      );
  } catch (error) {
    await recordFailedTry(db, claimed, error);
  }
  return true;
};

export const startWorker = (logger: Logger = createLogger('worker')): WorkerStartupResult => {
  const result: WorkerStartupResult = { service: 'worker', status: 'ready', queuedJobs: 0 };
  logger.info('worker.started', { ...result });
  return result;
};
/** How often scheduled maintenance runs. Queues are drained continuously. */
export const defaultMaintenanceIntervalMs = 30_000;
/** Queue rounds per cycle, so a flood of work still lets maintenance run. */
export const drainRoundLimit = 200;
/**
 * Slow provider calls are bounded separately from database queue work. Push
 * pages have at most three 10-second sends (plus a 10-second OAuth cache miss),
 * and a wearable import may take about 90 seconds. This cap applies when one
 * cycle does everything (`WORKER_ONCE`); the long-running worker delivers in
 * its own loop instead (`runWorkerLoops`).
 */
export const deliveryRoundsPerCycle = 3;

export interface WorkerCycleDeps {
  db: Database;
  deliver: DeliveryHandler;
  logger: Logger;
  /** Injected for tests; defaults to the real implementations. */
  maintenance?: (db: Database, now: Date, logger: Logger) => Promise<number>;
  nextActivity?: (db: Database) => Promise<boolean>;
  nextChallenge?: (db: Database) => Promise<boolean>;
  nextDelivery?: (db: Database, deliver: DeliveryHandler) => Promise<boolean>;
  /** Monotonic wall-clock seam for bounded scheduling tests. */
  clock?: () => number;
}

export interface WorkerCycleState {
  /** Epoch ms of the last maintenance sweep; 0 means "never", so the first cycle runs one. */
  lastMaintenanceAt: number;
  /** When each job with its own interval last ran. */
  jobLastRunAt?: Map<string, number>;
}

/**
 * Run due maintenance, then drain each queue fairly. Delivery is separately
 * capped because a provider attempt can consume its full timeout; a delivery
 * backlog must not defer privacy and erasure maintenance indefinitely.
 *
 * Before this, every loop ran the full maintenance sweep and then processed at
 * most one activity, so a backlog of N runs cost N sweeps of ~20 jobs (B3).
 * Queue failures are already recorded on their outbox rows by the
 * `processNext*` functions; a failure of the claim query itself is logged here
 * and ends this drain rather than the worker.
 */
export const runWorkerCycle = async (
  deps: WorkerCycleDeps,
  state: WorkerCycleState,
  now?: number,
  maintenanceIntervalMs: number = defaultMaintenanceIntervalMs
): Promise<{ processed: number; ranMaintenance: boolean }> => {
  const nextActivity = deps.nextActivity ?? processNextActivity;
  const nextChallenge = deps.nextChallenge ?? processNextChallengeFinish;
  const nextDelivery = deps.nextDelivery ?? processNextDelivery;
  const jobLastRunAt = (state.jobLastRunAt ??= new Map());
  const maintenance =
    deps.maintenance ??
    ((db: Database, at: Date, logger: Logger) =>
      processMaintenance(db, at, logger, maintenanceJobs, jobLastRunAt));
  const clock = deps.clock ?? (now === undefined ? Date.now : () => now);

  let processed = 0;
  let ranMaintenance = false;
  const runDueMaintenance = async (): Promise<void> => {
    const instant = clock();
    if (instant - state.lastMaintenanceAt < maintenanceIntervalMs) return;
    state.lastMaintenanceAt = instant;
    ranMaintenance = true;
    try {
      await maintenance(deps.db, new Date(instant), deps.logger);
    } catch (error) {
      // processMaintenance isolates its own jobs; this only catches an
      // injected implementation that does not.
      deps.logger.error('worker.maintenance_failed', { error: safeWorkerError(error) });
    }
  };

  await runDueMaintenance();
  let deliveryRounds = 0;
  try {
    for (let round = 0; round < drainRoundLimit; round += 1) {
      // Fresh time prevents 200 sequential provider waits from blocking a
      // scheduled sweep for over half an hour.
      await runDueMaintenance();
      const hadActivity = await nextActivity(deps.db);
      const hadChallenge = await nextChallenge(deps.db);
      const hadDelivery =
        deliveryRounds < deliveryRoundsPerCycle ? await nextDelivery(deps.db, deps.deliver) : false;
      if (hadDelivery) deliveryRounds += 1;
      const worked = Number(hadActivity) + Number(hadChallenge) + Number(hadDelivery);
      processed += worked;
      if (worked === 0) break;
    }
  } catch (error) {
    deps.logger.error('worker.queue_drain_failed', { error: safeWorkerError(error) });
  }

  return { processed, ranMaintenance };
};

const maintenanceIntervalFrom = (environment: NodeJS.ProcessEnv): number => {
  const configured = Number(environment.WORKER_MAINTENANCE_INTERVAL_MS);
  return Number.isFinite(configured) && configured >= 1_000
    ? configured
    : defaultMaintenanceIntervalMs;
};

/**
 * The long-running worker: runs, challenges and maintenance take turns in one
 * loop, deliveries have their own. A push, email or watch-brand call can hold
 * for over a minute, and sharing a loop made every waiting run hold with it.
 *
 * Each loop awaits one job at a time, so deliveries stay single-flight and
 * sweeps never overlap. The loops wake each other because their work feeds
 * the other: a derived run queues quests and notifications, a watch import
 * queues a run. Resolves only once both have finished their current job, so
 * the caller can close the database safely.
 */
export const runWorkerLoops = async (
  deps: WorkerCycleDeps,
  state: WorkerCycleState,
  wake: WakeSignal,
  stop: AbortSignal,
  maintenanceIntervalMs: number = defaultMaintenanceIntervalMs
): Promise<void> => {
  const nextDelivery = deps.nextDelivery ?? processNextDelivery;
  const deliveryWake = createWakeSignal();
  const wakeBoth = () => {
    wake.notify();
    deliveryWake.notify();
  };
  stop.addEventListener('abort', wakeBoth, { once: true });

  const drainQueues = async (): Promise<void> => {
    const queueDeps: WorkerCycleDeps = { ...deps, nextDelivery: () => Promise.resolve(false) };
    while (!stop.aborted) {
      const { processed, ranMaintenance } = await runWorkerCycle(
        queueDeps,
        state,
        undefined,
        maintenanceIntervalMs
      );
      if (processed > 0 || ranMaintenance) deliveryWake.notify();
      if (processed === 0 && !stop.aborted) await wake.wait(pollMilliseconds);
    }
  };

  const drainDeliveries = async (): Promise<void> => {
    while (!stop.aborted) {
      let delivered = false;
      try {
        delivered = await nextDelivery(deps.db, deps.deliver);
      } catch (error) {
        // A failed job is recorded on its row; this is the database itself
        // failing, so wait for the next poll rather than retry at once.
        deps.logger.error('worker.delivery_drain_failed', { error: safeWorkerError(error) });
      }
      if (delivered) wake.notify();
      else if (!stop.aborted) await deliveryWake.wait(pollMilliseconds);
    }
  };

  await Promise.all([drainQueues(), drainDeliveries()]);
};

export const runWorker = async (): Promise<void> => {
  const db = createDatabase(defaultDatabaseUrl(process.env));
  const logger = createLogger('worker');
  await prepareSchema(db, process.env);
  startWorker(logger);
  // Push and email are both gated on provider credentials. Without them each
  // handler is a logged no-op rather than a failure, so events still drain and
  // the durable inbox stays the delivery of record (ADR-0009). Which providers
  // are actually configured is logged at startup by `createConfiguredDelivery`.
  const deliver = createConfiguredDelivery(db, logger);
  const once = process.env.WORKER_ONCE === 'true';
  const interval = maintenanceIntervalFrom(process.env);
  const state: WorkerCycleState = { lastMaintenanceAt: 0 };
  // A finalized run wakes the idle wait at once; the poll stays as the safety
  // net. A single sweep (WORKER_ONCE) never waits, so it never listens.
  const wake = createWakeSignal();
  const listener = once ? undefined : startActivityListener(db, wake, logger);
  const stop = new AbortController();
  const shutdown = () => stop.abort();
  process.once('SIGTERM', shutdown);
  process.once('SIGINT', shutdown);
  try {
    const deps: WorkerCycleDeps = { db, deliver, logger };
    if (once) await runWorkerCycle(deps, state, undefined, interval);
    else await runWorkerLoops(deps, state, wake, stop.signal, interval);
  } finally {
    process.off('SIGTERM', shutdown);
    process.off('SIGINT', shutdown);
    // Before `db.end()`, which waits for every checked-out client.
    listener?.stop();
    await db.end();
  }
};
