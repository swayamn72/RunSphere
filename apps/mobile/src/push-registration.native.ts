import * as Notifications from 'expo-notifications';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
import { pushSupportedOn } from './launch-features';
import {
  createPushRegistrationStore,
  type PushPermission,
  type PushTokenSource
} from './push-registration';

/** The provider token is a device credential, so it lives beside the auth tokens. */
export const pushRegistrationStore = createPushRegistrationStore(SecureStore);

/**
 * The platform half of push registration (ADR-0009, milestone 2.7).
 *
 * `push-registration.ts` was written with this seam left open and a comment
 * saying a native source "arrives with the FCM credentials the roadmap still
 * lists as a blocker". This is that source.
 *
 * **It asks for a device token, not for consent.** Whether any notification
 * actually wakes the device is decided server-side from the account's
 * categories, quiet hours, and daily cap, and nothing here can re-enable a
 * channel somebody switched off. The token is an address.
 *
 * The payload carries an opaque inbox id and safe deep link; FCM renders only
 * its generic server-supplied title/body. The durable inbox remains the
 * delivery of record.
 */

/**
 * FCM displays the generic notification while the app is backgrounded. Expo
 * asks this handler only when the app is foregrounded, so allowing that same
 * generic alert here makes it visible without creating a second background
 * alert. No inbox content is rendered from the data payload.
 */
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: false
  })
});

/**
 * Android 13 and later require an explicit runtime grant for notifications.
 *
 * Asked for here rather than at first launch: `gameplay.md` requires the
 * Android notification permission to be requested *in context*, and the
 * context for this is having just signed in to an account that has an inbox.
 */
export const nativePushTokenSource: PushTokenSource = {
  async ensurePermission(): Promise<PushPermission> {
    // Never prompts, and lets go of any address registered before.
    if (!pushSupportedOn(Platform.OS)) return 'unavailable';
    const current = await Notifications.getPermissionsAsync();
    if (current.granted) return 'granted';
    // `canAskAgain === false` means the OS will not show a prompt, so asking
    // would silently return denied and look like the user refused just now.
    if (!current.canAskAgain) return 'denied';
    const asked = await Notifications.requestPermissionsAsync();
    return asked.granted ? 'granted' : 'denied';
  },

  /**
   * The FCM registration token, not an Expo push token.
   *
   * `getDevicePushTokenAsync` returns the native provider address, which is
   * what `push-delivery.ts` sends to FCM HTTP v1 directly. An Expo push token
   * would route through Expo's service instead — another processor holding
   * every RunSphere device address, for no benefit, and one this product has
   * not disclosed (`safety-and-privacy.md`).
   */
  async currentToken(): Promise<string | undefined> {
    const token = await Notifications.getDevicePushTokenAsync();
    return typeof token.data === 'string' && token.data.length > 0 ? token.data : undefined;
  }
};
