import { randomUUID } from 'node:crypto';
import {
  createDatabase,
  defaultDatabaseUrl,
  migrate,
  postgisIntegrationEnabled
} from '@runsphere/db';
import { buildApp } from '@runsphere/api';
import { syncAchievementsForActivity } from '@runsphere/api/achievements';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { failExpiredFinalAttempts, processNextDelivery, pruneProcessedOutbox } from './worker.js';

/**
 * M1.7 against real PostgreSQL: the worker awards achievements as a run is
 * derived, without the runner opening the Achievements screen, and never
 * awards twice.
 */
const enabled = postgisIntegrationEnabled();
const describePostgis = enabled ? describe : describe.skip;
const db = createDatabase(defaultDatabaseUrl(process.env));
const app = buildApp({ db, authSecret: 'achievement-sync-integration-secret' });

beforeAll(async () => {
  if (enabled) await migrate(db);
});
afterAll(async () => {
  await app.close();
  await db.end();
});

const register = async (): Promise<string> => {
  const response = await app.inject({
    method: 'POST',
    url: '/v1/auth/register',
    remoteAddress: `192.0.2.${Math.floor(Math.random() * 250) + 1}`,
    payload: {
      email: `ach-${randomUUID()}@example.test`,
      password: 'a-safe-pilot-password',
      dateOfBirth: '1990-01-01',
      policyVersion: 'm2'
    }
  });
  expect(response.statusCode).toBe(201);
  const { accessToken } = response.json() as { accessToken: string };
  return JSON.parse(Buffer.from(accessToken.split('.')[0]!, 'base64url').toString()).sub as string;
};

const run = async (accountId: string, status: 'derived' | 'rejected') => {
  const inserted = await db.query<{ id: string }>(
    `INSERT INTO activity_submissions (account_id, idempotency_key, movement_type, request_fingerprint,
       status, processed_at, finalized_at)
     VALUES ($1, $2, 'run', 'fixture', 'validating', now(), now()) RETURNING id`,
    [accountId, randomUUID()]
  );
  const id = inserted.rows[0]!.id;
  if (status === 'derived')
    await db.query(
      `INSERT INTO activity_validation_outputs (activity_id, active_duration_seconds, distance_meters,
         accepted_point_count, rejected_point_count, rejected_gap_count, validation_algorithm_version)
       VALUES ($1, 1800, 5000, 50, 0, 0, 'fixture')`,
      [id]
    );
  await db.query('UPDATE activity_submissions SET status = $2 WHERE id = $1', [id, status]);
  return id;
};

const achievementJobs = async (activityId: string) =>
  (
    await db.query<{ processed_at: Date | null }>(
      `SELECT processed_at FROM outbox_events
       WHERE topic = 'achievement.sync_requested' AND aggregate_id = $1`,
      [activityId]
    )
  ).rows;

const awards = async (accountId: string) =>
  (
    await db.query<{ achievement_key: string }>(
      'SELECT achievement_key FROM achievement_awards WHERE account_id = $1 ORDER BY achievement_key',
      [accountId]
    )
  ).rows.map((row) => row.achievement_key);

describePostgis('achievements awarded by the worker (M1.7)', () => {
  it('awards First Steps when the first run is derived, with its XP, exactly once', async () => {
    const accountId = await register();
    const activityId = await run(accountId, 'derived');

    expect(await achievementJobs(activityId)).toEqual([{ processed_at: null }]);
    // Scoped to this run: the shared test database holds other suites' events,
    // and an unscoped drain can spend every round on older ones.
    for (let attempt = 0; attempt < 5; attempt += 1) {
      if ((await achievementJobs(activityId))[0]?.processed_at) break;
      if (!(await processNextDelivery(db, undefined, activityId))) break;
    }
    expect(await achievementJobs(activityId)).toEqual([{ processed_at: expect.any(Date) }]);
    expect(await awards(accountId)).toContain('first_steps');

    const xp = await db.query<{ amount: number }>(
      `SELECT amount FROM xp_entries WHERE account_id = $1 AND dedupe_key = 'achievement:first_steps'`,
      [accountId]
    );
    expect(xp.rows).toHaveLength(1);

    // A retried event, or the screen's sync racing the worker, adds nothing.
    expect(await syncAchievementsForActivity(db, activityId)).toEqual({
      status: 'synced',
      newlyAwarded: 0
    });
    const xpAgain = await db.query(
      `SELECT 1 FROM xp_entries WHERE account_id = $1 AND dedupe_key = 'achievement:first_steps'`,
      [accountId]
    );
    expect(xpAgain.rows).toHaveLength(1);
  });

  it('skips a rejected run: it changes no achievement', async () => {
    const accountId = await register();
    const activityId = await run(accountId, 'rejected');
    expect(await achievementJobs(activityId)).toEqual([]);

    expect(await syncAchievementsForActivity(db, activityId)).toBeUndefined();
    expect(await awards(accountId)).toEqual([]);
  });

  it('marks expired final attempts as failed in every queue and preserves other jobs', async () => {
    const aggregateId = randomUUID();
    const ids: string[] = [aggregateId, randomUUID(), randomUUID()];
    await db.query(
      `INSERT INTO outbox_events (aggregate_id, topic, payload, attempts, claimed_at, processed_at)
       VALUES
         ($1, 'achievement.sync_requested', '{}', 5, now() - interval '6 minutes', NULL),
         ($1, 'quest.completion_requested', '{}', 5, now() - interval '6 minutes', NULL),
         ($2, 'achievement.sync_requested', '{}', 5, now(), NULL),
         ($2, 'quest.completion_requested', '{}', 4, now() - interval '6 minutes', NULL),
         ($3, 'achievement.sync_requested', '{}', 5, now() - interval '6 minutes', now()),
         ($3, 'notification.created', '{}', 5, now() - interval '6 minutes', NULL)`,
      ids
    );
    // A run whose last check stopped mid-try (B28): it must not stay "checking".
    const accountId = await register();
    const stuck = await db.query<{ id: string }>(
      `INSERT INTO activity_submissions (account_id, idempotency_key, movement_type, request_fingerprint,
         status, finalized_at)
       VALUES ($1, $2, 'run', 'fixture', 'validating', now()) RETURNING id`,
      [accountId, randomUUID()]
    );
    const stuckRun = stuck.rows[0]!.id;
    ids.push(stuckRun);
    await db.query(
      `INSERT INTO outbox_events (aggregate_id, topic, payload, attempts, claimed_at)
       VALUES ($1, 'activity.finalized', '{}', 5, now() - interval '6 minutes')`,
      [stuckRun]
    );

    // Counts and reads are scoped to this test's rows: the shared database can
    // hold other suites' expired jobs, which the sweep also (correctly) fails.
    const failedHere = async () =>
      (
        await db.query<{
          aggregate_id: string;
          topic: string;
          last_error: string;
          failed_at: Date;
        }>(
          `SELECT aggregate_id, topic, last_error, failed_at FROM outbox_events
           WHERE failed_at IS NOT NULL AND aggregate_id = ANY($1::uuid[]) ORDER BY topic`,
          [ids]
        )
      ).rows;
    expect(await failExpiredFinalAttempts(db)).toBeGreaterThanOrEqual(4);
    const first = await failedHere();
    await failExpiredFinalAttempts(db);
    // A second sweep changes nothing it already failed.
    expect(await failedHere()).toEqual(first);
    const lastError = 'Worker claim expired on the final attempt';
    expect(first.map(({ failed_at: _failedAt, ...row }) => row)).toEqual([
      { aggregate_id: aggregateId, topic: 'achievement.sync_requested', last_error: lastError },
      { aggregate_id: stuckRun, topic: 'activity.finalized', last_error: lastError },
      { aggregate_id: ids[2], topic: 'notification.created', last_error: lastError },
      { aggregate_id: aggregateId, topic: 'quest.completion_requested', last_error: lastError }
    ]);
    const run = await db.query<{ status: string; rejection_reason: string }>(
      'SELECT status, rejection_reason FROM activity_submissions WHERE id = $1',
      [stuckRun]
    );
    expect(run.rows[0]).toEqual({ status: 'rejected', rejection_reason: 'processing_failed' });
  });

  it('waits before each retry instead of spending every try at once (B27)', async () => {
    const aggregateId = randomUUID();
    await db.query(
      `INSERT INTO outbox_events (aggregate_id, topic, payload) VALUES ($1, 'notification.created', '{}')`,
      [aggregateId]
    );
    const outage = async () => {
      throw new Error('provider unavailable');
    };
    const job = async () =>
      (
        await db.query<{
          attempts: number;
          claimed_at: Date | null;
          failed_at: Date | null;
          wait_seconds: number | null;
        }>(
          `SELECT attempts, claimed_at, failed_at,
             extract(epoch FROM next_attempt_at - now())::int AS wait_seconds
           FROM outbox_events WHERE aggregate_id = $1`,
          [aggregateId]
        )
      ).rows[0]!;

    expect(await processNextDelivery(db, outage, aggregateId)).toBe(true);
    expect(await job()).toMatchObject({ attempts: 1, claimed_at: null, failed_at: null });
    expect((await job()).wait_seconds).toBeGreaterThan(50);
    expect((await job()).wait_seconds).toBeLessThanOrEqual(60);
    // Not taken again while it waits: the outage gets time to pass.
    expect(await processNextDelivery(db, outage, aggregateId)).toBe(false);

    // The fourth failure waits an hour; the fifth is final.
    await db.query(
      `UPDATE outbox_events SET attempts = 3, next_attempt_at = now() - interval '1 second'
       WHERE aggregate_id = $1`,
      [aggregateId]
    );
    expect(await processNextDelivery(db, outage, aggregateId)).toBe(true);
    expect((await job()).wait_seconds).toBeGreaterThan(3_500);
    await db.query(
      `UPDATE outbox_events SET next_attempt_at = now() - interval '1 second' WHERE aggregate_id = $1`,
      [aggregateId]
    );
    expect(await processNextDelivery(db, outage, aggregateId)).toBe(true);
    expect(await job()).toMatchObject({
      attempts: 5,
      failed_at: expect.any(Date),
      wait_seconds: null
    });
  });

  it('prunes events processed over 30 days ago and keeps everything else (B33)', async () => {
    const [old, recent, pending, failed] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
    await db.query(
      `INSERT INTO outbox_events (aggregate_id, topic, payload, created_at, processed_at, failed_at)
       VALUES
         ($1, 'notification.created', '{}', now() - interval '40 days', now() - interval '31 days', NULL),
         ($2, 'notification.created', '{}', now() - interval '40 days', now() - interval '29 days', NULL),
         ($3, 'notification.created', '{}', now() - interval '40 days', NULL, NULL),
         ($4, 'notification.created', '{}', now() - interval '40 days', NULL, now() - interval '35 days')`,
      [old, recent, pending, failed]
    );
    // Other suites' old events may be pruned too; only this test's rows are asserted.
    for (let sweep = 0; sweep < 10; sweep += 1) if ((await pruneProcessedOutbox(db)) === 0) break;
    const left = await db.query<{ aggregate_id: string }>(
      'SELECT aggregate_id FROM outbox_events WHERE aggregate_id = ANY($1::uuid[])',
      [[old, recent, pending, failed]]
    );
    expect(left.rows.map((row) => row.aggregate_id).sort()).toEqual(
      [recent, pending, failed].sort()
    );
    await db.query('DELETE FROM outbox_events WHERE aggregate_id = ANY($1::uuid[])', [
      [recent, pending, failed]
    ]);
  });
});
