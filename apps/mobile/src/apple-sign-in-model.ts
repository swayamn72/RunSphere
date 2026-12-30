/**
 * Sign in with Apple, the parts that are not Apple's own sheet (ADR-0035).
 *
 * As with Google, the phone only passes on proof and the server decides what
 * it means. `apple-sign-in.ios.ts` opens the sheet; `apple-sign-in.ts` is the
 * stand-in everywhere else (Android, tests), where it is simply off.
 */

/** Proof of who is signing in, straight from Apple. */
export interface AppleCredential {
  readonly identityToken: string;
  /** The random value whose SHA-256 Apple put in the token. */
  readonly nonce: string;
  /** Works once, for five minutes; the server swaps it for what deletion needs. */
  readonly authorizationCode?: string;
}

export type AppleTokenOutcome =
  | {
      readonly kind: 'token';
      readonly credential: AppleCredential;
      /** Apple shares the name only the first time somebody signs in to an app. */
      readonly name?: string;
    }
  /** The runner closed Apple's sheet. Not an error: say nothing. */
  | { readonly kind: 'cancelled' }
  /** Not an iPhone, or this build doesn't offer it. */
  | { readonly kind: 'unavailable' }
  | { readonly kind: 'failed' };

export interface AppleTokenSource {
  /** Whether to show Apple sign-in at all in this build. */
  available(): boolean;
  /** Opens Apple's sheet and returns fresh proof. */
  requestCredential(): Promise<AppleTokenOutcome>;
}

export const APPLE_DELETE_BUTTON_LABEL = 'Confirm with Apple and delete';

/** What to tell the runner when Apple itself didn't hand over proof. */
export const appleTokenProblem = (outcome: AppleTokenOutcome): string | undefined => {
  switch (outcome.kind) {
    case 'token':
    case 'cancelled':
      return undefined;
    case 'unavailable':
      return 'Apple sign-in isn’t available on this phone. Log out, tap Forgot password to set one, then try again.';
    case 'failed':
      return 'Apple sign-in didn’t work. Try again.';
  }
};

export const APPLE_DETAILS_LEAD = 'You’re signing up with Apple. Add a few details to get started.';
/** Shown when Apple's proof went stale while the runner filled the form. */
export const APPLE_TOKEN_EXPIRED = 'Your Apple sign-in timed out. Continue with Apple again.';
