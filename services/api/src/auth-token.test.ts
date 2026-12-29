import { describe, expect, it } from 'vitest';
import { createAccessToken, verifyAccessClaims, verifyAccessToken } from './auth.js';

const SECRET = 'token-unit-test-secret-that-is-long-enough';

describe('access token signatures', () => {
  it('accepts its own token', () => {
    expect(verifyAccessToken(createAccessToken('account-1', SECRET), SECRET)).toBe('account-1');
  });

  it('answers no, rather than throwing, for a non-ASCII signature of the same length', () => {
    const [payload, signature] = createAccessToken('account-1', SECRET).split('.');
    // Same number of characters, more bytes.
    const forged = `${payload}.${'é'.repeat(signature!.length)}`;
    expect(() => verifyAccessClaims(forged, SECRET)).not.toThrow();
    expect(verifyAccessClaims(forged, SECRET)).toBeUndefined();
  });
});
