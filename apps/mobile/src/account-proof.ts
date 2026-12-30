import { appleTokenProblem, type AppleTokenSource } from './apple-sign-in-model';
import { googleTokenProblem, type GoogleTokenSource } from './google-sign-in-model';

/**
 * How an account proves it is its owner before it is deleted or moved to a new
 * email: its password, or, for one made with Google (ADR-0018) or Apple
 * (ADR-0032) that has none, a fresh sign-in there.
 */
export type AccountProof = 'password' | 'google' | 'apple';

/** What the server takes in place of a password. */
export type ProviderProof =
  { googleIdToken: string } | { appleIdentityToken: string; appleNonce: string };

/**
 * The proof to ask for, from `GET /v1/account/identity`; older servers send
 * nothing. With both linked, Apple is asked only where the phone can.
 */
export const accountProofFor = (
  identity: { hasPassword?: boolean; googleLinked?: boolean; appleLinked?: boolean } | undefined,
  appleAvailable: boolean
): AccountProof => {
  if (identity?.hasPassword !== false) return 'password';
  return identity.appleLinked && (appleAvailable || !identity.googleLinked) ? 'apple' : 'google';
};

export const PROVIDER_PROOF_NOTE = {
  google: 'Confirm with the Google account you used to sign up.',
  apple: 'Confirm with the Apple account you used to sign up.'
} as const;

export interface ProofSources {
  readonly google: GoogleTokenSource;
  readonly apple: AppleTokenSource;
}

/** Opens Google or Apple. No `proof` means stop; `problem` is what to say, if anything. */
export const requestProviderProof = async (
  provider: Exclude<AccountProof, 'password'>,
  { google, apple }: ProofSources
): Promise<{ proof: ProviderProof } | { proof?: undefined; problem: string | undefined }> => {
  if (provider === 'google') {
    const outcome = await google.requestIdToken();
    return outcome.kind === 'token'
      ? { proof: { googleIdToken: outcome.idToken } }
      : { problem: googleTokenProblem(outcome) };
  }
  const outcome = await apple.requestCredential();
  return outcome.kind === 'token'
    ? {
        proof: {
          appleIdentityToken: outcome.credential.identityToken,
          appleNonce: outcome.credential.nonce
        }
      }
    : { problem: appleTokenProblem(outcome) };
};
