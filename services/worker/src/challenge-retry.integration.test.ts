import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import {
  createDatabase,
  defaultDatabaseUrl,
  migrate,
  postgisIntegrationEnabled,
  requirePostgisInCi,
  withTransaction
} from '@runsphere/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CHALLENGE_FINISHED_TOPIC, retryFailedChallengeFinish } from './challenge-scoring.js';
import { processNextChallengeFinish } from './worker.js';

/** Exhaustion and manual recovery of a challenge score, against real PostgreSQL. */

const enabled = postgisIntegrationEnabled();
const describePostgis = enabled ? describe : describe.skip;
const databaseUrl = defaultDatabaseUrl(process.env);
const db = createDatabase(databaseUrl);
const accountIds: string[] = [];
const missingRule = '2147483647';

beforeAll(async () => {
  if (enabled) await migrate(db);
});
afterAll(async () => {
  if (enabled && accountIds.length > 0) {
    // Outbox rows have no foreign key, so they go before what they point at.
    await db.query(
      `DELETE FROM outbox_events
       WHERE payload->>'accountId' = ANY($1::text[])
          OR aggregate_id IN (SELECT id FROM challenges WHERE challenger_account_id = ANY($1::uuid[]))
          OR aggregate_id IN (SELECT id FROM activity_submissions WHERE account_id = ANY($1::uuid[]))`,
      [accountIds]
    );
    await db.query('DELETE FROM accounts WHERE id = ANY($1::uuid[])', [accountIds]);
  }
  await db.end();
});

const createAccount = async (): Promise<string> => {
  const created = await db.query<{ id: string }>(
    `INSERT INTO accounts (email, password_hash, age_asserted_at, age_policy_version)
     VALUES ($1, 'x', now(), 'fixture') RETURNING id`,
    [`retry-${randomUUID()}@example.test`]
  );
  const id = created.rows[0]!.id;
  accountIds.push(id);
  return id;
};

/** A challenge that closed today, pinned to a missing rule, one try from failing. */
const createFixture = async () => {
  const challenger = await createAccount();
  const opponent = await createAccount();
  const challenge = await db.query<{ id: string }>(
    `INSERT INTO challenges (mode, length_days, status, challenger_account_id, opponent_account_id,
       rule_version, period_start, period_end, invite_expires_at)
     SELECT 'active_minutes', 3, 'active', $1::uuid, $2::uuid, $3::text, today - 3, today, now()
     FROM (SELECT (now() AT TIME ZONE 'Asia/Kolkata')::date AS today) clock RETURNING id`,
    [challenger, opponent, missingRule]
  );
  const challengeId = challenge.rows[0]!.id;
  const event = await db.query<{ id: string }>(
    `INSERT INTO outbox_events (topic, aggregate_id, payload, attempts)
     VALUES ($1, $2, '{}'::jsonb, 4) RETURNING id`,
    [CHALLENGE_FINISHED_TOPIC, challengeId]
  );
  return { challenger, opponent, challengeId, eventId: event.rows[0]!.id };
};

const readEvent = async (id: string) =>
  (
    await db.query<{
      attempts: number;
      claimed_at: Date | null;
      next_attempt_at: Date | null;
      failed_at: Date | null;
      processed_at: Date | null;
      last_error: string | null;
    }>(
      `SELECT attempts, claimed_at, next_attempt_at, failed_at, processed_at, last_error
       FROM outbox_events WHERE id = $1`,
      [id]
    )
  ).rows[0];

/** The real job, with every other challenge event locked so SKIP LOCKED passes over it. */
const processOnly = (eventId: string): Promise<boolean> =>
  withTransaction(db, async (client) => {
    await client.query('SELECT id FROM outbox_events WHERE topic = $1 AND id <> $2 FOR UPDATE', [
      CHALLENGE_FINISHED_TOPIC,
      eventId
    ]);
    return processNextChallengeFinish(db);
  });

const runCli = (args: string[], url: string) =>
  spawnSync(process.execPath, ['--import', 'tsx', 'src/retry-challenge.ts', ...args], {
    cwd: fileURLToPath(new URL('..', import.meta.url)),
    env: { ...process.env, DATABASE_URL: url },
    encoding: 'utf8',
    timeout: 20_000
  });

describePostgis('challenge scoring recovery', () => {
  it('requeues a failed score once, then stores one result and one notice each', async () => {
    const { challenger, opponent, challengeId, eventId } = await createFixture();
    const run = await db.query<{ id: string }>(
      `INSERT INTO activity_submissions (account_id, idempotency_key, movement_type,
         request_fingerprint, status, processed_at, finalized_at, source)
       VALUES ($1, $2, 'run', 'fixture', 'derived', now() - interval '36 hours',
         now() - interval '36 hours', 'phone') RETURNING id`,
      [challenger, randomUUID()]
    );
    await db.query(
      `INSERT INTO activity_validation_outputs (activity_id, active_duration_seconds,
         distance_meters, accepted_point_count, rejected_point_count, rejected_gap_count,
         validation_algorithm_version, created_at)
       VALUES ($1, 1800, 1000, 50, 0, 0, 'fixture', now() - interval '36 hours')`,
      [run.rows[0]!.id]
    );

    expect(await processOnly(eventId)).toBe(true);
    expect(await readEvent(eventId)).toMatchObject({
      attempts: 5,
      failed_at: expect.any(Date),
      processed_at: null,
      last_error: `Challenge rule version ${missingRule} is no longer readable`
    });
    expect(await processOnly(eventId)).toBe(false);

    await db.query("UPDATE challenges SET rule_version = '1' WHERE id = $1", [challengeId]);
    const retries = await Promise.all([
      retryFailedChallengeFinish(db, eventId),
      retryFailedChallengeFinish(db, eventId)
    ]);
    expect(retries.filter(Boolean)).toHaveLength(1);
    expect(await readEvent(eventId)).toEqual({
      attempts: 0,
      claimed_at: null,
      next_attempt_at: null,
      failed_at: null,
      processed_at: null,
      last_error: null
    });

    expect(await processOnly(eventId)).toBe(true);
    expect(await readEvent(eventId)).toMatchObject({
      attempts: 1,
      failed_at: null,
      processed_at: expect.any(Date)
    });
    expect(await retryFailedChallengeFinish(db, eventId)).toBe(false);
    expect(await processOnly(eventId)).toBe(false);

    const result = await db.query<{ status: string; winner_account_id: string | null }>(
      `SELECT challenge.status, result.winner_account_id FROM challenges challenge
       JOIN challenge_results result ON result.challenge_id = challenge.id
       WHERE challenge.id = $1`,
      [challengeId]
    );
    expect(result.rows).toEqual([{ status: 'finished', winner_account_id: challenger }]);
    const scores = await db.query<{ account_id: string; score: number }>(
      `SELECT account_id, score FROM challenge_participant_results
       WHERE challenge_id = $1 ORDER BY score DESC`,
      [challengeId]
    );
    expect(scores.rows).toEqual([
      { account_id: challenger, score: 30 },
      { account_id: opponent, score: 0 }
    ]);
    const notices = await db.query<{ account_id: string }>(
      'SELECT account_id FROM notification_inbox WHERE account_id = ANY($1::uuid[])',
      [[challenger, opponent]]
    );
    expect(notices.rows.map((notice) => notice.account_id).sort()).toEqual(
      [challenger, opponent].sort()
    );
    const events = await db.query<{ id: string }>(
      'SELECT id FROM outbox_events WHERE topic = $1 AND aggregate_id = $2',
      [CHALLENGE_FINISHED_TOPIC, challengeId]
    );
    expect(events.rows).toEqual([{ id: eventId }]);
  });

  it.each([
    ['another topic', "UPDATE outbox_events SET topic = 'fixture.other' WHERE id = $1"],
    ['an event that has not failed', 'UPDATE outbox_events SET failed_at = NULL WHERE id = $1'],
    ['a processed event', 'UPDATE outbox_events SET processed_at = now() WHERE id = $1'],
    [
      'a challenge that is not active',
      `UPDATE challenges SET status = 'cancelled'
       WHERE id = (SELECT aggregate_id FROM outbox_events WHERE id = $1)`
    ],
    [
      'a challenge still running in Kolkata',
      `UPDATE challenges SET period_start = period_start + 1, period_end = period_end + 1
       WHERE id = (SELECT aggregate_id FROM outbox_events WHERE id = $1)`
    ]
  ])('leaves %s alone', async (_case, change) => {
    const { eventId } = await createFixture();
    await db.query(
      "UPDATE outbox_events SET attempts = 5, failed_at = now(), last_error = 'fixture' WHERE id = $1",
      [eventId]
    );
    await db.query(change, [eventId]);
    const before = await readEvent(eventId);
    expect(await retryFailedChallengeFinish(db, eventId)).toBe(false);
    expect(await readEvent(eventId)).toEqual(before);
  });

  it('reports each command outcome by exit code without connection details', async () => {
    const { eventId } = await createFixture();
    expect(await processOnly(eventId)).toBe(true);

    const unreachable = 'postgresql://nobody:fixture-password@127.0.0.1:1/none';
    for (const args of [[], ['not-an-id'], [eventId, eventId]]) {
      const invalid = runCli(args, unreachable);
      expect(invalid.status).toBe(1);
      expect(invalid.stderr).toContain('Usage:');
    }
    const unset = runCli([eventId], '');
    expect(unset.status).toBe(1);
    expect(unset.stderr).toContain('Set DATABASE_URL');
    const failed = runCli([eventId], unreachable);
    expect(failed.status).toBe(1);
    expect(failed.stderr).toContain('Retry failed.');
    expect(failed.stderr).not.toMatch(/fixture-password|127\.0\.0\.1/);

    const queued = runCli([eventId], databaseUrl);
    expect(queued.status).toBe(0);
    expect(queued.stdout).toContain('queued again');
    const repeated = runCli([eventId], databaseUrl);
    expect(repeated.status).toBe(1);
    expect(repeated.stderr).toContain('Nothing queued');
  }, 60_000);
});

describe('challenge recovery integration gate', () => {
  it('is open in CI', () => {
    expect(() => requirePostgisInCi()).not.toThrow();
  });
});
