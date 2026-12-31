# Wearables: runs and heart rate from watches, bands and straps

Status: approved (2026-12-04) as
[ADR-0020](../adr/0020-wearable-and-imported-runs.md), which holds the rules;
this plan holds the build. The code is on `main` behind
`WEARABLES_ENABLED`. Steps 1 (the ADR), 2 (the
import pipeline, server side) and 3 (the app side of file import) are built; step 3
still needs a check on a phone. Step 4 (Health Connect) is split into 4a–4d; 4a (the
server side), 4b (the native module) and 4c (sync and the "Watches and devices" screen) are
built, and 4b/4c were checked on an Android 16 emulator (2026-12-04). 4d's first item,
keep-or-delete on disconnect, is built (2026-12-05); the rest of 4d is open. Step 5
(watch brands' clouds) started 2026-12-05, ahead of the tester poll at the owner's
choice: 5a, the shared server groundwork, is built, 5b, Polar on the server and worker, and 5c, the app side, are built; not yet tried against real Polar.

## Start here (state at 2026-12-06, end of day)

A fresh session should read this block, then the details further down as needed.

- **Since 2026-12-15:** `feat/wearables` is merged and Railway production deploys from `main`.
  The branch and deploy notes below describe the days before that.

- **2026-12-07, app 0.2.1 turns it on (owner's call):** `WEARABLES_ENABLED = true` in the app
  for Health Connect, "Watches and devices" and Polar. `WATCH_BRANDS = ['polar']` keeps other
  brands out even if the server gets their keys; the
  Bluetooth strap is gone. File import has no
  entry point since `293c79a`. Before a Play upload: the Health Connect declaration approved,
  the privacy policy and Data safety form covering watch and heart-rate data, and the phone
  check in "Waiting on the owner" item 2 (Polar, Health Connect, the "why" link).

- **Branch and deploy:** all work is on `feat/wearables` (head `6654436` or later), pushed.
  Railway production's API and worker **deploy from `feat/wearables`** with
  `WEARABLES_ENABLED=true` and the Polar settings; the closed test has no runners yet. When the
  feature merges, point both services' deploy triggers back at `main`. Don't merge to `main`
  until the owner says the whole feature is done.
- **How the owner works:** one step at a time: propose (what, what the owner does, size), wait
  for a go-ahead, build, run lint + typecheck + affected tests (database tests for DB or
  route code against `runsphere_test` on port 15435; full suites when `packages/contracts` or
  `packages/domain` change), commit small, push `feat/wearables`, check the Railway deploy is
  healthy.
- **Built and tested in code:** file import (steps 2–3); Health Connect sync, "Watches and
  devices", keep-or-delete on disconnect, the "why TURFR asks" screen (`MainActivity.kt` hand
  edit, Kotlin compiles); heart rate on your own run page (run metrics v3); watch-brand
  groundwork (5a) with token refresh and revoking a replaced brand account; **Polar** (live on
  production, webhook `x5l1n10d`); **Wahoo** (needs Wahoo's app approval and `WAHOO_*`
  settings); account erasure revokes brand access; longer retries for watch jobs.
- **2026-12-27, Apple Health on iPhone (`feat/apple-health`):** built, compiles, database tests
  pass; never run against real Health data. It reuses the Health Connect sync under the source
  `apple_health` (migration 087; Swift module `apps/mobile/modules/turfr-health`). Before it is
  used: deploy the API and worker (the policy version moves to `2026-12-27`, so everyone accepts
  again), then ship the app; an app that is ahead of the server gets a 400 and gives up on that
  run. The unsigned `.ipa` carries no Health entitlement, so test with a signed build.
- **2026-12-27, Polar moved to the AWS address:** webhook and redirect URL both updated. Both
  change again with a new domain (`polar:webhook set-url`, then admin.polaraccesslink.com).
- **Decided against:** Health Connect background sync (Android hides other apps' routes from
  background reads; see 4d below).
- **Not built, and why:**
  - Bluetooth strap heart rate was built (6b) and **removed on 2026-12-27** (owner): never
    switched on, and it cost Bluetooth permissions. The notes on it below are history; the code
    is in git at `8b00e96`.
  - Suunto, Garmin, COROS: technical docs need partner access. Build each only from its
    current docs once the owner has access.
- **Waiting on the owner (nothing here blocks code):**
  1. Pull `feat/wearables` in the main checkout and make a dev build
     (`pnpm --filter @runsphere/mobile android:assemble:debug`): the first full build of the
     recent work. Full builds fail from `.claude/worktrees/*` (Windows path length).
  2. Phone check with `WEARABLES_ENABLED = true` set locally only: Polar connect + a real
     run; Health Connect run with heart rate; the "why" link from Android settings; file
     import; Disconnect → Delete; a phone run with a Bluetooth strap (add it in Watches and
     devices, lock the screen for a stretch, then look for heart rate on the run page).
  3. Rotate the Polar client secret (it was shown in chat), then update `.env` and both
     Railway services.
  4. Privacy policy: cover watch and heart-rate data, drop the draft banner (Polar agreement
     3.1.4, Play's Health Connect review).
  5. Play's Health Connect declaration and video (draft in `docs/play-store-submission.md`).
  6. Wahoo app request; Garmin Starter access; Suunto partner program; ask testers which
     watches they wear.
- **Next code step to propose:** fix whatever the phone check finds (now including a strap run,
  item 4 of "Bluetooth strap heart rate" below). Then the remaining 4d item, Play's Health
  Connect declaration, is the owner's; brand clouds wait on partner access.

## Pick up here (handoff, 2026-12-04; 4d keep-or-delete and 5a added 2026-12-05)

- **Branch:** `feat/wearables`, from `main` at `e24f2d7`. Bring `main` into it every week or
  two. Don't merge to `main` until the whole feature is done (owner's call).
- **How the owner works:** propose one step at a time (what it changes, what the owner must do,
  size), wait for a green flag, then build, test, commit in small pieces and push the branch.
- **Done:** step 1 (ADR-0020), step 2 (server side of file import) and step 3 (app side of file
  import, 2026-12-04). See the Phase 1 note below for what differs from the outline.
- **Step 3, as built:**
  - "Add a run from a file" sits under "Your runs" (`ActivityHistory`, the list that shows runs
    still being checked; the profile run log lists counted runs only). `App.tsx` passes
    `onAddFromFile` only when `WEARABLES_ENABLED`. Steps and words live in
    `apps/mobile/src/screens/run-import-model.ts`; the picker is `src/run-file-picker.native.ts`
    (`expo-document-picker`, any type, since Android hides `.gpx`/`.fit` behind a filter; the
    bytes are read with `expo-file-system`'s `File`). The name and the 10 MiB limit
    (`MAX_RUN_FILE_BYTES`, in `packages/domain` so the app never loads contracts' TypeBox) are
    checked before sending.
  - `MobileApiClient.importActivityFile` sends raw bytes with a 120 s limit instead of 25 s.
  - Badge: "From a file", plus the watch for its owner. The run log (`/v1/runs`) now carries
    `source` for everyone and `sourceDevice` only on your own log. Shown on run cards, the run page,
    history rows and the results screen.
  - A file run is never offered a claim: `claimableRunId` steps past it (via `runSourceRules`), and
    its results read as a Free run (`resultsHudMode`), so no "claim it on the Map". A
    `duplicate` rejection has its own sentence.
- **Step 4 (Health Connect), split with the owner on 2026-12-04:**
  - **4a, server (built):** `POST /v1/activities` takes `source: 'health_connect'`,
    `sourceActivityId` (Health Connect's own id), `sourceDevice` and a required `startedAt`, only
    while `WEARABLES_ENABLED` (`syncedRunRefusal` in `activity-routes.ts`), and never with a mode,
    quest, ghost race or phone check. The same id again answers with the first copy under any
    idempotency key; a copy the runner deleted answers as `deleted` (ADR-0020 decision 4,
    addition). Chunks, finalize, the worker, the 72 h claim window, XP week and duplicates are the
    ones every run uses. The run log now dates and orders a non-phone run by its own first point
    (a file or a back-synced month no longer lands in "This week"). `heartRateBpm` is redacted
    from logs. Scoring also uses the recorded date for imported runs. An import
    can add XP to its original closed week, subject to the weekly rule and daily
    caps. XP from files counts toward cosmetic level and is excluded from achievement checks.
  - **4b, native module (built):** `react-native-health-connect` pinned at exactly `4.1.3` (4.1.4
    to 5.0.0 all came out within hours on 2026-12-03 after four quiet months; read them before
    moving). Its Expo part registers the permission sheet as the app starts, so `MainActivity` is
    untouched. Hand-edited in `android/` and mirrored in `app.config.ts` (see
    `apps/mobile/DEVELOPMENT.md`): `READ_EXERCISE` and `READ_HEART_RATE`, the "why TURFR asks"
    intent filter and `ViewPermissionUsageActivity` alias, and **minSdk 26** (Android 8.0; the
    app no longer installs on Android 7; ADR-0020 consequences, reversible before merge). JS:
    `src/health-connect-model.ts` (types, running = 56, treadmill = 57),
    `src/health-connect.native.ts` (availability, ask, granted, running sessions) and a stub
    for tests and iOS. Nothing asks at startup; only the 4c screen asks.
  - **4c, sync + "Watches and devices" screen (built):**
    - **Sync** (`src/health-connect-sync.ts`, pure steps in `health-connect-model.ts`): reads
      running sessions (treadmill skipped: no route, ADR-0020 decision 3), sends each through
      the normal `createSyncedActivity` → chunks (250 points, heart rate matched within 15 s,
      25–250 bpm kept) → finalize, with idempotency key `hc:<session id>`. The first sync reads
      **30 days** back (what Health Connect allows without the history permission); later
      ones read from the last sync minus a **3-day overlap**, so a watch that syncs late is
      still picked up. Runs the server refuses (400/404/409/413/422) are remembered as settled
      and not sent again; anything else (offline, 5xx) stops the sync and the next one retries.
      State is **per account** in SecureStore (`turfr.health-connect.v1.<accountId>`), cleared
      on log out, session expiry and account deletion (`src/account-on-phone.ts`).
    - **Routes:** a route that came with the session is used. Otherwise Android's per-run
      route consent (`requestExerciseRoute`) is shown **only from a tap on "Get new runs"**,
      never from the automatic sync; a run with no route yet is skipped until then.
    - **Automatic sync** (`src/health-connect-auto.ts`): on app open and on return to the
      foreground, at most every 15 minutes, only while connected and onboarding is done. New
      runs refresh the run history.
    - **Screen** (`src/screens/WatchesScreen.tsx`, words in `watches-model.ts`): Settings →
      Goals & runs → "Watches and devices", shown only with `WEARABLES_ENABLED` and an
      account. Connect asks for exercise and heart rate; "Get new runs", "Last checked …",
      and Disconnect. Copy avoids "sync" (banned by the voice test).
    - **Disconnect** revokes TURFR's Health Connect access (`revokeAllPermissions`). Since 4d
      it first asks whether to keep or delete the runs already added (see 4d below). Android
      applies the revoke when the app's process ends (seen on the emulator); until then the
      app is already disconnected and reads nothing.
    - **Run history** uses the run's own start (`runStartedAt`, from the API) for watch and
      file runs, not when they arrived.
    - **Startup fix:** the app must take only types from `@runsphere/contracts`. A value import
      pulled TypeBox into the bundle and the app stopped at startup (unit tests still passed);
      `src/contracts-imports.test.ts` now fails on any such import.
    - **Emulator check (Android 16, 2026-12-04):** the app starts; the screen shows; Connect
      opens Android's Health Connect sheet listing only Exercise and Heart rate; after Allow it
      shows Connected, Last checked and "No new runs" (the emulator has no running sessions, so
      a real run coming in is **not yet seen**); Disconnect returns to Connect and the
      permissions read as revoked once the app is stopped.
    - **Moved to 4d:** the screen shown when the app is opened with
      `androidx.health.ACTION_SHOW_PERMISSIONS_RATIONALE`. The 4b intent filter opens the app,
      but showing the privacy policy there needs native code; Play requires it before review,
      not for a dev build.
  - **4d, keep-or-delete on disconnect (built, 2026-12-05; ADR-0020 decision 7):**
    - **Server:** `DELETE /v1/activity-sources/:source/runs` answers `{ source, deleted }`. It
      exists only while `WEARABLES_ENABLED`, and takes only a connected source
      (`ConnectedRunSourceSchema`: Health Connect and the provider clouds), never `phone` or
      `file` (400). It deletes every run of the account from that source, still uploading or
      not, in one transaction, locked in id order, through the same `deleteRun` helper as
      deleting one run (ground released with `run_deleted_at`, ghost removed, pending work
      stopped). A deleted copy answers as `deleted` on a later sync, so connecting again
      doesn't bring them back; the screen says so. Test:
      `source-runs-delete.integration.test.ts` (in the root `test:integration`).
    - **App:** Disconnect shows the choice in the screen ("Keep them and disconnect", "Delete
      them and disconnect", Cancel). `disconnectHealthConnect({ runs })` lets a running sync
      finish, starts none meanwhile, deletes on the server, then revokes and forgets. If the
      delete fails, nothing else happens: the runner stays connected and can try again.
      Deleted runs refresh the profile run log and "Your runs".
  - **4d, why TURFR asks (built 2026-12-06, not yet seen on a phone):** `MainActivity.kt`
    rewrites Health Connect's two "why does this app need access" intents
    (`ACTION_SHOW_PERMISSIONS_RATIONALE`, Android 13 and older; `VIEW_PERMISSION_USAGE`
    through the `ViewPermissionUsageActivity` alias, 14 and newer) as
    `runsphere://health-permissions`. `App.tsx` shows `screens/HealthPermissionsInfo.tsx`
    for it, before sign-in matters (a reviewer may open it signed out): what TURFR reads,
    what it never reads or writes, and the privacy notice link. A hand edit
    (`apps/mobile/DEVELOPMENT.md`). Phone check: Android settings → Apps → TURFR →
    Permissions → Health Connect → the "why" link opens the screen, cold and warm.
  - **Heart rate on the run page (2026-12-06):** run metrics version 3 adds `heartRate`
    (`averageBpm`, `maxBpm`) from the points' `heartRateBpm` (`runHeartRate` in
    `packages/domain`); the runner's own run page shows "Avg heart rate" and "Max heart rate".
    Only the owner's detail route serves metrics; never add it to a shared picture. The worker's
    metrics backfill recomputes runs still holding raw points (last 30 days) under version 3.
    This is the visible use Play's review of `READ_HEART_RATE` needs.
  - **4d, background sync: decided against (2026-12-06).** Built and then taken out the same
    day. Android's docs: "Your app can't read exercise route data created by other apps when
    it runs in the background" (`ConsentRequired` even with "Always allow"). TURFR never
    writes to Health Connect, so every watch run's route belongs to another app, and a
    background read could never send a run: it would only park it as needing the runner's
    OK. Asking `READ_HEALTH_DATA_IN_BACKGROUND` for no visible use would also fail Play's
    review. Runs keep coming in when the app opens (4c). A later option: a background check
    that only notifies "a watch run is waiting", if Play accepts that as a use.
  - **Bluetooth strap heart rate on phone runs (phase 5), started 2026-12-06:** the pure part
    is built: `src/heart-rate-strap-model.ts` reads the standard Heart Rate Measurement
    (0x2A37: 8/16-bit value, drops "off the skin", ignores energy and RR), decodes the base64
    a Bluetooth library hands over, and matches the latest reading within 5 s to a GPS point.
    6a and 6b (below) built the rest on 2026-12-06:
    1. **Native library: `react-native-ble-plx` 3.5.1 builds (6a, 2026-12-06).** It is a
       legacy `NativeModules.BlePlx` module (Java, RxAndroidBle 1.17.2) and runs through the
       new-architecture interop layer. A full `assembleDebug` (arm64) of `feat/wearables` at
       `89ce79d` plus the library passed from a short-path worktree, `C:/b/ble` (branch
       `try/ble-plx`, local only). Short paths avoid the Windows path-length failure; a fresh
       worktree needs the `.npmrc`, `local.properties` and a build of the app's workspace
       packages first (`pnpm turbo run build --filter=@runsphere/mobile^...`). The library's
       manifest merges `BLUETOOTH` and
       `BLUETOOTH_ADMIN` (max SDK 30), `BLUETOOTH_SCAN` (`neverForLocation`) and
       `BLUETOOTH_CONNECT`, nothing else new. Still unproven: that the module loads and scans
       at run time under the interop layer (first thing to check on a phone in 6b). The
       debug-APK permission check already failed before this (debug-only
       `CHANGE_WIFI_MULTICAST_STATE`, `RECEIVE_BOOT_COMPLETED`, `WAKE_LOCK`, `READ_APP_BADGE`);
       6b adds the four Bluetooth permissions to `required`.
    2. **Built (6b):** a `heart_rate_bpm` column on `activity_location_samples`, added by a
       metadata check on every start rather than a schema version (version 13 is taken on
       `feat/ios-app`), and `heartRateBpm` on uploaded points only where a point has one, so
       no older run's chunks change. The server already kept it and run metrics show it.
       - "Heart rate strap" in Watches and devices (`screens/HeartRateStrap.tsx`): Add asks for
         "Nearby devices" (location below Android 12), checks Bluetooth is on, searches 15 s for
         the Heart Rate service and keeps the strap tapped, per account in SecureStore
         (`turfr.hr-strap.v1.<accountId>`, cleared with the account). Remove forgets it.
       - During a run (`heart-rate-strap-live.ts`, `startStrapLink`): connects while recording
         or paused, keeps two minutes of readings (Android can hand GPS points over late and in
         a batch), gives each saved point the latest reading within 5 s, and tries again every
         10 s after a drop. A line under the stats says "Heart rate 152 bpm", "Finding your
         strap…" or "Strap out of reach. Trying again…". With no strap the run records exactly
         as before.
       - Android only: `react-native.config.js` keeps the library out of iOS (no CoreBluetooth,
         `Podfile.lock` unchanged).
    3. **Built (6b):** the four Bluetooth permissions are hand-written in the main manifest with
       the library's flags and required by `verify-android-permissions.mjs`; they are not in
       `app.config.ts` (it can't carry the flags; `DEVELOPMENT.md` says what to put back after
       a prebuild). The APK check now accepts the four normal permissions libraries merge in
       (wake lock, boot completed, Wi-Fi multicast, badge), which had made it fail on every
       local debug build. A full arm64 `assembleDebug` passes from `C:/b/ble`.
    4. **Phone check (owner):** add a strap, run with it including a stretch with the screen
       locked, and check the run page shows heart rate. Unverified: that the library loads and
       scans under the new-architecture interop layer, and whether Android 14+ keeps readings
       coming with the screen locked under the `location` foreground service alone (if not,
       the service may also need the `connectedDevice` type).
  - **4d, still open:** Play's Health Connect declaration (`docs/play-store-submission.md`: no
    Play upload from this branch until then).
  - **Compile check (2026-12-06):** `./gradlew :app:compileDebugKotlin` passes, so the
    `MainActivity.kt` hand edit (the "why TURFR asks" screen) compiles. A full
    `assembleDebug` wasn't possible from this worktree (Windows path length breaks the C++
    steps); the owner's next dev build is the first full build.
- **Next:** a phone check with a **new dev build** (`android:assemble:debug`; set `ANDROID_HOME`
  because `local.properties` isn't committed; on Windows build from a short path, since deep
  worktree paths break the native C++ steps). Check:
  - Step 3: add a GPX/FIT file. While its details load, its results may briefly show the Turf
    wording.
  - 4c: a real watch run synced to Health Connect arrives with its route, heart rate and
    "From Health Connect" badge, with no second copy on another "Get new runs".
  - 4d: Disconnect → "Delete them and disconnect" removes those runs from "Your runs"; a
    later Connect doesn't bring them back.
  - Then propose the next 4d item.
- **Step 5, watch brands' clouds (owner chose 2026-12-05 to build ahead of the tester poll;
  Polar first, because AccessLink is open to anyone):**
  - **5a, shared groundwork (built, server only):** migration `071_wearable_connections.sql`
    (`wearable_connections`, one row per runner and brand, deleted on disconnect; one brand
    account per TURFR account; `wearable_connect_states` for a sign-in in progress, ten
    minutes, only a hash of the state). Tokens sealed with AES-256-GCM under
    `WEARABLE_TOKEN_KEY`, bound to brand and account (`services/api/src/wearables/token-seal.ts`).
    A brand is one `WearableProvider` (`wearables/providers.ts`: sign-in address, finish
    sign-in, revoke; PKCE when the brand uses it); `wearableSetupFrom` opens connections
    only with the key, `APP_BASE_URL` and at least one brand, and none is wired in yet.
    Routes (`wearables/wearable-routes.ts`, only while `WEARABLES_ENABLED`):
    `GET /v1/wearables`, `POST /v1/wearables/:provider/connect` (gives the sign-in address),
    `GET /v1/wearables/:provider/callback` (no login; decides nothing, only hands the brand's
    answer to the app as `runsphere://wearables/<brand>?state=…&code=…` or `&error=denied`),
    `POST /v1/wearables/:provider/finish` (the app, with its login, sends that answer; the
    sign-in must be one this account started, so a link started on someone else's account
    can't send your runs to it; answers `connected|denied|taken|expired|failed`; `taken`
    revokes nothing, since some brands revoke per brand account and that would cut off the
    runner already connected),
    `DELETE /v1/wearables/:provider?runs=keep|delete` (tokens and, if chosen, the brand's runs go
    in one transaction through `deleteSourceRuns`; then the brand is asked to forget TURFR,
    best effort). Logs carry neither tokens nor the callback's `code`/`state`
    (`redactUrlSecrets`), and a brand's error text is never logged, only its kind. A
    `wearable_connect` rate limit covers connect and callback. Test:
    `wearables/wearable-connections.integration.test.ts` (in `test:integration`).
  - **5b, Polar (built, server and worker, 2026-12-05; not yet seen against real Polar):**
    from AccessLink v3's docs as read on 2026-12-05 (polar.com/accesslink-api). The page's
    appendix (sport list) and changelog (newest entry 2026-11-20) didn't load; read the
    changelog before going live.
    - `wearables/polar.ts`: sign-in at `flow.polar.com/oauth2/authorization` (code flow, no
      PKCE, scope `accesslink.read_all`); one token exchange at
      `polarremote.com/v2/oauth2/token` with the client's Basic auth, **never retried** (Polar
      ends every token of a grant whose code is reused); then `POST /v3/users` with a random
      `member-id` (409 "already registered" counts as connected; 403 means Polar consents
      aren't accepted and answers `consent`, so the app can say "accept Polar's data sharing
      at account.polar.com"). Revoke is `DELETE /v3/users/{id}`. Runs are read as FIT
      (`/v3/exercises/{id}/fit`); the reader refuses non-runs and route-less treadmill files.
      The docs give `expires_in` (about a year) and also say tokens last until revoked:
      `expiresAt` is kept, and a 401/403 marks the connection `needsReconnect`.
    - `POST /v1/webhooks/polar` (`polar-webhook-routes.ts`): HMAC-SHA256 hex of the raw body
      under `POLAR_WEBHOOK_SECRET`, in `Polar-Webhook-Signature` (raw body is our reading;
      the first real notice confirms it, and a mismatch logs `wearable.webhook_bad_signature`).
      Polar's `PING` is answered 200 unchecked (it comes before the secret exists). An
      `EXERCISE` notice for a connected runner queues one `wearable.import` job (migration
      `072` dedupes a resent notice); others are answered 200 and dropped.
    - The worker job (`importWearableRun`, in `services/worker/src/delivery.ts`) fetches the
      file with the runner's token and stores it through `storeImportedRun` as
      `source = 'polar'`. A run the runner deleted stays deleted. Settled without a run: gone
      (404, or disconnected), not a run, access lost. Retried: 429, 5xx, network, or the
      worker not set up (it fails rather than drops, so a run isn't lost).
    - **Retries (done 2026-12-06):** `wearable.import` and `wearable.revoke` get 30 tries,
      about a day (`longRetryTopics` in `services/worker/src/worker.ts`), since Polar was
      already answered 200 and won't resend. A brand down for longer still loses the run; a
      staff "retry failed imports" action would cover that if it ever happens.
    - **No backfill:** AccessLink returns only exercises uploaded after the runner was
      registered, within 30 days, so "bring in your last 30 days" doesn't apply to Polar.
    - **Owner, to go live (in this order):**
      1. Register two AccessLink clients at admin.polaraccesslink.com, one for a dev tunnel
         and one for production (Polar allows one webhook per client). Callback:
         `APP_BASE_URL/v1/wearables/polar/callback`.
      2. Set `WEARABLES_ENABLED=true`, `WEARABLE_TOKEN_KEY` (`openssl rand -base64 32`),
         `APP_BASE_URL` (public https), `POLAR_CLIENT_ID`, `POLAR_CLIENT_SECRET` for **both**
         the API and the worker, and deploy this branch.
      3. `pnpm --filter @runsphere/api polar:webhook create` (Polar's PING must reach the
         deployed API). It prints `POLAR_WEBHOOK_SECRET` once: set it on the API and
         redeploy. Notices before that are refused and Polar resends them.
      4. Read Polar's API agreement (polar.com/en/legal/polar-api-agreement). If it limits
         who may see a user's data, as Strava's terms do, `runSourceRules` should keep Polar
         runs off the shared map: a product decision.
    - Check per brand, in its current docs: how revoking works (per token or per brand
      account), what a second sign-in by the same brand user does to the first grant, and
      whether tokens expire. `WearableProvider` assumes an OAuth2 code flow; confirm
      Garmin's fits it.
    - **Token refresh (built 2026-12-06):** a brand may implement `refresh`. The import job
      refreshes tokens within five minutes of their end with the connection row locked,
      and stores the new pair before using it (Wahoo ends the old pair once the new token
      is used). A refused refresh (400/401) marks the connection `access_lost`; the brand
      being down retries the job. Disconnect and erasure refresh before revoking.
    - **Reconnecting with a different brand account (built 2026-12-06)** revokes the old
      account's grant after the new one is stored; the same account's is left alone.
  - **Wahoo (built 2026-12-06, not yet tried against Wahoo):** `wearables/wahoo.ts` and
    `wahoo-webhook-routes.ts`, from Wahoo's public docs read that day
    (cloud-api.wahooligan.com). OAuth2 code flow with the secret, scopes `user_read
workouts_read offline_data`; the Wahoo id from `/v1/user`; tokens last two hours and
    are refreshed; `POST /v1/webhooks/wahoo` takes a `workout_summary` notice carrying the
    app's `webhook_token` (Wahoo doesn't sign) and queues outdoor runs only (types 1, 3, 4,
    67); the job reads the FIT through `/v1/workouts/:id` → `workout_summary.file.url`,
    fetched from any public https host without the token (the docs show only a placeholder host); revoking is `DELETE /v1/permissions`. Owner:
    request a Wahoo app (approval needed; a sandbox app allows 25 calls in 5 minutes),
    register the redirect and webhook URLs and a webhook token, set `WAHOO_CLIENT_ID`,
    `WAHOO_CLIENT_SECRET` (API and worker) and `WAHOO_WEBHOOK_TOKEN` (API), and read
    Wahoo's API agreement for limits on showing runs to others. Unverified until a real
    Wahoo run: the token call taking a form body (the docs show query parameters), and
    whether the file address needs the token (the docs don't say; it's fetched without).
  - **Blocked on access (checked 2026-12-06):** Suunto's partner program hides the FIT
    download, refresh, revoke and webhook signing behind its login; Garmin's technical
    docs come with Starter access (apply at garmin.com/en-US/forms/StarterGarminConnectDeveloperAccess);
    COROS has no public developer program. None is built from memory: each needs its
    current docs first.
  - **Devices & connections, redone (2027-01-01, the owner's pick of three):** what is connected
    first, then one "Add a device" list (`screens/DeviceSections.tsx`), shared by the phone's
    store and the brands (`use-watch-brands.ts`). Tapping a connected device opens Disconnect; the
    line on what TURFR reads stays in view before anything is connected (Polar's agreement 3.1.2).
    **Logos:** Health Connect's is Google's own download, on white as its guidelines ask
    (`assets/brand/health-connect.png`). Apple Health and Polar show a plain icon: Apple's artwork
    needs its licence accepted by the account holder, may only be in the iPhone app and may not be
    redistributed, so it can't sit in this public repository; Polar's needs Polar's say-so.
  - **5c, app (built 2026-12-05):** a "Watch accounts" group in "Watches and devices"
    (`screens/WatchBrands.tsx`, words in `watch-brands-model.ts`), shown only for brands the
    API offers. Connect opens the brand's sign-in in the phone's browser with React Native's
    `Linking` (no new native module, so no extra build). The API's callback sends the runner
    to `runsphere://wearables/<brand>?state=…&code=…`; `App.tsx` puts that link in
    `brand-sign-in-return.ts`'s inbox and the screen finishes the sign-in, including one
    that came back before the screen was open. Each sign-in result has its own line (Polar's
    "consent" points to account.polar.com), `needsReconnect` shows "Connect again", and
    Disconnect asks keep-or-delete. **Phone check:** that the browser hands `runsphere://`
    back to the app after Polar's sign-in (Chrome may ask first), and that a cold start
    through that link finishes once "Watches and devices" opens.
  - **Done before merge (2026-12-06):** account erasure queues a `wearable.revoke` job per
    connection in the erasure transaction (`wearables/wearable-revoke.ts`), so the brand is
    told even while it's down (Polar's agreement 3.3); the account export lists
    `watchAccounts`; "Watch accounts" says what TURFR reads before connecting (agreement
    3.1.2).
- **Live on production since 2026-12-06** (the closed test has no runners): Railway's api and
  worker deploy from `feat/wearables` with `WEARABLES_ENABLED` and the Polar settings, and
  Polar's webhook `x5l1n10d` points at production. Every push to `feat/wearables` deploys.
  When the feature merges, point both services' deploy triggers back at `main`. Rotate the
  Polar client secret (it was shared in chat) before real runners connect.
- **Trying it locally:** run the API with `WEARABLES_ENABLED=true`, flip the app flag on a local
  build only, and ask before starting the emulator.
- **Owner's own to-dos, not blocking the build:** tester poll (which watches they wear), Garmin
  Connect Developer Program application (draft answers were given in chat), the privacy policy
  (still a draft banner; must cover watch data: Polar's agreement 3.1.4 and Play's Health
  Connect review), Polar's Brand Guidelines for the "From Polar" credit, and the phone check
  of the Polar sign-in and a real Polar run.
- **Tests:** `services/api/src/run-import/*.test.ts` (readers, unit), and
  `run-import.integration.test.ts` (PostGIS, in the root `test:integration` script), against
  `runsphere_test` on port 15435.

Provider details below (API access, terms, approval steps) are from memory and
change often. Check each one against the provider's current developer terms
before committing to it.

## The devices, sorted by how a run reaches us

Wearables differ less by brand than by **where the run is recorded** and **how
it gets out**. That sorts them into five kinds, and each kind gets one
integration path.

| Kind                                                | Examples                                                                                        | Has its own GPS?                       | How the run gets to us                                                                       | Path                                                                                |
| --------------------------------------------------- | ----------------------------------------------------------------------------------------------- | -------------------------------------- | -------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| A. GPS sports watch with a cloud API                | Garmin, Coros, Polar, Suunto, Wahoo                                                             | Yes                                    | The brand's cloud pushes a finished activity (usually a FIT file) to our server              | **Provider cloud API**                                                              |
| B. Smartwatch syncing into the phone's health store | Galaxy Watch (Samsung Health), Pixel Watch and Fitbit, Wear OS watches, some Amazfit and Huawei | Most do                                | The brand's phone app writes the workout, with route, into Health Connect, where we read it  | **Health Connect** (Android), HealthKit later for iOS                               |
| C. Budget band or watch                             | Noise, boAt, Fire-Boltt, Mi Band and many others common in India                                | Usually not (some use the phone's GPS) | Their own app only, sometimes Health Connect with steps and heart rate but no route          | **Health Connect for heart rate**; the run itself is recorded by TURFR on the phone |
| D. Bluetooth heart-rate strap or armband            | Polar H10, Garmin HRM, Wahoo TICKR, Coospo                                                      | No                                     | Live, over standard Bluetooth Heart Rate (service `0x180D`) while TURFR records on the phone | **Live BLE heart rate**                                                             |
| E. Anything else                                    | Older watches, other apps, a file from a friend's watch                                         | Varies                                 | The runner exports a GPX, TCX or FIT file                                                    | **File import** (fallback)                                                          |

**Strava as an aggregator: not for v1.** Its late-2024 API terms say a user's
Strava data may only be shown to that user. Turf is shown to everyone, so a
claim made from Strava data would break that. Verify the current terms; if they
still say this, Strava runs could at most count toward your own private stats.

**Watch apps of our own (Wear OS, watchOS): later.** Recording on the wrist
with a TURFR watch app is the best experience and the most work (4 to 8 weeks
per platform, plus a second app to maintain). Paths A to E cover most runners
first.

## Rules every source follows

These come from ADRs and CLAUDE.md and don't change for wearables.

1. **One pipeline.** An imported run becomes an ordinary
   `activity_submissions` row with chunks. The same worker validates it,
   trims it for privacy (ADR-0002), works out distance and derives it. No
   second scoring path.
2. **The server decides.** Distance, XP, claims and awards come from the
   server's processing of the trace, never from numbers the device reports.
   Garmin's distance is shown for reference at most.
3. **Heart rate never counts.** Under ADR-0005, heart rate, calories and
   training load never raise a score, XP or a claim. They are for the runner's
   own charts.
4. **Running only.** Keep only running sessions: Health Connect `RUNNING`
   and `RUNNING_TREADMILL`, FIT `sport = running`, GPX/TCX tagged as a run or
   untagged. Treadmill runs have no route, so they can't claim and count only
   toward time-based XP (decide in the ADR).
5. **Seasons by start time.** Seasons are judged by when the run started
   (B32), from the source's own start time. A run synced late from last month
   can't claim, as the runs list now shows.
6. **No coordinates or health values in logs.** Extend `pinoRedactionPaths` to
   the new payloads. Never log webhook bodies, tokens or files.

## Trust: what an imported run can do

An imported run has no start-of-run verification and is easier to fake than a
phone recording (a GPX file is plain text). So each run gets a trust level from
its source, stored with the run and checked by the server:

| Source                                     | Counts for stats and history | XP              | Claims ground and Ghost Race                                       | Quests |
| ------------------------------------------ | ---------------------------- | --------------- | ------------------------------------------------------------------ | ------ |
| Phone recording (today)                    | Yes                          | Yes             | Yes                                                                | Yes    |
| Phone recording with BLE heart rate (D)    | Yes                          | Yes             | Yes                                                                | Yes    |
| Provider cloud (A), signed webhook, recent | Yes                          | Yes             | **Yes**, if synced within 72 h of the run                          | Yes    |
| Health Connect workout with route (B)      | Yes                          | Yes             | **Yes**, if synced within 72 h; `run-integrity` checks still apply | Yes    |
| File import (E)                            | Yes                          | Time-based only | **No**                                                             | No     |

`run-integrity.ts` stays the only place that can refuse a claim. Imported
traces also feed it signals: point spacing, accuracy fields, impossible
speeds, and a trace that copies another account's run.

**Duplicates.** Many runners will record on both the phone and the watch, or
sync one watch run through two paths (Garmin to Health Connect _and_ Garmin
direct).

- For the same account, runs whose times overlap by more than 50% are one run.
- Keep the better-quality copy: the one with more points and better accuracy.
  The runner can swap it on the run's page.
- A run claims at most once, as now (B4). If a duplicate's other copy already
  claimed, the duplicate can't claim.
- `(source, source_activity_id)` is unique, so a repeated webhook or re-sync
  changes nothing.

## Data model

Migration `070_activity_sources.sql`, or the next free number:

- `wearable_connections`:
  - account id, provider (`garmin`, `polar`, `coros`, `suunto`,
    `health_connect`)
  - provider user id
  - tokens, encrypted with AES-GCM under a key from the environment (never
    plain text, never logged)
  - scopes, connected/revoked times, last sync, last error
  - `ON DELETE CASCADE` from the account (ADR-0012)
- `activity_submissions` gets four new columns:
  - `source`: `phone` (default), `health_connect`, `garmin`, …, `file`
  - `source_activity_id`
  - `source_device`: a model name such as "Forerunner 265", shown to the runner
  - `trust_level`
- Optional `heartRateBpm` on chunk points. Heart rate is health data, so it
  follows the raw-trace retention rule and goes in the account export and
  deletion. No new table is needed.
- A worker job type `wearable_import` in `outbox_events` (idempotent, dedupe
  key `provider:activityId`).

Contracts in `@runsphere/contracts`: connection list and connect/disconnect,
file upload, run source in `ActivityStatusResponse`/`ActivityDetailResponse`,
and heart rate in metrics.

## Phases

### Phase 0: decisions and compliance (about 1 week, partly waiting on others)

- **ADR-0020:** the trust table, duplicates, the heart-rate rules, and which
  providers to support.
- **Privacy policy and consent:** heart rate and workout data are health data.
  India's DPDP Act needs clear consent for each purpose, and deletion. Add an
  explicit "Connect" consent screen per source, and a disconnect that deletes
  stored tokens. Decide whether disconnecting also deletes imported runs, and
  ask the runner.
- **Google Play:** Health Connect permissions need a health-apps declaration
  form and a privacy policy that covers them. Approval can take weeks, so start
  it early.
- **Provider applications:** Garmin's Connect Developer Program needs an
  approved business application. Coros and Suunto are partner programs; Polar
  AccessLink is open. Apply for all of them in week 1; their lead time sets
  the schedule.
- **Cost forecast:** update `docs/cost-model.md` (ADR-0010). Expect it to stay
  in the green band; see the overhead section below.

### Phase 1: import foundation and file import (about 1.5 weeks)

**Server side built (2026-12-04), differing from the outline below in three ways:**
the file readers live in `services/api/src/run-import/`, not `packages/domain`,
so the phone app doesn't bundle them; the endpoint takes the file as raw bytes
(`application/octet-stream`) rather than multipart, so no upload library is
needed; and FIT files are read with `fit-file-parser` (MIT) rather than
Garmin's SDK, whose licence is an agreement the owner hasn't accepted. Runs
with no route (treadmill) are refused at import for now. Migration 070, the
rules in `packages/domain/src/run-source.ts`, and the duplicate check in the
worker are in. The app side (picker, badges, copy) was built the same day; see
"Pick up here".

Build the shared pipeline once, using the simplest source.

- **Server parsers in `packages/domain`** (pure and unit-tested): GPX, TCX
  and FIT turn into points with `recordedAt`, accuracy where present,
  altitude, heart rate and pause markers. FIT timer stop/start becomes
  `afterPause`. Use a maintained FIT parser and pin it.
- **Endpoint:** `POST /v1/activities/import`, multipart, a 10 MB cap and a
  rate limit. It parses, checks for running only, creates the submission with
  `source = file`, `trust_level = file`, then lets the normal worker process
  it. Raw files are never kept.
- **Duplicate detection** in the worker, and a "Kept your watch's copy"
  notice.
- **App:**
  - An "Import a run" entry in the run log, using the document picker. Check
    whether that needs a native build.
  - A source badge on run cards and the run page.
  - "This run can't claim ground because it was imported from a file."
- **Tests:**
  - Fixture files from Garmin, Coros, Polar, Apple and Strava exports, with
    coordinates moved away from real homes per CLAUDE.md.
  - Cases: pauses, a run across midnight and across a month end, and a
    treadmill file.

### Phase 2: Health Connect on Android (about 2 weeks, plus Play review)

This covers kinds B and C: the most devices for one integration.

- **Native module:** `react-native-health-connect`, or an Expo module wrapping
  it. This needs a new app build. `apps/mobile/android` is hand-edited, so
  add the manifest entries (permissions, the permission-rationale activity)
  by hand and don't run prebuild (see `DEVELOPMENT.md`).
- **Permissions requested:**
  - Exercise sessions, exercise routes (Android asks for a route per session
    or all at once), heart rate, and optionally steps.
  - Background reads need `READ_HEALTH_DATA_IN_BACKGROUND` on newer Android,
    so ask only when the runner turns on auto-sync.
- **Sync:**
  - When the app opens, and in the background if allowed, read running
    sessions since the last sync.
  - For each new one, read its route and heart rate, then upload it through
    the normal chunked, checksummed path with `source = health_connect`.
- **Pairing with TURFR's own recording:** if the runner recorded on the phone
  too, the duplicate rule keeps one. For kind C (band with no GPS), attach the
  band's heart rate to the phone-recorded run by matching times, instead of
  creating a second run.
- **App:** a Settings → "Watches and devices" screen.
  - Each source shows connected/not, last synced, "Sync now" and
    "Disconnect".
  - The copy follows `docs/voice.md`: "Runs from your watch show up here after
    it syncs."

### Phase 3: Garmin cloud (about 1.5 weeks after approval)

Garmin is the most common GPS watch among serious runners.

- **OAuth connect** through the system browser (`expo-auth-session`), with the
  callback on the API. Store the tokens encrypted.
- **Webhooks:**
  - Garmin's activity push or ping hits `POST /v1/webhooks/garmin`.
  - Check the signature or token, answer 200 fast, and queue a
    `wearable_import` job in `outbox_events`.
  - The worker fetches the FIT file, parses it (phase 1), and creates the
    submission with `source = garmin`.
- **Disconnects:** handle deregistration and user-permission-change webhooks;
  mark the connection revoked.
- **Backfill:** offer "Bring in your last 30 days" once at connect. Those runs
  are history only: older than 72 h means no claims.

### Phase 4: more providers (3 to 5 days each)

Build a `WearableProvider` adapter interface in the API, with `connect`,
`handleWebhook`, `fetchActivity` and `revoke`, and add Polar AccessLink, Coros,
Suunto and Wahoo behind it. Each one is a new adapter, fixtures and a row on
the devices screen. Order them by what closed-test runners actually wear: ask
them before building.

### Phase 5: live Bluetooth heart rate (about 1 week)

For kind D, and for watches that broadcast heart rate over Bluetooth.

- **Native module:** `react-native-ble-plx`, which needs a new build and the
  Bluetooth permissions (`BLUETOOTH_SCAN`, `BLUETOOTH_CONNECT`).
- **Pair** from the pre-run screen with "Add heart rate strap". It remembers
  the device and reconnects at the next run.
- **During the run:** read the standard Heart Rate Measurement characteristic
  and save `heartRateBpm` on recorded points. If the strap drops out, the run
  carries on without it and says so once.
- **Show** heart rate in the live HUD only if the runner wants it. Show zones
  on the run page, as information only (ADR-0005).

### Phase 6, later: TURFR on the wrist

A Wear OS app first (Android-first product), then watchOS with an iOS release.
The watch records GPS and heart rate, shows distance, pace and loop status,
and hands the run to the phone app over the Data Layer, which uploads it as
`source = phone` with full trust. Plan this separately when phases 1 to 3 show
how many runners use watches.

## Overhead

| Area            | Cost                                                                                                                                                                                                                                                                                                                                         |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Money           | Small. Garmin, Polar, Coros and Suunto developer APIs are free to approved partners (check). Imported runs cost the same as phone runs to store and process; heart rate at one sample a second adds about 3,600 small numbers an hour. Webhooks and the import worker fit in the existing API and worker. Likely no change to the cost band. |
| App builds      | Health Connect, Bluetooth and possibly the file picker are native, so each needs a new APK/AAB, not a JS-only update. Manifest edits go in by hand because `android/` is hand-edited.                                                                                                                                                        |
| Store and legal | Play's health-apps declaration, privacy policy updates, DPDP consent and deletion, and a provider agreement per brand. Some have branding rules, such as showing "Garmin" correctly and attribution on imported runs.                                                                                                                        |
| Security        | Encrypted OAuth tokens and key handling, signed webhooks, upload limits, and parsers fed untrusted files (fuzz them with bad fixtures).                                                                                                                                                                                                      |
| Ops and support | Webhook failures, expired tokens, providers changing their APIs, "my watch run didn't show up" questions. Add a sync-status line per source and an alert on import job failures. Expect this ongoing maintenance to cost more than the build.                                                                                                |
| Anti-cheat      | Imports widen the ways to fake a run. Hence the trust table: file imports never claim, and only recent signed or platform-synced runs can. Watch claim refusals by source after launch.                                                                                                                                                      |
| Battery         | Health Connect sync is light. A Bluetooth strap during a run costs a little, but much less than GPS.                                                                                                                                                                                                                                         |

## Effort

| Phase                                | Time                                                 |
| ------------------------------------ | ---------------------------------------------------- |
| 0. Decisions, ADR and compliance     | about 1 week (reviews take longer in the background) |
| 1. Import foundation and file import | about 1.5 weeks                                      |
| 2. Health Connect                    | about 2 weeks, plus Play review                      |
| 3. Garmin                            | about 1.5 weeks, once approved                       |
| 4. Each further provider             | 3 to 5 days                                          |
| 5. Bluetooth heart rate              | about 1 week                                         |
| 6. Watch apps                        | 4 to 8 weeks per platform, later                     |

**Phases 0 to 3 take about 6 to 7 weeks for one developer.** That covers GPS
watches through Garmin, most smartwatches and bands through Health Connect,
and everything else through file import.

## Recommended order

1. **Phase 1, file import.** It builds the whole pipeline, duplicate handling
   and trust levels, with no outside approvals.
2. **Phase 2, Health Connect.** It reaches the most devices in India for one
   integration.
3. **Phase 3, Garmin.** Apply in week 1 so approval is ready by then.
4. **Phase 5, Bluetooth heart rate,** if runners ask for heart rate on phone
   runs.
5. **Phase 4 providers,** in the order the closed-test group needs them.
6. **Phase 6, watch apps,** when usage justifies them.
