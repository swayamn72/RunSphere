import { generateKeyPairSync } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { createTestApple } from './apple-test-double.js';

/**
 * ADR-0032: an Apple identity token proves who is signing in only when Apple
 * signed it, for our app, unexpired, and for this very sign-in (the nonce).
 */

let apple: Awaited<ReturnType<typeof createTestApple>>;
beforeAll(async () => {
  apple = await createTestApple();
});
const user = { subject: '001234.abc', email: 'Runner@iCloud.com' };
const check = async (claims = {}, person: typeof user | { subject: string } = user) => {
  const signed = await apple.signIn(person, claims);
  return apple.auth.identityTokens(signed.identityToken, signed.nonce);
};

describe('createAppleIdTokenVerifier', () => {
  it('accepts a good token and keys it on the subject', async () => {
    expect(await check()).toMatchObject({ subject: '001234.abc', email: 'runner@icloud.com' });
  });

  it.each([
    ['runner@icloud.com', true],
    ['runner@me.com', true],
    ['x1@privaterelay.appleid.com', true],
    ['runner@gmail.com', false],
    ['runner@icloud.com.evil.test', false],
    ['runner@noticloud.com', false]
  ])('treats Apple as the authority for %s: %s', async (email, authoritative) => {
    expect(await check({ email })).toMatchObject({ authoritative });
  });

  it('takes the verified mark as text too', async () => {
    expect((await check({ email_verified: 'true' }))?.email).toBe('runner@icloud.com');
  });

  it('proves the person but not the address when Apple has not verified it, or sent none', async () => {
    for (const identity of [
      await check({ email_verified: false }),
      await check({ email_verified: 'false' }),
      await check({}, { subject: '001234.abc' })
    ]) {
      expect(identity).toMatchObject({ subject: '001234.abc', authoritative: false });
      expect(identity?.email).toBeUndefined();
    }
  });

  it.each([
    ['another app', { aud: 'com.someone.else' }],
    ['another issuer', { iss: 'https://accounts.google.com' }],
    ['no nonce', { nonce: undefined }],
    ['someone else’s nonce', { nonce: 'a'.repeat(64) }],
    ['an expired token', { exp: Math.floor(Date.now() / 1000) - 120 }]
  ])('refuses %s', async (_label, claims) => {
    expect(await check(claims)).toBeUndefined();
  });

  it('refuses the hashed nonce sent back as the nonce', async () => {
    const claims = { nonce: 'b'.repeat(64) };
    const signed = await apple.signIn(user, claims);
    expect(await apple.auth.identityTokens(signed.identityToken, claims.nonce)).toBeUndefined();
  });

  it('refuses a token signed by any other key, or not a token', async () => {
    const other = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey;
    const forged = await apple.identityToken({ sub: 'x', nonce: 'n' }, other);
    expect(await apple.auth.identityTokens(forged, 'n')).toBeUndefined();
    expect(await apple.auth.identityTokens('not-a-jwt-at-all-really', 'n')).toBeUndefined();
  });
});
