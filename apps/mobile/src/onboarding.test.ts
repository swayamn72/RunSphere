import { describe, expect, it } from 'vitest';
import {
  accountFieldProblems,
  accountProblem,
  canSubmitAccount,
  dateOfBirthFrom,
  initialOnboardingState,
  initialSetupDraft,
  onboardingReducer
} from './onboarding.js';

describe('onboarding state machine', () => {
  it('gives specific field feedback for malformed email, date and password', () => {
    const draft = {
      ...initialOnboardingState,
      email: 'maya@@example.com',
      password: 'a'.repeat(257),
      birthDay: '30',
      birthMonth: '2',
      birthYear: '1996'
    };
    expect(accountFieldProblems(draft, '2026-11-21')).toMatchObject({
      email: 'Enter an email address like you@example.com.',
      birthDate: 'Enter a valid date of birth.',
      password: 'Use a shorter password.'
    });
    expect(accountFieldProblems({ ...draft, password: 'abcdefg' }).password).toMatch(/at least 8/);
    expect(accountFieldProblems({ ...draft, password: 'abcdefgh' }).password).toBeUndefined();
    expect(accountFieldProblems({ ...draft, password: '😀'.repeat(256) }).password).toBeUndefined();
  });

  it('requires a valid password, an adult date of birth, a username and a name to register', () => {
    expect(canSubmitAccount(initialOnboardingState)).toBe(false);

    const account = {
      ...initialOnboardingState,
      step: 'account' as const,
      name: 'Maya',
      email: 'maya@example.com',
      password: 'long-enough-password',
      username: '@Maya_Runs',
      birthDay: '5',
      birthMonth: '3',
      birthYear: '1996',
      acceptedLegal: true
    };
    expect(canSubmitAccount(account, '2026-11-21')).toBe(true);
    expect(dateOfBirthFrom(account)).toBe('1996-03-05');

    // Under 18 on the day, said plainly rather than as a dead button.
    const minor = { ...account, birthYear: '2010' };
    expect(accountProblem(minor, '2026-11-21')).toMatch(/18 or older/);
    expect(accountProblem({ ...account, username: '9lives' }, '2026-11-21')).toMatch(
      /Start with a letter/
    );
    expect(accountProblem({ ...account, birthDay: '' }, '2026-11-21')).toMatch(/date of birth/);
  });

  it('keeps Create account off until the runner ticks the terms box', () => {
    const filled = {
      ...initialOnboardingState,
      step: 'account' as const,
      name: 'Maya',
      email: 'maya@example.com',
      password: 'long-enough-password',
      username: 'maya',
      birthDay: '5',
      birthMonth: '3',
      birthYear: '1996'
    };
    expect(filled.acceptedLegal).toBe(false);
    expect(accountProblem(filled, '2026-11-21')).toMatch(/agree to the terms/);
    const ticked = onboardingReducer(filled, { type: 'setAcceptedLegal', value: true });
    expect(canSubmitAccount(ticked, '2026-11-21')).toBe(true);
    const unticked = onboardingReducer(ticked, { type: 'setAcceptedLegal', value: false });
    expect(canSubmitAccount(unticked, '2026-11-21')).toBe(false);
  });

  it('adds the Who can see you step after sign-up, but not after sign-in', () => {
    const registered = onboardingReducer(
      { ...initialOnboardingState, accountMode: 'register', step: 'account' },
      { type: 'authenticationSucceeded' }
    );
    expect(registered.step).toBe('social');
    expect(onboardingReducer(registered, { type: 'finish' }).step).toBe('complete');

    const signedIn = onboardingReducer(
      { ...initialOnboardingState, accountMode: 'login', step: 'account' },
      { type: 'authenticationSucceeded' }
    );
    expect(signedIn.step).toBe('complete');
  });

  it('permits password-based login without registration-only fields', () => {
    expect(
      canSubmitAccount({
        ...initialOnboardingState,
        accountMode: 'login',
        email: 'maya@example.com',
        password: 'long-enough-password'
      })
    ).toBe(true);
  });

  it('resumes a draft without restoring a password, birthday or agreement', () => {
    const state = onboardingReducer(initialOnboardingState, {
      type: 'restoreDraft',
      draft: { page: 'details', email: 'maya@example.com', name: 'Maya', username: 'maya_runs' }
    });
    expect(state).toMatchObject({
      step: 'account',
      draftPage: 'details',
      name: 'Maya',
      password: '',
      birthYear: '',
      acceptedLegal: false
    });
    expect(
      onboardingReducer(state, { type: 'restoreSession', setupDraft: initialSetupDraft }).step
    ).toBe('social');
  });

  it('updates only explicit account fields and restores a durable session to home', () => {
    const state = onboardingReducer(initialOnboardingState, {
      type: 'updateAccount',
      email: 'maya@example.com'
    });
    expect(state).toMatchObject({ email: 'maya@example.com', step: 'welcome' });
    expect(onboardingReducer(state, { type: 'restoreSession' }).step).toBe('complete');
  });

  it('resets a completed session to the pristine Welcome state after logout cleanup', () => {
    const completed = {
      ...initialOnboardingState,
      step: 'complete' as const,
      accountMode: 'login' as const,
      email: 'maya@example.com',
      password: 'do-not-retain-this-password'
    };

    expect(onboardingReducer(completed, { type: 'logoutComplete' })).toEqual(
      initialOnboardingState
    );
  });
});
