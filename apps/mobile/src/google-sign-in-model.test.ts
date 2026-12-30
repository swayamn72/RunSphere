import { describe, expect, it, vi } from 'vitest';
import { MobileApiClient } from './api-client.js';
import { ApiFailure } from './api-client.js';
import { createAuthStorage, type SecureKeyValueStore } from './auth-storage-core.js';
import { accountProofFor } from './account-proof.js';
import { googleTokens } from './google-sign-in.js';
import { googleTokenProblem } from './google-sign-in-model.js';
import {
  googleDetailsProblems,
  initialOnboardingState,
  onboardingReducer,
  type OnboardingState
} from './onboarding.js';
import { canSubmitDeletion, deletionFailure } from './screens/account-deletion-model.js';

/** Sign in with Google on the phone (ADR-0018): everything but the native SDK. */

class MemorySecureStore implements SecureKeyValueStore {
  private readonly values = new Map<string, string>();
  async getItemAsync(key: string): Promise<string | null> {
    return this.values.get(key) ?? null;
  }
  async setItemAsync(key: string, value: string): Promise<void> {
    this.values.set(key, value);
  }
  async deleteItemAsync(key: string): Promise<void> {
    this.values.delete(key);
  }
}

const session = { accessToken: 'access', refreshToken: 'refresh', expiresInSeconds: 900 };
const ID_TOKEN = 'google-id-token-for-tests';

const clientAnswering = (response: () => Response) => {
  const storage = createAuthStorage(new MemorySecureStore());
  const fetcher = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => response());
  const client = new MobileApiClient('https://api.runsphere.test', fetcher, storage);
  return { client, storage, fetcher };
};

describe('MobileApiClient.googleSignIn', () => {
  it('signs in and keeps the session, telling a new account from an existing one', async () => {
    for (const [status, created] of [
      [200, false],
      [201, true]
    ] as const) {
      const { client, storage, fetcher } = clientAnswering(() =>
        Response.json(session, { status })
      );
      await expect(client.googleSignIn({ idToken: ID_TOKEN })).resolves.toEqual({
        status: 'signed-in',
        session,
        created
      });
      await expect(storage.read()).resolves.toEqual(session);
      expect(fetcher.mock.calls[0]?.[0]).toBe('https://api.runsphere.test/v1/auth/google');
    }
  });

  it('reports that a new Google account needs details, and stores nothing', async () => {
    const { client, storage } = clientAnswering(() =>
      Response.json({ status: 'needs_details', message: 'x' }, { status: 428 })
    );
    await expect(client.googleSignIn({ idToken: ID_TOKEN })).resolves.toEqual({
      status: 'needs-details'
    });
    await expect(storage.read()).resolves.toBeUndefined();
  });

  it.each([
    [
      'You already have an account with this email. Sign in with your password.',
      'google-use-password'
    ],
    [
      'This account uses a different Google account. Sign in with that one.',
      'google-other-account'
    ],
    ['That username is taken. Try another.', 'username-taken']
  ])('names the conflict behind a 409 (%s)', async (message, kind) => {
    const { client } = clientAnswering(() => Response.json({ message }, { status: 409 }));
    await expect(client.googleSignIn({ idToken: ID_TOKEN })).rejects.toMatchObject({ kind });
  });

  it('puts an under-18 refusal on the date of birth field', async () => {
    const { client } = clientAnswering(() =>
      Response.json({ message: 'You need to be 18 or older to use TURFR.' }, { status: 400 })
    );
    await expect(
      client.googleSignIn({ idToken: ID_TOKEN, dateOfBirth: '2015-01-01' })
    ).rejects.toMatchObject({ registrationIssue: { field: 'birthDate' } });
  });

  it('treats a stale Google token as bad sign-in details', async () => {
    const { client } = clientAnswering(() =>
      Response.json({ message: 'Invalid sign-in details' }, { status: 401 })
    );
    await expect(client.googleSignIn({ idToken: ID_TOKEN })).rejects.toMatchObject({
      kind: 'invalid-credentials'
    });
  });

  it('deletes with a Google token in place of a password', async () => {
    const { client, storage, fetcher } = clientAnswering(() =>
      Response.json({ status: 'scheduled' }, { status: 202 })
    );
    await storage.save(session);
    await client.requestAccountDeletionWithProvider({ googleIdToken: ID_TOKEN });
    const init = fetcher.mock.calls[0]?.[1];
    expect(init?.method).toBe('DELETE');
    expect(JSON.parse(String(init?.body))).toEqual({ googleIdToken: ID_TOKEN });
  });
});

describe('googleTokenProblem', () => {
  it('says nothing for a token or a closed picker, and explains the rest', () => {
    expect(googleTokenProblem({ kind: 'token', idToken: ID_TOKEN })).toBeUndefined();
    expect(googleTokenProblem({ kind: 'cancelled' })).toBeUndefined();
    expect(googleTokenProblem({ kind: 'unavailable' })).toMatch(/isn’t available/);
    expect(googleTokenProblem({ kind: 'failed' })).toMatch(/Try again/);
  });

  it('is off outside a native build', async () => {
    expect(googleTokens.available()).toBe(false);
    await expect(googleTokens.requestIdToken()).resolves.toEqual({ kind: 'unavailable' });
  });
});

describe('onboarding after Google sign-in', () => {
  const filled: OnboardingState = {
    ...initialOnboardingState,
    step: 'account',
    name: 'Maya',
    username: 'maya_runs',
    birthDay: '1',
    birthMonth: '1',
    birthYear: '1990',
    acceptedLegal: true
  };

  it('asks only for name, username, date of birth and the terms', () => {
    expect(googleDetailsProblems(filled, '2026-12-01')).toEqual({});
    expect(
      Object.keys(googleDetailsProblems({ ...initialOnboardingState }, '2026-12-01')).sort()
    ).toEqual(['birthDate', 'name', 'terms', 'username']);
  });

  it('refuses anyone under 18', () => {
    expect(googleDetailsProblems({ ...filled, birthYear: '2015' }, '2026-12-01')).toEqual({
      birthDate: 'You need to be 18 or older to use TURFR.'
    });
  });

  it('sends a new account through sign-up and an existing one to location', () => {
    expect(onboardingReducer(filled, { type: 'providerSucceeded', created: true })).toMatchObject({
      accountMode: 'register',
      step: 'social'
    });
    expect(onboardingReducer(filled, { type: 'providerSucceeded', created: false })).toMatchObject({
      accountMode: 'login',
      step: 'privacy'
    });
  });

  it('lets an existing account straight in when the phone already allows location', () => {
    const allowed = { ...filled, location: 'granted' as const };
    expect(onboardingReducer(allowed, { type: 'providerSucceeded', created: false }).step).toBe(
      'complete'
    );
    // A new account still sees sign-up, whatever the phone allows.
    expect(onboardingReducer(allowed, { type: 'providerSucceeded', created: true }).step).toBe(
      'social'
    );
  });
});

describe('deleting a Google-only account', () => {
  it('asks for Google only when the account has no password', () => {
    expect(accountProofFor({ hasPassword: false }, false)).toBe('google');
    expect(accountProofFor({ hasPassword: true }, false)).toBe('password');
    expect(accountProofFor({}, false)).toBe('password');
    expect(accountProofFor(undefined, false)).toBe('password');
  });

  it('needs no password for Google, and says when the Google account is wrong', () => {
    expect(canSubmitDeletion('', false, 'google')).toBe(true);
    expect(canSubmitDeletion('', true, 'google')).toBe(false);
    expect(canSubmitDeletion('', false, 'password')).toBe(false);
    expect(deletionFailure(new ApiFailure(403, 'x'), 'google').message).toMatch(/Google account/);
  });
});
