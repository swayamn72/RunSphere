import { randomUUID } from 'node:crypto';
import {
  createDatabase,
  defaultDatabaseUrl,
  migrate,
  postgisIntegrationEnabled
} from '@runsphere/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from './app.js';
import { createAccessToken } from './auth.js';

/**
 * ADR-0020 decision 7 against real PostgreSQL: disconnecting a source can
 * delete every run it added, the same way deleting one run does (ground
 * released, ghost gone), and nothing else: not the runner's phone or file
 * runs, and not another runner's. Synthetic coordinates only.
 */
const enabled = postgisIntegrationEnabled();
const describePostgis = enabled ? describe : describe.skip;
const db = createDatabase(defaultDatabaseUrl(process.env));
const SECRET = 'source-runs-delete-integration-secret';
const app = buildApp({ db, authSecret: SECRET, runImports: true });
const appWithoutWearables = buildApp({ db, authSecret: SECRET, runImports: false });
const accounts: string[] = [];

const createAccount = async () => {
  const created = await db.query<{ id: string }>(
    `INSERT INTO accounts (email, password_hash, age_asserted_at, age_policy_version)
     VALUES ($1, 'x', now(), '2026-01') RETURNING id`,
    [`source-runs-delete-${randomUUID()}@example.test`]
  );
  accounts.push(created.rows[0]!.id);
  return created.rows[0]!.id;
};

beforeAll(async () => {
  if (!enabled) return;
  await migrate(db);
}, 120_000);

afterAll(async () => {
  if (enabled && accounts.length)
    await db.query('DELETE FROM accounts WHERE id = ANY($1::uuid[])', [accounts]);
  await app.close();
  await appWithoutWearables.close();
  await db.end();
});

const run = async (account: string, source: string, status = 'derived') => {
  const created = await db.query<{ id: string }>(
    `INSERT INTO activity_submissions (account_id, idempotency_key, movement_type, request_fingerprint,
       status, processed_at, finalized_at, source, source_activity_id)
     VALUES ($1, $2, 'run', 'fixture', $3, now(), now(), $4, $5) RETURNING id`,
    [account, randomUUID(), status, source, source === 'phone' ? null : randomUUID()]
  );
  return created.rows[0]!.id;
};

/** A claim on a small square, with a ghost trace along its edge. */
const claim = async (account: string, activityId: string, lng: number) => {
  const d = 0.001;
  const ring = [
    [lng, 1],
    [lng + d, 1],
    [lng + d, 1 + d],
    [lng, 1 + d],
    [lng, 1]
  ];
  const polygon = JSON.stringify({ type: 'Polygon', coordinates: [ring] });
  const created = await db.query<{ id: string }>(
    `INSERT INTO territory_claims (account_id, activity_id, boundary, centroid, area_sqm,
       distance_metres, duration_seconds, capture_count, lineage_id, season_month)
     VALUES ($1, $2, ST_SetSRID(ST_GeomFromGeoJSON($3), 4326),
       ST_Centroid(ST_SetSRID(ST_GeomFromGeoJSON($3), 4326)),
       ST_Area(ST_SetSRID(ST_GeomFromGeoJSON($3), 4326)::geography), 440, 300, 1,
       gen_random_uuid(), to_char(now() AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM'))
     RETURNING id`,
    [account, activityId, polygon]
  );
  const claimId = created.rows[0]!.id;
  await db.query(
    `INSERT INTO territory_claim_ghost_traces (claim_id, path, elapsed_seconds, distance_metres,
       duration_seconds, trim_metres)
     VALUES ($1, ST_SetSRID(ST_GeomFromGeoJSON($2), 4326), ARRAY[0, 60, 120, 180], 330, 180, 200)`,
    [claimId, JSON.stringify({ type: 'LineString', coordinates: ring.slice(0, 4) })]
  );
  return claimId;
};

const statusOf = async (id: string) =>
  (
    await db.query<{ status: string; deleted: boolean }>(
      'SELECT status, deleted_at IS NOT NULL AS deleted FROM activity_submissions WHERE id = $1',
      [id]
    )
  ).rows[0]!;

const claimState = async (claimId: string) =>
  (
    await db.query<{ released: boolean; runDeleted: boolean; ghost: boolean }>(
      `SELECT released_at IS NOT NULL AS released, run_deleted_at IS NOT NULL AS "runDeleted",
         EXISTS (SELECT 1 FROM territory_claim_ghost_traces WHERE claim_id = $1) AS ghost
       FROM territory_claims WHERE id = $1`,
      [claimId]
    )
  ).rows[0]!;

describePostgis('deleting the runs a disconnected source added (ADR-0020 decision 7)', () => {
  it('deletes that source’s runs, uploading or not, and nothing else', async () => {
    const account = await createAccount();
    const other = await createAccount();
    const watchRun = await run(account, 'health_connect');
    const watchClaim = await claim(account, watchRun, 20);
    const stillUploading = await run(account, 'health_connect', 'received');
    const phoneRun = await run(account, 'phone');
    const phoneClaim = await claim(account, phoneRun, 20.01);
    const fileRun = await run(account, 'file');
    const otherWatchRun = await run(other, 'health_connect');

    const response = await app.inject({
      method: 'DELETE',
      url: '/v1/activity-sources/health_connect/runs',
      headers: { authorization: `Bearer ${createAccessToken(account, SECRET)}` }
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ source: 'health_connect', deleted: 2 });

    expect(await statusOf(watchRun)).toEqual({ status: 'deleted', deleted: true });
    expect(await statusOf(stillUploading)).toEqual({ status: 'deleted', deleted: true });
    expect(await claimState(watchClaim)).toEqual({
      released: true,
      runDeleted: true,
      ghost: false
    });

    expect(await statusOf(phoneRun)).toEqual({ status: 'derived', deleted: false });
    expect(await claimState(phoneClaim)).toEqual({
      released: false,
      runDeleted: false,
      ghost: true
    });
    expect(await statusOf(fileRun)).toEqual({ status: 'derived', deleted: false });
    expect(await statusOf(otherWatchRun)).toEqual({ status: 'derived', deleted: false });

    // Asking again finds nothing left to delete.
    const again = await app.inject({
      method: 'DELETE',
      url: '/v1/activity-sources/health_connect/runs',
      headers: { authorization: `Bearer ${createAccessToken(account, SECRET)}` }
    });
    expect(again.json()).toEqual({ source: 'health_connect', deleted: 0 });
  });

  it('deletes a run’s metrics, heart rate included, with the run', async () => {
    // Deleting is soft, so the metrics row never cascaded and kept the
    // average and maximum heart rate of a run the runner deleted.
    const account = await createAccount();
    const watchRun = await run(account, 'health_connect');
    const phoneRun = await run(account, 'phone');
    for (const id of [watchRun, phoneRun])
      await db.query(
        `INSERT INTO activity_metrics (activity_id, metrics_version, metrics, moving_seconds)
         VALUES ($1, 3, '{"heartRate": {"averageBpm": 150, "maxBpm": 171}}'::jsonb, 600)`,
        [id]
      );

    await app.inject({
      method: 'DELETE',
      url: '/v1/activity-sources/health_connect/runs',
      headers: { authorization: `Bearer ${createAccessToken(account, SECRET)}` }
    });

    const left = await db.query<{ activity_id: string }>(
      'SELECT activity_id FROM activity_metrics WHERE activity_id = ANY($1::uuid[])',
      [[watchRun, phoneRun]]
    );
    expect(left.rows.map((row) => row.activity_id)).toEqual([phoneRun]);
  });

  it('never deletes phone or file runs this way', async () => {
    const account = await createAccount();
    const phoneRun = await run(account, 'phone');
    const fileRun = await run(account, 'file');
    for (const source of ['phone', 'file']) {
      const response = await app.inject({
        method: 'DELETE',
        url: `/v1/activity-sources/${source}/runs`,
        headers: { authorization: `Bearer ${createAccessToken(account, SECRET)}` }
      });
      expect(response.statusCode).toBe(400);
    }
    expect(await statusOf(phoneRun)).toEqual({ status: 'derived', deleted: false });
    expect(await statusOf(fileRun)).toEqual({ status: 'derived', deleted: false });
  });

  it('needs a signed-in runner', async () => {
    const response = await app.inject({
      method: 'DELETE',
      url: '/v1/activity-sources/health_connect/runs',
      headers: { authorization: 'Bearer not-a-real-token' }
    });
    expect(response.statusCode).toBe(401);
  });

  it('doesn’t exist while wearables are off', async () => {
    const account = await createAccount();
    const watchRun = await run(account, 'health_connect');
    const response = await appWithoutWearables.inject({
      method: 'DELETE',
      url: '/v1/activity-sources/health_connect/runs',
      headers: { authorization: `Bearer ${createAccessToken(account, SECRET)}` }
    });
    expect(response.statusCode).toBe(404);
    expect(await statusOf(watchRun)).toEqual({ status: 'derived', deleted: false });
  });
});
