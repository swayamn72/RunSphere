# Android debug APK

The committed `android/` directory is the reproducible native path for Android development. It is generated from `app.config.ts` and should be refreshed deliberately with `pnpm prebuild:android` when Expo native settings change.

**`prebuild` clears `android/` before it regenerates it, and it does not preserve hand-edits.** Seven deliberate edits live in the committed project and have to be reapplied after every prebuild — `git diff apps/mobile/android` after running it, and put these back:

| File                                                             | Edit                                                                         | Why                                                                                                                                                                                                                                |
| ---------------------------------------------------------------- | ---------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `android/app/build.gradle`                                       | `debuggableVariants = []`                                                    | Embeds the JS bundle in debug APKs so emulator and device installs do not need a Metro server. Prebuild comments this out.                                                                                                         |
| `android/gradle.properties`                                      | `edgeToEdgeEnabled=false`                                                    | Keeps the app inset-aware until it adopts `react-native-safe-area-context`. Prebuild sets it to `true`.                                                                                                                            |
| `android/gradle.properties`                                      | `-Dfile.encoding=UTF-8` in `org.gradle.jvmargs`                              | Required on Windows under Java 17; see the comment in that file. Prebuild drops it with the rest of the override.                                                                                                                  |
| `android/app/src/{debug,debugOptimized}/AndroidManifest.xml`     | `SYSTEM_ALERT_WINDOW` marked `tools:node="remove"`                           | `blockedPermissions` in `app.config.ts` only reaches the main manifest, so the debug variants would otherwise re-grant it. `verify-android-permissions.mjs` reads the main manifest only and does not catch this.                  |
| `android/app/src/main/java/com/runsphere/app/MainActivity.kt`    | `asHealthPermissionsLink` in `onCreate` and `onNewIntent` (`feat/wearables`) | Turns Health Connect's "why this app asks" intents into `runsphere://health-permissions`, which the app shows as a screen (ADR-0020 4d). Play's Health Connect review needs it. Prebuild regenerates `MainActivity.kt` without it. |
| `android/app/src/main/java/com/runsphere/app/MainApplication.kt` | Forward severe memory pressure to React Native's `memoryWarning` event       | Releases the hidden Turf map early when Android needs memory.                                                                                                                                                                      |

Health Connect (ADR-0020, `feat/wearables` only) was added to `android/` by hand and is also
described in `app.config.ts`, so a prebuild makes the same thing; check it did:

- `android.minSdkVersion=26` in `android/gradle.properties` (the `withHealthConnectMinSdk` plugin).
  Health Connect needs Android 8.0, so the app no longer installs on Android 7.
- `android.permission.health.READ_EXERCISE` and `READ_HEART_RATE` in the main manifest
  (`android.permissions`), which `verify-android-permissions.mjs` requires.
- The `androidx.health.ACTION_SHOW_PERMISSIONS_RATIONALE` intent filter on `MainActivity` and the
  `ViewPermissionUsageActivity` alias (the `react-native-health-connect` plugin). Health Connect
  opens these when the runner asks why TURFR wants access.

The library is pinned at exactly `4.1.3`: 4.1.4 to 5.0.0 came out within hours of each other on
2026-12-03, after four quiet months. Read the changes before moving it.

EAS builds take their API address from EAS, not from git: each profile in `eas.json` names an
EAS environment (`development`, `preview`, `production`). Set the address once per environment,
using HTTPS for `preview` and `production` (the app refuses plain HTTP outside local
development):

```sh
eas env:create --environment production --name EXPO_PUBLIC_API_BASE_URL --value https://api.example.com
eas env:create --environment preview --name EXPO_PUBLIC_API_BASE_URL --value https://staging-api.example.com
eas env:create --environment development --name EXPO_PUBLIC_API_BASE_URL --value http://<your-lan-ip>:3001
```

The map style values (`EXPO_PUBLIC_MAP_STYLE_URL`, `_ORIGINS`, `_ATTRIBUTION`) are set the same way.
Local `expo start` keeps reading `apps/mobile/.env`.

Friend invite links (`runsphere://invite/<token>`) need `scheme: 'runsphere'` in `app.config.ts`, which prebuild turns into the manifest's `runsphere` intent-filter; nothing to reapply.

No Firebase config is committed (see `app.config.ts`). Without `google-services.json` in this directory, `app.config.ts` omits `googleServicesFile` entirely and the build succeeds with push delivery absent — the durable in-app inbox is unaffected. Do not reintroduce an unconditional `googleServicesFile`: a missing file aborts prebuild _after_ `android/` has been cleared, leaving a half-generated project whose Gradle configuration then fails on unresolvable project paths.

The activity recorder enables SQLCipher through the Expo SQLite plugin, so regenerate Android before assembling after this setting changes; SQLCipher affects every Expo SQLite database in the app, and each must set its key before any access.

## Using the deployed backend (the iOS default)

iOS runs against the deployed API (Railway, `docs/deploy-railway.md`). Android and plain
`expo start` keep using `apps/mobile/.env` and the API on this machine.

```sh
cp apps/mobile/.env.remote.example apps/mobile/.env.remote   # once; then set the API domain
pnpm --filter @runsphere/mobile remote:check                 # settings, /health and /ready
pnpm --filter @runsphere/mobile ios                          # build and run in the Simulator
pnpm --filter @runsphere/mobile ios --device                 # on a connected iPhone (real GPS)
pnpm --filter @runsphere/mobile ios:release                  # Release configuration
pnpm --filter @runsphere/mobile start:ios                    # only Metro, for an installed build
pnpm --filter @runsphere/mobile ios:local                    # opt out: the local API
```

`.env.remote` is untracked. A live run requires HTTPS, stops if the API isn't healthy or another
Metro is running, and forces synthetic location and sample dashboard data **off**, whatever `.env`
says. The deployed backend holds real accounts: anything you create there is real, so use a test
account, and move development to a staging environment once one exists. Delete the app from the
device before the first live run if it was signed in to a local API.

The Simulator has no GPS: any location it reports is one you set in it. Record real runs on an
iPhone. Builds made from Xcode's own Run button or by EAS don't read `.env.remote`; EAS takes the
same values from its `preview` and `production` environments (above).

## iOS

`ios/` is generated from `app.config.ts` by `pnpm prebuild:ios` and committed, like `android/`. Unlike Android it carries **no hand-edits**, so prebuild is safe to re-run and the `iOS` workflow fails if the committed project drifts from the config. Run it whenever Expo native settings change, then `pod install` in `ios/`.

Requirements: macOS, Xcode 26+ (built with 27.2), CocoaPods, and an Apple Developer account for devices and TestFlight. Submission steps: [docs/ios-app-store.md](../../docs/ios-app-store.md).

```sh
pnpm --filter @runsphere/mobile prebuild:ios      # regenerate ios/ (only after config changes)
cd apps/mobile/ios && pod install
pnpm --filter @runsphere/mobile ios               # build and run, against the deployed API
pnpm --filter @runsphere/mobile ios:build:simulator   # CLI build, no signing (what CI runs)
```

- **Bundle id** `com.runsphere.app`, iOS 16.4+, iPhone only, light by default with an optional dark theme (ADR-0016; maps and the live run follow the theme, ADR-0017).
- **Background recording:** the `location` background mode (When-In-Use permission, no "Always") is the iOS counterpart of Android's foreground service. `NSMotionUsageDescription` is stripped on purpose; nothing reads motion data.
- **Scenes:** `expo-build-properties` sets `ios.enableSceneSupport`; without it a build made with the iOS 27 SDK closes at launch. Remove the flag when moving to Expo SDK 58. After any native or Expo upgrade, launch on the newest iOS Simulator.
- **Push:** held back on iOS (`IOS_PUSH_ENABLED` in `src/launch-features.ts`): the app asks for nothing, because it only has an APNs token and the worker only sends through FCM.
- **Release builds** stop with an error unless `EXPO_PUBLIC_API_BASE_URL` is a public HTTPS address.
- **Signing and release:** `eas build -p ios --profile production`, then `eas submit -p ios` (it asks for the App Store Connect app the first time). Free Apple IDs cannot use the location background mode on devices reliably; use a paid team.
- **Simulator builds need signing** for the keychain: with `CODE_SIGNING_ALLOWED=NO` the app opens on "Secure storage unavailable". `ios:build:simulator` is a compile check only.
- **On your own iPhone from Windows (free Apple ID):** run the `iOS device build (unsigned)` workflow (needs the repo variable `IOS_API_BASE_URL`), download the `TURFR-unsigned-ipa` artifact, and install it with Sideloadly signed by your Apple ID. Then trust the developer in Settings → General → VPN & Device Management and turn on Developer Mode. Apple expires free installs after 7 days; reinstall to renew. Push notifications and Google sign-in are off in this build.
- **Not yet verified on hardware:** run recording with the screen locked, GPS accuracy, SQLCipher, the biometric prompt and Apple Health with real watch runs. Check these on a physical iPhone (list in docs/ios-app-store.md).

## Prerequisites

- Node 24 LTS and pnpm 10.12.1
- Android SDK with a platform accepted by the generated project
- Java 17

Copy `.env.example` to `.env` and set `EXPO_PUBLIC_API_BASE_URL` to a stable public API host when the mobile app needs server calls. Do not commit preview tunnel URLs. The m0 home shell works without this value.

## Map provider configuration

Map rendering is intentionally provider-opt-in. Set all of the following only after the style origin, provider terms, attribution wording, privacy review, and operational owner have been approved:

- `EXPO_PUBLIC_MAP_STYLE_URL`: the provider's HTTPS style URL.
- `EXPO_PUBLIC_MAP_STYLE_ORIGINS`: comma-separated exact HTTPS origins approved for that style URL (for example, `https://maps.example.com`).
- `EXPO_PUBLIC_MAP_ATTRIBUTION`: the provider's exact required attribution wording.

Do not commit an endpoint, credential, token, or placeholder provider URL. When any value is absent, invalid, or rejected by the origin policy, RunSphere renders its app-owned map fallback. It never falls back to a public style or tile service. Provider traffic must contain only provider resource URLs, normal tile coordinates, and provider-required non-user-specific authentication. Do not add account IDs, activity IDs, route/checkpoint geometry, or any app coordinates to URLs, headers, query values, referrers, logs, analytics, or telemetry. Route and checkpoint GeoJSON stays renderer-local.

Provider-backed maps must show the exact configured attribution at 12sp or larger. Test fallback/offline handling separately; product copy is limited to `Map details unavailable` and `Offline map view`.

Build a universal debug APK with:

```sh
pnpm --filter @runsphere/mobile android:assemble:debug
```

The output is `android/app/build/outputs/apk/debug/app-debug.apk`. No ABI filters are configured, so the debug APK supports ARM and x86_64 emulator/device targets.

## Testing a quest end to end

`EXPO_PUBLIC_HOME_PREVIEW=true` shows sample data, and sample quests can't be started. To run a real
quest on an emulator:

1. Set `EXPO_PUBLIC_HOME_PREVIEW=false` in `apps/mobile/.env`.
2. Import the dev quest into your **dev** database (never production):
   `DATABASE_URL=... node scripts/data/import-reviewed-quests.mjs scripts/data/dev-quests.json`
3. Set `EXPO_PUBLIC_SYNTHETIC_LOCATION=true` and put the line printed by
   `node scripts/data/dev-quest-route.mjs` in `apps/mobile/.env`. It is a ~1 km run through every stop.
4. Restart Metro with `--clear`, take on "Kurla Morning Loop", start a run, and let the replay finish.

## Public preview CORS

The API reads `CORS_ALLOWED_ORIGINS` as a comma-separated allowlist. When a public admin preview is exposed, set its exact origin before starting the API, for example:

```sh
CORS_ALLOWED_ORIGINS=https://<preview-host>.preview.us1.vorflux.com pnpm --filter @runsphere/api dev
```

Use a durable deployed admin origin for non-preview environments; do not commit an ephemeral preview host.

### Recorder disposition migration

The legacy SQLite migration adds `activity_location_samples.disposition` with its safe default but does not add the current `CHECK` constraint. SQLite cannot add that constraint without rebuilding the table, which would be unsafe for private on-device recordings. New writes are constrained by the current schema and typed recorder; the legacy table remains additive until a separately reviewed migration can preserve all local recordings during a rebuild.

## Play release build (local)

The first closed-test bundle (versionCode 1, 2026-11-27) was built on Windows without EAS:

1. Upload key: `C:\Users\<you>\.turfr\turfr-upload.keystore`, with its passwords in
   `~/.gradle/gradle.properties` as `TURFR_UPLOAD_STORE_FILE`, `TURFR_UPLOAD_STORE_PASSWORD`,
   `TURFR_UPLOAD_KEY_ALIAS` and `TURFR_UPLOAD_KEY_PASSWORD`. Never commit them. Without them a release
   build fails before packaging. Every update must use the same upload key.
2. Bump `versionCode` in `android/app/build.gradle` for every upload after the first.
3. From `apps/mobile/android`, with the production values in the environment (they override
   `apps/mobile/.env`, which holds emulator settings):

   ```sh
   NODE_ENV=production \
   EXPO_PUBLIC_API_BASE_URL=https://<api-domain> \
   EXPO_PUBLIC_MAP_STYLE_URL=... EXPO_PUBLIC_MAP_STYLE_ORIGINS=... EXPO_PUBLIC_MAP_ATTRIBUTION=... \
   EXPO_PUBLIC_SYNTHETIC_LOCATION=false EXPO_PUBLIC_SYNTHETIC_LOCATION_NDJSON= \
   ./gradlew bundleRelease -PreactNativeArchitectures=arm64-v8a
   ```

   The bundle lands in `android/app/build/outputs/bundle/release/app-release.aab`.

4. Release builds run R8 (shrinking and obfuscation, set by `withR8InReleaseBuilds` in
   `app.config.ts`), so native crash traces in Play Console are obfuscated. Upload
   `android/app/build/outputs/mapping/release/mapping.txt` with each bundle (App bundle explorer →
   the version → Downloads → ReTrace mapping file). The file is different for every build. If a
   release build crashes with `ClassNotFoundException` or `NoSuchMethodError` while a debug build
   runs fine, R8 removed something that is only reached through reflection. Add a `-keep` rule to
   `android/app/proguard-rules.pro`.

**Why arm64 only:** on this checkout, reanimated's 32-bit (`armeabi-v7a`) native build fails with
"build.ninja still dirty after 100 tries". One prefab path is 261 characters, and the ninja bundled
with CMake 3.22.1 can't read paths over 260 even with Windows long paths on. Shorten the pnpm
virtual store path (`.npmrc`) or build on EAS to ship 32-bit too.

### GPS smoke test on an x86_64 emulator

Build a local release APK with `./gradlew :app:assembleRelease -PturfrAndroidAbi=x86_64 -PreactNativeArchitectures=x86_64`
from `apps/mobile/android`. For this test, disable the app's synthetic location
adapter and feed simulated GPS through Android Emulator's Location controls.
Tap Run and keep the simulated position stationary through the three
warm-up fixes and the countdown. Then send movement while the screen is off and confirm the
distance increases on wake. Discard the test run from its finish screen.
