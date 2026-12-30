import { createHash, generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto';
import { createAppleSignIn, readAppleSignInConfig } from '@runsphere/application/apple-sign-in';
import { createLocalJWKSet, exportJWK, SignJWT, type JWTPayload } from 'jose';
import type { AppleAuth } from './apple-auth.js';
import { createAppleIdTokenVerifier } from './apple-id-token.js';

/**
 * A stand-in Apple for tests (ADR-0035). It signs real identity tokens with
 * its own key and answers the token service, single-use codes included, so
 * the checks under test are the real ones and only the network is not.
 */

export const TEST_CLIENT_ID = 'com.example.turfr';

export const createTestApple = async () => {
  const signing = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwk = { ...(await exportJWK(signing.publicKey)), kid: 'apple-test', alg: 'RS256' };
  const clientKey = generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).privateKey;
  const codes = new Map<string, string>();
  const revoked: string[] = [];
  const state = { down: false, exchanges: 0 };

  const fetcher = async (url: string | URL | Request, init?: RequestInit): Promise<Response> => {
    if (state.down) throw new TypeError('fetch failed');
    const form = new URLSearchParams(String(init?.body));
    if (String(url).endsWith('/auth/revoke')) {
      revoked.push(form.get('token')!);
      return new Response(null, { status: 200 });
    }
    state.exchanges += 1;
    const code = form.get('code')!;
    const subject = codes.get(code);
    codes.delete(code);
    if (!subject) return Response.json({ error: 'invalid_grant' }, { status: 400 });
    const claims = Buffer.from(JSON.stringify({ sub: subject })).toString('base64url');
    return Response.json({ refresh_token: `refresh-${code}`, id_token: `h.${claims}.s` });
  };

  const service = createAppleSignIn(
    readAppleSignInConfig({
      APPLE_TEAM_ID: 'TEAM123456',
      APPLE_KEY_ID: 'KEY1234567',
      APPLE_PRIVATE_KEY: clientKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
      APPLE_CLIENT_ID: TEST_CLIENT_ID,
      APPLE_TOKEN_KEY: randomBytes(32).toString('base64')
    })!,
    fetcher as typeof fetch
  );
  const auth: AppleAuth = {
    identityTokens: createAppleIdTokenVerifier(TEST_CLIENT_ID, createLocalJWKSet({ keys: [jwk] })),
    service
  };

  const identityToken = (claims: JWTPayload, key = signing.privateKey) => {
    const now = Math.floor(Date.now() / 1000);
    return new SignJWT({
      iss: 'https://appleid.apple.com',
      aud: TEST_CLIENT_ID,
      iat: now,
      exp: now + 24 * 3600,
      email_verified: true,
      ...claims
    })
      .setProtectedHeader({ alg: 'RS256', kid: 'apple-test' })
      .sign(key);
  };
  /** What the phone gets from one trip through Apple's sheet. */
  const signIn = async (user: { subject: string; email?: string }, claims: JWTPayload = {}) => {
    const nonce = randomUUID();
    const authorizationCode = `code-${randomUUID()}`;
    codes.set(authorizationCode, user.subject);
    return {
      identityToken: await identityToken({
        sub: user.subject,
        ...(user.email ? { email: user.email } : {}),
        nonce: createHash('sha256').update(nonce).digest('hex'),
        ...claims
      }),
      nonce,
      authorizationCode
    };
  };

  return { auth, service, signIn, identityToken, revoked, state };
};
