/**
 * Sign in with Google, the parts that are not the native SDK (ADR-0018).
 *
 * The phone only asks Google for an ID token and hands it to TURFR; the server
 * checks it and decides whether that signs in, links or creates an account.
 * `google-sign-in.native.ts` talks to the SDK; `google-sign-in.ts` is the
 * stand-in everywhere else (tests, web), where Google sign-in is simply off.
 */

export type GoogleTokenOutcome =
  | {
      readonly kind: 'token';
      readonly idToken: string;
      readonly name?: string;
      readonly accountId?: string;
    }
  /** The runner closed the account picker. Not an error: say nothing. */
  | { readonly kind: 'cancelled' }
  /** No Google Play services, or this build has no Google client id. */
  | { readonly kind: 'unavailable' }
  | { readonly kind: 'failed' };

export interface GoogleTokenSource {
  /** Whether to show Google sign-in at all in this build. */
  available(): boolean;
  /** Opens Google's account picker and returns a fresh ID token. */
  requestIdToken(): Promise<GoogleTokenOutcome>;
}

export const GOOGLE_BUTTON_LABEL = 'Continue with Google';
export const GOOGLE_DELETE_BUTTON_LABEL = 'Confirm with Google and delete';

/** What to tell the runner when Google itself didn't hand over a token. */
export const googleTokenProblem = (outcome: GoogleTokenOutcome): string | undefined => {
  switch (outcome.kind) {
    case 'token':
    case 'cancelled':
      return undefined;
    case 'unavailable':
      return 'Google sign-in isn’t available on this phone. Use your email instead.';
    case 'failed':
      return 'Google sign-in didn’t work. Try again.';
  }
};

/**
 * First sign-in with a new Google account: the details step asks only what
 * Google doesn't give TURFR. Copy for that step.
 */
export const GOOGLE_DETAILS_TITLE = 'Finish your account';
export const GOOGLE_DETAILS_LEAD =
  'You’re signing up with Google. Add a few details to get started.';
/** Shown when the Google token went stale while the runner filled the form. */
export const GOOGLE_TOKEN_EXPIRED = 'Your Google sign-in timed out. Continue with Google again.';
