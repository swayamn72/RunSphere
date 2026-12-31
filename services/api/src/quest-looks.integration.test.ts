import { randomUUID } from 'node:crypto';
import {
  createDatabase,
  defaultDatabaseUrl,
  migrate,
  postgisIntegrationEnabled
} from '@runsphere/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from './app.js';
import { jpegFixture, segment } from './jpeg-fixture.js';
import { MAX_QUEST_PICTURE_BYTES } from './quest-look-routes.js';

/** Quest pictures and mascots against real PostGIS (ADR-0037, migration 090). */
const enabled = postgisIntegrationEnabled();
const describePostgis = enabled ? describe : describe.skip;
const db = createDatabase(defaultDatabaseUrl(process.env));
const app = buildApp({ db, authSecret: 'quest-looks-integration-secret' });
const key = `quest-look-test-${randomUUID()}`;
let checkpointId = '';

beforeAll(async () => {
  if (!enabled) return;
  await migrate(db);
  const checkpoint = await db.query<{ id: string }>(
    `INSERT INTO curated_checkpoints (stable_key, title, checkpoint_kind, geometry, open_hours,
       provenance, reviewed_at)
     VALUES ($1, 'Test gate', 'area', ST_Buffer(ST_SetSRID(ST_MakePoint(72.8777, 19.076), 4326), 0.0002),
       '{"timezone":"Asia/Kolkata","schedule":"Daily","status":"open"}'::jsonb, '{}'::jsonb, now())
     RETURNING id`,
    [key]
  );
  checkpointId = checkpoint.rows[0]!.id;
});
afterAll(async () => {
  if (enabled) {
    await db.query('DELETE FROM quest_looks WHERE quest_key = $1', [key]);
    await db.query('DELETE FROM quest_versions WHERE quest_key = $1', [key]);
    await db.query('DELETE FROM curated_checkpoints WHERE id = $1', [checkpointId]);
  }
  await app.close();
  await db.end();
});

const publish = async (version: number): Promise<string> => {
  await db.query('UPDATE quest_versions SET unpublished_at = now() WHERE quest_key = $1', [key]);
  const quest = await db.query<{ id: string }>(
    `INSERT INTO quest_versions (quest_key, version, title, distance_meters,
       estimated_active_minutes, accessibility, open_hours, provenance, source_reviewed_at,
       published_at)
     VALUES ($1, $2, 'Picture test loop', 600, 6, 'step-free',
       '{"timezone":"Asia/Kolkata","schedule":"Daily","status":"open"}'::jsonb, '{}'::jsonb, now(), now())
     RETURNING id`,
    [key, version]
  );
  await db.query(
    `INSERT INTO quest_version_checkpoints (quest_version_id, checkpoint_id, position)
     VALUES ($1, $2, 1)`,
    [quest.rows[0]!.id, checkpointId]
  );
  return quest.rows[0]!.id;
};

let nextClient = 0;
const account = async (role?: string) => {
  const response = await app.inject({
    method: 'POST',
    url: '/v1/auth/register',
    remoteAddress: `198.51.100.${200 + (nextClient += 1)}`,
    payload: {
      email: `quest-look-${randomUUID()}@example.test`,
      password: 'a-safe-pilot-password',
      dateOfBirth: '1991-03-03',
      policyVersion: 'm2'
    }
  });
  const token = (response.json() as { accessToken: string }).accessToken;
  const id = JSON.parse(Buffer.from(token.split('.')[0]!, 'base64url').toString()).sub as string;
  if (role)
    await db.query('INSERT INTO staff_role_assignments (account_id, role) VALUES ($1, $2)', [
      id,
      role
    ]);
  return { id, headers: { authorization: `Bearer ${token}` } };
};

const listed = async (questId: string) => {
  const list = await app.inject({ method: 'GET', url: '/v1/quests' });
  return (
    list.json() as { data: { id: string; picturePath?: string; mascot?: string }[] }
  ).data.find((quest) => quest.id === questId);
};
const upload = (questId: string, headers: Record<string, string>, body: Buffer) =>
  app.inject({
    method: 'PUT',
    url: `/v1/staff/quests/${questId}/picture`,
    headers: { ...headers, 'content-type': 'image/jpeg' },
    payload: body
  });

describePostgis('quest looks', () => {
  it('keeps a quest’s picture and mascot from upload to the app, across versions', async () => {
    const questId = await publish(1);
    const operator = await account('season_operator');
    expect(await listed(questId)).not.toHaveProperty('picturePath');
    expect(await listed(questId)).not.toHaveProperty('mascot');

    const photo = jpegFixture({ extra: [segment(0xe1, Buffer.from('Exif GPSLatitude'))] });
    const saved = await upload(questId, operator.headers, photo);
    expect(saved.statusCode).toBe(200);
    const { picturePath } = saved.json() as { picturePath: string };
    expect(picturePath).toMatch(new RegExp(`^/v1/quests/${questId}/picture/[0-9a-f]{64}$`));
    expect(saved.json()).toMatchObject({ id: questId, checkpointCount: 1, mascot: null });

    // Read without signing in, kept for good, and with the photo's details gone.
    const read = await app.inject({ method: 'GET', url: picturePath });
    expect(read.statusCode).toBe(200);
    expect(read.headers['content-type']).toBe('image/jpeg');
    expect(read.headers['cache-control']).toContain('immutable');
    expect(read.rawPayload).toEqual(jpegFixture());

    const mascot = await app.inject({
      method: 'PUT',
      url: `/v1/staff/quests/${questId}/mascot`,
      headers: operator.headers,
      payload: { mascot: 'zuri' }
    });
    // Choosing a mascot leaves the picture alone.
    expect(mascot.json()).toMatchObject({ mascot: 'zuri', picturePath });
    expect(await listed(questId)).toMatchObject({ mascot: 'zuri', picturePath });

    // A corrected version of the quest keeps both, at its own address.
    const nextId = await publish(2);
    const next = await listed(nextId);
    expect(next).toMatchObject({ mascot: 'zuri' });
    expect(next!.picturePath).toBe(picturePath.replace(questId, nextId));
    expect((await app.inject({ method: 'GET', url: next!.picturePath! })).statusCode).toBe(200);

    // A new picture has a new address, and the old one stops working.
    const changed = await upload(nextId, operator.headers, jpegFixture({ picture: 'another' }));
    const newPath = (changed.json() as { picturePath: string }).picturePath;
    expect(newPath).not.toBe(next!.picturePath);
    expect((await app.inject({ method: 'GET', url: next!.picturePath! })).statusCode).toBe(404);

    const removed = await app.inject({
      method: 'DELETE',
      url: `/v1/staff/quests/${nextId}/picture`,
      headers: operator.headers
    });
    expect(removed.json()).toMatchObject({ picturePath: null, mascot: 'zuri' });
    expect((await app.inject({ method: 'GET', url: newPath })).statusCode).toBe(404);
    const cleared = await app.inject({
      method: 'PUT',
      url: `/v1/staff/quests/${nextId}/mascot`,
      headers: operator.headers,
      payload: { mascot: null }
    });
    expect(cleared.json()).toMatchObject({ mascot: null });

    const audited = await db.query<{ action: string }>(
      `SELECT action FROM staff_audit_events WHERE staff_account_id = $1 ORDER BY created_at`,
      [operator.id]
    );
    expect(audited.rows.map((row) => row.action)).toEqual([
      'quest.picture_set',
      'quest.mascot_set',
      'quest.picture_set',
      'quest.picture_removed',
      'quest.mascot_set'
    ]);
  });

  it('refuses anyone without the role, and anything that is not a small JPEG', async () => {
    const questId = await publish(3);
    const runner = await account();
    const operator = await account('admin');
    // No sign-in at all stops at the header check, as on every signed-in route.
    expect((await upload(questId, {}, jpegFixture())).statusCode).toBe(400);
    const badToken = { authorization: 'Bearer not-a-token' };
    expect((await upload(questId, badToken, jpegFixture())).statusCode).toBe(401);
    expect((await upload(questId, runner.headers, jpegFixture())).statusCode).toBe(403);
    expect((await upload(questId, operator.headers, Buffer.from('not a photo'))).statusCode).toBe(
      422
    );
    expect(
      (await upload(questId, operator.headers, Buffer.alloc(MAX_QUEST_PICTURE_BYTES + 1)))
        .statusCode
    ).toBe(413);
    expect((await upload(randomUUID(), operator.headers, jpegFixture())).statusCode).toBe(404);
    expect((await upload('not-a-quest', operator.headers, jpegFixture())).statusCode).toBe(404);
    const mascot = await app.inject({
      method: 'PUT',
      url: `/v1/staff/quests/${questId}/mascot`,
      headers: operator.headers,
      payload: { mascot: 'pikachu' }
    });
    expect(mascot.statusCode).toBe(400);
    expect(await listed(questId)).not.toHaveProperty('picturePath');
  });
});
