import { createHash, randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  callbackUrl,
  newPkcePair,
  stateHash,
  wearableSetupFrom,
  type WearableProvider
} from './providers.js';
import { seal, tokenKeyFrom, unseal } from './token-seal.js';

const keyText = randomBytes(32).toString('base64');
const key = tokenKeyFrom(keyText)!;

const fakeBrand: WearableProvider = {
  id: 'polar',
  usesPkce: false,
  authorizeUrl: () => 'https://brand.example/authorize',
  finishSignIn: async () => ({ providerUserId: 'u', tokens: { accessToken: 'a' }, scopes: [] }),
  revoke: async () => undefined,
  fetchRunFile: async () => Buffer.alloc(0)
};

describe('sealing brand tokens (ADR-0020 decision 7)', () => {
  it('opens what it sealed, and nothing in the sealed bytes reads as the token', () => {
    const tokens = { accessToken: 'access-secret', refreshToken: 'refresh-secret' };
    const sealed = seal(key, 'tokens:polar:a1', tokens);
    expect(sealed.toString('latin1')).not.toContain('access-secret');
    expect(unseal(key, 'tokens:polar:a1', sealed)).toEqual(tokens);
  });

  it('won’t open for another account, another key, or after a change', () => {
    const sealed = seal(key, 'tokens:polar:a1', { accessToken: 'x' });
    expect(() => unseal(key, 'tokens:polar:a2', sealed)).toThrow();
    expect(() =>
      unseal(tokenKeyFrom(randomBytes(32).toString('base64'))!, 'tokens:polar:a1', sealed)
    ).toThrow();
    const changed = Buffer.from(sealed);
    changed[changed.length - 1]! ^= 1;
    expect(() => unseal(key, 'tokens:polar:a1', changed)).toThrow();
  });

  it('seals the same value differently each time', () => {
    expect(seal(key, 'c', 'v').equals(seal(key, 'c', 'v'))).toBe(false);
  });

  it('takes no key as off, and a wrong-sized key as a mistake', () => {
    expect(tokenKeyFrom(undefined)).toBeUndefined();
    expect(tokenKeyFrom('  ')).toBeUndefined();
    expect(() => tokenKeyFrom(randomBytes(16).toString('base64'))).toThrow(/32 bytes/);
  });
});

describe('watch-brand setup', () => {
  it('is open only with a key, a public address and a brand', () => {
    const environment = { WEARABLE_TOKEN_KEY: keyText, APP_BASE_URL: 'https://api.example/' };
    expect(wearableSetupFrom(environment)).toBeUndefined();
    expect(wearableSetupFrom({ APP_BASE_URL: 'https://api.example' }, [fakeBrand])).toBeUndefined();
    expect(wearableSetupFrom({ WEARABLE_TOKEN_KEY: keyText }, [fakeBrand])).toBeUndefined();
    const setup = wearableSetupFrom(environment, [fakeBrand])!;
    expect(setup.baseUrl).toBe('https://api.example');
    expect(setup.providers.get('polar')).toBe(fakeBrand);
    expect(callbackUrl(setup.baseUrl, 'polar')).toBe(
      'https://api.example/v1/wearables/polar/callback'
    );
  });

  it('makes a PKCE pair whose challenge is the verifier’s S256', () => {
    const { verifier, challenge } = newPkcePair();
    expect(verifier).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(challenge).toBe(createHash('sha256').update(verifier).digest('base64url'));
  });

  it('keeps only a hash of the sign-in state', () => {
    expect(stateHash('abc')).toMatch(/^[0-9a-f]{64}$/);
    expect(stateHash('abc')).not.toBe(stateHash('abd'));
  });
});
