/**
 * Features built but held back from the v1 launch.
 *
 * Off means hidden from every screen; the code, API client and server routes
 * stay, so switching one back on is this line and a release. Clubs: product
 * decision 2026-11-24, not in v1, wanted later.
 */
export const CLUBS_ENABLED = false;

/**
 * Push on iOS is held back for v1. The app only gets an APNs token there and
 * the worker only sends through FCM, so asking for the permission would promise
 * alerts that never arrive. The inbox carries everything meanwhile. Turn on with
 * an APNs sender (or the Firebase iOS SDK) behind it.
 */
export const IOS_PUSH_ENABLED = false;

export const pushSupportedOn = (os: string): boolean => os !== 'ios' || IOS_PUSH_ENABLED;
// Enable after reviewed routes are available (roadmap M6.1).
export const ROUTE_BROWSING_ENABLED = false;
