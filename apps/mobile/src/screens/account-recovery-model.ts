import { ApiFailure } from '../api-client';
import { failureMessage } from '../failure-copy';

/**
 * Password reset and email change (M3.5). Both finish with a token from an
 * emailed link. The app also accepts a pasted link or its code.
 */
export const MIN_PASSWORD_LENGTH = 8;

/** The token from a pasted link (`…?token=abc`), or a bare code; undefined if neither. */
export const tokenFromPasted = (pasted: string): string | undefined => {
  const text = pasted.trim();
  const inLink = /[?&]token=([A-Za-z0-9_-]{32,})/.exec(text);
  if (inLink) return inLink[1];
  return /^[A-Za-z0-9_-]{32,}$/.test(text) ? text : undefined;
};

export const validEmail = (value: string): boolean => /^\S+@\S+\.\S+$/.test(value.trim());

export const PASSWORD_PROBLEM = {
  short: `Use at least ${MIN_PASSWORD_LENGTH} characters.`,
  mismatch: "Those passwords don't match."
} as const;

export const passwordProblem = (password: string, confirm: string): string | undefined => {
  if (password.length < MIN_PASSWORD_LENGTH) return PASSWORD_PROBLEM.short;
  if (password !== confirm) return PASSWORD_PROBLEM.mismatch;
  return undefined;
};

/** Shown after asking, whether or not the address has an account (nothing is confirmed). */
export const RESET_REQUESTED_NOTICE =
  "If those details match a TURFR account, we'll send a link to its email address. It works for an hour.";
export const EMAIL_CHANGE_REQUESTED_NOTICE =
  "We've emailed a link to the new address. Open it there, or paste it here.";
export const BAD_LINK_NOTICE = "That doesn't look like the link or code from the email.";

export const resetFailureMessage = (error: unknown): string => {
  if (error instanceof ApiFailure && error.status === 400)
    return 'That link has expired or was already used. Ask for a new one.';
  if (error instanceof ApiFailure && error.status === 429)
    return 'Lots of tries just now. Wait a minute, then try again.';
  return failureMessage(error, "Couldn't do that right now. Try again.");
};

export const EMAIL_CHANGE_GOOGLE_NOTE =
  'You signed up with Google, so you’ll confirm with your Google account.';

export const emailChangeFailureMessage = (
  error: unknown,
  proof: 'password' | 'google' = 'password'
): string => {
  if (error instanceof ApiFailure && error.status === 409)
    return "That address can't be used. Try another.";
  if (error instanceof ApiFailure && error.status === 403)
    return proof === 'google'
      ? 'That Google account isn’t the one on your TURFR account.'
      : "That password isn't right. Try again.";
  if (error instanceof ApiFailure && error.status === 429)
    return "You've tried that a lot. Try again later.";
  return resetFailureMessage(error);
};
