import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose';

/**
 * Checks a Google ID token for Sign in with Google (ADR-0018).
 *
 * The app's native Google sign-in hands it an OpenID Connect ID token signed by
 * Google. The token is trusted only after its signature matches Google's
 * published keys, it was issued by Google, it is addressed to one of our own
 * OAuth client ids (a token minted for some other app must not open an account
 * here), it has not expired, and Google says the address is verified. The
 * account is keyed on `sub`, which never changes, rather than on the address.
 */

export interface GoogleIdentity {
  /** Google's stable account id. */
  readonly subject: string;
  readonly email: string;
  /** Seconds since the epoch, from `iat`. */
  readonly issuedAt: number;
  /**
   * Whether Google is the authority for this address today: a Gmail address,
   * or a Google Workspace account (`hd` set). For any other address,
   * `email_verified` only means it was verified once, and the mailbox may
   * have changed hands since (Google's backend-auth guide), so it must never
   * be enough to take over an existing account.
   */
  readonly authoritative: boolean;
}

export type GoogleIdTokenVerifier = (idToken: string) => Promise<GoogleIdentity | undefined>;

const GOOGLE_ISSUERS = ['https://accounts.google.com', 'accounts.google.com'];
const GOOGLE_JWKS_URL = new URL('https://www.googleapis.com/oauth2/v3/certs');
/** Allowance for clock drift between Google and this server. */
const CLOCK_TOLERANCE_SECONDS = 60;

export const createGoogleIdTokenVerifier = (
  clientIds: readonly string[],
  keys: JWTVerifyGetKey = createRemoteJWKSet(GOOGLE_JWKS_URL)
): GoogleIdTokenVerifier => {
  const audience = [...clientIds];
  return async (idToken) => {
    try {
      const { payload } = await jwtVerify(idToken, keys, {
        issuer: GOOGLE_ISSUERS,
        audience,
        algorithms: ['RS256'],
        clockTolerance: CLOCK_TOLERANCE_SECONDS,
        requiredClaims: ['sub', 'exp', 'iat']
      });
      const { sub, email, email_verified: emailVerified, iat, hd } = payload;
      if (typeof sub !== 'string' || sub.length === 0 || sub.length > 255) return undefined;
      if (typeof email !== 'string' || email.length === 0 || email.length > 320) return undefined;
      if (emailVerified !== true && emailVerified !== 'true') return undefined;
      if (typeof iat !== 'number') return undefined;
      const address = email.trim().toLowerCase();
      const authoritative =
        address.endsWith('@gmail.com') || (typeof hd === 'string' && hd.length > 0);
      return { subject: sub, email: address, issuedAt: iat, authoritative };
    } catch {
      // A bad signature, wrong audience, expired token or unreachable key set
      // all mean the same thing to the caller: not proven.
      return undefined;
    }
  };
};

/**
 * How recent a Google or Apple sign-in must be to stand in for a password when
 * deleting an account (ADR-0018, ADR-0035). Long enough to finish the screen; short
 * enough that a token copied off a phone earlier is no use.
 */
export const REAUTH_MAX_AGE_SECONDS = 10 * 60;

export const isFreshSignIn = (
  identity: Pick<GoogleIdentity, 'issuedAt'>,
  nowMs = Date.now()
): boolean => nowMs / 1000 - identity.issuedAt <= REAUTH_MAX_AGE_SECONDS;
