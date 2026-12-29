import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import {
  createDatabase,
  defaultDatabaseUrl,
  migrate,
  postgisIntegrationEnabled,
  requirePostgisInCi
} from '@runsphere/db';
import { buildApp } from '@runsphere/api';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { convergeAccountDeletion } from './worker.js';

/**
 * ADR-0012 end to end, against real PostgreSQL: the in-app request signs every
 * device out and blocks sign-in at once, and the worker's next sweep leaves
 * nothing behind but the abuse tombstone.
 */

const enabled = postgisIntegrationEnabled();
const describePostgis = enabled ? describe : describe.skip;
const db = createDatabase(defaultDatabaseUrl(process.env));
const app = buildApp({ db, authSecret: 'account-deletion-integration-secret' });
const PASSWORD = 'a-safe-deletion-password';

beforeAll(async () => {
  if (enabled) await migrate(db);
});
afterAll(async () => {
  await app.close();
  await db.end();
});

const register = async (email: string) => {
  const response = await app.inject({
    method: 'POST',
    url: '/v1/auth/register',
    payload: { email, password: PASSWORD, dateOfBirth: '1990-01-01', policyVersion: 'm2' }
  });
  expect(response.statusCode).toBe(201);
  const session = response.json() as { accessToken: string; refreshToken: string };
  const accountId = JSON.parse(
    Buffer.from(session.accessToken.split('.')[0]!, 'base64url').toString()
  ).sub as string;
  return { ...session, accountId };
};

describePostgis('account erasure (ADR-0012)', () => {
  it('anonymizes existing orphaned Turf records during migration', async () => {
    const client = await db.connect();
    try {
      await client.query('BEGIN');
      const scope = `erased-${randomUUID()}`;
      await client.query(
        `INSERT INTO territory_claim_hall_of_fame
         (record_type, scope, scope_key, value_sqm, account_id, display_name, season_month)
         VALUES ('largest_claim', 'city', $1, 100, NULL, 'Former runner', '2026-12')`,
        [scope]
      );
      const sql = await readFile(
        new URL(
          '../../../infra/postgres/migrations/077_anonymize_erased_turf_records.sql',
          import.meta.url
        ),
        'utf8'
      );
      await client.query(sql);
      const result = await client.query<{ display_name: string }>(
        'SELECT display_name FROM territory_claim_hall_of_fame WHERE scope_key = $1',
        [scope]
      );
      expect(result.rows[0]?.display_name).toBe('Deleted runner');
    } finally {
      await client.query('ROLLBACK');
      client.release();
    }
  });

  it('requires the password, signs out everywhere, blocks sign-in, then erases', async () => {
    const email = `erase-${randomUUID()}@example.test`;
    const me = await register(email);
    const headers = { authorization: `Bearer ${me.accessToken}` };
    const recordScope = `erasure-${randomUUID()}`;
    await db.query(
      `INSERT INTO territory_claim_hall_of_fame
       (record_type, scope, scope_key, value_sqm, account_id, display_name, season_month)
       VALUES ('largest_claim', 'city', $1, 100, $2, 'Erased runner', '2026-12')`,
      [recordScope, me.accountId]
    );

    // Personal data in a few places, including one keyed only by address.
    await db.query(
      `INSERT INTO privacy_zones (account_id, name, center, geometry)
       SELECT $1, 'home', point, ST_Buffer(point::geography, 200)::geometry
       FROM (SELECT ST_SetSRID(ST_MakePoint(72.83, 19.05), 4326) AS point) synthetic`,
      [me.accountId]
    );
    await db.query(
      `INSERT INTO public_deletion_requests (email, verification_token_hash, expires_at)
       VALUES ($1, encode(digest($2, 'sha256'), 'hex'), now() + interval '1 day')`,
      [email, randomUUID()]
    );
    // A linked Google sign-in (ADR-0018) goes with the account.
    await db.query(
      `INSERT INTO account_identities (account_id, provider, provider_subject)
       VALUES ($1, 'google', $2)`,
      [me.accountId, `erase-sub-${randomUUID()}`]
    );

    const wrong = await app.inject({
      method: 'DELETE',
      url: '/v1/account',
      headers,
      payload: { password: 'not-the-password' }
    });
    expect(wrong.statusCode).toBe(403);

    const accepted = await app.inject({
      method: 'DELETE',
      url: '/v1/account',
      headers,
      payload: { password: PASSWORD }
    });
    expect(accepted.statusCode).toBe(202);

    // Signed out everywhere: the refresh token no longer works.
    const refresh = await app.inject({
      method: 'POST',
      url: '/v1/auth/refresh',
      payload: { refreshToken: me.refreshToken }
    });
    expect(refresh.statusCode).toBe(401);

    // Signing in again does not resurrect the account.
    const login = await app.inject({
      method: 'POST',
      url: '/v1/auth/login',
      payload: { email, password: PASSWORD }
    });
    expect(login.statusCode).toBe(401);

    // The worker's sweep erases it.
    let erased = 0;
    for (let sweep = 0; sweep < 5; sweep += 1) {
      erased += await convergeAccountDeletion(db);
      const gone = await db.query('SELECT 1 FROM accounts WHERE id = $1', [me.accountId]);
      if (gone.rows.length === 0) break;
    }
    expect(erased).toBeGreaterThan(0);

    const remaining = await db.query<{ table_name: string; count: string }>(
      `SELECT 'accounts' AS table_name, count(*)::text FROM accounts WHERE id = $1
       UNION ALL SELECT 'privacy_zones', count(*)::text FROM privacy_zones WHERE account_id = $1
       UNION ALL SELECT 'consent_history', count(*)::text FROM consent_history WHERE account_id = $1
       UNION ALL SELECT 'refresh_token_families', count(*)::text FROM refresh_token_families WHERE account_id = $1
       UNION ALL SELECT 'privacy_audit_events', count(*)::text FROM privacy_audit_events WHERE account_id = $1
       UNION ALL SELECT 'account_identities', count(*)::text FROM account_identities WHERE account_id = $1
       UNION ALL SELECT 'public_deletion_requests', count(*)::text FROM public_deletion_requests WHERE lower(email) = lower($2)`,
      [me.accountId, email]
    );
    for (const row of remaining.rows)
      expect({ [row.table_name]: row.count }).toEqual({ [row.table_name]: '0' });

    const tombstone = await db.query(
      'SELECT 1 FROM account_deletion_tombstones WHERE account_id = $1',
      [me.accountId]
    );
    expect(tombstone.rows).toHaveLength(1);
    const record = await db.query<{ account_id: string | null; display_name: string }>(
      'SELECT account_id, display_name FROM territory_claim_hall_of_fame WHERE scope_key = $1',
      [recordScope]
    );
    expect(record.rows).toEqual([{ account_id: null, display_name: 'Deleted runner' }]);
    await db.query('DELETE FROM territory_claim_hall_of_fame WHERE scope_key = $1', [recordScope]);
  });
});

describe('account erasure integration gate', () => {
  it('is open in CI', () => {
    expect(() => requirePostgisInCi()).not.toThrow();
  });
});

describePostgis('one failing erasure does not block the queue (B29)', () => {
  it('erases the next account, and makes the failing one wait before its next try', async () => {
    const pending = async (requestedAt: string) =>
      (
        await db.query<{ id: string }>(
          `INSERT INTO accounts (email, password_hash, age_asserted_at, age_policy_version,
             deletion_requested_at)
           VALUES ($1, 'x', now(), '2026-01', $2) RETURNING id`,
          [`erase-queue-${randomUUID()}@example.test`, requestedAt]
        )
      ).rows[0]!.id;
    // Older than anything a real test leaves behind, so this sweep takes them first.
    const stuck = await pending('2000-01-01T00:00:00Z');
    const next = await pending('2000-01-02T00:00:00Z');
    // The same database, with one account's erasure made to fail partway. A
    // wrapper rather than a patched client: the pool reuses its clients.
    const failing = {
      query: db.query.bind(db),
      connect: async () => {
        const client = await db.connect();
        return {
          query: (sql: string, values?: unknown[]) =>
            sql.includes('account_deletion_tombstones') && values?.[0] === stuck
              ? Promise.reject(Object.assign(new Error('simulated failure'), { code: '57014' }))
              : client.query(sql, values),
          release: () => client.release()
        };
      }
    } as unknown as typeof db;
    const logger = { info: () => undefined, error: () => undefined };

    try {
      expect(await convergeAccountDeletion(failing, logger)).toBeGreaterThanOrEqual(1);
      const left = await db.query<{
        id: string;
        erasure_attempts: number;
        wait_seconds: number;
      }>(
        `SELECT id, erasure_attempts,
           extract(epoch FROM erasure_next_attempt_at - now())::int AS wait_seconds
         FROM accounts WHERE id = ANY($1::uuid[])`,
        [[stuck, next]]
      );
      // The account behind the failure is gone; the failure rolled back alone.
      expect(left.rows.map((row) => row.id)).toEqual([stuck]);
      expect(left.rows[0]!.erasure_attempts).toBe(1);
      expect(left.rows[0]!.wait_seconds).toBeGreaterThan(50);
      const tombstone = await db.query(
        'SELECT 1 FROM account_deletion_tombstones WHERE account_id = $1',
        [stuck]
      );
      expect(tombstone.rows).toHaveLength(0);

      // Waiting: the next sweep doesn't retry it yet, even without the fault.
      await convergeAccountDeletion(db, logger);
      const still = await db.query('SELECT 1 FROM accounts WHERE id = $1', [stuck]);
      expect(still.rows).toHaveLength(1);

      // Once its wait is over it is erased like any other.
      await db.query('UPDATE accounts SET erasure_next_attempt_at = now() WHERE id = $1', [stuck]);
      await convergeAccountDeletion(db, logger);
      const gone = await db.query('SELECT 1 FROM accounts WHERE id = $1', [stuck]);
      expect(gone.rows).toHaveLength(0);
    } finally {
      await db.query('DELETE FROM accounts WHERE id = ANY($1::uuid[])', [[stuck, next]]);
    }
  });
});

describePostgis('erasing somebody who signed something (migration 065)', () => {
  it('erases a route reviewer and a model promoter, and keeps what they signed', async () => {
    const signer = (
      await db.query<{ id: string }>(
        `INSERT INTO accounts (email, password_hash, age_asserted_at, age_policy_version,
           deletion_requested_at)
         VALUES ($1, 'x', now(), '2026-01', '2000-01-01T00:00:00Z') RETURNING id`,
        [`erase-signer-${randomUUID()}@example.test`]
      )
    ).rows[0]!.id;
    const key = `signed-${randomUUID()}`;
    const version = `signed-${randomUUID().slice(0, 8)}`;
    await db.query(
      `INSERT INTO curated_routes (stable_key, name, family_key, path, start_point,
         distance_metres, city_tag, country_tag, surface, lit, traffic_exposure, accessibility,
         provenance, reviewed_by_account_id, reviewed_at, status, published_at, revalidate_after)
       SELECT $1, 'Signed loop', $1, line, ST_StartPoint(line), 2000, 'Mumbai', 'IN', 'paved',
         true, 'low', 'step-free', '{"source":"test"}'::jsonb, $2, now(), 'published', now(),
         now() + interval '30 days'
       FROM (SELECT ST_GeomFromText(
         'LINESTRING(72.87 19.07, 72.875 19.07, 72.875 19.075, 72.87 19.07)', 4326) AS line) l`,
      [key, signer]
    );
    // Retired as it is promoted, so it never competes for the one live slot.
    await db.query(
      `INSERT INTO ml_models (kind, version, trained_on_runs, promoted_at,
         promoted_by_account_id, retired_at)
       VALUES ('anticheat', $1, 0, now(), $2, now())`,
      [version, signer]
    );
    try {
      await convergeAccountDeletion(db, { info: () => undefined, error: () => undefined });

      const left = await db.query('SELECT 1 FROM accounts WHERE id = $1', [signer]);
      expect(left.rows).toHaveLength(0);
      const route = await db.query<{ status: string; reviewed_by_account_id: string | null }>(
        'SELECT status, reviewed_by_account_id FROM curated_routes WHERE stable_key = $1',
        [key]
      );
      expect(route.rows[0]).toEqual({ status: 'published', reviewed_by_account_id: null });
      // Nobody can publish or promote without a name on it all the same.
      await expect(
        db.query(`UPDATE curated_routes SET status = 'draft' WHERE stable_key = $1`, [key])
      ).resolves.toBeDefined();
      await expect(
        db.query(`UPDATE curated_routes SET status = 'published' WHERE stable_key = $1`, [key])
      ).rejects.toThrow(/published_is_reviewed/);
    } finally {
      await db.query('DELETE FROM curated_routes WHERE stable_key = $1', [key]);
      await db.query('DELETE FROM ml_models WHERE version = $1', [version]);
      await db.query('DELETE FROM accounts WHERE id = $1', [signer]);
    }
  });
});
