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
import { failExpiredActivityFollowUps, processNextDelivery } from './worker.js';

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

  it('marks expired final attempts as failed and preserves other jobs', async () => {
    const aggregateId = randomUUID();
    const ids = [aggregateId, randomUUID(), randomUUID()];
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
    expect(await failExpiredActivityFollowUps(db)).toBeGreaterThanOrEqual(2);
    const first = await failedHere();
    await failExpiredActivityFollowUps(db);
    // A second sweep changes nothing it already failed.
    expect(await failedHere()).toEqual(first);
    expect(first.map(({ failed_at: _failedAt, ...row }) => row)).toEqual(
      ['achievement.sync_requested', 'quest.completion_requested'].map((topic) => ({
        aggregate_id: aggregateId,
        topic,
        last_error: 'Worker claim expired on the final attempt'
      }))
    );
  });
});
