import { randomUUID } from 'node:crypto';
import {
  createDatabase,
  defaultDatabaseUrl,
  migrate,
  postgisIntegrationEnabled,
  requirePostgisInCi,
  withTransaction
} from '@runsphere/db';
import type { ProfileRunsResponse, RunLogResponse } from '@runsphere/contracts';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { profileTraining } from './run-log-routes.js';
import { currentSeasonStart } from './activity-routes.js';
import { buildApp } from './app.js';

/**
 * M9 9.13 against real PostgreSQL: your own run log, 20 a page, newest first,
 * counted runs only, with each mode's result and a route of at most 100 points.
 * Accounts and quests are removed afterwards so later suites don't see them (B19).
 */

const enabled = postgisIntegrationEnabled();
const describePostgis = enabled ? describe : describe.skip;
const db = createDatabase(defaultDatabaseUrl(process.env));
const app = buildApp({ db, authSecret: 'run-log-integration-secret' });
const created: { accounts: string[]; quests: string[] } = { accounts: [], quests: [] };

beforeAll(async () => {
  if (enabled) await migrate(db);
});
afterAll(async () => {
  if (enabled) {
    // Registration writes consent history, which only an erasure may delete.
    await withTransaction(db, async (client) => {
      await client.query("SELECT set_config('runsphere.account_erasure', 'on', true)");
      await client.query('DELETE FROM accounts WHERE id = ANY($1::uuid[])', [created.accounts]);
    });
    await db.query('DELETE FROM quest_versions WHERE id = ANY($1::uuid[])', [created.quests]);
  }
  await app.close();
  await db.end();
});

let nextClient = 0;
const runner = async () => {
  const response = await app.inject({
    method: 'POST',
    url: '/v1/auth/register',
    remoteAddress: `198.18.0.${(nextClient += 1)}`,
    payload: {
      email: `runlog-${randomUUID()}@example.test`,
      password: 'a-safe-pilot-password',
      dateOfBirth: '1990-05-05',
      username: `log_${randomUUID().replace(/-/g, '').slice(0, 10)}`,
      policyVersion: 'm2'
    }
  });
  expect(response.statusCode).toBe(201);
  const token = (response.json() as { accessToken: string }).accessToken;
  const id = JSON.parse(Buffer.from(token.split('.')[0]!, 'base64url').toString()).sub as string;
  created.accounts.push(id);
  const username = (
    await db.query<{ username: string }>('SELECT username FROM accounts WHERE id = $1', [id])
  ).rows[0]!.username;
  return { token, id, username };
};

/** Synthetic ground near 0°, 0°, nowhere real. */
const ring = (lng: number) => [
  [lng, 0],
  [lng + 0.002, 0],
  [lng + 0.002, 0.002],
  [lng, 0.002],
  [lng, 0]
];

const claim = async (accountId: string, activityId: string | null, lng: number) =>
  (
    await db.query<{ id: string }>(
      `INSERT INTO territory_claims (account_id, activity_id, boundary, centroid, area_sqm,
         distance_metres, duration_seconds, capture_count, lineage_id, season_month)
       VALUES ($1, $2, ST_SetSRID(ST_GeomFromGeoJSON($3), 4326),
         ST_Centroid(ST_SetSRID(ST_GeomFromGeoJSON($3), 4326)), 49000, 900, 300, 1,
         gen_random_uuid(), to_char(now() AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM'))
       RETURNING id`,
      [accountId, activityId, JSON.stringify({ type: 'Polygon', coordinates: [ring(lng)] })]
    )
  ).rows[0]!.id;

interface RunFixture {
  createdAt: Date;
  status?: string;
  mode?: string | null;
  questVersionId?: string;
  ghostClaimId?: string;
  route?: number[][][] | null;
  metrics?: boolean;
}

const run = async (accountId: string, fixture: RunFixture) => {
  const inserted = await db.query<{ id: string }>(
    `INSERT INTO activity_submissions (account_id, idempotency_key, movement_type,
       request_fingerprint, status, processed_at, finalized_at, created_at, run_mode,
       quest_version_id, ghost_claim_id, summary)
     VALUES ($1, $2, 'run', 'fixture', $3, $4, $4, $4, $5, $6, $7, $8::jsonb) RETURNING id`,
    [
      accountId,
      randomUUID(),
      fixture.status ?? 'derived',
      fixture.createdAt,
      fixture.mode ?? null,
      fixture.questVersionId ?? null,
      fixture.ghostClaimId ?? null,
      JSON.stringify({ distanceMeters: 2_000, durationSeconds: 600 })
    ]
  );
  const id = inserted.rows[0]!.id;
  if ((fixture.status ?? 'derived') === 'derived') {
    const route =
      fixture.route === null
        ? null
        : JSON.stringify({ type: 'MultiLineString', coordinates: fixture.route ?? [ring(0)] });
    await db.query(
      `INSERT INTO activity_derivations (activity_id, shareable_route, source_checksum,
         route_checksum, policy_version, algorithm_version, applied_zone_ids, applied_zones,
         removed_point_count, outcome)
       VALUES ($1, CASE WHEN $2::text IS NULL THEN NULL ELSE ST_SetSRID(ST_GeomFromGeoJSON($2), 4326) END,
         'fixture', 'fixture', 'm2-privacy-200m', 'm2-canonical-v1', '{}', '[]'::jsonb, 0,
         CASE WHEN $2::text IS NULL THEN 'no-shareable-route' ELSE 'trimmed' END)`,
      [id, route]
    );
  }
  if (fixture.metrics)
    await db.query(
      `INSERT INTO activity_metrics (activity_id, metrics_version, metrics, moving_seconds,
         elevation_gain_meters)
       VALUES ($1, 1, '{"movingPaceSecondsPerKm": 290}'::jsonb, 580, 12)`,
      [id]
    );
  return id;
};

const log = async (token: string, cursor?: string) =>
  app.inject({
    method: 'GET',
    url: `/v1/runs${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''}`,
    headers: { authorization: `Bearer ${token}` }
  });

describePostgis('run log (M9 9.13)', () => {
  it('keeps training private, fills quiet weeks and groups counted runs by Kolkata start', async () => {
    const me = await runner();
    const other = await runner();
    const now = new Date('2026-11-25T08:00:00Z');
    const atMonday = new Date('2026-11-22T18:30:00Z');
    const beforeMonday = new Date(atMonday.getTime() - 1000);
    const getTraining = (token: string) =>
      app.inject({
        method: 'GET',
        url: '/v1/runs/training',
        headers: { authorization: `Bearer ${token}` }
      });
    const empty = await getTraining(me.token);
    expect(empty.statusCode).toBe(200);
    expect(empty.json().weeks).toHaveLength(12);
    expect(empty.json().best5kSeconds).toBeNull();
    expect(empty.json().weeks.every((w: { runCount: number }) => w.runCount === 0)).toBe(true);

    for (let i = 0; i < 7; i++) await run(me.id, { createdAt: atMonday });
    const delayed = await run(me.id, { createdAt: now });
    await db.query(
      `UPDATE activity_submissions SET source = 'file', source_activity_id = 'delayed',
      run_started_at = $2, run_ended_at = $3 WHERE id = $1`,
      [delayed, beforeMonday, now]
    );
    const older = await run(me.id, { createdAt: new Date('2020-01-02'), metrics: true });
    const deleted = await run(me.id, { createdAt: now, metrics: true });
    const foreign = await run(other.id, { createdAt: now, metrics: true });
    const current = await run(me.id, { createdAt: now, metrics: true });
    for (const [id, seconds] of [
      [older, 1468],
      [current, 1600],
      [foreign, 1100],
      [deleted, 1200]
    ]) {
      await db.query(`UPDATE activity_metrics SET metrics = $2::jsonb WHERE activity_id = $1`, [
        id,
        JSON.stringify({
          bestEfforts: [
            { key: '1k', seconds: 240 },
            { key: '5k', seconds }
          ]
        })
      ]);
    }
    await db.query('UPDATE activity_submissions SET deleted_at = now() WHERE id = $1', [deleted]);
    await run(me.id, { createdAt: now, status: 'rejected' });
    await run(me.id, { createdAt: now, status: 'validating' });
    const training = await profileTraining(db, me.id, now);
    expect(training.weeks.slice(-3)).toEqual([
      { startsOn: '2026-11-09', runCount: 0, distanceMeters: 0, activeSeconds: 0 },
      { startsOn: '2026-11-16', runCount: 1, distanceMeters: 2000, activeSeconds: 600 },
      { startsOn: '2026-11-23', runCount: 8, distanceMeters: 16000, activeSeconds: 4800 }
    ]);
    expect(training.best5kSeconds).toBe(1468);
    expect((await getTraining(me.token)).json().best5kSeconds).toBe(1468);
    await db.query('UPDATE activity_submissions SET deleted_at = now() WHERE id = $1', [older]);
    expect((await profileTraining(db, me.id, now)).best5kSeconds).toBe(1600);
  });

  it('pages your counted runs, newest first, and leaves out the rest', async () => {
    const me = await runner();
    const other = await runner();
    const base = Date.UTC(2026, 10, 1, 0, 30);
    const ids: string[] = [];
    for (let day = 0; day < 23; day += 1)
      ids.push(await run(me.id, { createdAt: new Date(base + day * 86_400_000) }));
    await run(me.id, { createdAt: new Date(base + 30 * 86_400_000), status: 'validating' });
    await run(me.id, { createdAt: new Date(base + 31 * 86_400_000), status: 'rejected' });
    const deleted = await run(me.id, { createdAt: new Date(base + 32 * 86_400_000) });
    await db.query('UPDATE activity_submissions SET deleted_at = now() WHERE id = $1', [deleted]);
    await run(other.id, { createdAt: new Date(base + 40 * 86_400_000) });

    const first = await log(me.token);
    expect(first.statusCode).toBe(200);
    const page1 = first.json() as RunLogResponse;
    expect(page1.data.map((item) => item.id)).toEqual(ids.slice(3).reverse());
    expect(page1.nextCursor).toBe(ids[3]);

    const page2 = (await log(me.token, page1.nextCursor!)).json() as RunLogResponse;
    expect(page2.data.map((item) => item.id)).toEqual(ids.slice(0, 3).reverse());
    expect(page2.nextCursor).toBeNull();

    // 06:00 IST on 1 November is 00:30 UTC: the date is India's.
    expect(page2.data.at(-1)).toMatchObject({
      startedOn: '2026-11-01',
      startedAt: '2026-11-01T00:30:00.000Z',
      distanceMeters: 2_000,
      durationSeconds: 600,
      paceSecondsPerKm: 300,
      movingSeconds: null,
      elevationGainMeters: null,
      result: {}
    });
  });

  it('skips no run that falls in the same millisecond as the end of a page', async () => {
    const me = await runner();
    const base = Date.UTC(2026, 10, 1, 0, 30);
    const ids: string[] = [];
    for (let day = 0; day < 21; day += 1)
      ids.push(await run(me.id, { createdAt: new Date(base + (day + 1) * 86_400_000) }));
    // The last run on page one and the first on page two, 400 µs apart in one
    // millisecond. A cursor cut to milliseconds lost the second.
    await db.query(
      `UPDATE activity_submissions SET created_at = timestamptz '2026-11-01 00:30:00.000700+00'
       WHERE id = $1`,
      [ids[1]]
    );
    await db.query(
      `UPDATE activity_submissions SET created_at = timestamptz '2026-11-01 00:30:00.000300+00'
       WHERE id = $1`,
      [ids[0]]
    );

    const page1 = (await log(me.token)).json() as RunLogResponse;
    expect(page1.data.at(-1)?.id).toBe(ids[1]);
    const page2 = (await log(me.token, page1.nextCursor!)).json() as RunLogResponse;
    expect(page2.data.map((item) => item.id)).toEqual([ids[0]]);
  });

  it('opens on a shorter page when asked, then carries on 20 at a time', async () => {
    const me = await runner();
    const base = Date.UTC(2026, 10, 1, 0, 30);
    const ids: string[] = [];
    for (let day = 0; day < 8; day += 1)
      ids.push(await run(me.id, { createdAt: new Date(base + day * 86_400_000) }));
    const newestFirst = [...ids].reverse();

    const short = await app.inject({
      method: 'GET',
      url: '/v1/runs?limit=5',
      headers: { authorization: `Bearer ${me.token}` }
    });
    expect(short.statusCode).toBe(200);
    const page1 = short.json() as RunLogResponse;
    expect(page1.data.map((item) => item.id)).toEqual(newestFirst.slice(0, 5));
    expect(page1.nextCursor).toEqual(expect.any(String));

    const page2 = (await log(me.token, page1.nextCursor!)).json() as RunLogResponse;
    expect(page2.data.map((item) => item.id)).toEqual(newestFirst.slice(5));
    expect(page2.nextCursor).toBeNull();

    for (const limit of ['0', '21', 'five']) {
      const refused = await app.inject({
        method: 'GET',
        url: `/v1/runs?limit=${limit}`,
        headers: { authorization: `Bearer ${me.token}` }
      });
      expect(refused.statusCode).toBe(400);
    }
  });

  it('keeps tied runs in order after a deletion and ignores the time in old cursors', async () => {
    const me = await runner();
    const createdAt = new Date('2026-11-01T04:00:00Z');
    const ids = [
      await run(me.id, { createdAt, route: null }),
      await run(me.id, { createdAt, route: null }),
      await run(me.id, { createdAt, route: null })
    ]
      .sort()
      .reverse();
    const first = await app.inject({
      method: 'GET',
      url: '/v1/runs?limit=1',
      headers: { authorization: `Bearer ${me.token}` }
    });
    const cursor = first.json<RunLogResponse>().nextCursor!;
    expect(cursor).toBe(ids[0]);
    await db.query(
      "UPDATE activity_submissions SET status = 'deleted', deleted_at = now() WHERE id = $1",
      [cursor]
    );
    const legacy = Buffer.from(JSON.stringify(['2020-01-01T00:00:00Z', cursor])).toString(
      'base64url'
    );
    for (const after of [cursor, legacy]) {
      const next = (await log(me.token, after)).json<RunLogResponse>();
      expect(next.data.map((item) => item.id)).toEqual(ids.slice(1));
      expect(next.nextCursor).toBeNull();
    }
  });

  it('never uses another account’s run or an unlisted upload as the page boundary', async () => {
    const me = await runner();
    const other = await runner();
    await run(me.id, { createdAt: new Date('2026-11-01'), route: null });
    const createdAt = new Date('2026-11-02');
    const foreign = await run(other.id, { createdAt, route: null });
    const pending = await run(me.id, { createdAt, status: 'validating' });
    for (const cursor of [foreign, pending, randomUUID()]) {
      const response = await log(me.token, cursor);
      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual({ data: [], nextCursor: null });
    }
  });

  it('refuses a malformed cursor', async () => {
    const me = await runner();
    expect((await log(me.token, 'not-a-cursor')).statusCode).toBe(400);
  });

  it('shows each mode’s result and the metrics when they exist', async () => {
    const me = await runner();
    const rival = await runner();
    const at = (minutes: number) => new Date(Date.UTC(2026, 10, 5, 1, minutes));

    const turf = await run(me.id, { createdAt: at(0), mode: 'turf', metrics: true });
    await claim(me.id, turf, 0.01);

    const quest = await db.query<{ id: string }>(
      `INSERT INTO quest_versions (quest_key, version, title, distance_meters,
         estimated_active_minutes, accessibility, open_hours, provenance, source_reviewed_at,
         published_at)
       VALUES ($1, 1, 'Seaface stretch', 600, 6, 'step-free', '{}'::jsonb, '{}'::jsonb, now(), now())
       RETURNING id`,
      [`runlog-${randomUUID()}`]
    );
    created.quests.push(quest.rows[0]!.id);
    const questRun = await run(me.id, {
      createdAt: at(1),
      mode: 'quest',
      questVersionId: quest.rows[0]!.id
    });
    await db.query(
      `INSERT INTO quest_completions (account_id, quest_version_id, activity_submission_id)
       VALUES ($1, $2, $3)`,
      [me.id, quest.rows[0]!.id, questRun]
    );

    const raced = await claim(rival.id, null, 0.02);
    const won = await run(me.id, { createdAt: at(2), mode: 'ghost', ghostClaimId: raced });
    const mine = await claim(me.id, won, 0.02);
    await db.query(
      'UPDATE territory_claims SET released_at = now(), released_to_claim_id = $2 WHERE id = $1',
      [raced, mine]
    );
    const otherRaced = await claim(rival.id, null, 0.03);
    await run(me.id, { createdAt: at(3), mode: 'ghost', ghostClaimId: otherRaced });
    await run(me.id, { createdAt: at(4), mode: 'free', route: null });

    const { data } = (await log(me.token)).json() as RunLogResponse;
    expect(data.map((item) => [item.runMode, item.result])).toEqual([
      ['free', {}],
      ['ghost', { ghostWon: false }],
      ['ghost', { ghostWon: true, claimedAreaSqm: 49_000 }],
      ['quest', { questCompleted: true, questTitle: 'Seaface stretch' }],
      ['turf', { claimedAreaSqm: 49_000 }]
    ]);
    expect(data[0]!.route).toBeNull();
    expect(data[4]).toMatchObject({
      movingSeconds: 580,
      paceSecondsPerKm: 290,
      elevationGainMeters: 12
    });
  });

  it('draws the route with at most 100 points', async () => {
    const me = await runner();
    const long = Array.from({ length: 2_000 }, (_, index) => [
      Math.sin(index / 10) * 0.001,
      index * 0.00002
    ]);
    await run(me.id, { createdAt: new Date(), route: [long] });
    const { data } = (await log(me.token)).json() as RunLogResponse;
    const points = data[0]!.route!.flat();
    expect(points.length).toBeLessThanOrEqual(100);
    expect(points.length).toBeGreaterThan(10);
  });
});

describePostgis('someone else’s runs follow their settings (M9 9.14, ADR-0015)', () => {
  const profileRuns = async (reader: { token: string }, username: string, query = '') =>
    app.inject({
      method: 'GET',
      url: `/v1/profiles/by-username/${username}/runs${query}`,
      headers: { authorization: `Bearer ${reader.token}` }
    });
  const befriend = async (a: string, b: string) =>
    db.query(
      `INSERT INTO friendships (account_id, friend_account_id) VALUES ($1, $2), ($2, $1)
       ON CONFLICT DO NOTHING`,
      [a, b]
    );
  const settle = (accountId: string, settings: Record<string, unknown>) =>
    db.query(
      `UPDATE privacy_settings SET
         runs_visibility = COALESCE($2, runs_visibility),
         show_route_maps = COALESCE($3, show_route_maps),
         show_start_times = COALESCE($4, show_start_times),
         trim_start_finish = COALESCE($5, trim_start_finish),
         profile_visibility = COALESCE($6, profile_visibility)
       WHERE account_id = $1`,
      [
        accountId,
        settings['runs'] ?? null,
        settings['routes'] ?? null,
        settings['times'] ?? null,
        settings['trim'] ?? null,
        settings['profile'] ?? null
      ]
    );
  /** One run on a straight 1 km line, synthetic. */
  const straight = Array.from({ length: 101 }, (_, index) => [0.05, index * 0.00009]);

  const setup = async () => {
    const owner = await runner();
    const friend = await runner();
    const stranger = await runner();
    await befriend(owner.id, friend.id);
    await run(owner.id, { createdAt: new Date(Date.UTC(2026, 10, 10, 1)), route: [straight] });
    return { owner, friend, stranger };
  };
  const page = async (reader: { token: string }, username: string) =>
    (await profileRuns(reader, username)).json() as ProfileRunsResponse;

  it('by default shows friends the run, whole route and date only, and strangers nothing', async () => {
    const { owner, friend, stranger } = await setup();
    const seen = await page(friend, owner.username);
    expect(seen.visible).toBe(true);
    expect(seen.data).toHaveLength(1);
    expect(seen.data[0]!.startedOn).toBe('2026-11-10');
    expect(seen.data[0]).not.toHaveProperty('startedAt');
    // Not trimmed by default: the route still reaches its very start.
    expect(seen.data[0]!.route![0]![0]).toEqual([0.05, 0]);

    const hidden = await profileRuns(stranger, owner.username);
    expect(hidden.statusCode).toBe(200);
    expect(hidden.json()).toEqual({ visible: false, data: [], nextCursor: null });
  });

  it('keeps watch start times out of the entire response for friends and public viewers', async () => {
    const { owner, friend, stranger } = await setup();
    const startedAt = '2026-11-11T07:23:45.000Z';
    const watch = await run(owner.id, { createdAt: new Date('2026-11-13'), route: null });
    await db.query(
      `UPDATE activity_submissions SET source = 'health_connect', source_activity_id = 'watch',
         run_started_at = $2, run_ended_at = $2::timestamptz + interval '10 minutes' WHERE id = $1`,
      [watch, startedAt]
    );
    // This phone run sits between the watch's start and its upload. It must
    // never reappear after the watch's page boundary.
    const phone = await run(owner.id, { createdAt: new Date('2026-11-12'), route: null });
    const firstPage = '?limit=2';
    const nextPage = `?cursor=${watch}`;
    for (const reader of [friend, stranger]) {
      if (reader === stranger) await settle(owner.id, { runs: 'everyone' });
      const first = await profileRuns(reader, owner.username, firstPage);
      expect(first.statusCode).toBe(200);
      const result = first.json<ProfileRunsResponse>();
      expect(result.data.map((item) => item.id)).toEqual([phone, watch]);
      expect(result.nextCursor).toBe(watch);
      expect(first.body).not.toContain('startedAt');
      expect(first.body).not.toMatch(/T\d\d:\d\d:/);
      const next = await profileRuns(reader, owner.username, nextPage);
      expect(next.json()).toMatchObject({
        visible: true,
        data: [{ startedOn: '2026-11-10' }],
        nextCursor: null
      });
      expect(next.body).not.toContain('startedAt');
    }
    expect((await page(owner, owner.username)).data[1]?.startedAt).toBe(startedAt);
    await settle(owner.id, { times: true });
    expect((await page(friend, owner.username)).data[1]?.startedAt).toBe(startedAt);
    await settle(owner.id, { runs: 'only_me' });
    expect((await profileRuns(friend, owner.username, nextPage)).json()).toEqual({
      visible: false,
      data: [],
      nextCursor: null
    });
  });

  it('pages late phone uploads by when they were run, across the Kolkata week (B127)', async () => {
    const owner = await runner();
    const friend = await runner();
    await befriend(owner.id, friend.id);
    const phone = async (createdAt: string, startedAt: string) => {
      const id = await run(owner.id, { createdAt: new Date(createdAt), route: null });
      // Passed as text: a JS Date would drop the microseconds.
      await db.query(
        'UPDATE activity_submissions SET client_started_at = $2::timestamptz WHERE id = $1',
        [id, startedAt]
      );
      return id;
    };
    // Same start, different upload times: only the ID may decide.
    const tied = [
      await phone('2026-12-23T04:00:00Z', '2026-12-19T04:00:00Z'),
      await phone('2026-12-19T05:00:00Z', '2026-12-19T04:00:00Z')
    ]
      .sort()
      .reverse();
    const watch = await run(owner.id, { createdAt: new Date('2026-12-25'), route: null });
    await db.query(
      `UPDATE activity_submissions SET source = 'health_connect', source_activity_id = 'late-watch',
         run_started_at = $2, run_ended_at = $2::timestamptz + interval '10 minutes' WHERE id = $1`,
      [watch, '2026-12-20T04:00:00Z']
    );
    // Monday 21 December starts at 18:30 UTC on Sunday. The two Monday runs
    // share a millisecond, and the earlier one was uploaded later.
    const sunday = await phone('2026-12-24T04:00:00Z', '2026-12-20T18:29:59.999900Z');
    const mondayFirst = await phone('2026-12-23T05:00:00Z', '2026-12-20T18:30:00.000300Z');
    const mondayNext = await phone('2026-12-21T04:00:00Z', '2026-12-20T18:30:00.000700Z');
    // No phone start recorded: the upload time stands in.
    const latest = await run(owner.id, {
      createdAt: new Date('2026-12-22T04:00:00Z'),
      route: null
    });
    const expected = [
      [latest, '2026-12-22'],
      [mondayNext, '2026-12-21'],
      [mondayFirst, '2026-12-21'],
      [sunday, '2026-12-20'],
      [watch, '2026-12-20'],
      [tied[0], '2026-12-19'],
      [tied[1], '2026-12-19']
    ];

    const ownLog = (query: string) =>
      app.inject({
        method: 'GET',
        url: `/v1/runs${query}`,
        headers: { authorization: `Bearer ${owner.token}` }
      });
    const friendLog = (query: string) => profileRuns(friend, owner.username, query);
    for (const read of [ownLog, friendLog]) {
      // Each page size puts the boundaries on different runs.
      for (const limit of [1, 2, 3]) {
        const seen: string[][] = [];
        let cursor: string | null = null;
        do {
          const response = await read(`?limit=${limit}${cursor ? `&cursor=${cursor}` : ''}`);
          expect(response.statusCode).toBe(200);
          if (read === friendLog) expect(response.body).not.toContain('startedAt');
          const result: RunLogResponse = response.json<RunLogResponse>();
          seen.push(...result.data.map((item) => [item.id, item.startedOn]));
          cursor = result.nextCursor;
        } while (cursor && seen.length <= expected.length);
        expect(seen).toEqual(expected);
      }
    }

    // A late upload deleted between pages still marks its place.
    await db.query(
      "UPDATE activity_submissions SET status = 'deleted', deleted_at = now() WHERE id = $1",
      [sunday]
    );
    const next = (await ownLog(`?cursor=${sunday}`)).json<RunLogResponse>();
    expect(next.data.map((item) => item.id)).toEqual([watch, ...tied]);
  });

  it('cuts an already-derived route when its owner adds a zone later', async () => {
    const { owner, friend } = await setup();
    const zone = await app.inject({
      method: 'POST',
      url: '/v1/privacy-zones',
      headers: { authorization: `Bearer ${owner.token}` },
      payload: { name: 'Home', center: { latitude: 0.0045, longitude: 0.05 } }
    });
    expect(zone.statusCode).toBe(201);

    for (const reader of [friend, owner]) {
      const route = (await page(reader, owner.username)).data[0]!.route!;
      expect(route).toHaveLength(2);
      for (const [, latitude] of route.flat())
        expect(Math.abs(latitude! - 0.0045) * 111_320).toBeGreaterThan(205);
    }
  });

  it('marks an imported run for everyone, and names its watch only to its owner (ADR-0020)', async () => {
    const { owner, friend } = await setup();
    await db.query(
      `UPDATE activity_submissions SET source = 'file', source_activity_id = 'fixture',
         source_device = 'Fixture Watch 1' WHERE account_id = $1`,
      [owner.id]
    );
    const mine = (await log(owner.token)).json() as RunLogResponse;
    expect(mine.data[0]).toMatchObject({ source: 'file', sourceDevice: 'Fixture Watch 1' });
    const seen = await page(friend, owner.username);
    expect(seen.data[0]).toMatchObject({ source: 'file' });
    expect(seen.data[0]).not.toHaveProperty('sourceDevice');
  });

  it('applies every setting: everyone, only me, route maps, start times and the trim', async () => {
    const { owner, friend, stranger } = await setup();

    await settle(owner.id, { runs: 'everyone' });
    expect((await page(stranger, owner.username)).data).toHaveLength(1);

    await settle(owner.id, { runs: 'only_me' });
    expect((await page(friend, owner.username)).visible).toBe(false);
    expect((await page(owner, owner.username)).data[0]).toHaveProperty('startedAt');

    await settle(owner.id, { runs: 'friends', routes: false });
    expect((await page(friend, owner.username)).data[0]!.route).toBeNull();

    await settle(owner.id, { routes: true, times: true, trim: true });
    const trimmed = (await page(friend, owner.username)).data[0]!;
    expect(trimmed.startedAt).toBe('2026-11-10T01:00:00.000Z');
    // About 200 m gone from each end: 0.0018 degrees of latitude.
    expect(trimmed.route![0]![0]![1]).toBeGreaterThan(0.0017);
    expect(trimmed.route!.flat().at(-1)![1]).toBeLessThan(0.009 - 0.0017);
    // The owner always sees their own route whole.
    expect((await page(owner, owner.username)).data[0]!.route![0]![0]).toEqual([0.05, 0]);
  });

  it('hides runner and runs alike behind a block, or a private profile', async () => {
    const { owner, friend, stranger } = await setup();
    await db.query(
      `INSERT INTO blocks (blocker_account_id, blocked_account_id, reason) VALUES ($1, $2, 'test')`,
      [owner.id, friend.id]
    );
    expect((await profileRuns(friend, owner.username)).statusCode).toBe(404);
    await settle(owner.id, { runs: 'everyone', profile: 'only_me' });
    expect((await profileRuns(stranger, owner.username)).statusCode).toBe(404);
    expect((await profileRuns(stranger, 'no_such_runner_here')).statusCode).toBe(404);
  });
});

describePostgis(
  'this season’s runs for the Claim button (GET /v1/activities?season=current)',
  () => {
    const list = async (token: string, query = '') =>
      app.inject({
        method: 'GET',
        url: `/v1/activities${query}`,
        headers: { authorization: `Bearer ${token}` }
      });

    it('reports missing chunks for the whole page in one query, including complete uploads', async () => {
      const me = await runner();
      const upload = async (count: number | null, chunks: number[], status = 'received') => {
        const id = randomUUID();
        await db.query(
          `WITH upload AS (
             INSERT INTO activity_submissions (id, account_id, idempotency_key, movement_type,
               request_fingerprint, status, expected_chunk_count)
             VALUES ($1, $2, $3, 'run', 'fixture', $4, $5) RETURNING id
           )
           INSERT INTO activity_chunks (activity_id, sequence, payload, payload_hash)
           SELECT id, unnest($6::int[]), '{}', 'fixture' FROM upload`,
          [id, me.id, randomUUID(), status, count, chunks]
        );
        return id;
      };
      const incomplete = await upload(4, [2, 0, 5]);
      const complete = await upload(2, [1, 0]);
      const empty = await upload(3, []);
      const unknown = await upload(null, [0]);
      const validating = await upload(2, [], 'validating');

      const query = vi.spyOn(db, 'query');
      try {
        const response = await list(me.token);
        expect(response.statusCode).toBe(200);
        expect(query).toHaveBeenCalledTimes(1);
        const { data } = response.json<{ data: { id: string; missingSequences?: number[] }[] }>();
        const byId = new Map(data.map((row) => [row.id, row]));
        expect(byId.size).toBe(5);
        expect(byId.get(incomplete)?.missingSequences).toEqual([1, 3]);
        expect(byId.get(complete)?.missingSequences).toEqual([]);
        expect(byId.get(empty)?.missingSequences).toEqual([0, 1, 2]);
        expect(byId.get(unknown)).not.toHaveProperty('missingSequences');
        expect(byId.get(validating)).not.toHaveProperty('missingSequences');
      } finally {
        query.mockRestore();
      }
    });

    it('keeps the first-point rule for unordered, legacy and purged traces at midnight in Kolkata', async () => {
      const me = await runner();
      const boundary = currentSeasonStart(new Date());
      const previous = new Date(boundary.getTime() - 1);
      const derived = async (start: Date | null, end: Date | null, first: Date | null) => {
        const id = randomUUID();
        await db.query(
          `INSERT INTO activity_submissions (id, account_id, idempotency_key, movement_type,
             request_fingerprint, status, run_started_at, run_ended_at, raw_trace_purged_at, client_started_at)
           VALUES ($1, $2, $3, 'run', 'fixture', 'derived', $4, $5, $6, $7)`,
          [id, me.id, randomUUID(), start, end, first ? null : new Date(), boundary]
        );
        if (first) {
          await db.query(
            `INSERT INTO activity_chunks (activity_id, sequence, payload, payload_hash)
             VALUES ($1, 0, $2, 'fixture')`,
            [id, JSON.stringify({ points: [{ recordedAt: first }] })]
          );
        }
        return id;
      };
      const expected = {
        [await derived(previous, previous, previous)]: true,
        [await derived(boundary, boundary, boundary)]: false,
        [await derived(previous, boundary, previous)]: true,
        [await derived(previous, boundary, boundary)]: false,
        [await derived(null, null, previous)]: true,
        [await derived(previous, previous, null)]: false
      };
      const response = await list(me.token, '?season=current');
      expect(response.statusCode).toBe(200);
      const { data } = response.json<{ data: { id: string; claimSeasonEnded: boolean }[] }>();
      expect(Object.fromEntries(data.map((row) => [row.id, row.claimSeasonEnded]))).toEqual(
        expected
      );
    });

    it('leaves out runs uploaded before this season began, and only those', async () => {
      const me = await runner();
      const seasonStart = currentSeasonStart(new Date()).getTime();
      const thisSeason = await run(me.id, { createdAt: new Date(Date.now() - 60_000) });
      const lastSeason = await run(me.id, { createdAt: new Date(seasonStart - 3_600_000) });
      const older = await run(me.id, {
        createdAt: new Date(seasonStart - 40 * 86_400_000),
        status: 'rejected'
      });
      // The run log reads only distance and time; this list returns the whole summary.
      await db.query(`UPDATE activity_submissions SET summary = $2::jsonb WHERE account_id = $1`, [
        me.id,
        JSON.stringify({
          distanceMeters: 2_000,
          durationSeconds: 600,
          pointCount: 120,
          rejectedPointCount: 0,
          rejectedGapCount: 0,
          privacyTrimmed: false
        })
      ]);

      const seasonal = await list(me.token, '?season=current');
      expect(seasonal.statusCode).toBe(200);
      expect(seasonal.json().data.map((item: { id: string }) => item.id)).toEqual([thisSeason]);

      const everything = (await list(me.token)).json().data.map((item: { id: string }) => item.id);
      expect(everything).toEqual([thisSeason, lastSeason, older]);

      expect((await list(me.token, '?season=last')).statusCode).toBe(400);
    });
  }
);

describe('run log integration gate', () => {
  it('is open in CI', () => {
    expect(() => requirePostgisInCi()).not.toThrow();
  });
});
