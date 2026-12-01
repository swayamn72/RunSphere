import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Database } from '@runsphere/db';
import { buildApp } from './app.js';
import type { GoogleIdentity } from './google-id-token.js';

/**
 * ADR-0018: one route signs in a linked Google account, links an existing
 * account only when its address is already verified, and otherwise creates an
 * account after the 18+ check. An account being erased stays gone (ADR-0012).
 * The PostGIS suite (`google-sign-in.integration.test.ts`) runs the real SQL.
 */

const SECRET = 'google-sign-in-test-secret';
const EXISTING = '00000000-0000-4000-8000-0000000000a1';
const CREATED = '00000000-0000-4000-8000-0000000000a2';

interface FakeState {
  linkedTo?: { id: string; withdrawn: boolean };
  sameEmail?: { id: string; email_verified: boolean; withdrawn: boolean };
  /** Which account holds the subject after a link insert that did nothing. */
  holder?: string;
  linkInsertConflicts?: boolean;
  suspended?: boolean;
}

const fakeDatabase = (state: FakeState = {}) => {
  const calls: string[] = [];
  const query = vi.fn(async (sql: string) => {
    calls.push(sql);
    if (sql.includes('FROM account_identities identity JOIN accounts account'))
      return { rows: state.linkedTo ? [state.linkedTo] : [] };
    if (sql.includes('FROM accounts WHERE lower(email) = lower($1)'))
      return { rows: state.sameEmail ? [state.sameEmail] : [] };
    if (sql.includes('ON CONFLICT DO NOTHING RETURNING id'))
      return { rows: state.linkInsertConflicts ? [] : [{ id: 'identity' }] };
    if (sql.includes('SELECT account_id FROM account_identities'))
      return { rows: state.holder ? [{ account_id: state.holder }] : [] };
    if (sql.includes('INSERT INTO accounts')) return { rows: [{ id: CREATED }] };
    if (sql.includes('INSERT INTO refresh_token_families'))
      return { rows: [{ id: '00000000-0000-4000-8000-0000000000f1' }] };
    if (sql.includes('FROM sanctions') && state.suspended)
      return {
        rows: [{ kind: 'account_suspension', statement: null, expires_at: null, revoked_at: null }]
      };
    return { rows: [] };
  });
  const db = {
    query,
    connect: vi.fn(async () => ({ query, release: vi.fn() })),
    end: vi.fn()
  } as unknown as Database;
  return { db, calls };
};

const google = async (idToken: string): Promise<GoogleIdentity | undefined> =>
  idToken.startsWith('good')
    ? {
        subject: 'google-sub-1',
        email: 'runner@example.test',
        issuedAt: Date.now() / 1000,
        // `good-other…`: a non-Gmail, non-Workspace address Google verified once.
        authoritative: !idToken.startsWith('good-other')
      }
    : undefined;

const apps: ReturnType<typeof buildApp>[] = [];
afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.close()));
});

const signIn = (
  db: Database,
  payload: Record<string, unknown>,
  verifier: typeof google | null = google
) => {
  const app = buildApp({
    db,
    authSecret: SECRET,
    ...(verifier ? { googleIdTokens: verifier } : {})
  });
  apps.push(app);
  // Its own address each time: sign-in allows 10 tries a minute per address.
  nextClient += 1;
  return app.inject({
    method: 'POST',
    url: '/v1/auth/google',
    remoteAddress: `198.51.100.${nextClient}`,
    payload
  });
};

let nextClient = 0;
const GOOD = 'good-google-id-token-000';

describe('POST /v1/auth/google', () => {
  it('is off until Google client ids are set', async () => {
    const { db } = fakeDatabase();
    const response = await signIn(db, { idToken: GOOD }, null);

    expect(response.statusCode).toBe(503);
  });

  it('refuses a token Google would not accept, and stores nothing', async () => {
    const { db, calls } = fakeDatabase();
    const response = await signIn(db, { idToken: 'bad-google-id-token-000' });

    expect(response.statusCode).toBe(401);
    expect(calls).toHaveLength(0);
  });

  it('signs a linked Google account in', async () => {
    const { db, calls } = fakeDatabase({ linkedTo: { id: EXISTING, withdrawn: false } });
    const response = await signIn(db, { idToken: GOOD });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toHaveProperty('accessToken');
    expect(calls.some((sql) => sql.includes('SET last_used_at = now()'))).toBe(true);
  });

  it('answers like a failed sign-in for an account being erased', async () => {
    const { db } = fakeDatabase({ linkedTo: { id: EXISTING, withdrawn: true } });
    const response = await signIn(db, { idToken: GOOD });

    expect(response.statusCode).toBe(401);
    expect(response.json()).toEqual({ message: 'Invalid sign-in details' });
  });

  it('tells a suspended account why', async () => {
    const { db } = fakeDatabase({
      linkedTo: { id: EXISTING, withdrawn: false },
      suspended: true
    });
    const response = await signIn(db, { idToken: GOOD });

    expect(response.statusCode).toBe(403);
  });

  it('links an existing account whose address is verified', async () => {
    const { db, calls } = fakeDatabase({
      sameEmail: { id: EXISTING, email_verified: true, withdrawn: false }
    });
    const response = await signIn(db, { idToken: GOOD });

    expect(response.statusCode).toBe(200);
    expect(calls.some((sql) => sql.includes('INSERT INTO account_identities'))).toBe(true);
    expect(calls.some((sql) => sql.includes('INSERT INTO accounts'))).toBe(false);
  });

  it('never links when Google is not the authority for the address', async () => {
    const { db, calls } = fakeDatabase({
      sameEmail: { id: EXISTING, email_verified: true, withdrawn: false }
    });
    const response = await signIn(db, { idToken: 'good-other-address-token' });

    expect(response.statusCode).toBe(409);
    expect(calls.some((sql) => sql.includes('INSERT INTO account_identities'))).toBe(false);
  });

  it('never links an account whose address is unverified', async () => {
    const { db, calls } = fakeDatabase({
      sameEmail: { id: EXISTING, email_verified: false, withdrawn: false }
    });
    const response = await signIn(db, { idToken: GOOD });

    expect(response.statusCode).toBe(409);
    expect(calls.some((sql) => sql.includes('INSERT INTO account_identities'))).toBe(false);
  });

  it('refuses when the account already uses a different Google account', async () => {
    const { db } = fakeDatabase({
      sameEmail: { id: EXISTING, email_verified: true, withdrawn: false },
      linkInsertConflicts: true
    });
    const response = await signIn(db, { idToken: GOOD });

    expect(response.statusCode).toBe(409);
  });

  it('asks for a date of birth before creating an account, and stores nothing', async () => {
    const { db, calls } = fakeDatabase();
    const response = await signIn(db, { idToken: GOOD });

    expect(response.statusCode).toBe(428);
    expect(response.json()).toMatchObject({ status: 'needs_details' });
    expect(calls.some((sql) => sql.includes('INSERT'))).toBe(false);
  });

  it('refuses anyone under 18', async () => {
    const { db, calls } = fakeDatabase();
    const response = await signIn(db, { idToken: GOOD, dateOfBirth: '2015-01-01' });

    expect(response.statusCode).toBe(400);
    expect(calls.some((sql) => sql.includes('INSERT'))).toBe(false);
  });

  it('creates a verified account with no password, linked to Google', async () => {
    const { db, calls } = fakeDatabase();
    const response = await signIn(db, { idToken: GOOD, dateOfBirth: '1990-01-01' });

    expect(response.statusCode).toBe(201);
    const sql = calls.join('\n');
    expect(sql).toContain('INSERT INTO accounts');
    expect(sql).toContain('INSERT INTO consent_history');
    expect(sql).toContain('INSERT INTO privacy_settings');
    expect(sql).toContain('INSERT INTO profiles');
    expect(sql).toContain('INSERT INTO account_identities');
    expect(sql).toContain('COMMIT');
  });
});
