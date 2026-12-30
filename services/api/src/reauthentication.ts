import type { Database } from '@runsphere/db';
import type { AppleIdTokenVerifier } from './apple-id-token.js';
import { verifyPassword } from './auth.js';
import { isFreshSignIn, type GoogleIdTokenVerifier } from './google-id-token.js';

/**
 * What a signed-in runner shows to prove it is still them before an action an
 * access token alone must not be enough for: erasing the account (ADR-0012)
 * or moving it to a new address, which hands over password reset. The
 * password, or for an account without one, a fresh sign-in to the same
 * Google (ADR-0018) or Apple (ADR-0032) account.
 */
export type Reauthentication =
  | { password: string }
  | { googleIdToken: string }
  | { appleIdentityToken: string; appleNonce: string };

export type ReauthenticationResult =
  'ok' | 'unknown_account' | 'wrong_password' | 'google_mismatch' | 'apple_mismatch';

export interface ReauthenticationVerifiers {
  readonly google?: GoogleIdTokenVerifier | undefined;
  readonly apple?: AppleIdTokenVerifier | undefined;
}

export const reauthenticate = async (
  database: Pick<Database, 'query'>,
  accountId: string,
  proof: Reauthentication,
  verifiers: ReauthenticationVerifiers
): Promise<ReauthenticationResult> => {
  const account = await database.query<{
    password_hash: string | null;
    google_subject: string | null;
    apple_subject: string | null;
  }>(
    `SELECT account.password_hash, google.provider_subject AS google_subject,
       apple.provider_subject AS apple_subject
     FROM accounts account
     LEFT JOIN account_identities google
       ON google.account_id = account.id AND google.provider = 'google'
     LEFT JOIN account_identities apple
       ON apple.account_id = account.id AND apple.provider = 'apple'
     WHERE account.id = $1 AND account.deleted_at IS NULL`,
    [accountId]
  );
  const stored = account.rows[0];
  if (!stored) return 'unknown_account';
  if ('password' in proof) {
    // No password on file (a Google or Apple sign-up) can never match one.
    return stored.password_hash && (await verifyPassword(stored.password_hash, proof.password))
      ? 'ok'
      : 'wrong_password';
  }
  // It must be the same Google or Apple account, and recent, so an old token
  // lifted from the phone is not enough.
  const matches = (
    identity: { subject: string; issuedAt: number } | undefined,
    linked: string | null
  ) => Boolean(identity && linked && identity.subject === linked && isFreshSignIn(identity));
  if ('googleIdToken' in proof)
    return matches(await verifiers.google?.(proof.googleIdToken), stored.google_subject)
      ? 'ok'
      : 'google_mismatch';
  return matches(
    await verifiers.apple?.(proof.appleIdentityToken, proof.appleNonce),
    stored.apple_subject
  )
    ? 'ok'
    : 'apple_mismatch';
};

/** The 401/403 a failed reauthentication answers with. */
export const reauthenticationRefusal = (
  result: Exclude<ReauthenticationResult, 'ok'>
): { code: 401 | 403; message: string } => {
  switch (result) {
    case 'unknown_account':
      return { code: 401, message: 'Unauthorized' };
    case 'wrong_password':
      return { code: 403, message: 'Password is incorrect' };
    case 'google_mismatch':
      return { code: 403, message: 'Google sign-in did not match this account' };
    case 'apple_mismatch':
      return { code: 403, message: 'Apple sign-in did not match this account' };
  }
};
