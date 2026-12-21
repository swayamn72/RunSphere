import { randomUUID } from 'node:crypto';
import {
  createDatabase,
  defaultDatabaseUrl,
  migrate,
  postgisIntegrationEnabled,
  requirePostgisInCi,
  withTransaction
} from '@runsphere/db';
import { rankWeekStart } from '@runsphere/domain';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { hideAccountPendingErasure } from './account-withdrawal.js';
import { buildApp } from './app.js';
import { createAccessToken } from './auth.js';
import { MAX_LIVE_EMAIL_LINKS } from './auth-routes.js';

/**
 * What only real PostgreSQL can show: two requests at once, limits counted in
 * the same statement that writes, and who a board leaves out.
 */
const enabled = postgisIntegrationEnabled();
const describePostgis = enabled ? describe : describe.skip;
const db = createDatabase(defaultDatabaseUrl(process.env));
const SECRET = 'concurrent-requests-integration-secret';
const app = buildApp({ db, authSecret: SECRET });
const created: string[] = [];
const events: string[] = [];

beforeAll(async () => {
  if (enabled) await migrate(db);
}, 120_000);

afterAll(async () => {
  if (enabled) {
    await db.query('DELETE FROM territory_events WHERE id = ANY($1)', [events]);
    await db.query('DELETE FROM public_deletion_requests WHERE account_id = ANY($1)', [created]);
    await db.query('DELETE FROM accounts WHERE id = ANY($1)', [created]);
  }
  await app.close();
  await db.end();
});

interface Runner {
  id: string;
  username: string;
  email: string;
}

const runner = async (): Promise<Runner> => {
  const username = `cr_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
  const email = `${username}@example.test`;
  const row = await db.query<{ id: string }>(
    `INSERT INTO accounts (email, username, password_hash, age_asserted_at, age_policy_version,
       email_verified_at, email_verification_status, trust_established_at)
     VALUES ($1, $2, 'x', now(), '2026-01', now(), 'verified', now()) RETURNING id`,
    [email, username]
  );
  const id = row.rows[0]!.id;
  created.push(id);
  await db.query(
    `INSERT INTO profiles (account_id, display_name, cosmetic)
     VALUES ($1, $2, '{"avatarKey":"default"}') ON CONFLICT DO NOTHING`,
    [id, username]
  );
  return { id, username, email };
};

const as = (who: Runner) => ({ authorization: `Bearer ${createAccessToken(who.id, SECRET)}` });

const ask = (from: Runner, to: Runner) =>
  app.inject({
    method: 'POST',
    url: '/v1/friends/requests',
    headers: as(from),
    payload: { username: to.username }
  });

const pendingBetween = async (a: Runner, b: Runner) =>
  (
    await db.query<{ count: number }>(
      `SELECT count(*)::int AS count FROM friend_requests WHERE status = 'pending'
         AND requester_account_id = ANY($1) AND addressee_account_id = ANY($1)`,
      [[a.id, b.id]]
    )
  ).rows[0]!.count;

describePostgis('two requests at once', () => {
  it('leaves one friend request when both runners ask, or one asks twice', async () => {
    for (let round = 0; round < 6; round += 1) {
      const [a, b] = [await runner(), await runner()];
      const answers = await Promise.all(
        round % 2 ? [ask(a, b), ask(a, b), ask(a, b)] : [ask(a, b), ask(b, a)]
      );
      expect(answers.map((answer) => answer.statusCode)).toEqual(answers.map(() => 202));
      expect(await pendingBetween(a, b)).toBe(1);
    }
  });

  it('answers 409, not 500, to the second of two challenges', async () => {
    for (let round = 0; round < 4; round += 1) {
      const [a, b] = [await runner(), await runner()];
      await db.query(
        'INSERT INTO friendships (account_id, friend_account_id) VALUES ($1, $2), ($2, $1)',
        [a.id, b.id]
      );
      const challenge = (from: Runner, to: Runner) =>
        app.inject({
          method: 'POST',
          url: '/v1/challenges',
          headers: as(from),
          payload: { friendAccountId: to.id, mode: 'active_minutes', lengthDays: 3 }
        });
      const answers = await Promise.all([challenge(a, b), challenge(b, a), challenge(a, b)]);
      expect(answers.map((answer) => answer.statusCode).sort()).toEqual([201, 409, 409]);
    }
  });
});

describePostgis('links by email', () => {
  it.each([
    {
      name: 'password reset',
      url: '/v1/account/password-reset',
      table: 'password_reset_tokens',
      seed: `INSERT INTO password_reset_tokens (account_id, token_hash, expires_at)
        SELECT $1, encode(gen_random_bytes(32), 'hex'), now() + interval '1 hour'
        FROM generate_series(1, $2::int)`,
      payload: (who: Runner) => ({ email: who.email })
    },
    {
      name: 'email verification',
      url: '/v1/account/email-verification',
      table: 'email_verification_tokens',
      seed: `INSERT INTO email_verification_tokens (account_id, token_hash, expires_at)
        SELECT $1, encode(gen_random_bytes(32), 'hex'), now() + interval '1 day'
        FROM generate_series(1, $2::int)`,
      payload: undefined
    },
    {
      name: 'account deletion',
      url: '/v1/account/deletion-request',
      table: 'public_deletion_requests',
      seed: `INSERT INTO public_deletion_requests (email, account_id, verification_token_hash, expires_at)
        SELECT lower(email), id, encode(gen_random_bytes(32), 'hex'), now() + interval '1 day'
        FROM accounts, generate_series(1, $2::int) WHERE id = $1`,
      payload: (who: Runner) => ({ email: who.email })
    }
  ])('stops sending $name links while enough still work, and answers the same', async (kind) => {
    const who = await runner();
    const send = () =>
      app.inject({
        method: 'POST',
        url: kind.url,
        headers: as(who),
        ...(kind.payload ? { payload: kind.payload(who) } : {})
      });
    const count = async () =>
      (
        await db.query<{ count: number }>(
          `SELECT count(*)::int AS count FROM ${kind.table} WHERE account_id = $1`,
          [who.id]
        )
      ).rows[0]!.count;

    await db.query(kind.seed, [who.id, MAX_LIVE_EMAIL_LINKS - 1]);
    const sent = await send();
    expect(await count()).toBe(MAX_LIVE_EMAIL_LINKS);
    const held = await send();
    expect(await count()).toBe(MAX_LIVE_EMAIL_LINKS);
    expect([sent.statusCode, held.statusCode]).toEqual([202, 202]);
    expect(held.json()).toEqual(sent.json());

    // Links from over an hour ago don't count, even unused ones that never
    // arrived, so the owner is never locked out for long.
    await db.query(
      `UPDATE ${kind.table} SET created_at = now() - interval '61 minutes' WHERE account_id = $1`,
      [who.id]
    );
    expect((await send()).statusCode).toBe(202);
    expect(await count()).toBe(MAX_LIVE_EMAIL_LINKS + 1);
  });
});

describePostgis('who and what the Turf boards show', () => {
  it('takes a runner waiting to be erased off the ground at once', async () => {
    const who = await runner();
    await withTransaction(db, (client) => hideAccountPendingErasure(client, who.id));
    const settings = await db.query(
      'SELECT name_on_ground, draw_ground, ghost_races FROM privacy_settings WHERE account_id = $1',
      [who.id]
    );
    expect(settings.rows[0]).toEqual({
      name_on_ground: false,
      draw_ground: false,
      ghost_races: false
    });
  });

  it('names neither a suspended nor a leaving runner in the records, even to a friend', async () => {
    const [reader, suspended, leaving] = [await runner(), await runner(), await runner()];
    const city = `Test ${randomUUID()}`;
    for (const [type, who] of [
      ['largest_holding', suspended],
      ['largest_claim', leaving]
    ] as const) {
      await db.query(
        'INSERT INTO friendships (account_id, friend_account_id) VALUES ($1, $2), ($2, $1)',
        [reader.id, who.id]
      );
      await db.query(
        `INSERT INTO territory_claim_hall_of_fame
           (record_type, scope, scope_key, value_sqm, account_id, display_name, season_month)
         VALUES ($1, 'city', $2, 100, $3, $4, '2026-11')`,
        [type, city, who.id, who.username]
      );
    }
    const names = async () =>
      (
        (
          await app.inject({
            method: 'GET',
            url: `/v1/territory/leaderboard/hall-of-fame?scope=city&scopeKey=${encodeURIComponent(city)}`,
            headers: as(reader)
          })
        ).json() as { entries: { displayName: string }[] }
      ).entries.map((entry) => entry.displayName);
    try {
      expect((await names()).sort()).toEqual([suspended.username, leaving.username].sort());
      await db.query(
        `INSERT INTO sanctions (account_id, kind, reason, statement, issued_by_account_id)
         VALUES ($1, 'social_suspension', 'harassment', 'Test suspension.', $2)`,
        [suspended.id, reader.id]
      );
      await db.query('UPDATE accounts SET deletion_requested_at = now() WHERE id = $1', [
        leaving.id
      ]);
      expect(await names()).toEqual(['Runner', 'Runner']);
    } finally {
      await db.query('DELETE FROM territory_claim_hall_of_fame WHERE scope_key = $1', [city]);
    }
  });

  it('leaves a suspended runner off the weekly board', async () => {
    const [reader, held] = [await runner(), await runner()];
    // Its own city, so no other claim or snapshot is on this board.
    const city = `Test ${randomUUID()}`;
    const season = (
      await app.inject({
        method: 'GET',
        url: '/v1/territory/leaderboard?scope=global',
        headers: as(reader)
      })
    ).json() as { seasonMonth: string };
    await db.query(
      `INSERT INTO territory_claim_season_snapshots (account_id, season_month, kind, scope,
         scope_key, week_start, total_area_sqm, peak_area_sqm, claim_count, rank)
       VALUES ($1, $2, 'weekly', 'city', $3, $4::date, 100, 100, 1, 1)`,
      [held.id, season.seasonMonth, city, rankWeekStart(new Date())]
    );
    const entries = async () =>
      (
        (
          await app.inject({
            method: 'GET',
            url: `/v1/territory/leaderboard?scope=city&period=week&scopeKey=${encodeURIComponent(city)}`,
            headers: as(reader)
          })
        ).json() as { entries: unknown[] }
      ).entries.length;
    expect(await entries()).toBe(1);
    await db.query(
      `INSERT INTO sanctions (account_id, kind, reason, statement, issued_by_account_id)
       VALUES ($1, 'social_suspension', 'harassment', 'Test suspension.', $2)`,
      [held.id, reader.id]
    );
    expect(await entries()).toBe(0);
  });

  it('refuses a challenge to somebody who blocks the challenger at the same moment', async () => {
    const [a, b] = [await runner(), await runner()];
    await db.query(
      'INSERT INTO friendships (account_id, friend_account_id) VALUES ($1, $2), ($2, $1)',
      [a.id, b.id]
    );
    const client = await db.connect();
    try {
      await client.query('BEGIN');
      await client.query('SELECT id FROM accounts WHERE id = ANY($1) ORDER BY id FOR UPDATE', [
        [a.id, b.id]
      ]);
      const asked = app.inject({
        method: 'POST',
        url: '/v1/challenges',
        headers: as(a),
        payload: { friendAccountId: b.id, mode: 'active_minutes', lengthDays: 3 }
      });
      void asked.then(() => undefined);
      await new Promise((resolve) => setTimeout(resolve, 300));
      await client.query(
        'INSERT INTO blocks (blocker_account_id, blocked_account_id) VALUES ($1, $2)',
        [b.id, a.id]
      );
      await client.query('COMMIT');
      expect((await asked).statusCode).toBe(404);
    } finally {
      client.release(true);
    }
  });

  it('stops listing an event once it has ended', async () => {
    const reader = await runner();
    const add = async (from: string, to: string) => {
      const row = await db.query<{ id: string }>(
        `INSERT INTO territory_events (title, description, starts_at, ends_at, boundary, reward,
           created_by_account_id)
         VALUES ('Test event', 'Test event', now() + $1::interval, now() + $2::interval,
           ST_MakeEnvelope(0, 0, 0.01, 0.01, 4326), 'Test reward', $3) RETURNING id`,
        [from, to, reader.id]
      );
      events.push(row.rows[0]!.id);
      return row.rows[0]!.id;
    };
    // Old start dates, so both sort inside the list's limit.
    const ended = await add('-900 days', '-1 minute');
    const running = await add('-900 days', '1 hour');
    const listed = (
      (
        await app.inject({ method: 'GET', url: '/v1/territory/events', headers: as(reader) })
      ).json() as { data: { id: string }[] }
    ).data.map((event) => event.id);
    expect(listed).toContain(running);
    expect(listed).not.toContain(ended);
  });
});

describe('PostGIS gate', () => {
  it('is open in CI', () => requirePostgisInCi());
});
