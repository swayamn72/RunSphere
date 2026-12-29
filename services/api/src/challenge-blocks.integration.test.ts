import { randomUUID } from 'node:crypto';
import {
  createDatabase,
  defaultDatabaseUrl,
  migrate,
  postgisIntegrationEnabled,
  requirePostgisInCi
} from '@runsphere/db';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { buildApp } from './app.js';
import { createAccessToken } from './auth.js';

/**
 * B55 against real PostgreSQL: once either runner blocks the other, a
 * challenge between them can't be accepted, doesn't show, and doesn't notify.
 */
const enabled = postgisIntegrationEnabled();
const describePostgis = enabled ? describe : describe.skip;
const db = createDatabase(defaultDatabaseUrl(process.env));
const SECRET = 'challenge-blocks-integration-secret';
const app = buildApp({ db, authSecret: SECRET });
const created: string[] = [];

beforeAll(async () => {
  if (enabled) await migrate(db);
}, 120_000);

afterAll(async () => {
  if (enabled && created.length > 0)
    await db.query('DELETE FROM accounts WHERE id = ANY($1)', [created]);
  await app.close();
  await db.end();
});

const makeAccount = async (): Promise<string> => {
  const row = await db.query<{ id: string }>(
    `INSERT INTO accounts (email, password_hash, age_asserted_at, age_policy_version)
     VALUES ($1, 'x', now(), '2026-01') RETURNING id`,
    [`challenge-block-${randomUUID()}@example.test`]
  );
  created.push(row.rows[0]!.id);
  return row.rows[0]!.id;
};

const invite = async (
  challenger: string,
  opponent: string,
  startsOn: string | null = null
): Promise<string> => {
  const row = await db.query<{ id: string }>(
    `INSERT INTO challenges (mode, length_days, challenger_account_id, opponent_account_id,
       rule_version, period_start, period_end, invite_expires_at)
     VALUES ('active_minutes', 3, $1, $2, '1', coalesce($3::date, current_date),
       coalesce($3::date, current_date) + 3,
       now() + interval '2 days')
     RETURNING id`,
    [challenger, opponent, startsOn]
  );
  return row.rows[0]!.id;
};

const as = (accountId: string) => ({
  authorization: `Bearer ${createAccessToken(accountId, SECRET)}`
});

const listed = async (accountId: string): Promise<string[]> => {
  const response = await app.inject({
    method: 'GET',
    url: '/v1/challenges',
    headers: as(accountId)
  });
  expect(response.statusCode).toBe(200);
  return (response.json() as { data: { id: string }[] }).data.map((row) => row.id);
};

const notices = async (accountId: string) =>
  (
    await db.query<{ count: number }>(
      `SELECT count(*)::int AS count FROM notification_inbox
       WHERE account_id = $1 AND kind = 'challenge_invite'`,
      [accountId]
    )
  ).rows[0]!.count;

describePostgis('challenges between blocked runners (B55)', () => {
  it('cancels an open invite when either runner blocks the other', async () => {
    const challenger = await makeAccount();
    const opponent = await makeAccount();
    const challengeId = await invite(challenger, opponent);

    const blocked = await app.inject({
      method: 'POST',
      url: '/v1/blocks',
      headers: as(opponent),
      payload: { accountId: challenger }
    });
    expect(blocked.statusCode).toBe(200);

    const status = await db.query<{ status: string }>(
      'SELECT status FROM challenges WHERE id = $1',
      [challengeId]
    );
    expect(status.rows[0]!.status).toBe('cancelled');
  });

  it('hides it and refuses an answer while a block stands, telling nobody', async () => {
    const challenger = await makeAccount();
    const opponent = await makeAccount();
    const challengeId = await invite(challenger, opponent);
    expect(await listed(opponent)).toContain(challengeId);
    // A block written without the route's clean-up, as from before this fix.
    await db.query('INSERT INTO blocks (blocker_account_id, blocked_account_id) VALUES ($1, $2)', [
      challenger,
      opponent
    ]);

    expect(await listed(opponent)).not.toContain(challengeId);
    expect(await listed(challenger)).not.toContain(challengeId);
    const answer = await app.inject({
      method: 'PATCH',
      url: `/v1/challenges/${challengeId}`,
      headers: as(opponent),
      payload: { accept: true }
    });
    expect(answer.statusCode).toBe(409);
    expect(await notices(challenger)).toBe(0);
    const result = await app.inject({
      method: 'GET',
      url: `/v1/challenges/${challengeId}/result`,
      headers: as(challenger)
    });
    expect(result.statusCode).toBe(404);
  });
});

describe('the PostGIS gate', () => {
  it('is open in CI', () => {
    expect(() => requirePostgisInCi()).not.toThrow();
  });
});

describePostgis('challenge calendar dates', () => {
  it('returns the stored date through summaries and results in a positive UTC offset', async () => {
    vi.stubEnv('TZ', 'Asia/Kolkata');
    try {
      const challenger = await makeAccount();
      const opponent = await makeAccount();
      const challengeId = await invite(challenger, opponent, '2026-08-31');
      await db.query('INSERT INTO challenge_results (challenge_id, rule_version) VALUES ($1, $2)', [
        challengeId,
        '1'
      ]);
      await db.query(
        `INSERT INTO challenge_participant_results (challenge_id, account_id, score)
         VALUES ($1, $2, 0), ($1, $3, 0)`,
        [challengeId, challenger, opponent]
      );
      await db.query("UPDATE challenges SET status = 'finished' WHERE id = $1", [challengeId]);

      const dates = { periodStart: '2026-08-31', periodEnd: '2026-09-03' };
      const list = await app.inject({
        method: 'GET',
        url: '/v1/challenges',
        headers: as(opponent)
      });
      expect(list.statusCode).toBe(200);
      expect(list.json().data).toContainEqual(
        expect.objectContaining({ id: challengeId, ...dates })
      );

      const result = await app.inject({
        method: 'GET',
        url: `/v1/challenges/${challengeId}/result`,
        headers: as(opponent)
      });
      expect(result.statusCode).toBe(200);
      expect(result.json()).toMatchObject(dates);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
