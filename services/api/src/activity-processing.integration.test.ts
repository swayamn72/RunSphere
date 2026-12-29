import { createHash, randomUUID } from 'node:crypto';
import { activityFinalizeChecksumInput } from '@runsphere/contracts';
import {
  createDatabase,
  defaultDatabaseUrl,
  migrate,
  postgisIntegrationEnabled,
  requirePostgisInCi,
  withTransaction,
  type Database
} from '@runsphere/db';
import type { RunMetrics } from '@runsphere/domain';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { buildApp } from './app.js';
import { chunkHash, MAX_RUN_POINTS, MAX_RUN_UPLOAD_BYTES, processActivity } from './activity.js';
import { weeklyGoalResponse } from './quest-routes.js';

/**
 * B8 and B9 against real PostgreSQL: activity processing is one transaction,
 * so a failure halfway leaves nothing behind and a retry succeeds, and a run
 * with no points ends `rejected` instead of stuck in `validating`. Also M9 9.9:
 * a derived run has its metrics.
 *
 * Every account this suite registers is erased afterwards, so suites that run
 * later against the same database don't see its runs (B19).
 */

const enabled = postgisIntegrationEnabled();
const describePostgis = enabled ? describe : describe.skip;
const db = createDatabase(defaultDatabaseUrl(process.env));
const app = buildApp({ db, authSecret: 'activity-processing-integration-secret' });

const createdAccounts: string[] = [];
const accountIdOf = (token: string) =>
  JSON.parse(Buffer.from(token.split('.')[0]!, 'base64url').toString()).sub as string;

beforeAll(async () => {
  if (enabled) await migrate(db);
});
afterAll(async () => {
  if (enabled) {
    // Registration writes consent history, which only an erasure may delete.
    await withTransaction(db, async (client) => {
      await client.query("SELECT set_config('runsphere.account_erasure', 'on', true)");
      await client.query('DELETE FROM accounts WHERE id = ANY($1::uuid[])', [createdAccounts]);
    });
  }
  await app.close();
  await db.end();
});

let nextClient = 0;
const register = async () => {
  const response = await app.inject({
    method: 'POST',
    url: '/v1/auth/register',
    remoteAddress: `203.0.113.${(nextClient += 1)}`,
    payload: {
      email: `processing-${randomUUID()}@example.test`,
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

/** A finalized activity in `validating`, with a short synthetic trace. */
const finalizedActivity = async (
  token: string,
  withAltitude = false,
  /** Index of the first point saved after a pause. */
  resumedAt?: number,
  /** In place of the default six points. */
  trace?: {
    latitude: number;
    longitude: number;
    recordedAt: string;
    accuracyMeters: number;
    mocked?: boolean;
  }[],
  runMode?: 'turf' | 'free'
) => {
  const headers = { authorization: `Bearer ${token}` };
  const created = await app.inject({
    method: 'POST',
    url: '/v1/activities',
    headers: { ...headers, 'idempotency-key': randomUUID() },
    payload: { movementType: 'run', ...(runMode ? { runMode } : {}) }
  });
  expect(created.statusCode).toBe(201);
  const id = (created.json() as { id: string }).id;
  const chunk = {
    sequence: 0,
    points:
      trace ??
      Array.from({ length: 6 }, (_, index) => ({
        latitude: 1.0 + index * 0.0001,
        longitude: 1.0,
        recordedAt: new Date(Date.UTC(2026, 10, 1, 6, 0, index * 5)).toISOString(),
        accuracyMeters: 5,
        ...(withAltitude ? { altitudeMeters: 10 + index * 4 } : {}),
        ...(index === resumedAt ? { afterPause: true } : {})
      }))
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

const statusOf = async (id: string) =>
  (
    await db.query<{ status: string; rejection_reason: string | null }>(
      'SELECT status, rejection_reason FROM activity_submissions WHERE id = $1',
      [id]
    )
  ).rows[0];

const countRows = async (table: string, id: string) =>
  Number(
    (
      await db.query<{ count: string }>(
        `SELECT count(*)::text AS count FROM ${table} WHERE activity_id = $1`,
        [id]
      )
    ).rows[0]!.count
  );

/**
 * The real database, except that one statement fails inside the transaction,
 * standing in for a crash halfway through processing.
 */
const failingOn = (fragment: string): Database => ({
  query: (text, values) => db.query(text, values),
  end: () => Promise.resolve(),
  connect: async () => {
    const client = await db.connect();
    const query = client.query.bind(client) as (text: string, values?: unknown[]) => unknown;
    return new Proxy(client, {
      get(target, property, receiver) {
        if (property !== 'query') return Reflect.get(target, property, receiver);
        return (text: string, values?: unknown[]) =>
          typeof text === 'string' && text.includes(fragment)
            ? Promise.reject(new Error('simulated crash'))
            : query(text, values);
      }
    });
  }
});

describePostgis('activity processing (B8, B9)', () => {
  it('accepts a full 500-point chunk and signals the committed outbox without a payload', async () => {
    const token = await register();
    const listener = await db.connect();
    try {
      const notifications: string[] = [];
      listener.on('notification', ({ channel, payload }) => {
        if (channel === 'runsphere_activity_finalized') notifications.push(payload ?? '');
      });
      await listener.query('LISTEN runsphere_activity_finalized');
      const trace = Array.from({ length: 500 }, (_, index) => ({
        latitude: 1 + index * 0.0001,
        longitude: 1,
        recordedAt: new Date(Date.UTC(2026, 10, 1, 6, 0, index * 5)).toISOString(),
        accuracyMeters: 5
      }));
      const id = await finalizedActivity(token, false, undefined, trace);
      await vi.waitFor(() => expect(notifications).toContain(''));
      const queued = await listener.query(
        "SELECT aggregate_id FROM outbox_events WHERE topic = 'activity.finalized' AND aggregate_id = $1",
        [id]
      );
      expect(queued.rows).toEqual([{ aggregate_id: id }]);
    } finally {
      listener.release(true);
    }
  });

  it('offers only a qualifying loop, even when the run continues past the start', async () => {
    const token = await register();
    const headers = { authorization: `Bearer ${token}` };
    // A synthetic 110 m square, then a long straight tail.
    const start = Date.now() - 600_000;
    const trace = Array.from({ length: 61 }, (_, i) => ({
      latitude: (i < 10 ? i : i < 20 ? 10 : i < 30 ? 30 - i : 0) * 0.0001,
      longitude: (i < 10 ? 0 : i < 20 ? i - 10 : i < 30 ? 10 : 40 - i) * 0.0001,
      recordedAt: new Date(start + i * 5000).toISOString(),
      accuracyMeters: 5
    }));
    for (const [mode, points, detected] of [
      ['turf', trace, true],
      ['turf', trace.slice(40), false],
      ['free', trace, undefined]
    ] as const) {
      const id = await finalizedActivity(token, false, undefined, points, mode);
      await processActivity(db, id);
      const detail = await app.inject({ method: 'GET', url: `/v1/activities/${id}`, headers });
      expect(detail.statusCode).toBe(200);
      expect(detail.json().summary.loopDetected).toBe(detected);
      expect(detail.json().territoryClaimed).toBe(false);
      const list = await app.inject({ method: 'GET', url: '/v1/activities', headers });
      expect(
        list.json().data.find((row: { id: string }) => row.id === id).summary.loopDetected
      ).toBe(detected);
      expect(await countRows('territory_claims', id)).toBe(0);
    }
  });
  it('flags mock GPS at upload without a claim and gives staff only the reasons', async () => {
    const token = await register();
    const id = await finalizedActivity(
      token,
      false,
      undefined,
      Array.from({ length: 6 }, (_, i) => ({
        latitude: 1 + i * 0.0001,
        longitude: 1,
        accuracyMeters: 5,
        mocked: i === 3,
        recordedAt: new Date(Date.UTC(2026, 10, 1, 6, 0, i * 5)).toISOString()
      }))
    );
    await processActivity(db, id);
    expect((await statusOf(id))?.status).toBe('derived');
    expect(await countRows('run_integrity_flags', id)).toBe(1);
    const request = {
      method: 'GET' as const,
      url: '/v1/staff/activity-review-queue',
      headers: { authorization: `Bearer ${token}` }
    };
    expect((await app.inject(request)).statusCode).toBe(403);
    const staff = buildApp({
      db,
      authSecret: 'activity-processing-integration-secret',
      config: { staffReviewAccountIds: [accountIdOf(token)] }
    });
    try {
      const result = await staff.inject(request);
      expect(result.statusCode).toBe(200);
      expect(result.json().data.find((item: { id: string }) => item.id === id)).toEqual({
        id,
        submittedAt: expect.any(String),
        status: 'flagged',
        validationErrors: ['mock_location']
      });
    } finally {
      await staff.close();
    }
  });

  it('rolls back every write when processing fails halfway, then succeeds on retry', async () => {
    const id = await finalizedActivity(await register());

    await expect(
      processActivity(failingOn('INSERT INTO activity_validation_runs'), id)
    ).rejects.toThrow('simulated crash');

    // Nothing from the failed attempt survived, and the run is still waiting.
    expect((await statusOf(id))?.status).toBe('validating');
    expect(await countRows('activity_derivations', id)).toBe(0);
    expect(await countRows('activity_validation_outputs', id)).toBe(0);
    expect(await countRows('activity_validation_runs', id)).toBe(0);

    await processActivity(db, id);
    await processActivity(db, id); // a replay after success is a no-op

    expect((await statusOf(id))?.status).toBe('derived');
    expect(await countRows('activity_derivations', id)).toBe(1);
    expect(await countRows('activity_validation_runs', id)).toBe(1);
  });

  it('rejects a run whose points are gone instead of leaving it validating', async () => {
    const id = await finalizedActivity(await register());
    await db.query('DELETE FROM activity_chunks WHERE activity_id = $1', [id]);

    await processActivity(db, id);

    expect(await statusOf(id)).toEqual({ status: 'rejected', rejection_reason: 'no_points' });
    expect(await countRows('activity_metrics', id)).toBe(0);
  });

  it('rejects a run with more points than one run can carry, without loading them', async () => {
    const id = await finalizedActivity(await register());
    // Uploads allow 10,000 chunks of 500 points; inflate this one past the cap.
    await db.query(
      `UPDATE activity_chunks SET payload = jsonb_set(payload, '{points}',
         (SELECT jsonb_agg('{}'::jsonb) FROM generate_series(1, $2::int)))
       WHERE activity_id = $1`,
      [id, MAX_RUN_POINTS + 1]
    );

    await processActivity(db, id);

    expect(await statusOf(id)).toEqual({ status: 'rejected', rejection_reason: 'too_long' });
    expect(await countRows('activity_derivations', id)).toBe(0);
  });

  it('settles an upload past the size limit as a rejected run and drops its points', async () => {
    const token = await register();
    const headers = { authorization: `Bearer ${token}` };
    const created = await app.inject({
      method: 'POST',
      url: '/v1/activities',
      headers: { ...headers, 'idempotency-key': randomUUID() },
      payload: { movementType: 'run' }
    });
    const id = (created.json() as { id: string }).id;
    const chunk = (sequence: number) => ({
      sequence,
      points: [
        {
          latitude: 1,
          longitude: 1,
          recordedAt: new Date(Date.UTC(2026, 10, 1, 6, 0, sequence)).toISOString(),
          accuracyMeters: 5
        }
      ]
    });
    const put = (body: ReturnType<typeof chunk>) =>
      app.inject({
        method: 'PUT',
        url: `/v1/activities/${id}/chunks`,
        headers: { ...headers, 'x-chunk-checksum': chunkHash(body) },
        payload: body
      });
    expect((await put(chunk(0))).statusCode).toBe(204);
    // Stand in for a run that has already stored the limit: each chunk row may
    // record at most 1 MiB, so fill it with that many full-size rows.
    await db.query(
      `INSERT INTO activity_chunks (activity_id, sequence, payload, payload_hash, encoding,
         compressed_bytes, uncompressed_bytes)
       SELECT $1, sequence, '{"points":[]}'::jsonb, repeat('0', 64), 'identity', 1048576, 1048576
       FROM generate_series(2, 1 + $2::int) AS sequence`,
      [id, MAX_RUN_UPLOAD_BYTES / 1_048_576]
    );

    expect((await put(chunk(1))).statusCode).toBe(409);
    expect(await statusOf(id)).toEqual({ status: 'rejected', rejection_reason: 'too_long' });
    const left = await db.query('SELECT 1 FROM activity_chunks WHERE activity_id = $1', [id]);
    expect(left.rows).toHaveLength(0);
    // The app's next sync reads the run as settled and stops retrying.
    const sync = await app.inject({
      method: 'GET',
      url: `/v1/activities/${id}/sync?expectedChunkCount=2`,
      headers
    });
    expect(sync.json()).toMatchObject({ status: 'rejected', rejectionReason: 'too_long' });
  });

  it('stores the metrics of a derived run once, with elevation when points carry altitude (9.9)', async () => {
    const id = await finalizedActivity(await register(), true);

    await processActivity(db, id);
    await processActivity(db, id);

    const rows = await db.query<{
      metrics_version: number;
      metrics: RunMetrics;
      moving_seconds: number;
      elevation_gain_meters: number | null;
    }>(
      'SELECT metrics_version, metrics, moving_seconds, elevation_gain_meters FROM activity_metrics WHERE activity_id = $1',
      [id]
    );
    expect(rows.rows).toHaveLength(1);
    const row = rows.rows[0]!;
    const output = await db.query<{ distance_meters: number }>(
      'SELECT distance_meters FROM activity_validation_outputs WHERE activity_id = $1',
      [id]
    );
    // Same segments as validation, so the same distance.
    expect(row.metrics.distanceMeters).toBeCloseTo(output.rows[0]!.distance_meters, 0);
    expect(row.metrics_version).toBe(row.metrics.metricsVersion);
    expect(row.moving_seconds).toBe(25);
    expect(row.elevation_gain_meters).toBeGreaterThan(5);
    expect(JSON.stringify(row.metrics)).not.toMatch(/latitude|longitude/);
  });

  it('returns the metrics with the run detail, and none for a run without them (9.11)', async () => {
    const token = await register();
    const id = await finalizedActivity(token, true);
    await processActivity(db, id);
    const detail = async () =>
      (
        await app.inject({
          method: 'GET',
          url: `/v1/activities/${id}`,
          headers: { authorization: `Bearer ${token}` }
        })
      ).json() as { status: string; metrics?: RunMetrics };

    const { status, metrics } = await detail();
    expect(status).toBe('derived');
    const stored = await db.query<{ metrics: RunMetrics }>(
      'SELECT metrics FROM activity_metrics WHERE activity_id = $1',
      [id]
    );
    // Everything stored survives the response schema, series tuples included.
    expect(metrics).toEqual(stored.rows[0]!.metrics);
    expect(metrics!.paceSeries.length).toBeGreaterThan(0);
    expect(metrics!.paceSeries[0]).toHaveLength(2);
    expect(metrics!.elevation).not.toBeNull();

    // A run derived before metrics, its points since purged.
    await db.query('DELETE FROM activity_metrics WHERE activity_id = $1', [id]);
    expect(await detail()).not.toHaveProperty('metrics');
  });

  it("never returns another runner's metrics", async () => {
    const id = await finalizedActivity(await register());
    await processActivity(db, id);
    const response = await app.inject({
      method: 'GET',
      url: `/v1/activities/${id}`,
      headers: { authorization: `Bearer ${await register()}` }
    });
    expect(response.statusCode).toBe(404);
  });
});

describePostgis('a pause shorter than the gap limit (B38)', () => {
  it('survives upload and adds no distance or time to the derived run', async () => {
    // The helper's finalize checks the checksum over the stored chunk, so this
    // also proves the API kept the field rather than stripping it.
    const id = await finalizedActivity(await register(), false, 3);
    await processActivity(db, id);

    const output = await db.query<{ active_duration_seconds: number; distance_meters: number }>(
      `SELECT active_duration_seconds, distance_meters FROM activity_validation_outputs
       WHERE activity_id = $1`,
      [id]
    );
    // Six points 5 s and about 11 m apart: five steps, one of them paused.
    expect(Number(output.rows[0]!.active_duration_seconds)).toBe(20);
    expect(Number(output.rows[0]!.distance_meters)).toBeCloseTo(4 * 11.12, 0);
  });
});

describePostgis('privacy zones cut the route line, not only its points', () => {
  it('never draws a line across a zone between two points outside it', async () => {
    const token = await register();
    const accountId = accountIdOf(token);
    // A zone at 2°, 2° (synthetic). Points 2 km south and 2 km north of it,
    // with a 5-minute GPS gap in between: no point falls inside it.
    const zone = await app.inject({
      method: 'POST',
      url: '/v1/privacy-zones',
      headers: { authorization: `Bearer ${token}` },
      payload: { name: 'Home', center: { latitude: 2, longitude: 2 } }
    });
    expect(zone.statusCode).toBe(201);
    const leg = (fromLatitude: number, startSeconds: number) =>
      Array.from({ length: 4 }, (_, index) => ({
        latitude: fromLatitude + index * 0.0001,
        longitude: 2,
        recordedAt: new Date(Date.UTC(2026, 10, 1, 6, 0, startSeconds + index * 5)).toISOString(),
        accuracyMeters: 5
      }));
    const trace = [...leg(1.982, 0), ...leg(2.018, 300)];
    const id = await finalizedActivity(token, false, undefined, trace);
    await processActivity(db, id);

    const stored = await db.query<{ crosses: boolean; lines: number; outcome: string }>(
      `SELECT ST_DWithin(derivation.shareable_route::geography, zone.center::geography,
           zone.radius_meters + 5)
           AS crosses,
         ST_NumGeometries(derivation.shareable_route) AS lines, derivation.outcome
       FROM activity_derivations derivation, privacy_zones zone
       WHERE derivation.activity_id = $1 AND zone.account_id = $2`,
      [id, accountId]
    );
    expect(stored.rows[0]).toEqual({ crosses: false, lines: 2, outcome: 'trimmed' });
  });

  it('cuts a counted step whose line passes near a zone though both ends are clear', async () => {
    const token = await register();
    const accountId = accountIdOf(token);
    await app.inject({
      method: 'POST',
      url: '/v1/privacy-zones',
      headers: { authorization: `Bearer ${token}` },
      payload: { name: 'Home', center: { latitude: 3, longitude: 3 } }
    });
    // The step crosses the centre, while both endpoints are just outside the
    // 200 m zone plus its explicit 5 m geometry margin. At roughly 414 m in
    // 60 s it remains a counted running step.
    const point = (latitude: number, seconds: number) => ({
      latitude,
      longitude: 3,
      recordedAt: new Date(Date.UTC(2026, 10, 1, 6, 0, seconds)).toISOString(),
      accuracyMeters: 5
    });
    const trace = [point(2.998, 0), point(2.99814, 5), point(3.00186, 65), point(3.002, 70)];
    const id = await finalizedActivity(token, false, undefined, trace);
    await processActivity(db, id);

    const stored = await db.query<{ crosses: boolean; lines: number; zones: number }>(
      `SELECT ST_DWithin(derivation.shareable_route::geography, zone.center::geography,
           zone.radius_meters + 5)
           AS crosses,
         ST_NumGeometries(derivation.shareable_route) AS lines,
         cardinality(derivation.applied_zone_ids) AS zones
       FROM activity_derivations derivation, privacy_zones zone
       WHERE derivation.activity_id = $1 AND zone.account_id = $2`,
      [id, accountId]
    );
    expect(stored.rows[0]).toEqual({ crosses: false, lines: 2, zones: 1 });
  });

  it('keeps a route clear of the promised 200 m zone instead of clipping it at 405 m', async () => {
    const token = await register();
    const accountId = accountIdOf(token);
    await app.inject({
      method: 'POST',
      url: '/v1/privacy-zones',
      headers: { authorization: `Bearer ${token}` },
      payload: { name: 'Home', center: { latitude: 4, longitude: 4 } }
    });
    // This counted 200 m segment stays about 300 m east of the centre: well
    // outside the 200 m circle and 5 m numerical clipping margin, but inside
    // the accidental ~405 m double-buffered reach.
    const point = (latitude: number, seconds: number) => ({
      latitude,
      longitude: 4.0027,
      recordedAt: new Date(Date.UTC(2026, 10, 1, 6, 0, seconds)).toISOString(),
      accuracyMeters: 5
    });
    const id = await finalizedActivity(token, false, undefined, [
      point(3.9991, 0),
      point(4.0009, 30)
    ]);
    await processActivity(db, id);

    const stored = await db.query<{ retained: boolean; distance: number }>(
      `SELECT derivation.shareable_route IS NOT NULL AS retained,
         ST_Distance(derivation.shareable_route::geography, zone.center::geography) AS distance
       FROM activity_derivations derivation, privacy_zones zone
       WHERE derivation.activity_id = $1 AND zone.account_id = $2`,
      [id, accountId]
    );
    expect(stored.rows[0]!.retained).toBe(true);
    expect(Number(stored.rows[0]!.distance)).toBeGreaterThan(250);
  });

  it('hides the part of an older route that a zone added later covers', async () => {
    const token = await register();
    const headers = { authorization: `Bearer ${token}` };
    const id = await finalizedActivity(token);
    await processActivity(db, id);
    const before = await app.inject({ method: 'GET', url: `/v1/activities/${id}`, headers });
    expect(before.json().geometry).not.toBeNull();

    // A zone on the run's start, added after the run was derived.
    await app.inject({
      method: 'POST',
      url: '/v1/privacy-zones',
      headers,
      payload: { name: 'Home', center: { latitude: 1.0, longitude: 1.0 } }
    });
    const after = await app.inject({ method: 'GET', url: `/v1/activities/${id}`, headers });
    // The whole short run lies within the zone's reach, so nothing is left.
    expect(after.json().geometry).toBeNull();
  });
});

describe('activity processing integration gate', () => {
  it('is open in CI', () => {
    expect(() => requirePostgisInCi()).not.toThrow();
  });
});

describePostgis('weekly goal week boundary (B10)', () => {
  it('counts a run at 00:30 Monday in India toward the new Kolkata week', async () => {
    const accountId = accountIdOf(await register());
    // 2026-11-15 is a Sunday. 19:00 UTC is 00:30 IST on Monday 16 November.
    const processedAt = new Date('2026-11-15T19:00:00.000Z');
    const run = await db.query<{ id: string }>(
      `INSERT INTO activity_submissions (account_id, idempotency_key, movement_type, request_fingerprint,
         status, processed_at, finalized_at)
       VALUES ($1, $2, 'run', 'fixture', 'derived', $3, $3) RETURNING id`,
      [accountId, randomUUID(), processedAt]
    );
    await db.query(
      `INSERT INTO activity_validation_outputs (activity_id, active_duration_seconds, distance_meters,
         accepted_point_count, rejected_point_count, rejected_gap_count, validation_algorithm_version)
       VALUES ($1, 1200, 3000, 100, 0, 0, 'fixture')`,
      [run.rows[0]!.id]
    );

    // An hour later, still Monday in India: the run is this week's.
    const monday = await weeklyGoalResponse(db, accountId, new Date('2026-11-15T20:00:00.000Z'));
    expect(monday.weekStartsOn).toBe('2026-11-16');
    expect(monday.activeMinutes.actual).toBe(20);
    expect(monday.distanceMeters.actual).toBe(3000);

    // Earlier that Sunday evening in India, the run has not happened yet in
    // that week's window, and the week is the previous one.
    const sunday = await weeklyGoalResponse(db, accountId, new Date('2026-11-15T17:00:00.000Z'));
    expect(sunday.weekStartsOn).toBe('2026-11-09');
    expect(sunday.activeMinutes.actual).toBe(0);
  });
});
