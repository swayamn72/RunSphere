import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Database } from '@runsphere/db';
import { buildApp } from './app.js';
import { createAccessToken, hashPassword } from './auth.js';
import type { GoogleIdentity } from './google-id-token.js';

/**
 * ADR-0012: in-app erasure needs the current password, signs every device out
 * at once, and a pending erasure cannot be undone by signing back in. The web
 * pages are the Play-required public path and must never delete on a GET.
 */

const SECRET = 'account-deletion-test-secret';
const ME = '00000000-0000-4000-8000-0000000000e1';
const PASSWORD = 'correct horse battery staple';
let passwordHash: string;

beforeAll(async () => {
  passwordHash = await hashPassword(PASSWORD);
});

const GOOGLE_SUBJECT = 'google-subject-e1';

const fakeDatabase = (
  options: { accountExists?: boolean; googleOnly?: boolean; googleLinked?: boolean } = {}
) => {
  const calls: { sql: string; values: readonly unknown[] | undefined }[] = [];
  const query = vi.fn(async (sql: string, values?: readonly unknown[]) => {
    calls.push({ sql, values });
    if (sql.includes('SELECT account.password_hash'))
      return {
        rows:
          options.accountExists === false
            ? []
            : [
                {
                  password_hash: options.googleOnly ? null : passwordHash,
                  google_subject: options.googleOnly || options.googleLinked ? GOOGLE_SUBJECT : null
                }
              ]
      };
    return { rows: [] };
  });
  const client = { query, release: vi.fn() };
  return {
    query,
    calls,
    connect: vi.fn(async () => client),
    end: vi.fn(async () => undefined),
    database(): Database {
      return this as unknown as Database;
    }
  };
};

const apps: ReturnType<typeof buildApp>[] = [];
afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.close()));
});

/** A stand-in for Google's checks: `good:<sub>:<age seconds>` is a valid token. */
const fakeGoogle = async (idToken: string): Promise<GoogleIdentity | undefined> => {
  const [kind, subject, age] = idToken.split(':');
  if (kind !== 'good' || !subject) return undefined;
  return {
    subject,
    email: 'runner@example.test',
    issuedAt: Math.floor(Date.now() / 1000) - Number(age ?? 0),
    authoritative: true
  };
};
const googleToken = (subject: string, ageSeconds = 0) =>
  `good:${subject}:${ageSeconds}`.padEnd(24, '-');

const appWith = (db: ReturnType<typeof fakeDatabase>) => {
  const app = buildApp({ db: db.database(), authSecret: SECRET, googleIdTokens: fakeGoogle });
  apps.push(app);
  return app;
};

const auth = { authorization: `Bearer ${createAccessToken(ME, SECRET)}` };

const deleteAccount = (db: ReturnType<typeof fakeDatabase>, payload?: Record<string, unknown>) =>
  appWith(db).inject({
    method: 'DELETE',
    url: '/v1/account',
    headers: auth,
    ...(payload ? { payload } : {})
  });

describe('DELETE /v1/account', () => {
  it('schedules erasure, revokes every session, and stops shares when the password matches', async () => {
    const db = fakeDatabase();
    const response = await deleteAccount(db, { password: PASSWORD });

    expect(response.statusCode).toBe(202);
    expect(response.json()).toEqual({ status: 'scheduled' });
    const sql = db.calls.map((call) => call.sql).join('\n');
    expect(sql).toContain('deletion_requested_at');
    expect(sql).toContain('UPDATE refresh_token_families SET revoked_at');
    expect(sql).toContain('UPDATE safety_share_sessions');
    expect(sql).toContain('account_deletion.requested');
    expect(sql).toContain('COMMIT');
  });

  it('refuses a wrong password and changes nothing', async () => {
    const db = fakeDatabase();
    const response = await deleteAccount(db, { password: 'not the password' });

    expect(response.statusCode).toBe(403);
    expect(db.calls.some((call) => call.sql.includes('deletion_requested_at'))).toBe(false);
  });

  it('refuses a request with no password at all', async () => {
    const db = fakeDatabase();
    const response = await deleteAccount(db);

    expect(response.statusCode).toBe(400);
    expect(db.calls.some((call) => call.sql.includes('deletion_requested_at'))).toBe(false);
  });

  it('requires a valid bearer token', async () => {
    const db = fakeDatabase();
    // Missing header: rejected by the header schema, as on every route.
    const missing = await appWith(db).inject({
      method: 'DELETE',
      url: '/v1/account',
      payload: { password: PASSWORD }
    });
    expect(missing.statusCode).toBe(400);
    // Forged token: rejected by the handler.
    const forged = await appWith(db).inject({
      method: 'DELETE',
      url: '/v1/account',
      headers: { authorization: `Bearer ${createAccessToken(ME, 'some-other-secret')}` },
      payload: { password: PASSWORD }
    });
    expect(forged.statusCode).toBe(401);
    expect(db.calls).toHaveLength(0);
  });

  it('never matches a password against an account that has none', async () => {
    const db = fakeDatabase({ googleOnly: true });
    const response = await deleteAccount(db, { password: PASSWORD });

    expect(response.statusCode).toBe(403);
    expect(db.calls.some((call) => call.sql.includes('deletion_requested_at'))).toBe(false);
  });

  describe('with a fresh Google sign-in instead of a password (ADR-0018)', () => {
    it('schedules erasure for the linked Google account', async () => {
      const db = fakeDatabase({ googleOnly: true });
      const response = await deleteAccount(db, { googleIdToken: googleToken(GOOGLE_SUBJECT) });

      expect(response.statusCode).toBe(202);
      expect(db.calls.map((call) => call.sql).join('\n')).toContain('deletion_requested_at');
    });

    it.each([
      ['a different Google account', { googleOnly: true }, googleToken('someone-else')],
      ['a sign-in older than ten minutes', { googleOnly: true }, googleToken(GOOGLE_SUBJECT, 900)],
      ['a token Google would not accept', { googleOnly: true }, 'bad-token-that-fails-checks'],
      ['an account with no Google link', {}, googleToken(GOOGLE_SUBJECT)]
    ])('refuses %s and changes nothing', async (_label, options, token) => {
      const db = fakeDatabase(options);
      const response = await deleteAccount(db, { googleIdToken: token });

      expect(response.statusCode).toBe(403);
      expect(db.calls.some((call) => call.sql.includes('deletion_requested_at'))).toBe(false);
    });

    it('accepts Google for an account that also has a password', async () => {
      const db = fakeDatabase({ googleLinked: true });
      const response = await deleteAccount(db, { googleIdToken: googleToken(GOOGLE_SUBJECT) });

      expect(response.statusCode).toBe(202);
    });
  });

  it('answers 401 for an account that is already gone', async () => {
    const db = fakeDatabase({ accountExists: false });
    const response = await deleteAccount(db, { password: PASSWORD });

    expect(response.statusCode).toBe(401);
  });
});

describe('POST /v1/auth/login during a pending erasure', () => {
  it('only looks up accounts with no erasure requested', async () => {
    const db = fakeDatabase();
    const response = await appWith(db).inject({
      method: 'POST',
      url: '/v1/auth/login',
      payload: { email: 'runner@example.test', password: PASSWORD }
    });

    // The fake returns no rows for the login lookup, exactly as the real
    // filter would for a pending erasure: the generic failure, nothing more.
    expect(response.statusCode).toBe(401);
    const lookup = db.calls.find((call) =>
      call.sql.includes('SELECT id, password_hash FROM accounts')
    );
    expect(lookup?.sql).toContain('deletion_requested_at IS NULL');
    expect(lookup?.sql).toContain('deleted_at IS NULL');
  });
});

describe('public deletion pages', () => {
  it.each(['/account/delete', '/confirm-deletion?token=abc'])(
    '%s is a self-contained page that touches no data on GET',
    async (url) => {
      const db = fakeDatabase();
      const response = await appWith(db).inject({ method: 'GET', url });

      expect(response.statusCode).toBe(200);
      expect(response.headers['content-type']).toContain('text/html');
      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.headers['content-security-policy']).toContain("default-src 'none'");
      expect(response.body).not.toMatch(/<script[^>]+src=|<link[^>]+href=|https?:\/\//);
      expect(db.calls).toHaveLength(0);
    }
  );

  it('confirms only from a button press, posting the token in the body', async () => {
    const response = await appWith(fakeDatabase()).inject({
      method: 'GET',
      url: '/confirm-deletion?token=abc'
    });

    expect(response.body).toContain("addEventListener('click'");
    expect(response.body).toContain('/v1/account/deletion-request/complete');
    expect(response.body).toContain('JSON.stringify({ token })');
  });
});
