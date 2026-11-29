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
 * B26 against real PostgreSQL: deleting a run releases the ground it claimed
 * (with `run_deleted_at`, ADR-0011 amendment) and deletes its ghost, while a
 * claim from the runner's other run stays held. Synthetic coordinates only.
 */
const enabled = postgisIntegrationEnabled();
const describePostgis = enabled ? describe : describe.skip;
const db = createDatabase(defaultDatabaseUrl(process.env));
const SECRET = 'run-delete-claims-integration-secret';
const app = buildApp({ db, authSecret: SECRET });
let account = '';

beforeAll(async () => {
  if (!enabled) return;
  await migrate(db);
  const created = await db.query<{ id: string }>(
    `INSERT INTO accounts (email, password_hash, age_asserted_at, age_policy_version)
     VALUES ($1, 'x', now(), '2026-01') RETURNING id`,
    [`run-delete-${randomUUID()}@example.test`]
  );
  account = created.rows[0]!.id;
}, 120_000);

afterAll(async () => {
  if (enabled && account) await db.query('DELETE FROM accounts WHERE id = $1', [account]);
  await app.close();
  await db.end();
});

/** A derived run that claimed a small square, with a ghost trace along its edge. */
const claimedRun = async (lng: number) => {
  const run = await db.query<{ id: string }>(
    `INSERT INTO activity_submissions (account_id, idempotency_key, movement_type, request_fingerprint,
       status, processed_at, finalized_at)
     VALUES ($1, $2, 'run', 'fixture', 'derived', now(), now()) RETURNING id`,
    [account, randomUUID()]
  );
  const activityId = run.rows[0]!.id;
  const d = 0.001;
  const ring = [
    [lng, 1],
    [lng + d, 1],
    [lng + d, 1 + d],
    [lng, 1 + d],
    [lng, 1]
  ];
  const polygon = JSON.stringify({ type: 'Polygon', coordinates: [ring] });
  const claim = await db.query<{ id: string }>(
    `INSERT INTO territory_claims (account_id, activity_id, boundary, centroid, area_sqm,
       distance_metres, duration_seconds, capture_count, lineage_id, season_month)
     VALUES ($1, $2, ST_SetSRID(ST_GeomFromGeoJSON($3), 4326),
       ST_Centroid(ST_SetSRID(ST_GeomFromGeoJSON($3), 4326)),
       ST_Area(ST_SetSRID(ST_GeomFromGeoJSON($3), 4326)::geography), 440, 300, 1,
       gen_random_uuid(), to_char(now() AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM'))
     RETURNING id`,
    [account, activityId, polygon]
  );
  const claimId = claim.rows[0]!.id;
  await db.query(
    `INSERT INTO territory_claim_ghost_traces (claim_id, path, elapsed_seconds, distance_metres,
       duration_seconds, trim_metres)
     VALUES ($1, ST_SetSRID(ST_GeomFromGeoJSON($2), 4326), ARRAY[0, 60, 120, 180], 330, 180, 200)`,
    [claimId, JSON.stringify({ type: 'LineString', coordinates: ring.slice(0, 4) })]
  );
  return { activityId, claimId };
};

const claimState = async (claimId: string) =>
  (
    await db.query<{
      released_at: Date | null;
      run_deleted_at: Date | null;
      ghost: boolean;
    }>(
      `SELECT released_at, run_deleted_at,
         EXISTS (SELECT 1 FROM territory_claim_ghost_traces WHERE claim_id = $1) AS ghost
       FROM territory_claims WHERE id = $1`,
      [claimId]
    )
  ).rows[0]!;

describePostgis('deleting a run that claimed ground (B26)', () => {
  it('releases its claim and removes its ghost, and leaves other runs’ ground alone', async () => {
    const deleted = await claimedRun(10);
    const kept = await claimedRun(10.01);
    const authorization = `Bearer ${createAccessToken(account, SECRET)}`;

    const response = await app.inject({
      method: 'DELETE',
      url: `/v1/activities/${deleted.activityId}`,
      headers: { authorization }
    });
    expect(response.statusCode).toBe(204);

    // Released, not deleted: the history row stays, with its own reason.
    expect(await claimState(deleted.claimId)).toEqual({
      released_at: expect.any(Date),
      run_deleted_at: expect.any(Date),
      ghost: false
    });
    expect(await claimState(kept.claimId)).toEqual({
      released_at: null,
      run_deleted_at: null,
      ghost: true
    });

    // A rival can no longer race it: the ground isn't held.
    const rival = await db.query<{ id: string }>(
      `INSERT INTO accounts (email, password_hash, age_asserted_at, age_policy_version)
       VALUES ($1, 'x', now(), '2026-01') RETURNING id`,
      [`run-delete-rival-${randomUUID()}@example.test`]
    );
    try {
      const ghost = await app.inject({
        method: 'GET',
        url: `/v1/territory/claims/${deleted.claimId}/ghost-trace`,
        headers: { authorization: `Bearer ${createAccessToken(rival.rows[0]!.id, SECRET)}` }
      });
      expect(ghost.statusCode).toBe(404);
    } finally {
      await db.query('DELETE FROM accounts WHERE id = $1', [rival.rows[0]!.id]);
    }

    // Deleting your own run isn't ground you lost.
    const summary = await app.inject({
      method: 'GET',
      url: '/v1/territory/claims/summary',
      headers: { authorization }
    });
    expect(summary.json()).toMatchObject({ claimCount: 1, lostCount: 0 });
  });
});
