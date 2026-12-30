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
import { createTestApple } from './apple-test-double.js';

/**
 * ADR-0035 against real PostgreSQL, with real token checks and a stand-in
 * Apple (`apple-test-double.ts`): sign-up, sign-in, linking, proving an
 * account with no password, and the sealed token kept for revoking.
 */

const enabled = postgisIntegrationEnabled();
const describePostgis = enabled ? describe : describe.skip;
const db = createDatabase(defaultDatabaseUrl(process.env));
let apple: Awaited<ReturnType<typeof createTestApple>>;
let app: ReturnType<typeof buildApp>;

beforeAll(async () => {
  apple = await createTestApple();
  app = buildApp({ db, authSecret: 'apple-sign-in-integration-secret', apple: apple.auth });
  if (enabled) await migrate(db);
}, 120_000);
afterAll(async () => {
  await app.close();
  await db.end();
});

let nextClient = 0;
const remoteAddress = () => `203.0.113.${(nextClient += 1)}`;
const newUser = (domain = 'icloud.com') => {
  const id = randomUUID();
  return { subject: `apple-${id}`, email: `apple-${id}@${domain}` };
};
const post = (url: string, payload: Record<string, unknown>) =>
  app.inject({ method: 'POST', url, remoteAddress: remoteAddress(), payload });
const signIn = (payload: Record<string, unknown>) => post('/v1/auth/apple', payload);
const stored = async (subject: string) =>
  (
    await db.query<{ account_id: string; sealed_refresh_token: Buffer | null }>(
      `SELECT account_id, sealed_refresh_token FROM account_identities
       WHERE provider = 'apple' AND provider_subject = $1`,
      [subject]
    )
  ).rows[0];
const signUp = async (user: { subject: string; email: string }) => {
  const response = await signIn({ ...(await apple.signIn(user)), dateOfBirth: '1990-01-01' });
  expect(response.statusCode).toBe(201);
  return { authorization: `Bearer ${(response.json() as { accessToken: string }).accessToken}` };
};

describePostgis('Sign in with Apple (ADR-0035)', () => {
  it('asks for details, creates the account with the grant, then signs it in', async () => {
    requirePostgisInCi();
    const user = newUser('privaterelay.appleid.com');
    const signed = await apple.signIn(user);

    const first = await signIn(signed);
    expect(first.statusCode).toBe(428);
    expect(await stored(user.subject)).toBeUndefined();
    const { grant } = first.json() as { grant: string };

    // The code is spent by now, as it is after five minutes: the grant stands in.
    const { authorizationCode: code, ...rest } = signed;
    const created = await signIn({ ...rest, grant, dateOfBirth: '1990-01-01' });
    expect(created.statusCode).toBe(201);
    const link = (await stored(user.subject))!;
    expect(apple.service.openToken(user.subject, link.sealed_refresh_token!)).toBe(
      `refresh-${code}`
    );
    const { accessToken } = created.json() as { accessToken: string };
    const identity = await app.inject({
      method: 'GET',
      url: '/v1/account/identity',
      headers: { authorization: `Bearer ${accessToken}` }
    });
    expect(identity.json()).toMatchObject({
      hasPassword: false,
      googleLinked: false,
      appleLinked: true
    });
    const exported = await app.inject({
      method: 'GET',
      url: '/v1/account/export',
      headers: { authorization: `Bearer ${accessToken}` }
    });
    expect(exported.statusCode).toBe(200);
    expect(
      (exported.json() as { data: { account: Record<string, unknown> } }).data.account
    ).toMatchObject({ appleSignInLinkedAt: expect.any(String), googleSignInLinkedAt: null });

    // Coming back: the newest token replaces the old one.
    const again = await apple.signIn(user);
    expect((await signIn(again)).statusCode).toBe(200);
    const renewed = (await stored(user.subject))!;
    expect(renewed.account_id).toBe(link.account_id);
    expect(apple.service.openToken(user.subject, renewed.sealed_refresh_token!)).toBe(
      `refresh-${again.authorizationCode}`
    );
  });

  it('still signs a known runner in while Apple’s token service is down, keeping the old token', async () => {
    const user = newUser();
    await signUp(user);
    const before = (await stored(user.subject))!.sealed_refresh_token;
    const signed = await apple.signIn(user);
    apple.state.down = true;
    const response = await signIn(signed);
    apple.state.down = false;
    expect(response.statusCode).toBe(200);
    expect((await stored(user.subject))!.sealed_refresh_token).toEqual(before);
  });

  it('links an existing account only when it is verified and Apple runs the mailbox', async () => {
    const register = async (email: string) => {
      const response = await post('/v1/auth/register', {
        email,
        password: 'a-safe-pilot-password',
        dateOfBirth: '1990-01-01',
        policyVersion: 'm2'
      });
      expect(response.statusCode).toBe(201);
    };
    const verify = (email: string) =>
      db.query(
        `UPDATE accounts SET email_verified_at = now(), email_verification_status = 'verified'
         WHERE email = $1`,
        [email]
      );
    const user = newUser();
    await register(user.email);
    expect((await signIn(await apple.signIn(user))).statusCode).toBe(409);
    await verify(user.email);
    expect((await signIn(await apple.signIn(user))).statusCode).toBe(200);
    expect((await stored(user.subject))!.sealed_refresh_token).not.toBeNull();

    // A different Apple account with the same address can't take it over.
    const other = await signIn(await apple.signIn({ ...user, subject: `other-${user.subject}` }));
    expect(other.statusCode).toBe(409);
    expect(other.json()).toEqual({
      message: 'This account uses a different Apple account. Sign in with that one.'
    });

    const gmail = newUser('gmail.com');
    await register(gmail.email);
    await verify(gmail.email);
    expect((await signIn(await apple.signIn(gmail))).statusCode).toBe(409);
    expect(await stored(gmail.subject)).toBeUndefined();
  });

  it('proves an account with no password by a fresh sign-in to the same Apple account', async () => {
    const user = newUser();
    const headers = await signUp(user);
    const remove = async (person: typeof user, claims = {}) => {
      const signed = await apple.signIn(person, claims);
      return app.inject({
        method: 'DELETE',
        url: '/v1/account',
        headers,
        payload: { appleIdentityToken: signed.identityToken, appleNonce: signed.nonce }
      });
    };
    expect((await remove(newUser())).statusCode).toBe(403);
    const stale = { iat: Math.floor(Date.now() / 1000) - 11 * 60 };
    expect((await remove(user, stale)).statusCode).toBe(403);

    const change = await apple.signIn(user);
    const moved = await app.inject({
      method: 'POST',
      url: '/v1/account/email-change',
      headers,
      payload: {
        newEmail: `new-${randomUUID()}@example.test`,
        appleIdentityToken: change.identityToken,
        appleNonce: change.nonce
      }
    });
    expect(moved.statusCode).toBe(202);

    expect((await remove(user)).statusCode).toBe(202);
    // Pending erasure: Apple sign-in answers like any failed sign-in.
    expect((await signIn(await apple.signIn(user))).statusCode).toBe(401);
  });

  it('never stores a token beside a Google link', async () => {
    const user = newUser();
    await signUp(user);
    const { account_id: accountId } = (await stored(user.subject))!;
    await expect(
      db.query(
        `INSERT INTO account_identities
           (account_id, provider, provider_subject, sealed_refresh_token)
         VALUES ($1, 'google', $2, '\\x00')`,
        [accountId, randomUUID()]
      )
    ).rejects.toThrow(/token_is_apple/);
  });
});
