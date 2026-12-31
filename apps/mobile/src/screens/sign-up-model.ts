import { normalizeUsername, usernameSeed } from '@runsphere/domain';
import type { AccountFieldName, OnboardingState } from '../onboarding';

/**
 * Sign-up, one question per screen (ADR-0036): pick a runner, a practice loop,
 * how to join, name, birthday, and who can see you. Signing up by email adds a
 * screen to the third step rather than a step of its own.
 */
export const SIGN_UP_STEPS = 6;
export const SIGN_UP_AT = {
  runner: 1,
  loop: 2,
  join: 3,
  email: 3,
  name: 4,
  birthday: 5,
  visibility: 6
} as const;

/** The screens between the welcome and the account being made. */
export type SignUpStep = 'join' | 'email' | 'name' | 'birthday';

const FIELDS: Readonly<Record<SignUpStep, readonly AccountFieldName[]>> = {
  join: [],
  email: ['email', 'password'],
  name: ['name', 'username'],
  birthday: ['birthDate', 'terms']
};

/** The screen that asks for a field, to go back to when the server refuses it. */
export const stepAsking = (field: AccountFieldName): SignUpStep =>
  (Object.keys(FIELDS) as SignUpStep[]).find((step) => FIELDS[step].includes(field)) ?? 'birthday';

export const stepHasProblems = (
  step: SignUpStep,
  problems: Partial<Record<AccountFieldName, string>>
): boolean => FIELDS[step].some((field) => problems[field] !== undefined);

/**
 * The screen before this one, or undefined at the start of them. `provider` is
 * a Google or Apple sign-up, which never saw the email screen; `choice` is
 * whether there was more than email to choose from.
 */
export const stepBefore = (
  step: SignUpStep,
  { provider, choice }: { provider: boolean; choice: boolean }
): SignUpStep | undefined => {
  if (step === 'birthday') return 'name';
  if (step === 'name') return provider ? 'join' : 'email';
  return step === 'email' && choice ? 'join' : undefined;
};

/**
 * A username to start from: the first name only, since usernames are public
 * and a surname is the runner's to add. Nothing until there is a name.
 */
export const suggestUsername = (name: string): string => {
  const [first] = name.trim().split(/\s+/);
  if (!first) return '';
  const seed = usernameSeed(first);
  // Too short, or no letters a username can hold.
  return seed.startsWith('runner') ? seed : `${seed}_runs`;
};

/** Another one like it, when it is taken. `random` is from 0 up to 1. */
export const anotherUsername = (taken: string, random: number): string =>
  `${normalizeUsername(taken).replace(/\d+$/, '').slice(0, 16)}${10 + Math.floor(random * 9_990)}`;

export type BirthDate = Pick<OnboardingState, 'birthDay' | 'birthMonth' | 'birthYear'>;

/** A lone digit that can only be a whole day or month gets its zero. */
const settle = (part: string, highestFirstDigit: number): string =>
  part.length === 1 && Number(part) > highestFirstDigit ? `0${part}` : part;

/**
 * A date of birth as it is typed, day first. The slashes are ours, so only the
 * digits count, except that a separator typed by hand ends a one-digit part.
 */
export const readBirthDate = (typed: string): BirthDate => {
  const digits = typed
    .replace(/(^|\D)(\d)(?=\D)/g, (_match, before: string, digit: string) => `${before}0${digit}`)
    .replace(/\D/g, '');
  return {
    birthDay: settle(digits.slice(0, 2), 3),
    birthMonth: settle(digits.slice(2, 4), 1),
    birthYear: digits.slice(4, 8)
  };
};

export const birthDateText = ({ birthDay, birthMonth, birthYear }: BirthDate): string =>
  [birthDay, birthMonth, birthYear].filter(Boolean).join('/');

export const birthDateFilled = ({ birthDay, birthMonth, birthYear }: BirthDate): boolean =>
  birthDay.length === 2 && birthMonth.length === 2 && birthYear.length === 4;
