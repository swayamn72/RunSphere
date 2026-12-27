import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { activityFinalizeChecksumInput } from '@runsphere/contracts';
import {
  createDatabase,
  defaultDatabaseUrl,
  migrate,
  withTransaction,
  postgisIntegrationEnabled,
  requirePostgisInCi
} from '@runsphere/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from './app.js';
import { processActivity, chunkHash } from './activity.js';

const enabled = postgisIntegrationEnabled();
const describePostgis = enabled ? describe : describe.skip;
const db = createDatabase(defaultDatabaseUrl(process.env));
const app = buildApp({ db, authSecret: 'integration-test-secret' });
const sha256Chunks = (chunks: Array<{ sequence: number; points: unknown[] }>) =>
  createHash('sha256')
    .update(
      activityFinalizeChecksumInput(
        chunks.map((chunk) => ({ sequence: chunk.sequence, checksum: chunkHash(chunk) }))
      )
    )
    .digest('hex');

beforeAll(async () => {
  if (enabled) await migrate(db);
});
afterAll(async () => {
  if (enabled) {
    await app.close();
    await db.end();
  }
});

describePostgis('M1 PostGIS activity flow', () => {
  it('persists adult registration, rotating session, and derived private activity', async () => {
    const register = await app.inject({
      method: 'POST',
      url: '/v1/auth/register',
      payload: {
        email: `pilot-${randomUUID()}-${Date.now()}@example.test`,
        password: 'a-safe-pilot-password',
        dateOfBirth: '1990-01-01',
        policyVersion: 'm1'
      }
    });
    expect(register.statusCode).toBe(201);
    const auth = register.json() as { accessToken: string; refreshToken: string };
    const idempotencyKey = randomUUID();
    const activity = await app.inject({
      method: 'POST',
      url: '/v1/activities',
      headers: { authorization: `Bearer ${auth.accessToken}`, 'idempotency-key': idempotencyKey },
      payload: { movementType: 'run' }
    });
    expect(activity.statusCode).toBe(201);
    const id = (activity.json() as { id: string }).id;
    const replay = await app.inject({
      method: 'POST',
      url: '/v1/activities',
      headers: { authorization: `Bearer ${auth.accessToken}`, 'idempotency-key': idempotencyKey },
      payload: { movementType: 'run' }
    });
    expect(replay.statusCode).toBe(200);
    expect((replay.json() as { id: string }).id).toBe(id);
    // An altered replay used to be asserted here with a different
    // `movementType`. Running-only (`product.md`, 2026-09-06) leaves the body
    // one legal value, so a replay of the same key cannot differ and the 409
    // is unreachable through this route. The guard stays in `app.ts` — see the
    // comment on `fingerprint` — because it is what makes the pattern correct
    // and a second approved activity type revives it.
    const rejectedBody = await app.inject({
      method: 'POST',
      url: '/v1/activities',
      headers: { authorization: `Bearer ${auth.accessToken}`, 'idempotency-key': randomUUID() },
      payload: { movementType: 'walk' }
    });
    expect(rejectedBody.statusCode).toBe(400);
    const concurrentKey = randomUUID();
    const concurrent = await Promise.all([
      app.inject({
        method: 'POST',
        url: '/v1/activities',
        headers: { authorization: `Bearer ${auth.accessToken}`, 'idempotency-key': concurrentKey },
        payload: { movementType: 'run' }
      }),
      app.inject({
        method: 'POST',
        url: '/v1/activities',
        headers: { authorization: `Bearer ${auth.accessToken}`, 'idempotency-key': concurrentKey },
        payload: { movementType: 'run' }
      })
    ]);
    expect(concurrent.map((response) => response.statusCode).sort()).toEqual([200, 201]);
    expect((concurrent[0].json() as { id: string }).id).toBe(
      (concurrent[1].json() as { id: string }).id
    );
    const chunk = {
      sequence: 0,
      points: [
        { latitude: 19.076, longitude: 72.8777, recordedAt: '2026-08-27T10:00:00.000Z' },
        { latitude: 19.077, longitude: 72.8787, recordedAt: '2026-08-27T10:01:00.000Z' },
        { latitude: 19.078, longitude: 72.8797, recordedAt: '2026-08-27T10:02:00.000Z' },
        { latitude: 19.079, longitude: 72.8807, recordedAt: '2026-08-27T10:03:00.000Z' },
        { latitude: 19.08, longitude: 72.8817, recordedAt: '2026-08-27T10:04:00.000Z' }
      ]
    };
    expect(
      (
        await app.inject({
          method: 'PUT',
          url: `/v1/activities/${id}/chunks`,
          headers: {
            authorization: `Bearer ${auth.accessToken}`,
            'x-chunk-checksum': chunkHash(chunk)
          },
          payload: chunk
        })
      ).statusCode
    ).toBe(204);
    await db.query(
      "UPDATE activity_submissions SET created_at = now() - interval '2 days' WHERE id = $1",
      [id]
    );
    expect(
      (
        await app.inject({
          method: 'POST',
          url: `/v1/activities/${id}/finalize`,
          headers: { authorization: `Bearer ${auth.accessToken}` },
          payload: { expectedChunkCount: 1, checksum: sha256Chunks([chunk]) }
        })
      ).statusCode
    ).toBe(202);
    const retention = await db.query<{ correct: boolean }>(
      `SELECT raw_trace_retention_until = created_at + interval '30 days' AS correct
       FROM activity_submissions WHERE id = $1`,
      [id]
    );
    expect(retention.rows[0]?.correct).toBe(true);
    const client = await db.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        "UPDATE activity_submissions SET raw_trace_retention_until = now() + interval '30 days' WHERE id = $1",
        [id]
      );
      const migration = await readFile(
        new URL(
          '../../../infra/postgres/migrations/078_limit_raw_trace_retention.sql',
          import.meta.url
        ),
        'utf8'
      );
      await client.query(migration);
      const corrected = await client.query<{ correct: boolean }>(
        `SELECT raw_trace_retention_until = created_at + interval '30 days' AS correct
         FROM activity_submissions WHERE id = $1`,
        [id]
      );
      expect(corrected.rows[0]?.correct).toBe(true);
    } finally {
      await client.query('ROLLBACK');
      client.release();
    }
    expect(
      (await db.query('SELECT id FROM outbox_events WHERE aggregate_id = $1', [id])).rows
    ).toHaveLength(1);
    await processActivity(db, id);
    const derived = await db.query<{ route: string; applied_zones: unknown }>(
      'SELECT ST_AsGeoJSON(shareable_route) AS route, applied_zones FROM activity_derivations WHERE activity_id = $1',
      [id]
    );
    expect(derived.rows[0]?.route).toContain('MultiLineString');
    expect(derived.rows[0]?.applied_zones).toEqual([]);
    expect(
      (
        await db.query(
          'SELECT source_checksum, validation_policy_version FROM activity_validation_runs WHERE activity_id = $1',
          [id]
        )
      ).rows
    ).toHaveLength(1);

    const zone = await app.inject({
      method: 'POST',
      url: '/v1/privacy-zones',
      headers: { authorization: `Bearer ${auth.accessToken}` },
      payload: { name: 'start', center: { latitude: 19.076, longitude: 72.8777 } }
    });
    expect(zone.statusCode).toBe(201);
    const second = await app.inject({
      method: 'POST',
      url: '/v1/activities',
      headers: { authorization: `Bearer ${auth.accessToken}`, 'idempotency-key': randomUUID() },
      payload: { movementType: 'run' }
    });
    const secondId = (second.json() as { id: string }).id;
    await app.inject({
      method: 'PUT',
      url: `/v1/activities/${secondId}/chunks`,
      headers: {
        authorization: `Bearer ${auth.accessToken}`,
        'x-chunk-checksum': chunkHash(chunk)
      },
      payload: chunk
    });
    await app.inject({
      method: 'POST',
      url: `/v1/activities/${secondId}/finalize`,
      headers: { authorization: `Bearer ${auth.accessToken}` },
      payload: { expectedChunkCount: 1, checksum: sha256Chunks([chunk]) }
    });
    await processActivity(db, secondId);
    const trimmed = await db.query<{
      route: string;
      applied_zones: Array<{ id: string; geometryVersion: number }>;
    }>(
      'SELECT ST_AsGeoJSON(shareable_route) AS route, applied_zones FROM activity_derivations WHERE activity_id = $1',
      [secondId]
    );
    expect(trimmed.rows[0]?.route).not.toContain('72.8777');
    // The zone is a 200 m circle: the point ~150 m out is trimmed, the one
    // ~305 m out is kept (it used to be trimmed too, at about 400 m).
    expect(trimmed.rows[0]?.route).not.toContain('72.8787');
    expect(trimmed.rows[0]?.route).toContain('72.8797');
    expect(trimmed.rows[0]?.applied_zones[0]?.id).toBe((zone.json() as { id: string }).id);
    expect(trimmed.rows[0]?.applied_zones[0]?.geometryVersion).toBe(1);
  });

  it('enforces governance migration invariants for account deletion and raw trace custody', async () => {
    const register = await app.inject({
      method: 'POST',
      url: '/v1/auth/register',
      payload: {
        email: `governance-${randomUUID()}@example.test`,
        password: 'a-safe-pilot-password',
        dateOfBirth: '1990-01-01',
        policyVersion: 'm2'
      }
    });
    const auth = register.json() as { accessToken: string };
    expect(register.statusCode).toBe(201);
    const accountId = JSON.parse(
      Buffer.from(auth.accessToken.split('.')[0]!, 'base64url').toString()
    ).sub as string;
    await expect(db.query('DELETE FROM accounts WHERE id = $1', [accountId])).rejects.toThrow(
      'consent_history is append-only'
    );
    await withTransaction(db, async (client) => {
      await client.query("SELECT set_config('runsphere.account_erasure', 'on', true)");
      await client.query('DELETE FROM accounts WHERE id = $1', [accountId]);
    });
    expect((await db.query('SELECT id FROM accounts WHERE id = $1', [accountId])).rows).toEqual([]);
    expect(
      (
        await db.query(
          `SELECT delete_rule FROM information_schema.referential_constraints
           WHERE constraint_name = 'staff_audit_events_staff_account_id_fkey'`,
          []
        )
      ).rows
    ).toEqual([{ delete_rule: 'SET NULL' }]);
  });

  it('completes verified safety acceptance and exposes only delayed coarse updates', async () => {
    const register = async (email: string) => {
      const response = await app.inject({
        method: 'POST',
        url: '/v1/auth/register',
        payload: {
          email,
          password: 'a-safe-pilot-password',
          dateOfBirth: '1990-01-01',
          policyVersion: 'm2'
        }
      });
      expect(response.statusCode).toBe(201);
      return response.json() as { accessToken: string };
    };
    const owner = await register(`safety-owner-${randomUUID()}@example.test`);
    const recipient = await register(`safety-recipient-${randomUUID()}@example.test`);
    const outsider = await register(`safety-outsider-${randomUUID()}@example.test`);
    const ownerId = JSON.parse(
      Buffer.from(owner.accessToken.split('.')[0]!, 'base64url').toString()
    ).sub as string;
    const recipientId = JSON.parse(
      Buffer.from(recipient.accessToken.split('.')[0]!, 'base64url').toString()
    ).sub as string;
    const token = randomBytes(32).toString('base64url');
    await db.query(
      `INSERT INTO email_verification_tokens (account_id, token_hash, expires_at)
       VALUES ($1, encode(digest($2, 'sha256'), 'hex'), now() + interval '1 hour')`,
      [ownerId, token]
    );
    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/v1/account/email-verification/complete',
          payload: { token }
        })
      ).statusCode
    ).toBe(204);
    await db.query(
      `UPDATE accounts SET email_verified_at = now(), email_verification_status = 'verified',
       trust_established_at = now() WHERE id = $1`,
      [recipientId]
    );
    const recipientEmail = (
      await db.query<{ email: string }>('SELECT email FROM accounts WHERE id = $1', [recipientId])
    ).rows[0]!.email;
    const contact = await app.inject({
      method: 'POST',
      url: '/v1/safety-contacts',
      headers: { authorization: `Bearer ${owner.accessToken}` },
      payload: { email: recipientEmail }
    });
    expect(contact.statusCode).toBe(201);
    const contactId = (contact.json() as { id: string }).id;
    expect(
      (
        await app.inject({
          method: 'POST',
          url: `/v1/safety-contacts/${contactId}/accept`,
          headers: { authorization: `Bearer ${recipient.accessToken}` }
        })
      ).statusCode
    ).toBe(200);
    const recordingId = randomUUID();
    const share = await app.inject({
      method: 'POST',
      url: '/v1/safety-shares',
      headers: { authorization: `Bearer ${owner.accessToken}` },
      payload: { safetyContactId: contactId, recordingId, durationMinutes: 15 }
    });
    expect(share.statusCode).toBe(201);
    const shareId = (share.json() as { id: string }).id;
    expect(
      (
        await app.inject({
          method: 'POST',
          url: `/v1/safety-shares/${shareId}/updates`,
          headers: { authorization: `Bearer ${owner.accessToken}` },
          payload: {
            recordingId,
            latitude: 19.076,
            longitude: 72.8777,
            observedAt: '2999-01-01T00:00:00.000Z'
          }
        })
      ).statusCode
    ).toBe(200);
    const beforeDelay = await app.inject({
      method: 'GET',
      url: `/v1/safety-shares/${shareId}/updates`,
      headers: { authorization: `Bearer ${recipient.accessToken}` }
    });
    expect(beforeDelay.statusCode).toBe(200);
    expect(beforeDelay.json()).toMatchObject({
      delayMinutes: 15,
      tileSizeMeters: 500,
      updates: []
    });
    expect(
      (
        await app.inject({
          method: 'GET',
          url: `/v1/safety-shares/${shareId}/updates`,
          headers: { authorization: `Bearer ${outsider.accessToken}` }
        })
      ).statusCode
    ).toBe(404);
    await db.query(
      `UPDATE safety_share_updates SET available_at = created_at
       WHERE share_session_id = $1`,
      [shareId]
    );
    const afterDelay = await app.inject({
      method: 'GET',
      url: `/v1/safety-shares/${shareId}/updates`,
      headers: { authorization: `Bearer ${recipient.accessToken}` }
    });
    expect(afterDelay.statusCode).toBe(200);
    expect(afterDelay.json()).toMatchObject({
      updates: [{ tileX: 15334, tileY: 4218 }]
    });
  });

  it('resumes reordered chunks, rejects gaps, and exposes only trimmed history to its owner', async () => {
    const register = async (email: string) => {
      const response = await app.inject({
        method: 'POST',
        url: '/v1/auth/register',
        payload: {
          email,
          password: 'a-safe-pilot-password',
          dateOfBirth: '1990-01-01',
          policyVersion: 'm2'
        }
      });
      expect(response.statusCode).toBe(201);
      return response.json() as { accessToken: string };
    };
    const owner = await register(`m2-owner-${randomUUID()}@example.test`);
    const other = await register(`m2-other-${randomUUID()}@example.test`);
    const create = await app.inject({
      method: 'POST',
      url: '/v1/activities',
      headers: { authorization: `Bearer ${owner.accessToken}`, 'idempotency-key': randomUUID() },
      payload: { movementType: 'run' }
    });
    const id = (create.json() as { id: string }).id;
    const chunks = [0, 1, 2].map((sequence) => ({
      sequence,
      points: [
        {
          latitude: 19.076 + sequence * 0.001,
          longitude: 72.8777 + sequence * 0.001,
          recordedAt: `2026-08-27T10:0${sequence}:00.000Z`
        }
      ]
    }));
    for (const sequence of [2, 0]) {
      const chunk = chunks[sequence]!;
      expect(
        (
          await app.inject({
            method: 'PUT',
            url: `/v1/activities/${id}/chunks`,
            headers: {
              authorization: `Bearer ${owner.accessToken}`,
              'x-chunk-checksum': chunkHash(chunk)
            },
            payload: chunk
          })
        ).statusCode
      ).toBe(204);
    }
    expect(
      (
        await app.inject({
          method: 'PUT',
          url: `/v1/activities/${id}/chunks`,
          headers: {
            authorization: `Bearer ${owner.accessToken}`,
            'x-chunk-checksum': chunkHash(chunks[2]!)
          },
          payload: chunks[2]
        })
      ).statusCode
    ).toBe(204);
    const incomplete = await app.inject({
      method: 'POST',
      url: `/v1/activities/${id}/finalize`,
      headers: { authorization: `Bearer ${owner.accessToken}` },
      payload: { expectedChunkCount: 3, checksum: sha256Chunks(chunks) }
    });
    expect(incomplete.statusCode).toBe(400);
    expect(
      (
        await app.inject({
          method: 'GET',
          url: `/v1/activities/${id}`,
          headers: { authorization: `Bearer ${owner.accessToken}` }
        })
      ).json()
    ).toMatchObject({ missingSequences: [1] });
    expect(
      (
        await app.inject({
          method: 'GET',
          url: `/v1/activities/${id}/sync?expectedChunkCount=3`,
          headers: { authorization: `Bearer ${owner.accessToken}` }
        })
      ).json()
    ).toMatchObject({ status: 'received', missingSequences: [1] });
    const pendingDetail = (
      await app.inject({
        method: 'GET',
        url: `/v1/activities/${id}`,
        headers: { authorization: `Bearer ${owner.accessToken}` }
      })
    ).json() as Record<string, unknown>;
    expect(pendingDetail).not.toHaveProperty('geometry');
    expect(pendingDetail).not.toHaveProperty('provenance');
    const middle = chunks[1]!;
    await app.inject({
      method: 'PUT',
      url: `/v1/activities/${id}/chunks`,
      headers: {
        authorization: `Bearer ${owner.accessToken}`,
        'x-chunk-checksum': chunkHash(middle)
      },
      payload: middle
    });
    const finalize = { expectedChunkCount: 3, checksum: sha256Chunks(chunks) };
    expect(
      (
        await app.inject({
          method: 'PUT',
          url: `/v1/activities/${id}/chunks`,
          headers: {
            authorization: `Bearer ${owner.accessToken}`,
            'x-chunk-checksum': chunkHash({ ...middle, points: [] })
          },
          payload: { ...middle, points: [] }
        })
      ).statusCode
    ).toBe(400);
    expect(
      (
        await app.inject({
          method: 'POST',
          url: `/v1/activities/${id}/finalize`,
          headers: { authorization: `Bearer ${owner.accessToken}` },
          payload: finalize
        })
      ).statusCode
    ).toBe(202);
    expect(
      (
        await app.inject({
          method: 'POST',
          url: `/v1/activities/${id}/finalize`,
          headers: { authorization: `Bearer ${owner.accessToken}` },
          payload: finalize
        })
      ).statusCode
    ).toBe(202);
    await processActivity(db, id);
    const detail = await app.inject({
      method: 'GET',
      url: `/v1/activities/${id}`,
      headers: { authorization: `Bearer ${owner.accessToken}` }
    });
    expect(detail.json()).toMatchObject({
      status: 'derived',
      geometry: { type: 'MultiLineString' }
    });
    expect(JSON.stringify(detail.json())).not.toContain('recordedAt');
    expect(
      (
        await app.inject({
          method: 'GET',
          url: `/v1/activities/${id}`,
          headers: { authorization: `Bearer ${other.accessToken}` }
        })
      ).statusCode
    ).toBe(404);
    expect(
      (
        await app.inject({
          method: 'DELETE',
          url: `/v1/activities/${id}`,
          headers: { authorization: `Bearer ${owner.accessToken}` }
        })
      ).statusCode
    ).toBe(204);
    await processActivity(db, id);
    expect(
      (await db.query('SELECT id FROM activity_derivations WHERE activity_id = $1', [id])).rows
    ).toHaveLength(0);
  });
});

describePostgis('run verification', () => {
  let nextClient = 0;
  const account = async () => {
    const register = await app.inject({
      method: 'POST',
      url: '/v1/auth/register',
      // Registration is limited to 10 a minute per client address, and this
      // file registers more accounts than that within one run. Each test
      // account gets its own documentation-range address so the suite
      // exercises verification rather than the (correct) rate limit.
      remoteAddress: `198.51.100.${(nextClient += 1)}`,
      payload: {
        email: `verify-${randomUUID()}-${Date.now()}@example.test`,
        password: 'a-safe-pilot-password',
        dateOfBirth: '1990-01-01',
        policyVersion: 'm1'
      }
    });
    expect(register.statusCode).toBe(201);
    return (register.json() as { accessToken: string }).accessToken;
  };
  const create = async (token: string, payload: Record<string, unknown>, key = randomUUID()) =>
    app.inject({
      method: 'POST',
      url: '/v1/activities',
      headers: { authorization: `Bearer ${token}`, 'idempotency-key': key },
      payload
    });
  const startedAt = '2026-10-21T06:30:00.000Z';
  const before = (seconds: number) =>
    new Date(Date.parse(startedAt) - seconds * 1_000).toISOString();

  it('stores a fresh pass and reports it as verified, without echoing the device id', async () => {
    const token = await account();
    const deviceId = randomUUID();
    const created = await create(token, {
      movementType: 'run',
      startedAt,
      verification: { method: 'biometric', verifiedAt: before(10), deviceId }
    });
    expect(created.statusCode).toBe(201);
    expect(created.json()).toMatchObject({
      verification: { method: 'biometric', trust: 'verified', verifiedAt: before(10) }
    });
    // The device id answers one internal question and is never handed back.
    expect(JSON.stringify(created.json())).not.toContain(deviceId);

    const id = (created.json() as { id: string }).id;
    const detail = await app.inject({
      method: 'GET',
      url: `/v1/activities/${id}`,
      headers: { authorization: `Bearer ${token}` }
    });
    expect(detail.json()).toMatchObject({ verification: { trust: 'verified' } });
    expect(JSON.stringify(detail.json())).not.toContain(deviceId);

    const stored = await db.query<{ verification_device_id: string }>(
      'SELECT verification_device_id FROM activity_submissions WHERE id = $1',
      [id]
    );
    expect(stored.rows[0]?.verification_device_id).toBe(deviceId);
  });

  it('keeps a phone with no screen lock honest rather than refusing its run', async () => {
    const token = await account();
    const created = await create(token, {
      movementType: 'run',
      startedAt,
      verification: { method: 'unenrolled', verifiedAt: before(5), deviceId: randomUUID() }
    });
    expect(created.statusCode).toBe(201);
    expect(created.json()).toMatchObject({
      verification: { method: 'unenrolled', trust: 'unverified' }
    });
  });

  it('refuses to call a pass taken an hour earlier a verification of this run', async () => {
    const token = await account();
    const created = await create(token, {
      movementType: 'run',
      startedAt,
      verification: { method: 'biometric', verifiedAt: before(3_600), deviceId: randomUUID() }
    });
    expect(created.statusCode).toBe(201);
    // The method is reported as sent; the trust is the server's own reading.
    expect(created.json()).toMatchObject({
      verification: { method: 'biometric', trust: 'unverified' }
    });
  });

  it('accepts a run from a client too old to verify, and reports no verification', async () => {
    const token = await account();
    const created = await create(token, { movementType: 'run' });
    expect(created.statusCode).toBe(201);
    expect(created.json()).not.toHaveProperty('verification');
  });

  it('rejects a method the gate cannot produce', async () => {
    const token = await account();
    const created = await create(token, {
      movementType: 'run',
      startedAt,
      // A failed prompt never produces a run, so `failed` is not a method.
      verification: { method: 'failed', verifiedAt: before(5), deviceId: randomUUID() }
    });
    expect(created.statusCode).toBe(400);
  });

  it('refuses a replay that upgrades an unverified run to a verified one', async () => {
    const token = await account();
    const key = randomUUID();
    const deviceId = randomUUID();
    const first = await create(
      token,
      {
        movementType: 'run',
        startedAt,
        verification: { method: 'unenrolled', verifiedAt: before(5), deviceId }
      },
      key
    );
    expect(first.statusCode).toBe(201);
    const replay = await create(
      token,
      {
        movementType: 'run',
        startedAt,
        verification: { method: 'biometric', verifiedAt: before(5), deviceId }
      },
      key
    );
    expect(replay.statusCode).toBe(409);
    // An honest replay of the same body still resolves to the same activity.
    const identical = await create(
      token,
      {
        movementType: 'run',
        startedAt,
        verification: { method: 'unenrolled', verifiedAt: before(5), deviceId }
      },
      key
    );
    expect(identical.statusCode).toBe(200);
    expect((identical.json() as { id: string }).id).toBe((first.json() as { id: string }).id);
  });
});

/**
 * A gated suite that quietly does not run is a green tick that means nothing.
 * This is the one test in the file that always runs, and in CI it fails if the
 * rest were skipped.
 */
describe('the PostGIS gate', () => {
  it('is open in CI', () => {
    expect(() => requirePostgisInCi()).not.toThrow();
  });
});
