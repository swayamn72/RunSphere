import { existsSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';
import type { ExpoConfig } from 'expo/config';
import { withGradleProperties, withInfoPlist, type ConfigPlugin } from 'expo/config-plugins';

/**
 * Firebase's own config, which carries the sender id FCM addresses this
 * installation by. Not a secret — it ships inside every APK — but not
 * committed either, because it names one specific Firebase project and a
 * checkout building against somebody else's would silently register devices
 * into it.
 *
 * Resolved rather than named unconditionally: `@expo/config-plugins`
 * copies this file during `expo prebuild`, and a missing one aborts the
 * prebuild *after* it has already cleared `android/`, leaving a half-generated
 * native project that Gradle then fails to configure. A checkout without
 * Firebase credentials builds and runs; only push delivery is absent, and
 * `push-registration.ts` already treats that as an ordinary non-state.
 */
const resolveGoogleServicesFile = (): string | undefined => {
  const configured = process.env.GOOGLE_SERVICES_JSON ?? './google-services.json';
  const path = isAbsolute(configured) ? configured : resolve(__dirname, configured);
  return existsSync(path) ? configured : undefined;
};

const googleServicesFile = resolveGoogleServicesFile();

/**
 * iOS counterpart of `resolveGoogleServicesFile`: `GoogleService-Info.plist`
 * is copied during `expo prebuild --platform ios`, and a missing file aborts
 * it after `ios/` has been cleared. Absent means push delivery is absent,
 * nothing else.
 */
const resolveGoogleServiceInfoPlist = (): string | undefined => {
  const configured = process.env.GOOGLE_SERVICE_INFO_PLIST ?? './GoogleService-Info.plist';
  const path = isAbsolute(configured) ? configured : resolve(__dirname, configured);
  return existsSync(path) ? configured : undefined;
};

const googleServiceInfoPlist = resolveGoogleServiceInfoPlist();

/**
 * What the app sends off the phone and keeps, for Apple's privacy manifest. It
 * has to say the same as the privacy notice and the App Store privacy answers
 * (docs/ios-app-store.md). All of it is tied to the account; none is used for
 * tracking.
 */
const collected = (
  type: string,
  purposes: readonly ('AppFunctionality' | 'ProductPersonalization')[] = ['AppFunctionality']
) => ({
  NSPrivacyCollectedDataType: `NSPrivacyCollectedDataType${type}`,
  NSPrivacyCollectedDataTypeLinked: true,
  NSPrivacyCollectedDataTypeTracking: false,
  NSPrivacyCollectedDataTypePurposes: purposes.map(
    (purpose) => `NSPrivacyCollectedDataTypePurpose${purpose}`
  )
});

const IOS_COLLECTED_DATA_TYPES = [
  collected('Name'),
  collected('EmailAddress'),
  collected('UserID'),
  // The per-installation id sent with a run's verification.
  collected('DeviceID'),
  collected('PreciseLocation'),
  // Runs: distance, time, pace and splits.
  collected('Fitness'),
  // Heart rate read from Apple Health or Health Connect.
  collected('Health'),
  // Friends, and the email of anyone added as a safety contact.
  collected('Contacts'),
  // Club names, report notes and appeals.
  collected('OtherUserContent'),
  // Which suggested routes were taken or turned down.
  collected('ProductInteraction', ['AppFunctionality', 'ProductPersonalization']),
  // Request logs: IP address and device type.
  collected('OtherDiagnosticData')
];

/**
 * A release build must talk to a real server. Xcode's own Archive reads `.env`,
 * which points at this machine, and would ship an app that fails on every
 * screen; an EAS environment with no address would do the same. Debug builds,
 * prebuild and tests are not checked.
 */
export const releaseApiProblem = (
  env: Readonly<Record<string, string | undefined>>
): string | undefined => {
  const release =
    env.CONFIGURATION === 'Release' ||
    (env.EAS_BUILD === 'true' && env.EAS_BUILD_PROFILE === 'production');
  if (!release) return undefined;
  const value = env.EXPO_PUBLIC_API_BASE_URL?.trim() ?? '';
  const host = /^https:\/\/([^/:?#]+)/i.exec(value)?.[1]?.toLowerCase();
  const local =
    !host || /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)|\.local$/.test(host);
  return local
    ? `A release build needs a public HTTPS EXPO_PUBLIC_API_BASE_URL (got "${value}"). ` +
        'Use `pnpm --filter @runsphere/mobile ios:release`, set it in the EAS environment, ' +
        'or put it in apps/mobile/.env.production.local before archiving in Xcode.'
    : undefined;
};

/**
 * App Review guideline 4.8: an iPhone app that offers Google sign-in must offer
 * one like Apple's beside it. A release with only Google would be refused days
 * later, so it stops here instead (ADR-0035).
 */
export const releaseSignInProblem = (
  env: Readonly<Record<string, string | undefined>>
): string | undefined => {
  const iosRelease =
    env.CONFIGURATION === 'Release' ||
    (env.EAS_BUILD_PLATFORM === 'ios' && env.EAS_BUILD_PROFILE === 'production');
  return iosRelease &&
    env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID?.trim() &&
    env.EXPO_PUBLIC_APPLE_SIGN_IN?.trim() !== 'true'
    ? 'An iPhone release with Google sign-in also needs EXPO_PUBLIC_APPLE_SIGN_IN=true (guideline 4.8).'
    : undefined;
};

const releaseProblem = releaseApiProblem(process.env) ?? releaseSignInProblem(process.env);
if (releaseProblem) throw new Error(releaseProblem);

/**
 * Sign in with Google on iOS (ADR-0018): Google hands the account back through
 * a URL scheme that is the iOS client id reversed. Only added when that id is
 * set, so Android builds and iOS builds without it are unchanged.
 */
const googleIosClientId = process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID?.trim();
const googleIosUrlScheme = googleIosClientId?.endsWith('.apps.googleusercontent.com')
  ? `com.googleusercontent.apps.${googleIosClientId.replace('.apps.googleusercontent.com', '')}`
  : undefined;

/**
 * `expo-location` writes a motion-activity purpose string and the pre-iOS 11
 * "Always" one, though nothing reads motion data (Android's
 * `ACTIVITY_RECOGNITION` is blocked for the same reason). The "Always" one is
 * dropped. The motion one must stay, since App Store Connect refuses a build
 * that links CoreMotion without it (error 90683), so it says what is true.
 */
const withoutUnusedIosPurposeStrings: ConfigPlugin = (expoConfig) =>
  withInfoPlist(expoConfig, (modConfig) => {
    modConfig.modResults.NSMotionUsageDescription =
      'TURFR does not read your motion or fitness activity. Your runs are recorded using GPS.';
    delete modConfig.modResults.NSLocationAlwaysUsageDescription;
    return modConfig;
  });

/**
 * Release builds run R8: it shrinks and obfuscates the DEX and drops unused
 * resources. Play Console flags a release whose code is barely obfuscated, and
 * that can limit its visibility. Set as a config plugin, not a hand-edit of
 * `gradle.properties`, so `expo prebuild` keeps it. Libraries ship their own
 * keep rules; app-specific ones go in `android/app/proguard-rules.pro`.
 */
const R8_RELEASE_PROPERTIES = {
  'android.enableMinifyInReleaseBuilds': 'true',
  'android.enableShrinkResourcesInReleaseBuilds': 'true'
};

/**
 * Health Connect (ADR-0020 step 4b) needs Android 8.0 (API 26); React
 * Native's own floor is 24. Raised for the whole app rather than forcing the
 * library into an API 24 build: its permission hook runs as every launch
 * starts, so an Android 7 phone could fail to open even with watches off.
 */
const HEALTH_CONNECT_PROPERTIES = {
  'android.minSdkVersion': '26'
};

const withGradlePropertyValues =
  (properties: Record<string, string>): ConfigPlugin =>
  (expoConfig) =>
    withGradleProperties(expoConfig, (modConfig) => {
      for (const [key, value] of Object.entries(properties)) {
        modConfig.modResults = modConfig.modResults.filter(
          (item) => !(item.type === 'property' && item.key === key)
        );
        modConfig.modResults.push({ type: 'property', key, value });
      }
      return modConfig;
    });

const withR8InReleaseBuilds = withGradlePropertyValues(R8_RELEASE_PROPERTIES);
const withHealthConnectMinSdk = withGradlePropertyValues(HEALTH_CONNECT_PROPERTIES);

/** Expo runs a plugin given as a function; `ExpoConfig`'s type only names the string forms. */
const inline = (plugin: ConfigPlugin) => plugin as unknown as string;

const config: ExpoConfig = {
  name: 'TURFR',
  slug: 'runsphere',
  // Friend invite links open the app: runsphere://invite/<token> (ADR-0014).
  scheme: 'runsphere',
  version: '0.4.0',
  orientation: 'portrait',
  // Light by default; the runner can pick Dark or Match phone (ADR-0016). The
  // app sets the scheme itself, which needs the platform to allow either.
  userInterfaceStyle: 'automatic',
  // Always on since SDK 55 and gone from the type;
  // `verify-maplibre-compatibility.mjs` still asks for it to be stated.
  ...({ newArchEnabled: true } as object),
  android: {
    package: 'com.runsphere.app',
    versionCode: 13,
    allowBackup: false,
    permissions: [
      'android.permission.ACCESS_COARSE_LOCATION',
      'android.permission.ACCESS_FINE_LOCATION',
      'android.permission.INTERNET',
      'android.permission.ACCESS_NETWORK_STATE',
      'android.permission.POST_NOTIFICATIONS',
      // Run verification (`safety-and-privacy.md`). Both were blocked until the
      // gate shipped. `USE_BIOMETRIC` is the current permission;
      // `USE_FINGERPRINT` is its pre-API-28 predecessor, and the
      // `expo-local-authentication` config plugin declares both, so blocking
      // one would leave prebuild and `verify-android-permissions.mjs`
      // permanently disagreeing.
      //
      // Neither grants RunSphere access to biometric data. They permit asking
      // the OS to raise its own prompt; the match happens in secure hardware
      // and the app receives a boolean.
      'android.permission.USE_BIOMETRIC',
      'android.permission.USE_FINGERPRINT',
      'android.permission.VIBRATE',
      // Health Connect (ADR-0020): runs and heart rate a watch synced, read
      // only after the runner connects it.
      'android.permission.health.READ_EXERCISE',
      'android.permission.health.READ_HEART_RATE'
    ],
    // Absent when no Firebase config has been placed in the checkout; see
    // `resolveGoogleServicesFile` above and `apps/mobile/DEVELOPMENT.md`.
    ...(googleServicesFile ? { googleServicesFile } : {}),
    blockedPermissions: [
      'android.permission.ACCESS_BACKGROUND_LOCATION',
      // Nothing reads motion data, so asking for it would fail Play's "use only
      // what you need" review and DPDP minimisation (M8 C.3).
      'android.permission.ACTIVITY_RECOGNITION',
      'android.permission.ACCESS_WIFI_STATE',
      'android.permission.SYSTEM_ALERT_WINDOW',
      'android.permission.READ_EXTERNAL_STORAGE',
      'android.permission.WRITE_EXTERNAL_STORAGE'
    ]
  },
  ios: {
    bundleIdentifier: 'com.runsphere.app',
    icon: './assets/ios-icon.png',
    // Incremented per App Store Connect upload; `eas.json` auto-increments it
    // for the production profile.
    buildNumber: '4',
    // Phone-only at launch: the layouts are designed and checked at phone
    // widths, and an iPad build would be reviewed as a stretched phone app.
    supportsTablet: false,
    ...(googleServiceInfoPlist ? { googleServicesFile: googleServiceInfoPlist } : {}),
    // Runs from Apple Health (ADR-0020). Read only, with no background
    // delivery. App Store Connect still requires the write purpose string for any
    // build that links HealthKit (error 90683).
    entitlements: { 'com.apple.developer.healthkit': true },
    // Sign in with Apple (ADR-0035): adds its entitlement.
    usesAppleSignIn: true,
    infoPlist: {
      NSHealthShareUsageDescription:
        'Allow TURFR to read your runs, their routes and heart rate, so runs from your watch are added to your run log.',
      NSHealthUpdateUsageDescription:
        'TURFR does not add or change anything in Apple Health. It only reads your runs, when you connect it.',
      // The only cryptography is OS-provided (SQLCipher, TLS, SecureStore),
      // which is exempt under Apple's standard-encryption rule. Declared so
      // each TestFlight upload skips the export-compliance prompt. Revisit
      // before adding any custom cipher.
      ITSAppUsesNonExemptEncryption: false,
      // "Save Image" in the share sheet for a run's card. iOS closes an app
      // that offers it without saying why.
      NSPhotoLibraryAddUsageDescription:
        'TURFR saves your run image to your photos when you choose Save Image.',
      // Raw-HTTP fetches are limited to local development; production API and
      // map origins must be HTTPS (see `.env.example`).
      NSAppTransportSecurity: { NSAllowsLocalNetworking: true }
    },
    // Required-reason API declarations for the app's own code. Expo's modules
    // ship their own manifests; Xcode merges them into the app's privacy report.
    privacyManifests: {
      NSPrivacyTracking: false,
      NSPrivacyCollectedDataTypes: IOS_COLLECTED_DATA_TYPES,
      NSPrivacyAccessedAPITypes: [
        {
          NSPrivacyAccessedAPIType: 'NSPrivacyAccessedAPICategoryFileTimestamp',
          NSPrivacyAccessedAPITypeReasons: ['C617.1']
        },
        {
          NSPrivacyAccessedAPIType: 'NSPrivacyAccessedAPICategoryUserDefaults',
          NSPrivacyAccessedAPITypeReasons: ['CA92.1']
        },
        {
          NSPrivacyAccessedAPIType: 'NSPrivacyAccessedAPICategorySystemBootTime',
          NSPrivacyAccessedAPITypeReasons: ['35F9.1']
        }
      ]
    }
  },
  plugins: [
    // Listed first: config mods run in reverse order, so this one sees the
    // Info.plist after `expo-location` has written its keys.
    inline(withoutUnusedIosPurposeStrings),
    inline(withR8InReleaseBuilds),
    inline(withHealthConnectMinSdk),
    // Adds the "why this app asks" entry points Health Connect opens.
    'react-native-health-connect',
    // Apps built with the iOS 27 SDK are terminated at launch unless they use
    // the UIKit scene life cycle (Apple TN3187). SDK 57 opts in with this
    // flag (expo 57.0.23+); remove it when moving to SDK 58, which always does.
    ['expo-build-properties', { ios: { enableSceneSupport: true } }],
    'expo-secure-store',
    [
      'expo-local-authentication',
      {
        faceIDPermission:
          'Allow TURFR to confirm it is you before a run starts, so your runs cannot be recorded by somebody else.'
      }
    ],
    ['expo-sqlite', { useSQLCipher: true }],
    [
      'expo-location',
      {
        // Names every use, as App Review 5.1.1 asks, not only recording.
        locationWhenInUsePermission:
          'TURFR uses your location to record your runs, including with the screen locked until you pause or finish, to show you on the map, to find routes and quests near you, and to hide the places you choose.',
        // A location foreground service keeps a run recording with the screen
        // locked, started from the Start tap, without ACCESS_BACKGROUND_LOCATION
        // (still blocked below). Adds FOREGROUND_SERVICE(_LOCATION) (M8 C.3).
        isAndroidForegroundServiceEnabled: true,
        // iOS equivalent: the `location` background mode keeps a started run
        // recording with the screen locked, under When-In-Use permission only
        // (the blue status pill shows). No "Always" permission is requested.
        isIosBackgroundLocationEnabled: true,
        // Never requested; iOS upload checks expect the key beside the
        // background mode.
        locationAlwaysAndWhenInUsePermission:
          'TURFR uses your location during a run you started, including with the screen locked, to record your route and distance.'
      }
    ],
    ['@maplibre/maplibre-react-native', { android: { nativeVariant: 'opengl' } }],
    // Deliberately unconfigured: no custom icon, sound, or colour. A push here
    // is a data-only wake-up carrying an opaque id, and the app renders the
    // entry from the durable inbox — so there is nothing for the OS to style.
    'expo-notifications',
    ...(googleIosUrlScheme
      ? [
          ['@react-native-google-signin/google-signin', { iosUrlScheme: googleIosUrlScheme }] as [
            string,
            { iosUrlScheme: string }
          ]
        ]
      : [])
  ],
  experiments: {
    typedRoutes: false
  },
  extra: {
    apiBaseUrl: process.env.EXPO_PUBLIC_API_BASE_URL ?? '',
    mapStyleUrl: process.env.EXPO_PUBLIC_MAP_STYLE_URL ?? '',
    mapStyleOrigins: process.env.EXPO_PUBLIC_MAP_STYLE_ORIGINS ?? '',
    mapAttribution: process.env.EXPO_PUBLIC_MAP_ATTRIBUTION ?? '',
    eas: {
      projectId: 'b155e8a2-2310-4031-a31f-7fa5a2516d86'
    }
  }
};

export default config;
