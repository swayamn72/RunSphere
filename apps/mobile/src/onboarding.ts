import {
  ageOn,
  kolkataDate,
  MINIMUM_AGE_YEARS,
  normalizeUsername,
  usernameProblem,
  OBJECTIONABLE_NAME_MESSAGE,
  containsObjectionableText
} from '@runsphere/domain';

export type LocationStatus = 'idle' | 'granted' | 'denied' | 'blocked';
export type AccountMode = 'register' | 'login';

/**
 * `social` follows sign-up only (ADR-0014): profile visibility, home area and
 * the privacy-zone prompt. Signing in goes straight to `privacy` (location).
 */
export type OnboardingStep =
  'welcome' | 'account' | 'social' | 'privacy' | 'location-denied' | 'complete';

export interface OnboardingState {
  step: OnboardingStep;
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
  hideStartFinish: boolean;
  visibility: 'private';
  location: LocationStatus;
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
  acceptedLegal: false,
  hideStartFinish: false,
  visibility: 'private',
  location: 'idle'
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
  | { type: 'socialDone' }
  | { type: 'authenticationSucceeded' }
  /**
   * Google or Apple sign-in (ADR-0018, ADR-0035) finished. `created` is whether the server made a
   * new account: a new one goes on to the sign-up steps, an existing one
   * straight to the location step, exactly like signing in.
   */
  | { type: 'providerSucceeded'; created: boolean }
  | { type: 'restoreSession' }
  | { type: 'setHideStartFinish'; value: boolean }
  | { type: 'setLocation'; status: LocationStatus }
  /**
   * The permission as the phone reports it, read without asking. Unlike
   * `setLocation`, which follows the runner answering the prompt, it never
   * throws the runner onto another screen: a past "no" is shown as "Allow
   * location" on the location step, not by flashing that step and then
   * jumping away from it.
   */
  | { type: 'locationChecked'; status: LocationStatus }
  | { type: 'retryLocation' }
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
  else if (containsObjectionableText(state.name)) problems.name = OBJECTIONABLE_NAME_MESSAGE;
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

/**
 * The same step after a first Apple sign-in (ADR-0035), where the display name
 * may stay empty. Apple shares a name once at most, and App Review refuses
 * apps that then insist on one; the username stands in until it is set.
 */
export const appleDetailsProblems = (
  state: OnboardingState,
  today?: string
): Partial<Record<AccountFieldName, string>> => {
  const { name, ...problems } = googleDetailsProblems(state, today);
  return state.name.trim() && name ? { ...problems, name } : problems;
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

/**
 * Where signing in to an existing account goes. The run-map step is there to
 * ask for location, so a phone that already allows it goes straight in; the
 * start/finish choice lives in Privacy & visibility for a returning runner.
 */
const afterSignIn = (state: OnboardingState): OnboardingStep =>
  state.location === 'granted' ? 'complete' : 'privacy';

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
        ...state,
        step: state.accountMode === 'register' ? 'social' : afterSignIn(state)
      };
    case 'providerSucceeded':
      return {
        ...state,
        accountMode: action.created ? 'register' : 'login',
        step: action.created ? 'social' : afterSignIn(state),
        password: ''
      };
    case 'setAcceptedLegal':
      return { ...state, acceptedLegal: action.value };
    case 'socialDone':
      return { ...state, step: 'privacy' };
    case 'restoreSession':
      return { ...state, step: 'complete' };
    case 'setHideStartFinish':
      return { ...state, hideStartFinish: action.value };
    case 'setLocation':
      if (action.status === 'denied' || action.status === 'blocked')
        return { ...state, location: action.status, step: 'location-denied' };
      if (action.status === 'granted') return { ...state, location: 'granted', step: 'privacy' };
      return { ...state, location: 'idle' };
    case 'locationChecked':
      // On the "you can keep browsing" step, coming back from Settings with
      // location on (or newly blocked) still moves on, as before.
      if (state.step === 'location-denied')
        return onboardingReducer(state, { type: 'setLocation', status: action.status });
      return state.location === action.status ? state : { ...state, location: action.status };
    case 'retryLocation':
      return { ...state, location: 'idle', step: 'privacy' };
    case 'finish':
      return { ...state, step: 'complete' };
    case 'logoutComplete':
      return initialOnboardingState;
    case 'back':
      if (state.step === 'account') return { ...state, step: 'welcome' };
      // The account exists once past `account`, so back never returns there
      // after sign-up; it stops at the social step instead.
      if (state.step === 'privacy')
        return { ...state, step: state.accountMode === 'register' ? 'social' : 'account' };
      if (state.step === 'location-denied') return { ...state, step: 'privacy' };
      return state;
  }
};
