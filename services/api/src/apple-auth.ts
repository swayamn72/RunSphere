import {
  AppleCodeRefused,
  configuredAppleSignIn,
  type AppleSignIn
} from '@runsphere/application/apple-sign-in';
import { createAppleIdTokenVerifier, type AppleIdTokenVerifier } from './apple-id-token.js';
import type { GrantResult } from './provider-sign-in.js';

/** Both halves of Sign in with Apple (ADR-0035): checking who it is, and Apple's token service. */
export interface AppleAuth {
  readonly identityTokens: AppleIdTokenVerifier;
  readonly service: AppleSignIn;
}

export const configuredAppleAuth = (environment: NodeJS.ProcessEnv): AppleAuth | undefined => {
  const service = configuredAppleSignIn(environment);
  return service
    ? { identityTokens: createAppleIdTokenVerifier(service.clientId), service }
    : undefined;
};

/**
 * The sealed refresh token for a proven Apple sign-in: a `grant` this server
 * sealed for the same person earlier, or a new one for the authorization code.
 * Either has to belong to `subject`, so nobody can attach someone else's.
 */
export const appleGrant = async (
  service: AppleSignIn,
  subject: string,
  from: { authorizationCode?: string | undefined; grant?: string | undefined }
): Promise<GrantResult> => {
  if (from.grant !== undefined) {
    const sealed = Buffer.from(from.grant, 'base64');
    try {
      service.openToken(subject, sealed);
      return { ok: true, sealed };
    } catch {
      return { ok: false, reason: 'refused', error: 'grant_not_ours' };
    }
  }
  if (from.authorizationCode === undefined)
    return { ok: false, reason: 'refused', error: 'no_code' };
  try {
    const granted = await service.exchangeCode(from.authorizationCode);
    return granted.subject === subject
      ? { ok: true, sealed: service.sealToken(subject, granted.refreshToken) }
      : { ok: false, reason: 'refused', error: 'code_of_another_account' };
  } catch (error) {
    if (error instanceof AppleCodeRefused)
      return { ok: false, reason: 'refused', error: 'code_refused' };
    // Our own client's message: a status and Apple's short error code at most.
    return {
      ok: false,
      reason: 'unavailable',
      error: error instanceof Error ? error.message : 'unknown'
    };
  }
};
