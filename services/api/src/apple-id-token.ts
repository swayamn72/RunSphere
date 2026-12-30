import { createHash, timingSafeEqual } from 'node:crypto';
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose';

/**
 * Checks an Apple identity token for Sign in with Apple (ADR-0035), as
 * `google-id-token.ts` does for Google. It counts only when Apple signed and
 * issued it, for our own app, it has not expired, and it carries the SHA-256
 * of the nonce the app sent beside it. The nonce ties the token to one sign-in:
 * a token seen on its own, in a log or another app, opens nothing here.
 */

export interface AppleIdentity {
  /** Apple's stable id for this person, the same across this developer's apps. */
  readonly subject: string;
  /**
   * The verified address, which may be one of Apple's private relay addresses.
   * Absent when Apple sends none (some managed school and work accounts).
   */
  readonly email?: string;
  /** Seconds since the epoch, from `iat`. */
  readonly issuedAt: number;
  /**
   * Whether Apple itself runs this mailbox. For any other address (an Apple
   * account can be a Gmail address) Apple only knows it was verified once, so
   * it must never be enough to take over an existing account.
   */
  readonly authoritative: boolean;
}

export type AppleIdTokenVerifier = (
  identityToken: string,
  nonce: string
) => Promise<AppleIdentity | undefined>;

const APPLE_ISSUER = 'https://appleid.apple.com';
const APPLE_JWKS_URL = new URL('https://appleid.apple.com/auth/keys');
/** Allowance for clock drift between Apple and this server. */
const CLOCK_TOLERANCE_SECONDS = 60;
const APPLE_MAIL_DOMAINS: ReadonlySet<string> = new Set([
  'icloud.com',
  'me.com',
  'mac.com',
  'privaterelay.appleid.com'
]);

const nonceMatches = (claim: unknown, nonce: string): boolean => {
  if (typeof claim !== 'string') return false;
  const expected = Buffer.from(createHash('sha256').update(nonce).digest('hex'));
  const presented = Buffer.from(claim);
  return expected.length === presented.length && timingSafeEqual(expected, presented);
};

export const createAppleIdTokenVerifier =
  (
    clientId: string,
    keys: JWTVerifyGetKey = createRemoteJWKSet(APPLE_JWKS_URL)
  ): AppleIdTokenVerifier =>
  async (identityToken, nonce) => {
    try {
      const { payload } = await jwtVerify(identityToken, keys, {
        issuer: APPLE_ISSUER,
        audience: clientId,
        // RS256 is what Apple signs with; its guide also names ES256.
        algorithms: ['RS256', 'ES256'],
        clockTolerance: CLOCK_TOLERANCE_SECONDS,
        requiredClaims: ['sub', 'exp', 'iat', 'nonce']
      });
      const { sub, email, email_verified: emailVerified, iat } = payload;
      if (!nonceMatches(payload.nonce, nonce)) return undefined;
      if (typeof sub !== 'string' || sub.length === 0 || sub.length > 255) return undefined;
      if (typeof iat !== 'number') return undefined;
      const verified =
        typeof email === 'string' &&
        email.length > 0 &&
        email.length <= 320 &&
        // Apple has sent this as text as well as true/false.
        (emailVerified === true || emailVerified === 'true');
      const address = verified ? email.trim().toLowerCase() : undefined;
      return {
        subject: sub,
        ...(address ? { email: address } : {}),
        issuedAt: iat,
        authoritative:
          address !== undefined &&
          APPLE_MAIL_DOMAINS.has(address.slice(address.lastIndexOf('@') + 1))
      };
    } catch {
      // A bad signature, wrong audience, expired token or unreachable key set
      // all mean the same thing to the caller: not proven.
      return undefined;
    }
  };
