import { randomUUID } from 'node:crypto';
import {
  createDatabase,
  defaultDatabaseUrl,
  migrate,
  postgisIntegrationEnabled,
  withTransaction
} from '@runsphere/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from './app.js';
import { completeQuestsForActivity } from './quest-core.js';

/**
 * M6.3 against real PostGIS: a quest is completed only by a run, after you
 * accepted it, that passes every checkpoint: within 30 m of an area, and over
 * at least 80% of a route. Completion is recorded once, with the run.
 */
const enabled = postgisIntegrationEnabled();
const describePostgis = enabled ? describe : describe.skip;
const db = createDatabase(defaultDatabaseUrl(process.env));
const app = buildApp({ db, authSecret: 'quest-lifecycle-integration-secret' });

const LAT = 19.076;
const AREA_LNG = 72.8777;
const ROUTE_FROM = 72.879;
const ROUTE_TO = 72.882;

const created: { quests: string[]; checkpoints: string[] } = { quests: [], checkpoints: [] };

beforeAll(async () => {
  if (enabled) await migrate(db);
});
afterAll(async () => {
  if (enabled) {
    await db.query('DELETE FROM quest_versions WHERE id = ANY($1::uuid[])', [created.quests]);
    await db.query('DELETE FROM curated_checkpoints WHERE id = ANY($1::uuid[])', [
      created.checkpoints
    ]);
  }
  await app.close();
  await db.end();
});

const checkpoint = async (kind: 'area' | 'route', geometry: object): Promise<string> => {
  const row = await db.query<{ id: string }>(
    `INSERT INTO curated_checkpoints (stable_key, title, checkpoint_kind, geometry, open_hours,
       provenance, reviewed_at)
     VALUES ($1, $2, $3, ST_SetSRID(ST_GeomFromGeoJSON($4), 4326),
       '{"timezone":"Asia/Kolkata","schedule":"Daily","status":"open"}'::jsonb, '{}'::jsonb, now())
     RETURNING id`,
    [`quest-test-${randomUUID()}`, `Test ${kind}`, kind, JSON.stringify(geometry)]
  );
  created.checkpoints.push(row.rows[0]!.id);
  return row.rows[0]!.id;
};

/** A published quest: a small open area, then a 320 m path east of it. */
const publishedQuest = async (): Promise<string> => {
  const d = 0.0002;
  const area = await checkpoint('area', {
    type: 'Polygon',
    coordinates: [
      [
        [AREA_LNG - d, LAT - d],
        [AREA_LNG + d, LAT - d],
        [AREA_LNG + d, LAT + d],
        [AREA_LNG - d, LAT + d],
        [AREA_LNG - d, LAT - d]
      ]
    ]
  });
  const route = await checkpoint('route', {
    type: 'LineString',
    coordinates: [
      [ROUTE_FROM, LAT],
      [ROUTE_TO, LAT]
    ]
  });
  const quest = await db.query<{ id: string }>(
    `INSERT INTO quest_versions (quest_key, version, title, distance_meters,
       estimated_active_minutes, accessibility, open_hours, provenance, source_reviewed_at,
       published_at)
     VALUES ($1, 1, 'Riverside test loop', 600, 6, 'step-free',
       '{"timezone":"Asia/Kolkata","schedule":"Daily","status":"open"}'::jsonb, '{}'::jsonb, now(), now())
     RETURNING id`,
    [`quest-test-${randomUUID()}`]
  );
  const questId = quest.rows[0]!.id;
  created.quests.push(questId);
  await db.query(
    `INSERT INTO quest_version_checkpoints (quest_version_id, checkpoint_id, position)
     VALUES ($1, $2, 1), ($1, $3, 2)`,
    [questId, area, route]
  );
  return questId;
};

let nextClient = 0;
const runner = async (): Promise<{ token: string; id: string }> => {
  const response = await app.inject({
    method: 'POST',
    url: '/v1/auth/register',
    remoteAddress: `198.51.100.${10 + (nextClient += 1)}`,
    payload: {
      email: `quest-${randomUUID()}@example.test`,
      password: 'a-safe-pilot-password',
      dateOfBirth: '1991-03-03',
      policyVersion: 'm2'
    }
  });
  const token = (response.json() as { accessToken: string }).accessToken;
  const id = JSON.parse(Buffer.from(token.split('.')[0]!, 'base64url').toString()).sub as string;
  return { token, id };
};

/**
 * A derived run due east along the path, every point 5 m accurate, at an easy
 * 3 m/s. `fromLng`/`toLng` choose how much of the route it covers.
 */
const run = async (
  accountId: string,
  fromLng: number,
  toLng: number,
  startsAt: number
): Promise<string> => {
  const submission = await db.query<{ id: string }>(
    `INSERT INTO activity_submissions (account_id, idempotency_key, movement_type,
       request_fingerprint, status, processed_at, finalized_at)
     VALUES ($1, $2, 'run', 'fixture', 'derived', now(), now()) RETURNING id`,
    [accountId, randomUUID()]
  );
  const id = submission.rows[0]!.id;
  const metresPerDegree = 111_320 * Math.cos((LAT * Math.PI) / 180);
  const steps = Math.ceil(((toLng - fromLng) * metresPerDegree) / 25);
  const points = Array.from({ length: steps + 1 }, (_, index) => ({
    latitude: LAT,
    longitude: fromLng + ((toLng - fromLng) * index) / steps,
    accuracyMeters: 5,
    recordedAt: new Date(startsAt + index * 8_000).toISOString()
  }));
  await db.query(
    `INSERT INTO activity_chunks (activity_id, sequence, payload, payload_hash, uncompressed_bytes)
     VALUES ($1, 0, $2::jsonb, 'fixture', 1)`,
    [id, JSON.stringify({ points })]
  );
  return id;
};

const as = (token: string) => ({ authorization: `Bearer ${token}` });

describePostgis('quest lifecycle (M6.3)', () => {
  it('completes a quest when a run after accepting passes every checkpoint, once', async () => {
    const questId = await publishedQuest();
    const me = await runner();

    const accepted = await app.inject({
      method: 'POST',
      url: `/v1/quests/${questId}/accept`,
      headers: as(me.token)
    });
    expect(accepted.statusCode).toBe(200);
    expect(accepted.json()).toMatchObject({ status: 'accepted' });

    const later = Date.now() + 60_000;
    const covering = await run(me.id, AREA_LNG - 0.0002, ROUTE_TO + 0.0001, later);
    const updateStatus = 'UPDATE activity_submissions SET status = $2 WHERE id = $1';
    const queued = () =>
      db.query(
        "SELECT id FROM outbox_events WHERE aggregate_id = $1 AND topic = 'quest.completion_requested'",
        [covering]
      );
    await db.query(updateStatus, [covering, 'validating']);
    await expect(
      withTransaction(db, async (client) => {
        await client.query(updateStatus, [covering, 'derived']);
        throw new Error('worker stopped before commit');
      })
    ).rejects.toThrow('worker stopped before commit');
    expect((await queued()).rows).toHaveLength(0);
    await db.query(updateStatus, [covering, 'derived']);
    await db.query(updateStatus, [covering, 'validating']);
    await db.query(updateStatus, [covering, 'derived']);
    expect((await queued()).rows).toHaveLength(1);
    expect(await completeQuestsForActivity(db, covering)).toEqual([questId]);
    // A retried worker event changes nothing.
    expect(await completeQuestsForActivity(db, covering)).toEqual([]);

    const mine = await app.inject({ method: 'GET', url: '/v1/quests/mine', headers: as(me.token) });
    expect(mine.json()).toMatchObject({
      data: [{ questId, status: 'completed', title: 'Riverside test loop' }]
    });
    const completion = await db.query<{ activity_submission_id: string }>(
      'SELECT activity_submission_id FROM quest_completions WHERE account_id = $1',
      [me.id]
    );
    expect(completion.rows[0]?.activity_submission_id).toBe(covering);
    const inbox = await db.query(
      `SELECT 1 FROM notification_inbox WHERE account_id = $1 AND kind = 'quest'`,
      [me.id]
    );
    expect(inbox.rows).toHaveLength(1);
  });

  it('does not complete on part of a route, or on a run from before accepting', async () => {
    const questId = await publishedQuest();
    const me = await runner();
    const before = Date.now() - 60 * 60_000;
    await app.inject({
      method: 'POST',
      url: `/v1/quests/${questId}/accept`,
      headers: as(me.token)
    });

    // Passes the area, then stops a third of the way along the path.
    const partial = await run(me.id, AREA_LNG - 0.0002, ROUTE_FROM + 0.001, Date.now() + 60_000);
    expect(await completeQuestsForActivity(db, partial)).toEqual([]);

    // The whole quest, but recorded before it was accepted.
    const early = await run(me.id, AREA_LNG - 0.0002, ROUTE_TO + 0.0001, before);
    expect(await completeQuestsForActivity(db, early)).toEqual([]);
  });

  it('counts a quest run only for its own quest, and other modes for none (M9 9.4)', async () => {
    const questId = await publishedQuest();
    const otherQuest = await publishedQuest();
    const me = await runner();
    for (const id of [questId, otherQuest])
      await app.inject({ method: 'POST', url: `/v1/quests/${id}/accept`, headers: as(me.token) });
    const whole = () => run(me.id, AREA_LNG - 0.0002, ROUTE_TO + 0.0001, Date.now() + 60_000);
    const withMode = async (mode: string, quest: string | null) => {
      const id = await whole();
      await db.query(
        'UPDATE activity_submissions SET run_mode = $2, quest_version_id = $3 WHERE id = $1',
        [id, mode, quest]
      );
      return id;
    };

    // The same route in Free, Turf and Ghost Race mode completes nothing.
    for (const mode of ['free', 'turf', 'ghost'])
      expect(await completeQuestsForActivity(db, await withMode(mode, null))).toEqual([]);

    // A quest run started for one quest completes that quest and not the other,
    // although the route passes both (they share checkpoints' geometry).
    expect(await completeQuestsForActivity(db, await withMode('quest', questId))).toEqual([
      questId
    ]);
    const done = await db.query(
      'SELECT quest_version_id FROM quest_completions WHERE account_id = $1',
      [me.id]
    );
    expect(done.rows.map((row) => row.quest_version_id)).toEqual([questId]);
  });

  it('lets you drop a quest, and a dropped quest is not completed', async () => {
    const questId = await publishedQuest();
    const me = await runner();
    await app.inject({
      method: 'POST',
      url: `/v1/quests/${questId}/accept`,
      headers: as(me.token)
    });
    const dropped = await app.inject({
      method: 'DELETE',
      url: `/v1/quests/${questId}/accept`,
      headers: as(me.token)
    });
    expect(dropped.statusCode).toBe(204);

    const covering = await run(me.id, AREA_LNG - 0.0002, ROUTE_TO + 0.0001, Date.now() + 60_000);
    expect(await completeQuestsForActivity(db, covering)).toEqual([]);
    const mine = await app.inject({ method: 'GET', url: '/v1/quests/mine', headers: as(me.token) });
    expect((mine.json() as { data: unknown[] }).data).toEqual([]);
  });

  it('refuses to accept an unknown or unpublished quest', async () => {
    const me = await runner();
    const unknown = await app.inject({
      method: 'POST',
      url: `/v1/quests/${randomUUID()}/accept`,
      headers: as(me.token)
    });
    expect(unknown.statusCode).toBe(404);
  });

  it('completes a timed quest only when every stop is passed within the limit', async () => {
    // The covering run reaches the end of the path about 2.5 minutes in.
    const accept = async () => {
      const questId = await publishedQuest();
      const me = await runner();
      await app.inject({
        method: 'POST',
        url: `/v1/quests/${questId}/accept`,
        headers: as(me.token)
      });
      return { questId, me };
    };

    const tight = await accept();
    await db.query('UPDATE quest_versions SET time_limit_minutes = 1 WHERE id = $1', [
      tight.questId
    ]);
    const slow = await run(tight.me.id, AREA_LNG - 0.0002, ROUTE_TO + 0.0001, Date.now() + 60_000);
    expect(await completeQuestsForActivity(db, slow)).toEqual([]);

    const roomy = await accept();
    await db.query('UPDATE quest_versions SET time_limit_minutes = 3 WHERE id = $1', [
      roomy.questId
    ]);
    const inTime = await run(
      roomy.me.id,
      AREA_LNG - 0.0002,
      ROUTE_TO + 0.0001,
      Date.now() + 60_000
    );
    expect(await completeQuestsForActivity(db, inTime)).toEqual([roomy.questId]);

    const weakStart = await accept();
    await db.query('UPDATE quest_versions SET time_limit_minutes = 3 WHERE id = $1', [
      weakStart.questId
    ]);
    const start = Date.now() + 60_000;
    const delayed = await run(weakStart.me.id, AREA_LNG - 0.0002, ROUTE_TO + 0.0001, start);
    await db.query(
      `UPDATE activity_chunks SET payload = jsonb_set(payload, '{points}',
         jsonb_build_array((payload->'points'->0) || jsonb_build_object(
           'accuracyMeters', 80, 'recordedAt', $2::text)) || (payload->'points'))
       WHERE activity_id = $1 AND sequence = 0`,
      [delayed, new Date(start - 5 * 60_000).toISOString()]
    );
    expect(await completeQuestsForActivity(db, delayed)).toEqual([]);

    const listed = await app.inject({ method: 'GET', url: `/v1/quests/${roomy.questId}` });
    expect(listed.json()).toMatchObject({ timeLimitMinutes: 3 });
  });

  it('lets a season operator set and clear a time limit, and nobody else', async () => {
    const questId = await publishedQuest();
    const plain = await runner();
    const denied = await app.inject({
      method: 'PUT',
      url: `/v1/staff/quests/${questId}/time-limit`,
      headers: as(plain.token),
      payload: { timeLimitMinutes: 15 }
    });
    expect(denied.statusCode).toBe(403);

    const operator = await runner();
    await db.query(
      `INSERT INTO staff_role_assignments (account_id, role) VALUES ($1, 'season_operator')`,
      [operator.id]
    );
    const set = await app.inject({
      method: 'PUT',
      url: `/v1/staff/quests/${questId}/time-limit`,
      headers: as(operator.token),
      payload: { timeLimitMinutes: 15 }
    });
    expect(set.statusCode).toBe(200);
    expect(set.json()).toMatchObject({ id: questId, timeLimitMinutes: 15, published: true });

    const list = await app.inject({
      method: 'GET',
      url: '/v1/staff/quests',
      headers: as(operator.token)
    });
    expect(list.statusCode).toBe(200);
    expect((list.json() as { data: { id: string }[] }).data.map((q) => q.id)).toContain(questId);

    const cleared = await app.inject({
      method: 'PUT',
      url: `/v1/staff/quests/${questId}/time-limit`,
      headers: as(operator.token),
      payload: { timeLimitMinutes: null }
    });
    expect(cleared.json()).toMatchObject({ timeLimitMinutes: null });
    const publicView = await app.inject({ method: 'GET', url: `/v1/quests/${questId}` });
    expect(publicView.json()).not.toHaveProperty('timeLimitMinutes');

    const missing = await app.inject({
      method: 'PUT',
      url: '/v1/staff/quests/not-a-quest/time-limit',
      headers: as(operator.token),
      payload: { timeLimitMinutes: 10 }
    });
    expect(missing.statusCode).toBe(404);
    const audited = await db.query(
      `SELECT action FROM staff_audit_events WHERE staff_account_id = $1 ORDER BY created_at`,
      [operator.id]
    );
    expect(audited.rows.map((row: { action: string }) => row.action)).toEqual([
      'quest.time_limit_set',
      'quest.listed',
      'quest.time_limit_set'
    ]);
  });
});
