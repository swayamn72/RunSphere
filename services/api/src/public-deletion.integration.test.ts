import { createHash, randomBytes, randomUUID } from 'node:crypto';
import {
  createDatabase,
  defaultDatabaseUrl,
  migrate,
  postgisIntegrationEnabled,
  requirePostgisInCi
} from '@runsphere/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from './app.js';

/**
 * B53 against real PostgreSQL: a deletion link from the public form deletes
 * the account it was requested for, never whoever holds the address later,
 * and confirming it does everything or nothing.
 */
const enabled = postgisIntegrationEnabled();
const describePostgis = enabled ? describe : describe.skip;
const db = createDatabase(defaultDatabaseUrl(process.env));
const app = buildApp({ db, authSecret: 'public-deletion-integration-secret' });
const created: string[] = [];

beforeAll(async () => {
  if (enabled) await migrate(db);
}, 120_000);

afterAll(async () => {
  if (enabled && created.length > 0) {
    await db.query('DELETE FROM public_deletion_requests WHERE account_id = ANY($1)', [created]);
    await db.query('DELETE FROM accounts WHERE id = ANY($1)', [created]);
  }
  await app.close();
  await db.end();
});

const makeAccount = async (): Promise<{ id: string; email: string }> => {
  const email = `public-deletion-${randomUUID()}@example.test`;
  const row = await db.query<{ id: string }>(
    `INSERT INTO accounts (email, password_hash, age_asserted_at, age_policy_version)
     VALUES ($1, 'x', now(), '2026-01') RETURNING id`,
    [email]
  );
  created.push(row.rows[0]!.id);
  await db.query(
    `INSERT INTO refresh_token_families (account_id, token_hash, expires_at)
     VALUES ($1, $2, now() + interval '1 day')`,
    [row.rows[0]!.id, `test-${randomUUID()}`]
  );
  return { id: row.rows[0]!.id, email };
};

/** Ask through the public form, then give the request a token the test knows, as the email would. */
const requestDeletion = async (email: string): Promise<string> => {
  const asked = await app.inject({
    method: 'POST',
    url: '/v1/account/deletion-request',
    payload: { email }
  });
  expect(asked.statusCode).toBe(202);
  const token = randomBytes(32).toString('base64url');
  await db.query(
    `UPDATE public_deletion_requests
     SET verification_token_hash = encode(digest($2, 'sha256'), 'hex')
     WHERE id = (SELECT id FROM public_deletion_requests WHERE email = lower($1)
       ORDER BY created_at DESC LIMIT 1)`,
    [email, token]
  );
  return token;
};

const confirm = (token: string) =>
  app.inject({
    method: 'POST',
    url: '/v1/account/deletion-request/complete',
    payload: { token }
  });

const accountState = async (id: string) =>
  (
    await db.query<{ scheduled: boolean; live_sessions: number }>(
      `SELECT deletion_requested_at IS NOT NULL AS scheduled,
         (SELECT count(*)::int FROM refresh_token_families family
          WHERE family.account_id = account.id AND family.revoked_at IS NULL) AS live_sessions
       FROM accounts account WHERE id = $1`,
      [id]
    )
  ).rows[0]!;

describePostgis('deleting an account from the public form (B53)', () => {
  it('schedules the account the link was asked for and signs it out', async () => {
    const runner = await makeAccount();
    const token = await requestDeletion(runner.email);

    expect((await confirm(token)).statusCode).toBe(204);

    expect(await accountState(runner.id)).toEqual({ scheduled: true, live_sessions: 0 });
    const settings = await db.query(
      `SELECT profile_visibility, searchable, friend_requests_from, runs_visibility
       FROM privacy_settings WHERE account_id = $1`,
      [runner.id]
    );
    expect(settings.rows).toEqual([
      {
        profile_visibility: 'only_me',
        searchable: false,
        friend_requests_from: 'nobody',
        runs_visibility: 'only_me'
      }
    ]);
    const audit = await db.query(
      `SELECT 1 FROM privacy_audit_events
       WHERE account_id = $1 AND event_type = 'account_deletion.requested'`,
      [runner.id]
    );
    expect(audit.rows).toHaveLength(1);
    // A link works once.
    expect((await confirm(token)).statusCode).toBe(400);
  });

  it('never deletes a different account that took the address after the request', async () => {
    const original = await makeAccount();
    const token = await requestDeletion(original.email);
    // The address moves: the original account changes email and another
    // account takes the old one.
    await db.query('UPDATE accounts SET email = $2 WHERE id = $1', [
      original.id,
      `moved-${randomUUID()}@example.test`
    ]);
    const newcomer = await makeAccount();
    await db.query('UPDATE accounts SET email = $2 WHERE id = $1', [newcomer.id, original.email]);

    expect((await confirm(token)).statusCode).toBe(400);

    expect(await accountState(newcomer.id)).toEqual({ scheduled: false, live_sessions: 1 });
    expect(await accountState(original.id)).toEqual({ scheduled: false, live_sessions: 1 });
    const request = await db.query<{ status: string }>(
      `SELECT status FROM public_deletion_requests
       WHERE verification_token_hash = encode(digest($1, 'sha256'), 'hex')`,
      [token]
    );
    expect(request.rows[0]!.status).toBe('cancelled');
  });

  it('refuses a request from before requests named their account', async () => {
    const runner = await makeAccount();
    const token = randomBytes(32).toString('base64url');
    await db.query(
      `INSERT INTO public_deletion_requests (email, verification_token_hash, expires_at)
       VALUES (lower($1), $2, now() + interval '1 day')`,
      [runner.email, createHash('sha256').update(token).digest('hex')]
    );

    expect((await confirm(token)).statusCode).toBe(400);
    expect(await accountState(runner.id)).toEqual({ scheduled: false, live_sessions: 1 });
    await db.query('DELETE FROM public_deletion_requests WHERE email = lower($1)', [runner.email]);
  });
});

describe('the PostGIS gate', () => {
  it('is open in CI', () => {
    expect(() => requirePostgisInCi()).not.toThrow();
  });
});
