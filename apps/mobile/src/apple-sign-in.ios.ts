import * as AppleAuthentication from 'expo-apple-authentication';
import { CryptoDigestAlgorithm, digestStringAsync, randomUUID } from 'expo-crypto';
import type { AppleTokenSource } from './apple-sign-in-model';

/**
 * The native half of Sign in with Apple (ADR-0032).
 *
 * Off unless `EXPO_PUBLIC_APPLE_SIGN_IN=true`, so a build for a server without
 * the `APPLE_*` settings never shows a button that can't work.
 */
const enabled = process.env.EXPO_PUBLIC_APPLE_SIGN_IN?.trim() === 'true';

export const appleTokens: AppleTokenSource = {
  available: () => enabled,
  async requestCredential() {
    if (!enabled) return { kind: 'unavailable' };
    try {
      // Apple sees only the hash. The server gets the value itself and checks
      // that the two match, so a token copied from elsewhere is no use.
      const nonce = `${randomUUID()}${randomUUID()}`;
      const signedIn = await AppleAuthentication.signInAsync({
        requestedScopes: [
          AppleAuthentication.AppleAuthenticationScope.FULL_NAME,
          AppleAuthentication.AppleAuthenticationScope.EMAIL
        ],
        nonce: await digestStringAsync(CryptoDigestAlgorithm.SHA256, nonce)
      });
      if (!signedIn.identityToken) return { kind: 'failed' };
      const name = [signedIn.fullName?.givenName, signedIn.fullName?.familyName]
        .map((part) => part?.trim())
        .filter(Boolean)
        .join(' ');
      return {
        kind: 'token',
        credential: {
          identityToken: signedIn.identityToken,
          nonce,
          ...(signedIn.authorizationCode ? { authorizationCode: signedIn.authorizationCode } : {})
        },
        ...(name ? { name } : {})
      };
    } catch (error) {
      return (error as { code?: unknown }).code === 'ERR_REQUEST_CANCELED'
        ? { kind: 'cancelled' }
        : { kind: 'failed' };
    }
  }
};
