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
import { EMAIL_CHANGES_PER_DAY } from './account-routes.js';

/**
 * Moving an account to a new address hands over password reset, so it is
 * guarded like erasure: the password is checked, only the latest request can
 * complete, a password reset cancels a pending move, a day's requests are
 * capped, and a confirmation that fails leaves its link usable.
 *
 * Emailed tokens are stored hashed, so the tests set a known token on the row.
 */

const enabled = postgisIntegrationEnabled();
const describePostgis = enabled ? describe : describe.skip;
const db = createDatabase(defaultDatabaseUrl(process.env));
const app = buildApp({ db, authSecret: 'email-change-integration-secret' });
const PASSWORD = 'a-safe-pilot-password';

beforeAll(async () => {
  if (enabled) await migrate(db);
});
afterAll(async () => {
  await app.close();
  await db.end();
});

let nextClient = 0;
const remoteAddress = () => `198.51.100.${(nextClient += 1) % 250}`;
const address = () => `change-${randomUUID()}@example.test`;
const knownToken = () => randomBytes(32).toString('base64url');
const sha = (value: string) => createHash('sha256').update(value).digest('hex');

const register = async (email = address()) => {
  const response = await app.inject({
    method: 'POST',
    url: '/v1/auth/register',
    remoteAddress: remoteAddress(),
    payload: { email, password: PASSWORD, dateOfBirth: '1990-01-01', policyVersion: 'm2' }
  });
  expect(response.statusCode).toBe(201);
  const { accessToken } = response.json() as { accessToken: string };
  const id = (await db.query<{ id: string }>('SELECT id FROM accounts WHERE email = $1', [email]))
    .rows[0]!.id;
  return { id, email, accessToken };
};

const requestChange = (accessToken: string, payload: Record<string, unknown>) =>
  app.inject({
    method: 'POST',
    url: '/v1/account/email-change',
    headers: { authorization: `Bearer ${accessToken}` },
    payload
  });

/** The latest request's id, with a token the test knows set on it. */
const armLatest = async (accountId: string) => {
  const token = knownToken();
  const row = await db.query<{ id: string }>(
    `UPDATE email_change_requests SET token_hash = $2
     WHERE id = (SELECT id FROM email_change_requests WHERE account_id = $1
       ORDER BY created_at DESC LIMIT 1)
     RETURNING id`,
    [accountId, sha(token)]
  );
  return { id: row.rows[0]!.id, token };
};

const complete = (token: string) =>
  app.inject({ method: 'POST', url: '/v1/account/email-change/complete', payload: { token } });

const resetLink = async (accountId: string) => {
  const token = knownToken();
  await db.query(
    `INSERT INTO password_reset_tokens (account_id, token_hash, expires_at)
     VALUES ($1, $2, now() + interval '1 hour')`,
    [accountId, sha(token)]
  );
  return token;
};

const completeReset = (token: string) =>
  app.inject({
    method: 'POST',
    url: '/v1/account/password-reset/complete',
    payload: { token, newPassword: 'a-brand-new-password' }
  });

const statusOf = async (requestId: string) =>
  (
    await db.query<{ status: string }>('SELECT status FROM email_change_requests WHERE id = $1', [
      requestId
    ])
  ).rows[0]?.status;

describePostgis('Email change is guarded like erasure', () => {
  it('needs the current password', async () => {
    requirePostgisInCi();
    const account = await register();
    const target = address();

    expect((await requestChange(account.accessToken, { newEmail: target })).statusCode).toBe(400);
    expect(
      (await requestChange(account.accessToken, { newEmail: target, password: 'not-it-at-all' }))
        .statusCode
    ).toBe(403);
    expect(
      (await requestChange(account.accessToken, { newEmail: target, password: PASSWORD }))
        .statusCode
    ).toBe(202);
  });

  it('lets only the latest request complete', async () => {
    requirePostgisInCi();
    const account = await register();
    await requestChange(account.accessToken, { newEmail: address(), password: PASSWORD });
    const first = await armLatest(account.id);
    await requestChange(account.accessToken, { newEmail: address(), password: PASSWORD });

    expect(await statusOf(first.id)).toBe('cancelled');
    expect((await complete(first.token)).statusCode).toBe(400);
  });

  it('cancels every other pending move once one completes', async () => {
    requirePostgisInCi();
    const account = await register();
    await requestChange(account.accessToken, { newEmail: address(), password: PASSWORD });
    const first = await armLatest(account.id);
    // Two requests in flight at once can both stay pending; stand one in directly.
    const second = await db.query<{ id: string }>(
      `INSERT INTO email_change_requests (account_id, old_email, new_email, token_hash, expires_at)
       VALUES ($1, $2, $3, $4, now() + interval '1 day') RETURNING id`,
      [account.id, account.email, address(), sha(knownToken())]
    );

    expect((await complete(first.token)).statusCode).toBe(204);
    expect(await statusOf(second.rows[0]!.id)).toBe('cancelled');
  });

  it('cancels a pending move when the password is reset', async () => {
    requirePostgisInCi();
    const account = await register();
    const attacker = address();
    await requestChange(account.accessToken, { newEmail: attacker, password: PASSWORD });
    const pending = await armLatest(account.id);

    const reset = await completeReset(await resetLink(account.id));
    expect(reset.statusCode).toBe(204);

    expect(await statusOf(pending.id)).toBe('cancelled');
    expect((await complete(pending.token)).statusCode).toBe(400);
    const email = await db.query<{ email: string }>('SELECT email FROM accounts WHERE id = $1', [
      account.id
    ]);
    expect(email.rows[0]?.email).toBe(account.email);
  });

  it('spends reset links that were sent to the original address', async () => {
    const account = await register();
    const oldLink = await resetLink(account.id);
    const newEmail = address();
    expect(
      (await requestChange(account.accessToken, { newEmail, password: PASSWORD })).statusCode
    ).toBe(202);

    expect((await complete((await armLatest(account.id)).token)).statusCode).toBe(204);
    expect((await completeReset(oldLink)).statusCode).toBe(400);
    expect((await completeReset(await resetLink(account.id))).statusCode).toBe(204);
  });

  it('accepts only one of two reset links used concurrently', async () => {
    const account = await register();
    const first = await resetLink(account.id);
    const second = await resetLink(account.id);

    const responses = await Promise.all([completeReset(first), completeReset(second)]);
    expect(responses.map((response) => response.statusCode).sort()).toEqual([204, 400]);
  });

  it(`caps requests at ${EMAIL_CHANGES_PER_DAY} a day`, async () => {
    requirePostgisInCi();
    const account = await register();
    for (let sent = 0; sent < EMAIL_CHANGES_PER_DAY; sent += 1)
      expect(
        (await requestChange(account.accessToken, { newEmail: address(), password: PASSWORD }))
          .statusCode
      ).toBe(202);
    expect(
      (await requestChange(account.accessToken, { newEmail: address(), password: PASSWORD }))
        .statusCode
    ).toBe(429);
  });

  it('keeps the link usable when the address was taken meanwhile', async () => {
    requirePostgisInCi();
    const account = await register();
    const wanted = address();
    await requestChange(account.accessToken, { newEmail: wanted, password: PASSWORD });
    const pending = await armLatest(account.id);
    const squatter = await register(wanted);

    expect((await complete(pending.token)).statusCode).toBe(409);
    expect(await statusOf(pending.id)).toBe('pending');

    // Once the address is free again, the same link finishes the move.
    await db.query(`UPDATE accounts SET email = $2 WHERE id = $1`, [squatter.id, address()]);
    expect((await complete(pending.token)).statusCode).toBe(204);
    const moved = await db.query<{ email: string }>('SELECT email FROM accounts WHERE id = $1', [
      account.id
    ]);
    expect(moved.rows[0]?.email).toBe(wanted);
  });
});
