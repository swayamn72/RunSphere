import {
  GoogleSignin,
  isErrorWithCode,
  isSuccessResponse,
  statusCodes
} from '@react-native-google-signin/google-signin';
import { Platform } from 'react-native';
import type { GoogleTokenSource } from './google-sign-in-model';

/**
 * The native half of Sign in with Google (ADR-0018).
 *
 * `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID` is the **web** OAuth client id: Android
 * issues the ID token with that as its audience, which is what the API checks
 * (`GOOGLE_OAUTH_CLIENT_IDS`). The Android client id is never named here;
 * Google matches it from the package name and signing certificate. Unset, the
 * button stays hidden and sign-in works exactly as before.
 */
// iOS also needs its own OAuth client (`EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID`),
// and app.config.ts adds the config plugin's `iosUrlScheme` from the same
// variable; without both the SDK fails at sign-in, so the button stays hidden
// (ADR-0018). Passing `webClientId` too keeps the token's audience the web
// client, so the API accepts iPhone tokens with no change.
const iosClientId =
  Platform.OS === 'ios'
    ? process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID?.trim() || undefined
    : undefined;
const webClientId =
  Platform.OS === 'android' || (Platform.OS === 'ios' && iosClientId)
    ? process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID?.trim() || undefined
    : undefined;
let configured = false;

export const googleTokens: GoogleTokenSource = {
  available: () => webClientId !== undefined,
  async requestIdToken() {
    if (!webClientId) return { kind: 'unavailable' };
    if (!configured) {
      GoogleSignin.configure(iosClientId ? { webClientId, iosClientId } : { webClientId });
      configured = true;
    }
    try {
      await GoogleSignin.hasPlayServices({ showPlayServicesUpdateDialog: true });
      // Signed out first so the picker always shows: a runner with two Google
      // accounts chooses each time, and the token is a fresh one, which
      // deleting an account needs.
      await GoogleSignin.signOut().catch(() => undefined);
      const response = await GoogleSignin.signIn();
      if (!isSuccessResponse(response)) return { kind: 'cancelled' };
      const { idToken, user } = response.data;
      if (!idToken) return { kind: 'failed' };
      return user.name ? { kind: 'token', idToken, name: user.name } : { kind: 'token', idToken };
    } catch (error) {
      if (isErrorWithCode(error)) {
        if (error.code === statusCodes.SIGN_IN_CANCELLED || error.code === statusCodes.IN_PROGRESS)
          return { kind: 'cancelled' };
        if (error.code === statusCodes.PLAY_SERVICES_NOT_AVAILABLE) return { kind: 'unavailable' };
      }
      return { kind: 'failed' };
    }
  }
};
