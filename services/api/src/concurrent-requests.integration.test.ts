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
// Test only: the API never imports the worker, but the lock they share is
// only proved by running both.
import { closeCompetition, processCompetitions } from '../../worker/src/competitions.js';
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
const competitions: string[] = [];

beforeAll(async () => {
  if (enabled) await migrate(db);
}, 120_000);

afterAll(async () => {
  if (enabled) {
    await db.query('DELETE FROM territory_events WHERE id = ANY($1)', [events]);
    await db.query('DELETE FROM competitions WHERE id = ANY($1)', [competitions]);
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

// Longer than both lock waits below, so a missing waiter fails with its own message.
describePostgis('competitions closing and ranking (B129, B130)', { timeout: 30_000 }, () => {
  /** A seven-day competition whose window ends `endsIn` days from today in Kolkata. */
  const openCompetition = async (staff: Runner, endsIn: number): Promise<string> => {
    const row = await db.query<{ id: string }>(
      `INSERT INTO competitions (title, mode, status, published_at, period_start, period_end,
         min_prior_active_weeks, rewards, dispute_period_hours, rule_version, created_by_account_id)
       SELECT 'Test competition', 'active_minutes', 'open', now(), today + $2::int - 7,
         today + $2::int, 0, '', 48, rule.version, $1::uuid
       FROM (SELECT (now() AT TIME ZONE 'Asia/Kolkata')::date AS today) clock,
         (SELECT max(version) AS version FROM rule_versions
          WHERE kind = 'competition' AND superseded_at IS NULL) rule
       RETURNING id`,
      [staff.id, endsIn]
    );
    competitions.push(row.rows[0]!.id);
    return row.rows[0]!.id;
  };

  // `async`, so the request starts now rather than when it is awaited.
  const setEntered = async (who: Runner, competitionId: string, enrolled: boolean) =>
    app.inject({
      method: 'PUT',
      url: `/v1/competitions/${competitionId}/enrollment`,
      headers: as(who),
      payload: { enrolled }
    });

  /** The sweep's clock, past the end of a window the API still sees as open. */
  const close = (id: string) =>
    closeCompetition(db, { id }, new Date(Date.now() + 30 * 86_400_000));

  /** The connection waiting on a lock that `pid` holds or is ahead for. */
  const waiterOn = async (pid: number): Promise<number> => {
    const giveUpAt = Date.now() + 10_000;
    while (Date.now() < giveUpAt) {
      const waiting = await db.query<{ pid: number }>(
        `SELECT pid FROM pg_stat_activity
         WHERE datname = current_database() AND $1::int = ANY(pg_blocking_pids(pid))`,
        [pid]
      );
      if (waiting.rows[0]) return waiting.rows[0].pid;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    throw new Error('Nothing waited for the competition lock');
  };

  /**
   * Run both at once, `first` ahead of `second`. A third connection holds the
   * row until each is seen waiting; PostgreSQL then serves them in order.
   */
  const queued = async <A, B>(
    competitionId: string,
    first: () => Promise<A>,
    second: () => Promise<B>
  ): Promise<[A, B]> => {
    const holder = await db.connect();
    const started: Promise<unknown>[] = [];
    try {
      await holder.query('BEGIN');
      await holder.query('SELECT id FROM competitions WHERE id = $1 FOR UPDATE', [competitionId]);
      const held = await holder.query<{ pid: number }>('SELECT pg_backend_pid() AS pid');
      const one = first();
      started.push(one);
      const ahead = await waiterOn(held.rows[0]!.pid);
      const two = second();
      started.push(two);
      await waiterOn(ahead);
      await holder.query('COMMIT');
      return await Promise.all([one, two]);
    } finally {
      // Dropping the connection frees the row; nothing may outlive the test.
      holder.release(true);
      await Promise.allSettled(started);
    }
  };

  const enteredIds = async (competitionId: string) =>
    (
      await db.query<{ account_id: string }>(
        `SELECT account_id FROM competition_enrollments
         WHERE competition_id = $1 AND withdrawn_at IS NULL`,
        [competitionId]
      )
    ).rows.map((row) => row.account_id);

  const scoredIds = async (competitionId: string) =>
    (
      await db.query<{ account_id: string }>(
        'SELECT account_id FROM competition_results WHERE competition_id = $1',
        [competitionId]
      )
    ).rows.map((row) => row.account_id);

  const notifiedIds = async (competitionId: string) =>
    (
      await db.query<{ account_id: string }>(
        'SELECT account_id FROM notification_inbox WHERE deep_link = $1',
        [`runsphere://competitions/${competitionId}`]
      )
    ).rows.map((row) => row.account_id);

  it('opens a due competition at Kolkata midnight behind 100 pending disputes', async () => {
    const staff = await runner();
    const rows = await db.query<{ id: string; status: string }>(
      `INSERT INTO competitions (title, mode, status, published_at, period_start, period_end,
        min_prior_active_weeks, rewards, dispute_period_hours, rule_version, created_by_account_id,closed_at)
       SELECT 'Dispute window', 'active_minutes',
         CASE WHEN i=101 THEN 'published' ELSE 'closed' END, '2001-01-01',
         CASE WHEN i=101 THEN DATE '2001-02-01' ELSE DATE '2001-01-25' END,
         CASE WHEN i=101 THEN DATE '2001-02-08' ELSE DATE '2001-02-01' END,
         0, '', 48, rule.version, $1::uuid,
         CASE WHEN i<=100 THEN TIMESTAMPTZ '2001-01-31 18:30:00+00' END
       FROM generate_series(1,101) i,
         (SELECT max(version) AS version FROM rule_versions
          WHERE kind = 'competition' AND superseded_at IS NULL) rule
       RETURNING id,status`,
      [staff.id]
    );
    competitions.push(...rows.rows.map((row) => row.id));
    const dueId = rows.rows.find((row) => row.status === 'published')!.id;
    const state = async () =>
      (await db.query<{ status: string }>('SELECT status FROM competitions WHERE id = $1', [dueId]))
        .rows[0]!.status;
    await processCompetitions(db, new Date('2001-01-31T18:29:59Z'));
    expect(await state()).toBe('published');
    await processCompetitions(db, new Date('2001-01-31T18:30:00Z'));
    expect(await state()).toBe('open');
  });

  it('neither scores nor notifies a runner whose withdrawal was accepted first', async () => {
    const [stays, leaves] = [await runner(), await runner()];
    const id = await openCompetition(stays, 2);
    for (const who of [stays, leaves])
      expect((await setEntered(who, id, true)).statusCode).toBe(200);

    const [withdrawn, closed] = await queued(
      id,
      () => setEntered(leaves, id, false),
      () => close(id)
    );

    expect(withdrawn.statusCode).toBe(200);
    expect(closed).toBe(true);
    expect(await scoredIds(id)).toEqual([stays.id]);
    expect(await notifiedIds(id)).toEqual([stays.id]);
  });

  it.each([true, false])(
    'refuses a change that waited behind the close (enrolled: %s)',
    async (enrolled) => {
      const [entrant, outsider] = [await runner(), await runner()];
      const id = await openCompetition(entrant, 2);
      expect((await setEntered(entrant, id, true)).statusCode).toBe(200);

      const [closed, late] = await queued(
        id,
        () => close(id),
        () => setEntered(enrolled ? outsider : entrant, id, enrolled)
      );

      expect(closed).toBe(true);
      expect(late.statusCode).toBe(409);
      expect(await enteredIds(id)).toEqual([entrant.id]);
      expect(await scoredIds(id)).toEqual([entrant.id]);
      expect(await notifiedIds(id)).toEqual([entrant.id]);
    }
  );

  it('closes once when two sweeps meet', async () => {
    const entrant = await runner();
    const id = await openCompetition(entrant, 2);
    expect((await setEntered(entrant, id, true)).statusCode).toBe(200);

    expect(
      await queued(
        id,
        () => close(id),
        () => close(id)
      )
    ).toEqual([true, false]);
    expect(await notifiedIds(id)).toEqual([entrant.id]);
  });

  it('refuses entry once the window has ended, even before the worker closes it', async () => {
    const who = await runner();
    const id = await openCompetition(who, 0);
    expect((await setEntered(who, id, true)).statusCode).toBe(409);
    expect(await enteredIds(id)).toEqual([]);
  });

  /** Accounts and profiles in one go, in the order of `names`. */
  const runnersNamed = async (names: string[]): Promise<Runner[]> => {
    const made = names.map((name) => {
      const username = `cr_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
      return { id: randomUUID() as string, username, email: `${username}@example.test`, name };
    });
    const ids = made.map((who) => who.id);
    created.push(...ids);
    await db.query(
      `INSERT INTO accounts (id, email, username, password_hash, age_asserted_at,
         age_policy_version, email_verified_at, email_verification_status, trust_established_at)
       SELECT id, email, username, 'x', now(), '2026-01', now(), 'verified', now()
       FROM unnest($1::uuid[], $2::text[], $3::text[]) AS made(id, email, username)`,
      [ids, made.map((who) => who.email), made.map((who) => who.username)]
    );
    await db.query(
      `INSERT INTO profiles (account_id, display_name, cosmetic)
       SELECT id, name, '{"avatarKey":"default"}'::jsonb
       FROM unnest($1::uuid[], $2::text[]) AS made(id, name)
       ON CONFLICT (account_id) DO UPDATE SET display_name = EXCLUDED.display_name`,
      [ids, names]
    );
    return made;
  };

  const ranFor = async (who: Runner, minutes: number) => {
    const run = await db.query<{ id: string }>(
      `INSERT INTO activity_submissions (account_id, idempotency_key, movement_type,
         request_fingerprint, status, processed_at, finalized_at, summary)
       VALUES ($1, $2, 'run', 'fixture', 'derived', now(), now(), '{}'::jsonb) RETURNING id`,
      [who.id, randomUUID()]
    );
    await db.query(
      `INSERT INTO activity_validation_outputs (activity_id, active_duration_seconds,
         distance_meters, accepted_point_count, rejected_point_count, rejected_gap_count,
         validation_algorithm_version)
       VALUES ($1, $2, 1000, 10, 0, 0, 'fixture')`,
      [run.rows[0]!.id, minutes * 60]
    );
  };

  it('ranks everybody before cutting the list to 500, live and closed (B130)', async () => {
    // The three nobody may see outscore everyone who is listed.
    const field = await runnersNamed([
      '0 Suspended',
      '0 Leaving',
      '0 Withdrawn',
      ...Array.from({ length: 505 }, (_, index) => `Runner ${String(index).padStart(3, '0')}`),
      'Z Reader',
      'Z Blocker',
      'Z Winner'
    ]);
    const [suspended, leaving, withdrawn] = field as [Runner, Runner, Runner];
    const [reader, blocker, winner] = field.slice(-3) as [Runner, Runner, Runner];
    const id = await openCompetition(reader, 2);
    await db.query(
      `INSERT INTO competition_enrollments (competition_id, account_id, withdrawn_at)
       SELECT $1::uuid, account_id, CASE WHEN account_id = $3::uuid THEN now() END
       FROM unnest($2::uuid[]) AS entrant(account_id)`,
      [id, field.map((who) => who.id), withdrawn.id]
    );
    await db.query(
      `INSERT INTO sanctions (account_id, kind, reason, statement, issued_by_account_id)
       VALUES ($1, 'social_suspension', 'harassment', 'Test suspension.', $2)`,
      [suspended.id, reader.id]
    );
    await db.query('UPDATE accounts SET deletion_requested_at = now() WHERE id = $1', [leaving.id]);
    await db.query('INSERT INTO blocks (blocker_account_id, blocked_account_id) VALUES ($1, $2)', [
      blocker.id,
      reader.id
    ]);
    await ranFor(withdrawn, 120);
    await ranFor(suspended, 110);
    await ranFor(leaving, 100);
    await ranFor(blocker, 90);
    await ranFor(winner, 60);

    interface Standings {
      live: boolean;
      me?: { rank: number; score: number };
      entries: { profile: { id: string }; rank: number; score: number }[];
    }
    const standingsFor = async (who: Runner): Promise<Standings> => {
      const response = await app.inject({
        method: 'GET',
        url: `/v1/competitions/${id}/standings`,
        headers: as(who)
      });
      expect(response.statusCode).toBe(200);
      return response.json() as Standings;
    };

    // The suspended, leaving and blocking runners keep ranks 1 to 3, which the
    // reader sees as a gap; the withdrawn one has no rank. None use up the 500.
    const expected = [[winner.id, 4, 60], ...field.slice(3, 502).map((who) => [who.id, 5, 0])];
    const listed = (standings: Standings) =>
      standings.entries.map((entry) => [entry.profile.id, entry.rank, entry.score]);

    const expectStandings = async (isLive: boolean) => {
      const seen = await standingsFor(reader);
      expect(seen.live).toBe(isLive);
      expect(listed(seen)).toEqual(expected);
      expect(seen.me).toEqual({ rank: 5, score: 0 });

      // Neither the winner nor the suspended runner is blocked, so both see the
      // blocker. The suspended one is not shown even their own place.
      for (const who of [winner, suspended]) {
        const theirs = await standingsFor(who);
        expect(listed(theirs).slice(0, 2)).toEqual([
          [blocker.id, 3, 90],
          [winner.id, 4, 60]
        ]);
        expect(theirs.entries).toHaveLength(500);
        expect(theirs).not.toHaveProperty('me');
      }
    };

    await expectStandings(true);
    expect(await close(id)).toBe(true);
    // Closing freezes the ranks people were already looking at.
    await expectStandings(false);
  });

  it('saves and notifies 100 entrants in a fixed number of statements, or none', async () => {
    const field = await runnersNamed(
      Array.from({ length: 100 }, (_, index) => `Entrant ${String(index).padStart(3, '0')}`)
    );
    const [first, level, third] = field as [Runner, Runner, Runner];
    const ids = field.map((who) => who.id).sort();
    const id = await openCompetition(first, 2);
    await db.query(
      `INSERT INTO competition_enrollments (competition_id, account_id)
       SELECT $1::uuid, account_id FROM unnest($2::uuid[]) AS entrant(account_id)`,
      [id, ids]
    );
    await ranFor(first, 60);
    await ranFor(level, 60);
    await ranFor(third, 30);

    /** Closes on a real connection, counting statements; can fail after the last write. */
    const closeCounting = async (failAfterInbox: boolean) => {
      let statements = 0;
      const watched = {
        connect: async () => {
          const client = await db.connect();
          return {
            query: async (sql: string, values?: unknown[]) => {
              statements += 1;
              const result = await client.query(sql, values);
              if (failAfterInbox && sql.includes('INSERT INTO notification_inbox'))
                throw new Error('Connection lost');
              return result;
            },
            release: (discard?: boolean) => client.release(discard)
          };
        }
      } as unknown as typeof db;
      const closed = await closeCompetition(
        watched,
        { id },
        new Date(Date.now() + 30 * 86_400_000)
      );
      return { closed, statements };
    };

    await expect(closeCounting(true)).rejects.toThrow('Connection lost');
    const status = await db.query('SELECT status FROM competitions WHERE id = $1', [id]);
    expect(status.rows).toEqual([{ status: 'open' }]);
    expect(await scoredIds(id)).toEqual([]);
    expect(await notifiedIds(id)).toEqual([]);

    // BEGIN, lock, rule, claim, entrants, activities, results, inbox, COMMIT.
    expect(await closeCounting(false)).toEqual({ closed: true, statements: 9 });

    const results = await db.query(
      `SELECT account_id, score, rank FROM competition_results
       WHERE competition_id = $1 ORDER BY account_id`,
      [id]
    );
    const placed = new Map([
      [first.id, { score: 60, rank: 1 }],
      [level.id, { score: 60, rank: 1 }],
      [third.id, { score: 30, rank: 3 }]
    ]);
    expect(results.rows).toEqual(
      ids.map((account_id) => ({
        account_id,
        ...(placed.get(account_id) ?? { score: 0, rank: 4 })
      }))
    );

    const inbox = await db.query(
      `SELECT account_id, kind, title, body, deep_link, dedupe_key, read_at
       FROM notification_inbox WHERE account_id = ANY($1::uuid[]) ORDER BY account_id`,
      [ids]
    );
    expect(inbox.rows).toEqual(
      ids.map((account_id) => ({
        account_id,
        kind: 'competition',
        title: 'Competition closed',
        body: 'The competition has finished. Results are provisional until the dispute period ends.',
        deep_link: `runsphere://competitions/${id}`,
        dedupe_key: null,
        read_at: null
      }))
    );

    // The inbox trigger still runs once per row.
    const fannedOut = await db.query(
      `SELECT
         (SELECT count(*)::int FROM outbox_events
          WHERE topic = 'notification.created' AND payload->>'accountId' = ANY($1::text[])) AS outbox,
         (SELECT count(*)::int FROM analytic_events
          WHERE event_name = 'notification_created'
            AND account_id::text = ANY($1::text[])) AS analytics`,
      [ids]
    );
    expect(fannedOut.rows).toEqual([{ outbox: 100, analytics: 100 }]);
  });
});

describe('PostGIS gate', () => {
  it('is open in CI', () => requirePostgisInCi());
});
