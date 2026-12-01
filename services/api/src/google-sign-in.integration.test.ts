import { randomUUID } from 'node:crypto';
import {
  createDatabase,
  defaultDatabaseUrl,
  migrate,
  postgisIntegrationEnabled,
  requirePostgisInCi
} from '@runsphere/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from './app.js';
import type { GoogleIdentity } from './google-id-token.js';

/**
 * ADR-0018 against real PostgreSQL: Google sign-up, sign-in, linking an
 * existing verified account, refusing an unverified one, a Google-only
 * account's password login and deletion, and erasure removing the link.
 * Google's checks are faked: `google|<sub>|<email>` is a good token.
 */

const enabled = postgisIntegrationEnabled();
const describePostgis = enabled ? describe : describe.skip;
const db = createDatabase(defaultDatabaseUrl(process.env));
const fakeGoogle = async (idToken: string): Promise<GoogleIdentity | undefined> => {
  const [kind, subject, email] = idToken.split('|');
  if (kind !== 'google' || !subject || !email) return undefined;
  return { subject, email, issuedAt: Math.floor(Date.now() / 1000), authoritative: true };
};
const app = buildApp({
  db,
  authSecret: 'google-sign-in-integration-secret',
  googleIdTokens: fakeGoogle
});

beforeAll(async () => {
  if (enabled) await migrate(db);
});
afterAll(async () => {
  await app.close();
  await db.end();
});

let nextClient = 0;
const remoteAddress = () => `198.51.100.${(nextClient += 1)}`;
const newGoogleUser = () => {
  const id = randomUUID();
  return { subject: `sub-${id}`, email: `google-${id}@example.test` };
};
const tokenFor = (user: { subject: string; email: string }) =>
  `google|${user.subject}|${user.email}`;

const google = (payload: Record<string, unknown>) =>
  app.inject({ method: 'POST', url: '/v1/auth/google', remoteAddress: remoteAddress(), payload });

const accountIdFor = async (email: string) =>
  (await db.query<{ id: string }>('SELECT id FROM accounts WHERE email = $1', [email])).rows[0]?.id;

describePostgis('Sign in with Google (ADR-0018)', () => {
  it('creates an account on first sign-in, then signs the same account in', async () => {
    requirePostgisInCi();
    const user = newGoogleUser();

    const first = await google({ idToken: tokenFor(user) });
    expect(first.statusCode).toBe(428);
    expect(await accountIdFor(user.email)).toBeUndefined();

    const created = await google({ idToken: tokenFor(user), dateOfBirth: '1990-01-01' });
    expect(created.statusCode).toBe(201);
    const accountId = await accountIdFor(user.email);
    const account = await db.query<{
      password_hash: string | null;
      email_verification_status: string;
    }>('SELECT password_hash, email_verification_status FROM accounts WHERE id = $1', [accountId]);
    expect(account.rows[0]).toEqual({
      password_hash: null,
      email_verification_status: 'verified'
    });
    const { accessToken } = created.json() as { accessToken: string };
    const identity = await app.inject({
      method: 'GET',
      url: '/v1/account/identity',
      headers: { authorization: `Bearer ${accessToken}` }
    });
    expect(identity.json()).toMatchObject({ hasPassword: false, googleLinked: true });

    const again = await google({ idToken: tokenFor(user) });
    expect(again.statusCode).toBe(200);
    expect(await accountIdFor(user.email)).toBe(accountId);
  });

  it('turns away a password login for a Google-only account', async () => {
    requirePostgisInCi();
    const user = newGoogleUser();
    await google({ idToken: tokenFor(user), dateOfBirth: '1990-01-01' });

    const login = await app.inject({
      method: 'POST',
      url: '/v1/auth/login',
      remoteAddress: remoteAddress(),
      payload: { email: user.email, password: 'anything-at-all' }
    });
    expect(login.statusCode).toBe(401);
  });

  it('links an existing account only once its address is verified', async () => {
    requirePostgisInCi();
    const user = newGoogleUser();
    const registered = await app.inject({
      method: 'POST',
      url: '/v1/auth/register',
      remoteAddress: remoteAddress(),
      payload: {
        email: user.email,
        password: 'a-safe-pilot-password',
        dateOfBirth: '1990-01-01',
        policyVersion: 'm2'
      }
    });
    expect(registered.statusCode).toBe(201);

    const unverified = await google({ idToken: tokenFor(user) });
    expect(unverified.statusCode).toBe(409);

    await db.query(
      `UPDATE accounts SET email_verified_at = now(), email_verification_status = 'verified'
       WHERE email = $1`,
      [user.email]
    );
    const linked = await google({ idToken: tokenFor(user) });
    expect(linked.statusCode).toBe(200);
    const links = await db.query(
      `SELECT 1 FROM account_identities WHERE provider = 'google' AND provider_subject = $1`,
      [user.subject]
    );
    expect(links.rows).toHaveLength(1);

    // A second Google account with the same address cannot take it over.
    const other = await google({ idToken: `google|other-${user.subject}|${user.email}` });
    expect(other.statusCode).toBe(409);
  });

  it('deletes a Google-only account with a fresh Google sign-in, and the link cascades', async () => {
    requirePostgisInCi();
    const user = newGoogleUser();
    const created = await google({ idToken: tokenFor(user), dateOfBirth: '1990-01-01' });
    const { accessToken } = created.json() as { accessToken: string };
    const accountId = await accountIdFor(user.email);

    const deletion = await app.inject({
      method: 'DELETE',
      url: '/v1/account',
      headers: { authorization: `Bearer ${accessToken}` },
      payload: { googleIdToken: tokenFor(user) }
    });
    expect(deletion.statusCode).toBe(202);

    // Pending erasure: Google sign-in answers like any failed sign-in.
    const after = await google({ idToken: tokenFor(user) });
    expect(after.statusCode).toBe(401);

    expect(accountId).toBeDefined();
    // Erasure deletes the account row (ADR-0012), so the link must go with it.
    // The worker's erasure suite runs the real deletion; here, the rule itself.
    const rule = await db.query(
      `SELECT delete_rule FROM information_schema.referential_constraints
       WHERE constraint_name = 'account_identities_account_id_fkey'`
    );
    expect(rule.rows).toEqual([{ delete_rule: 'CASCADE' }]);
  });
});
