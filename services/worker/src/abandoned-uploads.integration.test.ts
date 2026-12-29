import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import {
  createDatabase,
  defaultDatabaseUrl,
  migrate,
  postgisIntegrationEnabled,
  withTransaction
} from '@runsphere/db';
import { buildApp } from '@runsphere/api';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { expireAbandonedUploads } from './worker.js';

/**
 * B25 against real PostgreSQL: an upload still unfinished 30 days after it
 * began loses its points and is rejected with a reason; a recent unfinished
 * upload and a finished run are left alone. Accounts are erased afterwards so
 * later suites don't see these runs (B19).
 */

const enabled = postgisIntegrationEnabled();
const describePostgis = enabled ? describe : describe.skip;
const db = createDatabase(defaultDatabaseUrl(process.env));
const app = buildApp({ db, authSecret: 'abandoned-uploads-integration-secret' });
const createdAccounts: string[] = [];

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
    remoteAddress: `198.51.101.${(nextClient += 1)}`,
    payload: {
      email: `abandoned-${randomUUID()}@example.test`,
      password: 'a-safe-pilot-password',
      dateOfBirth: '1990-01-01',
      policyVersion: 'm2'
    }
  });
  expect(response.statusCode).toBe(201);
  const { accessToken } = response.json() as { accessToken: string };
  const accountId = JSON.parse(Buffer.from(accessToken.split('.')[0]!, 'base64url').toString())
    .sub as string;
  createdAccounts.push(accountId);
  return { accountId, accessToken };
};

/** An upload begun `ageDays` ago holding one synthetic chunk (not a real place). */
const upload = async (accountId: string, ageDays: number, status = 'received') => {
  const inserted = await db.query<{ id: string }>(
    `INSERT INTO activity_submissions (account_id, idempotency_key, movement_type, request_fingerprint,
       status, created_at)
     VALUES ($1, $2, 'run', 'fixture', $3, now() - make_interval(days => $4)) RETURNING id`,
    [accountId, randomUUID(), status, ageDays]
  );
  const id = inserted.rows[0]!.id;
  const payload = JSON.stringify({
    sequence: 0,
    points: [{ latitude: 1, longitude: 1, recordedAt: '2026-10-01T06:00:00.000Z' }]
  });
  await db.query(
    `INSERT INTO activity_chunks (activity_id, sequence, payload, payload_hash, encoding,
       compressed_bytes, uncompressed_bytes)
     VALUES ($1, 0, $2, 'fixture', 'identity', $3, $3)`,
    [id, payload, Buffer.byteLength(payload)]
  );
  return id;
};

const state = async (id: string) => {
  const row = await db.query<{
    status: string;
    rejection_reason: string | null;
    raw_trace_purged_at: Date | null;
    chunks: number;
  }>(
    `SELECT status, rejection_reason, raw_trace_purged_at,
       (SELECT count(*)::int FROM activity_chunks WHERE activity_id = $1) AS chunks
     FROM activity_submissions WHERE id = $1`,
    [id]
  );
  return row.rows[0]!;
};

describePostgis('abandoned uploads (B25)', () => {
  it('removes chunks left by an earlier cleanup', async () => {
    const { accountId } = await register();
    const id = await upload(accountId, 31);
    const client = await db.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        "UPDATE activity_submissions SET status = 'rejected', rejection_reason = 'upload_incomplete', raw_trace_purged_at = now() WHERE id = $1",
        [id]
      );
      const sql = await readFile(
        new URL(
          '../../../infra/postgres/migrations/079_remove_abandoned_trace_remnants.sql',
          import.meta.url
        ),
        'utf8'
      );
      await client.query(sql);
      const remaining = await client.query('SELECT 1 FROM activity_chunks WHERE activity_id = $1', [
        id
      ]);
      expect(remaining.rows).toHaveLength(0);
    } finally {
      await client.query('ROLLBACK');
      client.release();
    }
  });

  it('waits until an active upload releases its run before removing all chunks', async () => {
    const { accountId } = await register();
    const id = await upload(accountId, 31);
    const uploader = await db.connect();
    try {
      await uploader.query('BEGIN');
      await uploader.query('SELECT id FROM activity_submissions WHERE id = $1 FOR UPDATE', [id]);
      await uploader.query(
        `INSERT INTO activity_chunks (activity_id, sequence, payload, payload_hash, encoding,
           compressed_bytes, uncompressed_bytes) VALUES ($1, 1, '{}', 'fixture', 'identity', 2, 2)`,
        [id]
      );
      await expireAbandonedUploads(db);
      await uploader.query('COMMIT');
      expect(await state(id)).toMatchObject({ status: 'received', chunks: 2 });
      await expireAbandonedUploads(db);
      expect(await state(id)).toMatchObject({ status: 'rejected', chunks: 0 });
    } finally {
      await uploader.query('ROLLBACK');
      uploader.release();
    }
  });

  it('removes the points of an upload unfinished for 30 days, and only that one', async () => {
    const { accountId, accessToken } = await register();
    const abandoned = await upload(accountId, 31);
    const recent = await upload(accountId, 10);
    const finished = await upload(accountId, 31, 'validating');

    expect(await expireAbandonedUploads(db)).toBeGreaterThanOrEqual(1);

    expect(await state(abandoned)).toMatchObject({
      status: 'rejected',
      rejection_reason: 'upload_incomplete',
      raw_trace_purged_at: expect.any(Date),
      chunks: 0
    });
    expect(await state(recent)).toMatchObject({ status: 'received', chunks: 1 });
    expect(await state(finished)).toMatchObject({ status: 'validating', chunks: 1 });

    // A phone that comes back can no longer finish it, and is told so.
    const finalize = await app.inject({
      method: 'POST',
      url: `/v1/activities/${abandoned}/finalize`,
      headers: { authorization: `Bearer ${accessToken}` },
      payload: { expectedChunkCount: 1, checksum: 'a'.repeat(64) }
    });
    expect(finalize.statusCode).toBe(409);
    const status = await app.inject({
      method: 'GET',
      url: `/v1/activities/${abandoned}/sync?expectedChunkCount=1`,
      headers: { authorization: `Bearer ${accessToken}` }
    });
    expect(status.json()).toMatchObject({
      status: 'rejected',
      rejectionReason: 'upload_incomplete'
    });

    // Nothing left to do for it on the next sweep.
    await expireAbandonedUploads(db);
    expect((await state(abandoned)).chunks).toBe(0);
  });
});
