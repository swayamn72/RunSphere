import { randomUUID } from 'node:crypto';
import {
  createDatabase,
  defaultDatabaseUrl,
  migrate,
  postgisIntegrationEnabled,
  withTransaction
} from '@runsphere/db';
import { buildApp } from '@runsphere/api';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { maintenanceJobs, pruneEndedSessions } from './worker.js';

/**
 * Sessions that ended over a week ago are pruned by the worker (the API used
 * to do it on every sign-in). A live session, and one that ended recently, are
 * left alone.
 */

const enabled = postgisIntegrationEnabled();
const describePostgis = enabled ? describe : describe.skip;
const db = createDatabase(defaultDatabaseUrl(process.env));
const app = buildApp({ db, authSecret: 'session-prune-integration-secret' });
const createdAccounts: string[] = [];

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
  await db.end();
});

let nextClient = 0;
const signIn = async () => {
  const response = await app.inject({
    method: 'POST',
    url: '/v1/auth/register',
    remoteAddress: `198.51.102.${(nextClient += 1)}`,
    payload: {
      email: `prune-${randomUUID()}@example.test`,
      password: 'a-safe-pilot-password',
      dateOfBirth: '1990-01-01',
      policyVersion: 'm2'
    }
  });
  expect(response.statusCode).toBe(201);
  const { accessToken } = response.json() as { accessToken: string };
  const claims = JSON.parse(Buffer.from(accessToken.split('.')[0]!, 'base64url').toString()) as {
    sub: string;
    sid: string;
  };
  createdAccounts.push(claims.sub);
  return claims.sid;
};

const exists = async (familyId: string) =>
  (await db.query('SELECT 1 FROM refresh_token_families WHERE id = $1', [familyId])).rows.length ===
  1;

describePostgis('session prune', () => {
  it('removes sessions that ended over a week ago and keeps the rest', async () => {
    const live = await signIn();
    const expiredLongAgo = await signIn();
    const revokedLongAgo = await signIn();
    const revokedYesterday = await signIn();
    await db.query(
      `UPDATE refresh_token_families SET expires_at = now() - interval '8 days' WHERE id = $1`,
      [expiredLongAgo]
    );
    await db.query(
      `UPDATE refresh_token_families SET revoked_at = now() - interval '8 days' WHERE id = $1`,
      [revokedLongAgo]
    );
    await db.query(
      `UPDATE refresh_token_families SET revoked_at = now() - interval '1 day' WHERE id = $1`,
      [revokedYesterday]
    );

    expect(await pruneEndedSessions(db)).toBeGreaterThanOrEqual(2);

    expect(await exists(live)).toBe(true);
    expect(await exists(revokedYesterday)).toBe(true);
    expect(await exists(expiredLongAgo)).toBe(false);
    expect(await exists(revokedLongAgo)).toBe(false);
  });

  it('runs as part of maintenance', () => {
    expect(maintenanceJobs.map((job) => job.name)).toContain('session_prune');
  });
});
