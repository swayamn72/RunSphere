import { afterEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import type { Database } from '@runsphere/db';
import type * as AuthModule from './auth.js';

/**
 * R6: login must cost the same whether or not the address has an account, so
 * response time does not reveal who is registered. Counted, not timed: a wall
 * clock test would be flaky, and the cost is the argon2 verification.
 */
const verifications = vi.hoisted(() => ({ count: 0 }));
vi.mock('./auth.js', async (importOriginal) => {
  const actual = await importOriginal<typeof AuthModule>();
  return {
    ...actual,
    verifyPassword: async (hash: string, password: string) => {
      verifications.count += 1;
      return actual.verifyPassword(hash, password);
    }
  };
});

const { buildApp } = await import('./app.js');
const { hashPassword } = await import('./auth.js');
const { MAX_LIVE_EMAIL_LINKS } = await import('./auth-routes.js');

const apps: ReturnType<typeof buildApp>[] = [];
afterEach(async () => {
  verifications.count = 0;
  await Promise.all(apps.splice(0).map((app) => app.close()));
});

const appWithAccount = (
  account?: { id: string; password_hash: string },
  inspect?: (sql: string, params: unknown[]) => void
) => {
  const query = vi.fn(async (sql: string, params: unknown[] = []) => {
    inspect?.(sql, params);
    if (sql.includes('SELECT id, password_hash FROM accounts'))
      return { rows: account ? [account] : [] };
    if (sql.includes('INSERT INTO password_reset_tokens'))
      return { rows: account ? [{ id: account.id }] : [] };
    if (sql.includes('INSERT INTO refresh_token_families'))
      return { rows: [{ id: '00000000-0000-4000-8000-000000000002' }] };
    // The reset looks the token's owner up first, to lock the account before
    // spending the token (the order an email change takes them in).
    if (sql.includes('SELECT account_id FROM password_reset_tokens'))
      return { rows: account ? [{ account_id: account.id }] : [] };
    if (sql.includes('UPDATE password_reset_tokens'))
      return { rows: account ? [{ account_id: account.id }] : [] };
    return { rows: [] };
  });
  const db = {
    query,
    connect: vi.fn(async () => ({ query, release: vi.fn() })),
    end: vi.fn()
  } as unknown as Database;
  const app = buildApp({ db, authSecret: 'login-timing-test-secret' });
  apps.push(app);
  return app;
};

const login = (app: ReturnType<typeof buildApp>, email: string, password: string) =>
  app.inject({
    method: 'POST',
    url: '/v1/auth/login',
    remoteAddress: `198.18.0.${Math.floor(Math.random() * 250) + 1}`,
    payload: { email, password }
  });

describe('login timing (R6)', () => {
  it('runs one argon2 verification for an unknown address, the same as for a wrong password', async () => {
    const unknown = await login(appWithAccount(), 'nobody@example.test', 'whatever-password');
    expect(unknown.statusCode).toBe(401);
    const forUnknown = verifications.count;

    verifications.count = 0;
    const hash = await hashPassword('the-real-password');
    const wrong = await login(
      appWithAccount({ id: '00000000-0000-4000-8000-000000000001', password_hash: hash }),
      'runner@example.test',
      'not-the-password'
    );
    expect(wrong.statusCode).toBe(401);

    expect(forUnknown).toBe(1);
    expect(verifications.count).toBe(1);
    expect(unknown.json()).toEqual(wrong.json());
  });

  it('checks username sign-in with the same generic failure and password verification', async () => {
    const inspect = vi.fn();
    const app = appWithAccount(undefined, inspect);
    const response = await app.inject({
      method: 'POST',
      url: '/v1/auth/login',
      payload: { username: '@Maya_Runs', password: 'incorrect-password' }
    });

    expect(response.statusCode).toBe(401);
    expect(inspect).toHaveBeenCalledWith(expect.stringContaining('lower(username)'), ['maya_runs']);
    expect(verifications.count).toBe(1);
  });

  it('issues a session after a successful username sign-in', async () => {
    const app = appWithAccount({
      id: '00000000-0000-4000-8000-000000000001',
      password_hash: await hashPassword('the-real-password')
    });
    const response = await app.inject({
      method: 'POST',
      url: '/v1/auth/login',
      payload: { username: 'maya_runs', password: 'the-real-password' }
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      accessToken: expect.any(String),
      refreshToken: expect.any(String)
    });
  });

  it('queues the same password reset by username without disclosing account existence', async () => {
    const inspect = vi.fn();
    const existing = appWithAccount({ id: 'account', password_hash: 'unused' }, inspect);
    const unknown = appWithAccount();
    const reset = (app: ReturnType<typeof buildApp>, username: string) =>
      app.inject({
        method: 'POST',
        url: '/v1/account/password-reset',
        payload: { username }
      });
    const known = await reset(existing, '@Maya_Runs');
    const missing = await reset(unknown, 'unknown_runner');
    expect(known.statusCode).toBe(202);
    expect(missing.statusCode).toBe(202);
    expect(known.json()).toEqual(missing.json());
    expect(inspect).toHaveBeenCalledWith(expect.stringContaining('lower(username)'), [
      expect.stringMatching(/^[0-9a-f]{64}$/),
      '1 hour',
      'maya_runs',
      MAX_LIVE_EMAIL_LINKS
    ]);
  });

  it('consumes the reset token, spends the other links, revokes the old sessions and cancels a pending email move, in one transaction', async () => {
    const accountId = '00000000-0000-4000-8000-000000000001';
    const token = 'test-code'.repeat(5);
    const inspect = vi.fn();
    const app = appWithAccount({ id: accountId, password_hash: 'unused' }, inspect);
    const response = await app.inject({
      method: 'POST',
      url: '/v1/account/password-reset/complete',
      payload: { token, newPassword: 'the-new-password' }
    });

    expect(response.statusCode).toBe(204);
    expect(inspect).toHaveBeenCalledWith(expect.stringContaining('UPDATE password_reset_tokens'), [
      createHash('sha256').update(token).digest('hex')
    ]);
    // The token's owner is locked before the token is spent (B61), so two
    // resets, or a reset and an email change, queue instead of deadlocking.
    expect(inspect.mock.calls.map(([sql]) => sql.split(/\s+/).slice(0, 2).join(' '))).toEqual([
      'BEGIN',
      'SELECT account_id',
      'SELECT id',
      'UPDATE password_reset_tokens',
      // Every other reset link of the account is spent with it.
      'UPDATE password_reset_tokens',
      'UPDATE accounts',
      'UPDATE refresh_token_families',
      'UPDATE email_change_requests',
      'INSERT INTO',
      'COMMIT'
    ]);
  });
});

describe('per-account sign-in limit (B31)', () => {
  const attempt = (app: ReturnType<typeof buildApp>, address: number, body: object) =>
    app.inject({
      method: 'POST',
      url: '/v1/auth/login',
      // A new address every time: the per-address limit never applies here.
      remoteAddress: `198.19.${Math.floor(address / 250)}.${(address % 250) + 1}`,
      payload: body
    });

  it('stops guessing one account from many addresses, by email or username alike', async () => {
    const email = 'limited-runner@example.test';
    const app = appWithAccount({
      id: '00000000-0000-4000-8000-00000000b031',
      password_hash: await hashPassword('the-right-password')
    });
    for (let address = 0; address < 19; address += 1)
      expect((await attempt(app, address, { email, password: 'wrong-guess' })).statusCode).toBe(
        401
      );
    // The twentieth failure arrives by username; it counts against the same account.
    expect(
      (await attempt(app, 19, { username: 'limited_runner', password: 'wrong-guess' })).statusCode
    ).toBe(401);

    verifications.count = 0;
    const blocked = await attempt(app, 20, { email, password: 'the-right-password' });
    expect(blocked.statusCode).toBe(429);
    // Refused before any password check, so a blocked guess costs no argon2 work.
    expect(verifications.count).toBe(0);
  });

  it('never counts a correct sign-in against the account', async () => {
    const email = 'regular-runner@example.test';
    const app = appWithAccount({
      id: '00000000-0000-4000-8000-00000000b032',
      password_hash: await hashPassword('the-right-password')
    });
    for (let address = 0; address < 25; address += 1)
      expect(
        (await attempt(app, 500 + address, { email, password: 'the-right-password' })).statusCode
      ).toBe(200);
  });
});

describe('per-account limit survives a flood of made-up identifiers', () => {
  it('keeps a real account locked while unknown names fill the shared map', async () => {
    const { ACCOUNT_LOGIN_FAILURE_LIMIT, accountLoginLimited, recordFailedLogin } =
      await import('./auth-routes.js');
    const account = 'login-account:00000000-0000-4000-8000-00000000f100';
    for (let failure = 0; failure < ACCOUNT_LOGIN_FAILURE_LIMIT; failure += 1)
      recordFailedLogin(account, true);
    expect(accountLoginLimited(account, true)).toBe(true);

    // More unknown identifiers than the shared map holds: its oldest entries
    // are evicted, and before the split the account's count went with them.
    for (let guess = 0; guess < 10_050; guess += 1)
      recordFailedLogin(`login-account:nobody-${guess}`, false);

    expect(accountLoginLimited(account, true)).toBe(true);
  });
});
