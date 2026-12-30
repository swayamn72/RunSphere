import { createHash, randomUUID } from 'node:crypto';
import { activityFinalizeChecksumInput } from '@runsphere/contracts';
import {
  createDatabase,
  defaultDatabaseUrl,
  migrate,
  postgisIntegrationEnabled,
  withTransaction,
  type Database
} from '@runsphere/db';
import { MILLIS_PER_DAY } from '@runsphere/domain';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../app.js';
import { chunkHash, DUPLICATE_RUN_MESSAGE, processActivity } from '../activity.js';
import { ImportConsentWithdrawn, storeImportedRun } from './imported-run.js';
import {
  allDerivedActivities,
  currentWeek,
  derivedActivitiesInWindow,
  LATE_IMPORT_PROGRESSION_TOPIC
} from '../progression-core.js';

/**
 * ADR-0020 step 2 against real PostgreSQL: a run imported from a file is
 * processed like any run, keeps off the shared map, earns XP only in the week
 * it was run, and a run recorded on both the phone and a watch is kept once.
 *
 * Synthetic points in the sea off 1°N 1°E, nowhere near anyone's home. Every
 * account this suite registers is erased afterwards (B19).
 */

const enabled = postgisIntegrationEnabled();
const describePostgis = enabled ? describe : describe.skip;
const db = createDatabase(defaultDatabaseUrl(process.env));
const app = buildApp({ db, authSecret: 'run-import-integration-secret', runImports: true });
const appWithoutImports = buildApp({ db, authSecret: 'run-import-integration-secret' });

const createdAccounts: string[] = [];
const accountIdOf = (token: string) =>
  JSON.parse(Buffer.from(token.split('.')[0]!, 'base64url').toString()).sub as string;

beforeAll(async () => {
  if (enabled) await migrate(db);
});
afterAll(async () => {
  if (enabled) {
    await withTransaction(db, async (client) => {
      await client.query("SELECT set_config('runsphere.account_erasure', 'on', true)");
      await client.query('DELETE FROM accounts WHERE id = ANY($1::uuid[])', [createdAccounts]);
    });
  }
  await app.close();
  await appWithoutImports.close();
  await db.end();
});

let nextClient = 0;
const register = async () => {
  const response = await app.inject({
    method: 'POST',
    url: '/v1/auth/register',
    remoteAddress: `198.51.100.${(nextClient += 1)}`,
    payload: {
      email: `run-import-${randomUUID()}@example.test`,
      password: 'a-safe-pilot-password',
      dateOfBirth: '1990-01-01',
      policyVersion: 'm2'
    }
  });
  expect(response.statusCode).toBe(201);
  const token = (response.json() as { accessToken: string }).accessToken;
  createdAccounts.push(accountIdOf(token));
  return token;
};

const points = (start: Date, count = 12) =>
  Array.from({ length: count }, (_, index) => ({
    latitude: 1.0 + index * 0.0001,
    longitude: 1.0,
    recordedAt: new Date(start.getTime() + index * 10_000).toISOString()
  }));

const gpxOf = (start: Date, { type = 'running', count = 12, marker = '' } = {}) =>
  Buffer.from(`<?xml version="1.0" encoding="UTF-8"?>
<gpx creator="Test Watch ${marker}" version="1.1" xmlns="http://www.topografix.com/GPX/1/1"
  xmlns:ns3="http://www.garmin.com/xmlschemas/TrackPointExtension/v1">
<trk><type>${type}</type><trkseg>${points(start, count)
    .map(
      (point) =>
        `<trkpt lat="${point.latitude}" lon="${point.longitude}"><time>${point.recordedAt}</time><extensions><ns3:TrackPointExtension><ns3:hr>148</ns3:hr></ns3:TrackPointExtension></extensions></trkpt>`
    )
    .join('')}</trkseg></trk></gpx>`);

const importFile = (token: string, body: Buffer, target = app) =>
  target.inject({
    method: 'POST',
    url: '/v1/activities/import',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/octet-stream' },
    payload: body
  });

/** A phone upload, the way the app sends it, finalized and waiting for the worker. */
const phoneRun = async (token: string, start: Date) => {
  const headers = { authorization: `Bearer ${token}` };
  const created = await app.inject({
    method: 'POST',
    url: '/v1/activities',
    headers: { ...headers, 'idempotency-key': randomUUID() },
    payload: { movementType: 'run' }
  });
  expect(created.statusCode).toBe(201);
  const id = (created.json() as { id: string }).id;
  const chunk = {
    sequence: 0,
    points: points(start).map((point) => ({ ...point, accuracyMeters: 5 }))
  };
  const put = await app.inject({
    method: 'PUT',
    url: `/v1/activities/${id}/chunks`,
    headers: { ...headers, 'x-chunk-checksum': chunkHash(chunk) },
    payload: chunk
  });
  expect(put.statusCode).toBe(204);
  const finalize = await app.inject({
    method: 'POST',
    url: `/v1/activities/${id}/finalize`,
    headers,
    payload: {
      expectedChunkCount: 1,
      checksum: createHash('sha256')
        .update(activityFinalizeChecksumInput([{ sequence: 0, checksum: chunkHash(chunk) }]))
        .digest('hex')
    }
  });
  expect(finalize.statusCode).toBe(202);
  return id;
};

const runRow = async (id: string) =>
  (
    await db.query<{
      status: string;
      rejection_reason: string | null;
      validation_errors: string[];
      source: string;
      run_started_at: Date | null;
    }>(
      `SELECT status, rejection_reason, validation_errors, source, run_started_at
       FROM activity_submissions WHERE id = $1`,
      [id]
    )
  ).rows[0]!;

const anHourAgo = () => new Date(Date.now() - 60 * 60_000);

describePostgis('importing runs from files (ADR-0020)', () => {
  it("doesn't exist while the switch is off", async () => {
    const token = await register();
    const response = await importFile(token, gpxOf(anHourAgo()), appWithoutImports);
    expect(response.statusCode).toBe(404);
  });

  it('adds a run that is processed like any other and says where it came from', async () => {
    const token = await register();
    const start = anHourAgo();
    const imported = await importFile(token, gpxOf(start));
    expect(imported.statusCode).toBe(201);
    const body = imported.json() as { id: string; status: string; imported: boolean };
    expect(body).toMatchObject({
      status: 'validating',
      imported: true,
      source: 'file',
      sourceDevice: 'Test Watch'
    });

    await processActivity(db, body.id);
    const row = await runRow(body.id);
    expect(row).toMatchObject({ status: 'derived', source: 'file' });
    expect(row.run_started_at?.toISOString()).toBe(start.toISOString());

    const detail = await app.inject({
      method: 'GET',
      url: `/v1/activities/${body.id}`,
      headers: { authorization: `Bearer ${token}` }
    });
    expect(detail.statusCode).toBe(200);
    expect(detail.json()).toMatchObject({ source: 'file', sourceDevice: 'Test Watch' });
    expect(
      (detail.json() as { summary: { distanceMeters: number } }).summary.distanceMeters
    ).toBeGreaterThan(100);

    // Heart rate rides on the stored points, as the file had it.
    const stored = await db.query<{ heart: string }>(
      `SELECT payload->'points'->0->>'heartRateBpm' AS heart FROM activity_chunks WHERE activity_id = $1`,
      [body.id]
    );
    expect(stored.rows[0]?.heart).toBe('148');
  });

  it('gives back the first run for the same file, unless that run was deleted', async () => {
    const token = await register();
    const file = gpxOf(anHourAgo(), { marker: 'again' });
    const first = (await importFile(token, file)).json() as { id: string };
    const second = await importFile(token, file);
    expect(second.statusCode).toBe(200);
    expect(second.json()).toMatchObject({ id: first.id, imported: false });

    const deleted = await app.inject({
      method: 'DELETE',
      url: `/v1/activities/${first.id}`,
      headers: { authorization: `Bearer ${token}` }
    });
    expect(deleted.statusCode).toBe(204);
    const third = await importFile(token, file);
    expect(third.statusCode).toBe(201);
    expect((third.json() as { id: string }).id).not.toBe(first.id);
  });

  it('refuses a ride, a file it cannot read, and a body that is not a file', async () => {
    const token = await register();
    const ride = await importFile(token, gpxOf(anHourAgo(), { type: 'cycling' }));
    expect(ride.statusCode).toBe(422);
    expect(ride.json()).toEqual({ message: "That file isn't a run, so there's nothing to add." });
    expect((await importFile(token, Buffer.from('not a run file'))).statusCode).toBe(422);
    const json = await app.inject({
      method: 'POST',
      url: '/v1/activities/import',
      headers: { authorization: `Bearer ${token}` },
      payload: { points: [] }
    });
    expect(json.statusCode).toBe(415);
  });

  it('never lets a run from a file claim ground', async () => {
    const token = await register();
    const id = (
      (await importFile(token, gpxOf(anHourAgo(), { marker: 'claim' }))).json() as {
        id: string;
      }
    ).id;
    await processActivity(db, id);
    const claim = await app.inject({
      method: 'POST',
      url: '/v1/territory/claims',
      headers: { authorization: `Bearer ${token}` },
      payload: { activityId: id }
    });
    expect(claim.statusCode).toBe(403);
    expect(claim.json()).toEqual({ message: 'Runs added from a file don’t claim ground.' });
  });

  it('counts XP in the week a run happened, and keeps files out of achievements', async () => {
    const token = await register();
    const accountId = accountIdOf(token);
    const { weekStart, weekEnd } = currentWeek(new Date());
    const oldStart = new Date(weekStart.getTime() - 5_000);
    const old = ((await importFile(token, gpxOf(oldStart))).json() as { id: string }).id;
    await processActivity(db, old);

    const lastWeek = currentWeek(new Date(weekStart.getTime() - 7 * MILLIS_PER_DAY));
    expect(await derivedActivitiesInWindow(db, accountId, lastWeek.weekStart, weekStart)).toEqual([
      { activeDurationSeconds: 110, endedAt: oldStart }
    ]);
    expect(await derivedActivitiesInWindow(db, accountId, weekStart, weekEnd)).toEqual([]);
    expect(await allDerivedActivities(db, accountId)).toEqual([]);
    expect(
      (
        await db.query(
          'SELECT 1 FROM outbox_events WHERE aggregate_id = $1 AND topic = $2 AND processed_at IS NULL',
          [old, LATE_IMPORT_PROGRESSION_TOPIC]
        )
      ).rowCount
    ).toBe(1);

    const headers = { authorization: `Bearer ${token}` };
    const sync = await app.inject({ method: 'POST', url: '/v1/progression/sync', headers });
    expect(sync.statusCode).toBe(200);
    expect(sync.json()).toMatchObject({ finalizedWeeks: 1 });
    const summary = await app.inject({ method: 'GET', url: '/v1/progression', headers });
    expect(summary.json()).toMatchObject({
      totalXp: 21,
      weeklyConsistency: { activeDays: 0, cappedActiveMinutes: 0 }
    });
  });

  it('keeps one copy of a run recorded on the phone and imported from a file', async () => {
    const token = await register();
    const start = anHourAgo();

    // Phone first: the file that follows gives way.
    const phone = await phoneRun(token, start);
    await processActivity(db, phone);
    const file = (
      (await importFile(token, gpxOf(new Date(start.getTime() + 5_000)))).json() as {
        id: string;
      }
    ).id;
    await processActivity(db, file);
    expect(await runRow(phone)).toMatchObject({ status: 'derived' });
    expect(await runRow(file)).toMatchObject({
      status: 'rejected',
      rejection_reason: 'duplicate',
      validation_errors: [DUPLICATE_RUN_MESSAGE]
    });
  });

  it('lets the phone copy replace a file of the same run that came first', async () => {
    const token = await register();
    const start = anHourAgo();
    const file = (
      (await importFile(token, gpxOf(start, { marker: 'first' }))).json() as {
        id: string;
      }
    ).id;
    await processActivity(db, file);
    const phone = await phoneRun(token, new Date(start.getTime() + 5_000));
    await processActivity(db, phone);
    expect(await runRow(phone)).toMatchObject({ status: 'derived' });
    expect(await runRow(file)).toMatchObject({ status: 'rejected', rejection_reason: 'duplicate' });
  });
});

/** A run synced from Health Connect, the way the app will send it (ADR-0020, step 4a). */
const syncedRun = async (
  token: string,
  start: Date,
  sourceActivityId: string,
  {
    finalize = true,
    source = 'health_connect'
  }: { finalize?: boolean; source?: 'health_connect' | 'apple_health' } = {}
) => {
  const headers = { authorization: `Bearer ${token}` };
  const created = await app.inject({
    method: 'POST',
    url: '/v1/activities',
    headers: { ...headers, 'idempotency-key': randomUUID() },
    payload: {
      movementType: 'run',
      startedAt: start.toISOString(),
      source,
      sourceActivityId,
      sourceDevice: 'Test Watch HC'
    }
  });
  if (created.statusCode !== 201 || !finalize) return created;
  const id = (created.json() as { id: string }).id;
  const chunk = {
    sequence: 0,
    points: points(start).map((point) => ({ ...point, accuracyMeters: 5, heartRateBpm: 150 }))
  };
  const put = await app.inject({
    method: 'PUT',
    url: `/v1/activities/${id}/chunks`,
    headers: { ...headers, 'x-chunk-checksum': chunkHash(chunk) },
    payload: chunk
  });
  expect(put.statusCode).toBe(204);
  const finalized = await app.inject({
    method: 'POST',
    url: `/v1/activities/${id}/finalize`,
    headers,
    payload: {
      expectedChunkCount: 1,
      checksum: createHash('sha256')
        .update(activityFinalizeChecksumInput([{ sequence: 0, checksum: chunkHash(chunk) }]))
        .digest('hex')
    }
  });
  expect(finalized.statusCode).toBe(202);
  return created;
};

const create = (token: string, payload: Record<string, unknown>, target = app) =>
  target.inject({
    method: 'POST',
    url: '/v1/activities',
    headers: { authorization: `Bearer ${token}`, 'idempotency-key': randomUUID() },
    payload: { movementType: 'run', ...payload }
  });

describePostgis('runs synced from Health Connect (ADR-0020, step 4a)', () => {
  it('takes a synced run and processes it like any other, marked as synced', async () => {
    const token = await register();
    const start = anHourAgo();
    const created = await syncedRun(token, start, 'hc-first');
    expect(created.statusCode).toBe(201);
    expect(created.json()).toMatchObject({
      status: 'received',
      source: 'health_connect',
      sourceDevice: 'Test Watch HC'
    });
    const id = (created.json() as { id: string }).id;
    await processActivity(db, id);
    const row = await runRow(id);
    expect(row).toMatchObject({ status: 'derived', source: 'health_connect' });
    expect(row.run_started_at?.toISOString()).toBe(start.toISOString());
    expect(await allDerivedActivities(db, accountIdOf(token))).toMatchObject([{ endedAt: start }]);
  });

  it('takes a run from Apple Health the same way, and deletes only its runs', async () => {
    const token = await register();
    const created = await syncedRun(token, anHourAgo(), 'ah-first', { source: 'apple_health' });
    expect(created.statusCode).toBe(201);
    const id = (created.json() as { id: string }).id;
    await processActivity(db, id);
    expect(await runRow(id)).toMatchObject({ status: 'derived', source: 'apple_health' });
    const remove = (source: string) =>
      app.inject({
        method: 'DELETE',
        url: `/v1/activity-sources/${source}/runs`,
        headers: { authorization: `Bearer ${token}` }
      });
    expect((await remove('health_connect')).json()).toMatchObject({ deleted: 0 });
    expect((await remove('apple_health')).json()).toEqual({ source: 'apple_health', deleted: 1 });
  });

  it('finishes a part-sent synced run whose readings changed between tries', async () => {
    // The app rebuilds a synced run from Health Connect on each try. A changed
    // heart-rate reading used to answer 409, and the app gave up on the run.
    const token = await register();
    const headers = { authorization: `Bearer ${token}` };
    const start = anHourAgo();
    const created = await syncedRun(token, start, 'hc-changed', { finalize: false });
    const id = (created.json() as { id: string }).id;
    const chunkOf = (sequence: number, bpm: number, from: number, count: number) => ({
      sequence,
      points: points(start)
        .slice(from, from + count)
        .map((point) => ({ ...point, accuracyMeters: 5, heartRateBpm: bpm }))
    });
    const put = (chunk: ReturnType<typeof chunkOf>) =>
      app.inject({
        method: 'PUT',
        url: `/v1/activities/${id}/chunks`,
        headers: { ...headers, 'x-chunk-checksum': chunkHash(chunk) },
        payload: chunk
      });
    // First try: three chunks reach the server, then the app goes offline.
    for (const chunk of [chunkOf(0, 150, 0, 4), chunkOf(1, 150, 4, 4), chunkOf(2, 150, 8, 4)])
      expect((await put(chunk)).statusCode).toBe(204);

    // Next try: the readings changed, and the run now splits into two chunks.
    const retry = [chunkOf(0, 152, 0, 6), chunkOf(1, 152, 6, 6)];
    for (const chunk of retry) expect((await put(chunk)).statusCode).toBe(204);
    const finalized = await app.inject({
      method: 'POST',
      url: `/v1/activities/${id}/finalize`,
      headers,
      payload: {
        expectedChunkCount: 2,
        checksum: createHash('sha256')
          .update(
            activityFinalizeChecksumInput(
              retry.map((chunk) => ({ sequence: chunk.sequence, checksum: chunkHash(chunk) }))
            )
          )
          .digest('hex')
      }
    });
    expect(finalized.statusCode).toBe(202);
    await processActivity(db, id);
    expect(await runRow(id)).toMatchObject({ status: 'derived' });

    // A phone run's chunks still can't change once sent.
    const phone = await create(token, {});
    const phoneId = (phone.json() as { id: string }).id;
    const first = chunkOf(0, 150, 0, 4);
    const changed = chunkOf(0, 152, 0, 4);
    for (const [chunk, status] of [
      [first, 204],
      [changed, 409]
    ] as const)
      expect(
        (
          await app.inject({
            method: 'PUT',
            url: `/v1/activities/${phoneId}/chunks`,
            headers: { ...headers, 'x-chunk-checksum': chunkHash(chunk) },
            payload: chunk
          })
        ).statusCode
      ).toBe(status);
  });

  it('refuses synced runs while the switch is off, and ones incomplete or mixed up', async () => {
    const token = await register();
    const base = {
      startedAt: anHourAgo().toISOString(),
      source: 'health_connect',
      sourceActivityId: 'hc-refused'
    };
    const noId = { startedAt: base.startedAt, source: base.source };
    const noStart = { source: base.source, sourceActivityId: base.sourceActivityId };
    expect((await create(token, base, appWithoutImports)).statusCode).toBe(400);
    expect((await create(token, noId)).statusCode).toBe(400);
    expect((await create(token, { sourceActivityId: 'hc-only-id' })).statusCode).toBe(400);
    expect((await create(token, noStart)).statusCode).toBe(400);
    expect((await create(token, { ...base, runMode: 'turf' })).statusCode).toBe(400);
    // None of the refusals left a run behind.
    const rows = await db.query('SELECT 1 FROM activity_submissions WHERE account_id = $1', [
      accountIdOf(token)
    ]);
    expect(rows.rows).toHaveLength(0);
  });

  it('gives back the first copy of a run synced again, under any key', async () => {
    const token = await register();
    const start = anHourAgo();
    const first = await syncedRun(token, start, 'hc-again', { finalize: false });
    const id = (first.json() as { id: string }).id;
    const again = await syncedRun(token, start, 'hc-again', { finalize: false });
    expect(again.statusCode).toBe(200);
    expect(again.json()).toMatchObject({ id, status: 'received', source: 'health_connect' });
    const rows = await db.query(
      "SELECT 1 FROM activity_submissions WHERE account_id = $1 AND source = 'health_connect'",
      [accountIdOf(token)]
    );
    expect(rows.rows).toHaveLength(1);
  });

  it('answers a run you deleted as deleted, rather than adding it back', async () => {
    const token = await register();
    const created = await syncedRun(token, anHourAgo(), 'hc-deleted');
    const id = (created.json() as { id: string }).id;
    await processActivity(db, id);
    const deleted = await app.inject({
      method: 'DELETE',
      url: `/v1/activities/${id}`,
      headers: { authorization: `Bearer ${token}` }
    });
    expect(deleted.statusCode).toBe(204);
    const again = await syncedRun(token, anHourAgo(), 'hc-deleted');
    expect(again.statusCode).toBe(200);
    expect(again.json()).toMatchObject({ id, status: 'deleted' });
  });

  it('does not promote a rejected Health Connect duplicate after removing the claimed Polar run', async () => {
    const token = await register();
    const accountId = accountIdOf(token);
    const start = anHourAgo();
    const providerUser = randomUUID();
    const connected = await db.query<{ id: string }>(
      `INSERT INTO wearable_connections (account_id, provider, provider_user_id, tokens)
       VALUES ($1, 'polar', $2, $3) RETURNING id`,
      [accountId, providerUser, Buffer.from('sealed-placeholder')]
    );
    const connectionId = connected.rows[0]!.id;
    const polarRun = async () => {
      const grant = await db.query<{ grant_id: string }>(
        'SELECT grant_id FROM wearable_connections WHERE id = $1',
        [connectionId]
      );
      return storeImportedRun(db, {
        accountId,
        source: 'polar',
        sourceActivityId: 'polar-overlap',
        points: points(start),
        deletedStaysDeleted: true,
        connection: { id: connectionId, grantId: grant.rows[0]!.grant_id }
      });
    };
    const polar = await polarRun();
    await processActivity(db, polar.id);
    expect(await runRow(polar.id)).toMatchObject({ status: 'derived' });
    const claim = await db.query<{ id: string }>(
      `INSERT INTO territory_claims (account_id, activity_id, boundary, centroid, area_sqm,
          distance_metres, duration_seconds, capture_count, lineage_id, season_month)
       SELECT $1, $2, shape, ST_Centroid(shape), ST_Area(shape::geography), 440, 300, 1,
         gen_random_uuid(), to_char(now() AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM')
       FROM (SELECT ST_MakeEnvelope(1,1,1.001,1.001,4326) AS shape) fixture RETURNING id`,
      [accountId, polar.id]
    );
    const hc = (await syncedRun(token, start, 'hc-overlap')).json<{ id: string }>();
    await processActivity(db, hc.id);
    expect(await runRow(hc.id)).toMatchObject({
      status: 'rejected',
      rejection_reason: 'duplicate'
    });
    const removed = await app.inject({
      method: 'DELETE',
      url: '/v1/activity-sources/polar/runs',
      headers: { authorization: `Bearer ${token}` }
    });
    expect(removed.json()).toMatchObject({ deleted: 1 });
    expect(await polarRun()).toMatchObject({ id: polar.id, stored: false, status: 'deleted' });
    const again = await syncedRun(token, start, 'hc-overlap', { finalize: false });
    expect(again.json()).toMatchObject({ id: hc.id, status: 'rejected' });
    const released = await db.query(
      'SELECT 1 FROM territory_claims WHERE id = $1 AND run_deleted_at IS NOT NULL AND released_at IS NOT NULL',
      [claim.rows[0]!.id]
    );
    expect(released.rowCount).toBe(1);
  });

  it('keeps the phone’s copy when the same run is also synced from the watch', async () => {
    const token = await register();
    const start = anHourAgo();
    const phone = await phoneRun(token, start);
    await processActivity(db, phone);
    const synced = (
      (await syncedRun(token, new Date(start.getTime() + 5_000), 'hc-dup')).json() as {
        id: string;
      }
    ).id;
    await processActivity(db, synced);
    expect(await runRow(phone)).toMatchObject({ status: 'derived' });
    expect(await runRow(synced)).toMatchObject({
      status: 'rejected',
      rejection_reason: 'duplicate'
    });
  });

  it('derives only one copy when two imports of the same run are processed together', async () => {
    const token = await register();
    const start = anHourAgo();
    const first = await syncedRun(token, start, 'hc-concurrent-first');
    const second = await syncedRun(token, start, 'hc-concurrent-second');
    const ids = [first, second].map((response) => (response.json() as { id: string }).id);
    const participants: number[] = [];
    const processingDb: Database = {
      query: (sql, values) => db.query(sql, values),
      end: () => db.end(),
      connect: async () => {
        const connection = await db.connect();
        try {
          const identity = await connection.query<{ pid: number }>(
            'SELECT pg_backend_pid() AS pid'
          );
          participants.push(identity.rows[0]!.pid);
          return connection;
        } catch (error) {
          connection.release();
          throw error;
        }
      }
    };
    let derivations: Promise<PromiseSettledResult<void>[]> | undefined;
    try {
      await withTransaction(db, async (client) => {
        const blocker = await client.query<{ pid: number }>('SELECT pg_backend_pid() AS pid');
        // Hold derivation just after the duplicate read. Both jobs start
        // before either can commit, so a missing account lock keeps two copies.
        await client.query('LOCK TABLE activity_derivations IN SHARE MODE');
        derivations = Promise.allSettled(ids.map((id) => processActivity(processingDb, id)));
        await expect
          .poll(
            async () => {
              const result = await db.query<{ waiters: number }>(
                `WITH RECURSIVE waiting(pid) AS (
                   SELECT $1::integer
                   UNION
                   SELECT candidate.pid FROM pg_stat_activity candidate
                   JOIN waiting ON waiting.pid = ANY(pg_blocking_pids(candidate.pid))
                 )
                 SELECT count(*)::integer AS waiters FROM waiting WHERE pid = ANY($2::integer[])`,
                [blocker.rows[0]!.pid, participants]
              );
              return result.rows[0]!.waiters;
            },
            { timeout: 10_000 }
          )
          .toBe(2);
      });
    } finally {
      await derivations;
    }
    expect(await derivations).toEqual([
      { status: 'fulfilled', value: undefined },
      { status: 'fulfilled', value: undefined }
    ]);
    const saved = await Promise.all(ids.map(runRow));
    expect(saved).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ status: 'derived' }),
        expect.objectContaining({ status: 'rejected', rejection_reason: 'duplicate' })
      ])
    );
  });

  it('refuses a claim from a run that arrived more than 3 days after it ended', async () => {
    const token = await register();
    const late = await syncedRun(token, new Date(Date.now() - 4 * 86_400_000), 'hc-late');
    const id = (late.json() as { id: string }).id;
    await processActivity(db, id);
    const claim = await app.inject({
      method: 'POST',
      url: '/v1/territory/claims',
      headers: { authorization: `Bearer ${token}` },
      payload: { activityId: id }
    });
    expect(claim.statusCode).toBe(403);
    expect(claim.json()).toEqual({
      message: 'This run arrived more than 3 days after you finished, so it can’t claim ground.'
    });
  });

  it('dates a run from a watch or file by when it was run, not when it arrived', async () => {
    const token = await register();
    const phone = await phoneRun(token, anHourAgo());
    await processActivity(db, phone);
    // 15 October 2026, 06:00 in Mumbai.
    const old = new Date('2026-10-15T00:30:00.000Z');
    const synced = ((await syncedRun(token, old, 'hc-october')).json() as { id: string }).id;
    await processActivity(db, synced);
    const log = await app.inject({
      method: 'GET',
      url: '/v1/runs',
      headers: { authorization: `Bearer ${token}` }
    });
    const items = (log.json() as { data: { id: string; startedOn: string; startedAt: string }[] })
      .data;
    expect(items.map((item) => item.id)).toEqual([phone, synced]);
    expect(items[1]).toMatchObject({ startedOn: '2026-10-15', startedAt: old.toISOString() });

    // The app's own run list carries the same start, for its history (4c);
    // a phone run has none, since its upload already dates it.
    const list = await app.inject({
      method: 'GET',
      url: '/v1/activities',
      headers: { authorization: `Bearer ${token}` }
    });
    const runs = (list.json() as { data: { id: string; runStartedAt?: string }[] }).data;
    expect(runs.find((run) => run.id === synced)?.runStartedAt).toBe(old.toISOString());
    expect(runs.find((run) => run.id === phone)).not.toHaveProperty('runStartedAt');
  });

  it('dates a synced run by the start it sent, before it is processed', async () => {
    const token = await register();
    const old = new Date('2026-10-16T00:30:00.000Z');
    const synced = ((await syncedRun(token, old, 'hc-unprocessed')).json() as { id: string }).id;
    const detail = await app.inject({
      method: 'GET',
      url: `/v1/activities/${synced}`,
      headers: { authorization: `Bearer ${token}` }
    });
    expect(detail.json()).toMatchObject({ runStartedAt: old.toISOString() });
    expect((detail.json() as { status: string }).status).not.toBe('derived');
  });

  it('does not commit a downloaded wearable run after that grant is withdrawn', async () => {
    const token = await register();
    const accountId = accountIdOf(token);
    const connection = await db.query<{ id: string; grant_id: string }>(
      `INSERT INTO wearable_connections (account_id, provider, provider_user_id, tokens)
       VALUES ($1, 'polar', 'withdrawn-grant', $2) RETURNING id, grant_id`,
      [accountId, Buffer.from('sealed-placeholder')]
    );
    const grant = connection.rows[0]!;
    // This is the point at which a concurrent disconnect/replacement commits,
    // after the remote file download but before the source run can be inserted.
    await db.query('DELETE FROM wearable_connections WHERE id = $1', [grant.id]);

    await expect(
      storeImportedRun(db, {
        accountId,
        source: 'polar',
        sourceActivityId: `withdrawn-${randomUUID()}`,
        points: points(new Date()),
        deletedStaysDeleted: true,
        connection: { id: grant.id, grantId: grant.grant_id }
      })
    ).rejects.toBeInstanceOf(ImportConsentWithdrawn);
    const submissions = await db.query(
      "SELECT 1 FROM activity_submissions WHERE account_id = $1 AND source = 'polar' AND source_device IS NULL",
      [accountId]
    );
    expect(submissions.rows).toEqual([]);
  });

  it('waits for a concurrent grant replacement, then rejects the stale import', async () => {
    const token = await register();
    const accountId = accountIdOf(token);
    const connection = await db.query<{ id: string; grant_id: string }>(
      `INSERT INTO wearable_connections (account_id, provider, provider_user_id, tokens)
       VALUES ($1, 'polar', 'replacement-race', $2) RETURNING id, grant_id`,
      [accountId, Buffer.from('sealed-placeholder')]
    );
    const grant = connection.rows[0]!;
    const sourceActivityId = `replacement-${randomUUID()}`;
    let importing: Promise<unknown> | undefined;

    await withTransaction(db, async (client) => {
      // Hold the same row a reconnect updates. The import must wait on its
      // FOR SHARE gate; KEY SHARE would incorrectly let this update through.
      await client.query('SELECT 1 FROM wearable_connections WHERE id = $1 FOR UPDATE', [grant.id]);
      importing = storeImportedRun(db, {
        accountId,
        source: 'polar',
        sourceActivityId,
        points: points(new Date()),
        deletedStaysDeleted: true,
        connection: { id: grant.id, grantId: grant.grant_id }
      });
      await expect
        .poll(async () => {
          const waiting = await db.query<{ count: number }>(
            `SELECT count(*)::integer AS count FROM pg_stat_activity
             WHERE query LIKE '%FROM wearable_connections%' AND wait_event_type = 'Lock'`
          );
          return waiting.rows[0]!.count;
        })
        .toBeGreaterThan(0);
      await client.query(
        'UPDATE wearable_connections SET grant_id = gen_random_uuid() WHERE id = $1',
        [grant.id]
      );
    });

    await expect(importing).rejects.toBeInstanceOf(ImportConsentWithdrawn);
    expect(
      (
        await db.query(
          'SELECT 1 FROM activity_submissions WHERE account_id = $1 AND source_activity_id = $2',
          [accountId, sourceActivityId]
        )
      ).rows
    ).toEqual([]);
  });

  it('rejects a wearable import while account erasure is pending', async () => {
    const token = await register();
    const accountId = accountIdOf(token);
    const connection = await db.query<{ id: string; grant_id: string }>(
      `INSERT INTO wearable_connections (account_id, provider, provider_user_id, tokens)
       VALUES ($1, 'polar', 'erasure-pending', $2) RETURNING id, grant_id`,
      [accountId, Buffer.from('sealed-placeholder')]
    );
    await db.query('UPDATE accounts SET deletion_requested_at = now() WHERE id = $1', [accountId]);

    await expect(
      storeImportedRun(db, {
        accountId,
        source: 'polar',
        sourceActivityId: `erasure-${randomUUID()}`,
        points: points(new Date()),
        deletedStaysDeleted: true,
        connection: { id: connection.rows[0]!.id, grantId: connection.rows[0]!.grant_id }
      })
    ).rejects.toBeInstanceOf(ImportConsentWithdrawn);
  });
});
