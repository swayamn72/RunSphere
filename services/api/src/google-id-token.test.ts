import { beforeAll, describe, expect, it } from 'vitest';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type JWTPayload } from 'jose';
import {
  createGoogleIdTokenVerifier,
  GOOGLE_REAUTH_MAX_AGE_SECONDS,
  isFreshGoogleSignIn,
  type GoogleIdTokenVerifier
} from './google-id-token.js';

/**
 * ADR-0018: a Google ID token proves who is signing in only when it is signed
 * by Google, issued by Google, addressed to our own client id, unexpired, and
 * vouches for the address. Signed here with a local key standing in for
 * Google's published set.
 */

const CLIENT_ID = 'turfr-web.apps.googleusercontent.com';
let privateKey: CryptoKey;
let otherKey: CryptoKey;
let verify: GoogleIdTokenVerifier;

beforeAll(async () => {
  const pair = await generateKeyPair('RS256');
  privateKey = pair.privateKey;
  otherKey = (await generateKeyPair('RS256')).privateKey;
  const jwk = { ...(await exportJWK(pair.publicKey)), kid: 'google-test', alg: 'RS256' };
  verify = createGoogleIdTokenVerifier([CLIENT_ID], createLocalJWKSet({ keys: [jwk] }));
});

const token = (claims: JWTPayload = {}, options: { key?: CryptoKey; expiresIn?: string } = {}) =>
  new SignJWT({
    iss: 'https://accounts.google.com',
    aud: CLIENT_ID,
    sub: '109876543210',
    email: 'Runner@Example.test',
    email_verified: true,
    ...claims
  })
    .setProtectedHeader({ alg: 'RS256', kid: 'google-test' })
    .setIssuedAt()
    .setExpirationTime(options.expiresIn ?? '1h')
    .sign(options.key ?? privateKey);

describe('createGoogleIdTokenVerifier', () => {
  it('accepts a good token and keys it on the subject', async () => {
    const identity = await verify(await token());

    expect(identity).toMatchObject({
      subject: '109876543210',
      email: 'runner@example.test',
      authoritative: false
    });
  });

  it('treats Google as the authority only for Gmail and Workspace addresses', async () => {
    expect(await verify(await token({ email: 'Runner@Gmail.com' }))).toMatchObject({
      authoritative: true
    });
    expect(await verify(await token({ hd: 'example.test' }))).toMatchObject({
      authoritative: true
    });
  });

  it('accepts the bare issuer form Google also uses', async () => {
    expect(await verify(await token({ iss: 'accounts.google.com' }))).toBeDefined();
  });

  it.each([
    ['another app’s client id', { aud: 'someone-else.apps.googleusercontent.com' }],
    ['another issuer', { iss: 'https://evil.example' }],
    ['an unverified address', { email_verified: false }],
    ['no address', { email: undefined }]
  ])('refuses %s', async (_label, claims) => {
    expect(await verify(await token(claims))).toBeUndefined();
  });

  it('refuses an expired token', async () => {
    const expired = await new SignJWT({ email: 'r@example.test', email_verified: true })
      .setProtectedHeader({ alg: 'RS256', kid: 'google-test' })
      .setIssuer('https://accounts.google.com')
      .setAudience(CLIENT_ID)
      .setSubject('1')
      .setIssuedAt(Math.floor(Date.now() / 1000) - 7200)
      .setExpirationTime(Math.floor(Date.now() / 1000) - 3600)
      .sign(privateKey);
    expect(await verify(expired)).toBeUndefined();
  });

  it('refuses a token signed by any other key', async () => {
    expect(await verify(await token({}, { key: otherKey }))).toBeUndefined();
  });

  it('refuses something that is not a token at all', async () => {
    expect(await verify('not-a-jwt-at-all-really')).toBeUndefined();
  });
});

describe('isFreshGoogleSignIn', () => {
  const now = 1_800_000_000_000;
  const at = (secondsAgo: number) => ({
    subject: 's',
    email: 'e@example.test',
    issuedAt: now / 1000 - secondsAgo
  });

  it('accepts a sign-in inside the window and refuses one past it', () => {
    expect(isFreshGoogleSignIn(at(GOOGLE_REAUTH_MAX_AGE_SECONDS), now)).toBe(true);
    expect(isFreshGoogleSignIn(at(GOOGLE_REAUTH_MAX_AGE_SECONDS + 1), now)).toBe(false);
  });
});
