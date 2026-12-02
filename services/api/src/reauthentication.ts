import type { Database } from '@runsphere/db';
import { verifyPassword } from './auth.js';
import { isFreshGoogleSignIn, type GoogleIdTokenVerifier } from './google-id-token.js';

/**
 * What a signed-in runner shows to prove it is still them before an action an
 * access token alone must not be enough for: erasing the account (ADR-0012)
 * or moving it to a new address, which hands over password reset. The
 * password, or for an account without one, a fresh sign-in to the same
 * Google account (ADR-0018).
 */
export type Reauthentication = { password: string } | { googleIdToken: string };

export type ReauthenticationResult =
  'ok' | 'unknown_account' | 'wrong_password' | 'google_mismatch';

export const reauthenticate = async (
  database: Pick<Database, 'query'>,
  accountId: string,
  proof: Reauthentication,
  googleIdTokens: GoogleIdTokenVerifier | undefined
): Promise<ReauthenticationResult> => {
  const account = await database.query<{
    password_hash: string | null;
    google_subject: string | null;
  }>(
    `SELECT account.password_hash, identity.provider_subject AS google_subject
     FROM accounts account
     LEFT JOIN account_identities identity
       ON identity.account_id = account.id AND identity.provider = 'google'
     WHERE account.id = $1 AND account.deleted_at IS NULL`,
    [accountId]
  );
  const stored = account.rows[0];
  if (!stored) return 'unknown_account';
  if ('password' in proof) {
    // No password on file (a Google sign-up) can never match one.
    return stored.password_hash && (await verifyPassword(stored.password_hash, proof.password))
      ? 'ok'
      : 'wrong_password';
  }
  // It must be the same Google account, and recent, so an old token lifted
  // from the phone is not enough.
  const google = googleIdTokens ? await googleIdTokens(proof.googleIdToken) : undefined;
  return google &&
    stored.google_subject &&
    google.subject === stored.google_subject &&
    isFreshGoogleSignIn(google)
    ? 'ok'
    : 'google_mismatch';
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
  }
};
