import { ApiFailure } from '../api-client';
import { AuthFailure } from '../auth-failure';

/**
 * Copy and decisions for the in-app account deletion screen (ADR-0012).
 *
 * Deletion is immediate and permanent once the server accepts it, so the
 * screen says exactly that, asks for the password, and tells the runner
 * precisely why a refusal happened: a wrong password is not a network
 * problem, and calling it one would send somebody to retry the wrong thing.
 */

export const DELETION_TITLE = 'Delete your account';

export const DELETION_EXPLANATION =
  'This deletes everything for good: your profile, runs, ground, XP, achievements, friends and safety contacts. You’ll be signed out on every device, and it’s done within minutes. You can’t undo it.';

export const DELETION_RETENTION_NOTE =
  'We keep a small note that an account was deleted, to stop misuse. Export your data first if you want a copy.';

export const DELETION_DONE_TITLE = 'Account deleted';
export const DELETION_DONE_MESSAGE =
  'Your account is being deleted, and this phone has been cleared.';

/**
 * How this account proves it is its owner (ADR-0018): its password, or, for an
 * account made with Google that has none, a fresh Google sign-in.
 */
export type DeletionProof = 'password' | 'google';

/** The proof to ask for, from `GET /v1/account/identity`; older servers send nothing. */
export const deletionProofFor = (identity: { hasPassword?: boolean } | undefined): DeletionProof =>
  identity?.hasPassword === false ? 'google' : 'password';

export const DELETION_GOOGLE_NOTE = 'Confirm with the Google account you used to sign up.';

/**
 * The button stays disabled until a password has been typed (or, with Google,
 * at once) and nothing is in flight.
 */
export const canSubmitDeletion = (
  password: string,
  submitting: boolean,
  proof: DeletionProof = 'password'
): boolean => !submitting && (proof === 'google' || password.length > 0);

export type DeletionFailure = {
  readonly message: string;
  /** Whether the session is gone, so the screen should hand off to sign-out. */
  readonly sessionExpired: boolean;
};

export const deletionFailure = (
  error: unknown,
  proof: DeletionProof = 'password'
): DeletionFailure => {
  // The server answers a wrong password with 403; the session is still fine.
  if (error instanceof ApiFailure && error.status === 403)
    return {
      message:
        proof === 'google'
          ? 'That Google account doesn’t match this one. Pick the one you signed up with.'
          : 'That password is not right. Try again.',
      sessionExpired: false
    };
  if (error instanceof AuthFailure) {
    if (error.kind === 'invalid-credentials')
      return {
        message: 'You’ve been signed out. Sign in again to delete your account.',
        sessionExpired: true
      };
    if (error.kind === 'network' || error.kind === 'tls')
      return {
        message: 'You’re offline. Try again when connected.',
        sessionExpired: false
      };
  }
  if (error instanceof ApiFailure && error.status === 429)
    return { message: 'Too many attempts. Wait a minute and try again.', sessionExpired: false };
  return {
    message: 'Couldn’t delete your account. Try again shortly.',
    sessionExpired: false
  };
};
