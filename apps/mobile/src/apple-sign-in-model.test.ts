import { createHash } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { accountProofFor, requestProviderProof } from './account-proof.js';
import { ApiFailure, MobileApiClient } from './api-client.js';
import { appleTokens } from './apple-sign-in.js';
import { appleTokenProblem, type AppleTokenOutcome } from './apple-sign-in-model.js';
import { createAuthStorage } from './auth-storage-core.js';
import { appleDetailsProblems, initialOnboardingState } from './onboarding.js';
import { deletionFailure } from './screens/account-deletion-model.js';
import { emailChangeFailureMessage } from './screens/account-recovery-model.js';

/** Sign in with Apple on the phone (ADR-0032), with Apple's own module faked. */

const native = vi.hoisted(() => ({ signInAsync: vi.fn() }));
vi.mock('expo-apple-authentication', () => ({
  signInAsync: native.signInAsync,
  AppleAuthenticationScope: { FULL_NAME: 0, EMAIL: 1 }
}));
vi.mock('expo-crypto', async () => {
  const { createHash: hash, randomUUID } = await import('node:crypto');
  return {
    CryptoDigestAlgorithm: { SHA256: 'SHA-256' },
    randomUUID,
    digestStringAsync: async (_algorithm: string, value: string) =>
      hash('sha256').update(value).digest('hex')
  };
});

const session = { accessToken: 'access', refreshToken: 'refresh', expiresInSeconds: 900 };
const credential = {
  identityToken: 'identity-token',
  nonce: 'n'.repeat(36),
  authorizationCode: 'c'
};

const clientAnswering = (response: () => Response) => {
  const values = new Map<string, string>();
  const storage = createAuthStorage({
    getItemAsync: async (key) => values.get(key) ?? null,
    setItemAsync: async (key, value) => void values.set(key, value),
    deleteItemAsync: async (key) => void values.delete(key)
  });
  const fetcher = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => response());
  return {
    client: new MobileApiClient('https://api.runsphere.test', fetcher, storage),
    storage,
    fetcher
  };
};

describe('Apple’s sheet on iPhone', () => {
  const load = async (flag: string) => {
    vi.resetModules();
    vi.stubEnv('EXPO_PUBLIC_APPLE_SIGN_IN', flag);
    return (await import('./apple-sign-in.ios.js')).appleTokens;
  };
  beforeEach(() => native.signInAsync.mockReset());
  afterEach(() => vi.unstubAllEnvs());

  it('stays off unless the build turns it on', async () => {
    const source = await load('');
    expect(source.available()).toBe(false);
    await expect(source.requestCredential()).resolves.toEqual({ kind: 'unavailable' });
    expect(native.signInAsync).not.toHaveBeenCalled();
    expect(appleTokens.available()).toBe(false);
  });

  it('gives Apple only the hash of a nonce that is new each time', async () => {
    const source = await load('true');
    native.signInAsync.mockResolvedValue({
      identityToken: 'identity-token',
      authorizationCode: 'code',
      fullName: { givenName: 'Maya', familyName: 'Rao' }
    });
    const nonces = new Set<string>();
    for (const call of [0, 1]) {
      const outcome = await source.requestCredential();
      if (outcome.kind !== 'token') throw new Error('expected a token');
      expect(outcome.name).toBe('Maya Rao');
      expect(outcome.credential).toMatchObject({
        identityToken: 'identity-token',
        authorizationCode: 'code'
      });
      const { nonce } = outcome.credential;
      nonces.add(nonce);
      expect(native.signInAsync.mock.calls[call]![0]).toEqual({
        requestedScopes: [0, 1],
        nonce: createHash('sha256').update(nonce).digest('hex')
      });
    }
    expect(nonces.size).toBe(2);
  });

  it('has no name on later sign-ins, says nothing on cancel, and reports the rest', async () => {
    const source = await load('true');
    native.signInAsync.mockResolvedValueOnce({ identityToken: 't', fullName: null });
    expect(await source.requestCredential()).not.toHaveProperty('name');
    native.signInAsync.mockResolvedValueOnce({ identityToken: null });
    expect(await source.requestCredential()).toEqual({ kind: 'failed' });
    native.signInAsync.mockRejectedValueOnce(
      Object.assign(new Error('x'), { code: 'ERR_REQUEST_CANCELED' })
    );
    expect(await source.requestCredential()).toEqual({ kind: 'cancelled' });
    native.signInAsync.mockRejectedValueOnce(new Error('x'));
    expect(await source.requestCredential()).toEqual({ kind: 'failed' });
    expect(appleTokenProblem({ kind: 'cancelled' })).toBeUndefined();
    expect(appleTokenProblem({ kind: 'failed' })).toMatch(/Try again/);
    expect(appleTokenProblem({ kind: 'unavailable' })).toMatch(/Forgot password/);
  });
});

describe('MobileApiClient.appleSignIn', () => {
  it('signs in and keeps the session', async () => {
    for (const [status, created] of [
      [200, false],
      [201, true]
    ] as const) {
      const { client, storage, fetcher } = clientAnswering(() =>
        Response.json(session, { status })
      );
      await expect(client.appleSignIn(credential)).resolves.toEqual({
        status: 'signed-in',
        session,
        created
      });
      await expect(storage.read()).resolves.toEqual(session);
      expect(fetcher.mock.calls[0]?.[0]).toBe('https://api.runsphere.test/v1/auth/apple');
      expect(JSON.parse(String(fetcher.mock.calls[0]?.[1]?.body))).toEqual(credential);
    }
  });

  it('hands back the grant when details are needed, and stores nothing', async () => {
    const { client, storage } = clientAnswering(() =>
      Response.json({ status: 'needs_details', message: 'x', grant: 'sealed' }, { status: 428 })
    );
    await expect(client.appleSignIn(credential)).resolves.toEqual({
      status: 'needs-details',
      grant: 'sealed'
    });
    await expect(storage.read()).resolves.toBeUndefined();
  });

  it.each([
    [
      409,
      'You already have an account with this email. Sign in with your password.',
      'apple-use-password'
    ],
    [
      409,
      'This account uses a different Apple account. Sign in with that one.',
      'apple-other-account'
    ],
    [409, 'That username is taken. Try another.', 'username-taken'],
    [
      400,
      'Apple didn’t share an email address. Sign up with your email instead.',
      'apple-no-email'
    ],
    [401, 'Invalid sign-in details', 'invalid-credentials'],
    [503, 'Service unavailable', 'service-unavailable']
  ])('names the reason behind a %i (%s)', async (status, message, kind) => {
    const { client } = clientAnswering(() => Response.json({ message }, { status }));
    await expect(client.appleSignIn(credential)).rejects.toMatchObject({ kind });
  });
});

describe('proving an account made with Apple', () => {
  it('asks for Apple only when there is no password, and where the phone can', () => {
    const both = { hasPassword: false, googleLinked: true, appleLinked: true };
    const appleOnly = { hasPassword: false, googleLinked: false, appleLinked: true };
    expect(accountProofFor({ ...both, hasPassword: true }, true)).toBe('password');
    expect(accountProofFor(both, true)).toBe('apple');
    expect(accountProofFor(both, false)).toBe('google');
    // On Android it still names Apple, and the message says what to do instead.
    expect(accountProofFor(appleOnly, false)).toBe('apple');
  });

  it('turns a fresh sign-in into what the server takes', async () => {
    const google = { available: () => false, requestIdToken: vi.fn() };
    const asking = (outcome: AppleTokenOutcome) =>
      requestProviderProof('apple', {
        google,
        apple: { available: () => true, requestCredential: async () => outcome }
      });
    await expect(asking({ kind: 'token', credential })).resolves.toEqual({
      proof: { appleIdentityToken: credential.identityToken, appleNonce: credential.nonce }
    });
    await expect(asking({ kind: 'cancelled' })).resolves.toEqual({ problem: undefined });
    expect(google.requestIdToken).not.toHaveBeenCalled();
  });

  it('says when the Apple account is the wrong one', () => {
    expect(deletionFailure(new ApiFailure(403, 'x'), 'apple').message).toMatch(/Apple account/);
    expect(emailChangeFailureMessage(new ApiFailure(403, 'x'), 'apple')).toMatch(/Apple account/);
  });
});

describe('the details step after Apple', () => {
  const filled = {
    ...initialOnboardingState,
    username: 'maya_runs',
    birthDay: '1',
    birthMonth: '1',
    birthYear: '1990',
    acceptedLegal: true
  };
  it('lets the name stay empty, but still checks one that is typed', () => {
    expect(appleDetailsProblems(filled, '2026-12-30')).toEqual({});
    expect(appleDetailsProblems({ ...filled, name: 'x'.repeat(41) }, '2026-12-30')).toHaveProperty(
      'name'
    );
    expect(Object.keys(appleDetailsProblems(initialOnboardingState, '2026-12-30')).sort()).toEqual([
      'birthDate',
      'terms',
      'username'
    ]);
  });
});
