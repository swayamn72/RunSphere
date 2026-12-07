import {
  ageOn,
  kolkataDate,
  MINIMUM_AGE_YEARS,
  normalizeUsername,
  usernameProblem
} from '@runsphere/domain';
import type { PrivacySettings } from '@runsphere/contracts';

export type AccountMode = 'register' | 'login';
export type SignupPage = 'email' | 'name' | 'handle' | 'details';
export type SignupDraft = {
  page: Exclude<SignupPage, 'email'>;
  email: string;
  name: string;
  username: string;
  googleAccountId?: string;
};

export type SetupDraft = {
  page: 'photo' | 'permissions' | 'profile' | 'runs';
  audience: PrivacySettings['profileVisibility'];
  runsAudience: PrivacySettings['runsVisibility'];
  trimStartFinish: boolean;
};

export const initialSetupDraft: SetupDraft = {
  page: 'photo',
  audience: 'everyone',
  runsAudience: 'friends',
  trimStartFinish: false
};

export type OnboardingStep = 'welcome' | 'account' | 'social' | 'complete';

export interface OnboardingState {
  step: OnboardingStep;
  draftPage?: SignupDraft['page'];
  googleDraft?: SignupDraft;
  setupDraft?: SetupDraft;
  accountMode: AccountMode;
  name: string;
  email: string;
  password: string;
  username: string;
  /** Date of birth as typed, day / month / year (ADR-0014: the 18+ check). */
  birthDay: string;
  birthMonth: string;
  birthYear: string;
  /**
   * The sign-up checkbox: the runner ticked that they agree to the terms and
   * community guidelines and have read the privacy notice. Create account
   * stays off until it's ticked, so agreeing is a clear action (DPDP s.6).
   */
  acceptedLegal: boolean;
}

export const initialOnboardingState: OnboardingState = {
  step: 'welcome',
  accountMode: 'register',
  name: '',
  email: '',
  password: '',
  username: '',
  birthDay: '',
  birthMonth: '',
  birthYear: '',
  acceptedLegal: false
};

export type OnboardingAction =
  | { type: 'startAccount'; mode: AccountMode }
  | {
      type: 'updateAccount';
      name?: string;
      email?: string;
      password?: string;
      username?: string;
      birthDay?: string;
      birthMonth?: string;
      birthYear?: string;
    }
  | { type: 'setAcceptedLegal'; value: boolean }
  | { type: 'authenticationSucceeded' }
  | { type: 'googleSucceeded'; created: boolean }
  | { type: 'restoreSession'; setupDraft?: SetupDraft }
  | { type: 'restoreDraft'; draft: SignupDraft }
  | { type: 'finish' }
  | { type: 'logoutComplete' }
  | { type: 'back' };

const hasValidEmail = (email: string): boolean =>
  /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i.test(
    email
  );

export const signInIdentifier = (
  input: string
): { email: string } | { username: string } | undefined => {
  const email = input.trim();
  if (email.length <= 320 && hasValidEmail(email)) return { email };
  const username = normalizeUsername(input);
  if (username && usernameProblem(username) !== 'format') return { username };
  return undefined;
};
const SIGN_UP_PASSWORD_MIN = 8;
const PASSWORD_MAX = 256;

/** `YYYY-MM-DD` from the three fields, or undefined while incomplete. */
export const dateOfBirthFrom = (state: OnboardingState): string | undefined => {
  const day = state.birthDay.trim();
  const month = state.birthMonth.trim();
  const year = state.birthYear.trim();
  if (!/^\d{1,2}$/.test(day) || !/^\d{1,2}$/.test(month) || !/^\d{4}$/.test(year)) return undefined;
  return `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;
};

type AccountFieldName = 'name' | 'username' | 'birthDate' | 'email' | 'password' | 'terms';

/** What a new account needs beyond how it signs in: name, username, 18+ check. */
const newAccountProblems = (
  state: OnboardingState,
  today: string
): Partial<Record<AccountFieldName, string>> => {
  const problems: Partial<Record<AccountFieldName, string>> = {};
  const nameLength = [...state.name.trim()].length;
  if (!nameLength) problems.name = 'Enter your display name.';
  else if (nameLength > 40) problems.name = 'Use 40 characters or fewer for your display name.';
  const username = normalizeUsername(state.username);
  if (!username) problems.username = 'Pick a username.';
  else if (usernameProblem(username))
    problems.username =
      'Start with a letter. Use 3–20 characters: letters, numbers or underscores.';
  const dob = dateOfBirthFrom(state);
  const age = dob ? ageOn(dob, today) : undefined;
  if (age === undefined || age > 120) problems.birthDate = 'Enter a valid date of birth.';
  else if (age < MINIMUM_AGE_YEARS) problems.birthDate = 'You need to be 18 or older to use TURFR.';
  return problems;
};

/**
 * The details step after a first Google sign-in (ADR-0018): the same checks
 * as sign-up, minus the email and password Google stands in for.
 */
export const googleDetailsProblems = (
  state: OnboardingState,
  today: string = kolkataDate(new Date())
): Partial<Record<AccountFieldName, string>> => {
  const problems = newAccountProblems(state, today);
  if (!state.acceptedLegal) problems.terms = 'Tick the box to agree to the terms.';
  return problems;
};

export const accountFieldProblems = (
  state: OnboardingState,
  today: string = kolkataDate(new Date())
) => {
  const problems: Partial<Record<AccountFieldName, string>> =
    state.accountMode === 'register' ? newAccountProblems(state, today) : {};
  const email = state.email.trim();
  if (state.accountMode === 'login') {
    if (!signInIdentifier(email)) problems.email = 'Enter your email address or username.';
  } else if (!email) problems.email = 'Add your email address.';
  else if (email.length > 320) problems.email = 'Use an email address of 320 characters or fewer.';
  else if (!hasValidEmail(email)) problems.email = 'Enter an email address like you@example.com.';
  const passwordLength = [...state.password].length;
  if (!passwordLength) problems.password = 'Enter your password.';
  else if (state.accountMode === 'register' && passwordLength < SIGN_UP_PASSWORD_MIN)
    problems.password = `Use at least ${SIGN_UP_PASSWORD_MIN} characters for your password.`;
  else if (passwordLength > PASSWORD_MAX) problems.password = 'Use a shorter password.';
  if (state.accountMode === 'register' && !state.acceptedLegal)
    problems.terms = 'Tick the box to agree to the terms.';
  return problems;
};

export const accountProblem = (state: OnboardingState, today?: string): string | undefined =>
  Object.values(accountFieldProblems(state, today))[0];

export const canSubmitAccount = (state: OnboardingState, today?: string): boolean =>
  accountProblem(state, today) === undefined;

export const onboardingReducer = (
  state: OnboardingState,
  action: OnboardingAction
): OnboardingState => {
  switch (action.type) {
    case 'startAccount':
      return { ...state, accountMode: action.mode, step: 'account' };
    case 'updateAccount':
      return {
        ...state,
        ...(action.name !== undefined ? { name: action.name } : {}),
        ...(action.email !== undefined ? { email: action.email } : {}),
        ...(action.password !== undefined ? { password: action.password } : {}),
        ...(action.username !== undefined ? { username: action.username } : {}),
        ...(action.birthDay !== undefined ? { birthDay: action.birthDay } : {}),
        ...(action.birthMonth !== undefined ? { birthMonth: action.birthMonth } : {}),
        ...(action.birthYear !== undefined ? { birthYear: action.birthYear } : {})
      };
    case 'authenticationSucceeded':
      return {
        ...initialOnboardingState,
        step: state.accountMode === 'register' ? 'social' : 'complete',
        accountMode: state.accountMode
      };
    case 'googleSucceeded':
      return {
        ...initialOnboardingState,
        accountMode: action.created ? 'register' : 'login',
        step: action.created ? 'social' : 'complete'
      };
    case 'setAcceptedLegal':
      return { ...state, acceptedLegal: action.value };
    case 'restoreSession':
      return action.setupDraft
        ? { ...initialOnboardingState, step: 'social', setupDraft: action.setupDraft }
        : { ...initialOnboardingState, step: 'complete' };
    case 'restoreDraft': {
      const { page, googleAccountId, ...fields } = action.draft;
      if (googleAccountId) {
        return { ...initialOnboardingState, step: 'account', googleDraft: action.draft };
      }
      return { ...initialOnboardingState, ...fields, step: 'account', draftPage: page };
    }
    case 'finish':
      return { ...state, step: 'complete' };
    case 'logoutComplete':
      return initialOnboardingState;
    case 'back':
      if (state.step === 'account') return { ...state, step: 'welcome' };
      return state;
  }
};
