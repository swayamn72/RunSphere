# RunSphere — Bugs and Risks (verified)

> Written 2026-11-20 from a read-only inspection of commit `92bbee6`. Each item lists the evidence
> and a **confidence** level:
>
> - **Confirmed**: I read the full code path and the defect follows directly.
> - **Likely**: the code strongly suggests it, but it depends on runtime or device behaviour I didn't run.
> - **Unverified**: worth checking. I didn't establish it either way.

Severity: **S1** blocks launch or loses data/security · **S2** a core feature is broken or degraded ·
**S3** correctness or quality · **S4** hygiene.

## 1. Functional bugs

Numbers are unique but not in order. On 2026-12-22 seven entries that reused B78–B84 became
B106–B112, and B100 and B102 swapped so that B100 is the mock-location check, as the code comments
say. Older commit messages use the previous numbers.

### B154 — Back during sign-up reset both privacy choices (S1 privacy, fixed 2026-12-30)

After saving Only me, going back from location and pressing Continue again could make the profile
public and searchable. The sign-up flow now keeps both choices independently, even when the profile
narrows who can see runs. Both controls stay locked while a save is pending. Render tests cover
private and mixed choices across Back and Continue.

### B155 — A failed audience save looked successful (S1 privacy, fixed 2026-12-30)

Sign-up now keeps the choices and offers a retry until the write succeeds. A change to trimming
alone no longer marks the audience review complete. Covered by mobile and PostGIS tests.

### B156 — Declining location skipped the route privacy save (S1 privacy, fixed 2026-12-30)

Every exit from the location step now waits for an enabled trim setting, including after denial.
A failure offers retry. Leaving the switch off preserves existing account settings.

### B157 — A weak GPS fix could put home outside the hidden area (S1 privacy, fixed 2026-12-30)

Home and Settings require precise access and a fix within 30 seconds with accuracy of 50 m or
better. Neither saves an unreliable centre. The first-run prompt stays available for retry.

### B158 — API request logs retained the area of a recent run (S1 privacy, fixed 2026-12-30)

The default request serializer drops query strings and fragments, including Home's route-derived
map bounds. The URL redactor also covers compass bounds and cursors. Check proxy logs separately.

### B159 — A failed local wipe could strand recordings after account deletion (S1 privacy, fixed 2026-12-30)

After confirmed deletion the app uses the pending logout marker and retries local cleanup. It
waits for all stores and never resubmits deletion. Session expiry still preserves unsent runs.

### B160 — Apple Health missed older workouts after late access (S2, fixed 2026-12-30)

An empty first Apple read keeps the 30-day window. Missing routes hold the cursor until they
arrive or age out. Pending Apple routes stay separate from Android permission requests.

### B161 — Home invited a first run while offering the same loop to claim (S2, fixed 2026-12-30)

Processing a run, resuming the app or retrying refreshes the dashboard together. Pending runs
suppress the first-run invitation. Earlier responses cannot replace a later refresh.

### B162 — Expired loops appeared as taken (S2, fixed 2026-12-30)

The summary excludes prior seasons, deleted runs and monthly expiry. A PostGIS test checks
those cases alongside a real takeover.

### B163 — Privacy-zone changes left old previews cached (S2, fixed 2026-12-30)

Saving or removing a zone clears run pages and invalidates the profile resources. The first-run
home question also invalidates those previews. A failed write preserves the cache.

### B164 — Home looked for ground around old runs (S2, fixed 2026-12-30)

The authenticated Turf summary returns optional bounds for the largest live claim. Home uses them
to frame the map and reads only one log item to check for a first run.

### B165 — Home map jobs outlived cards and left PNGs behind (S2, fixed 2026-12-30)

Home skips abandoned work, keeps a bounded memory cache and clears it on account changes.
While a native call remains stuck after timeout, other uncached cards show the fallback sketch.

### B166 — Source deletion could remove the only counted copy (S2, warning added 2026-12-30)

Both disconnect prompts now explain that another device's duplicate does not take over. Keeping
the runs is still available. No rejected or deleted copy is automatically restored.

### B167 — Quiet watch reads swallowed manual taps and backdated checks (S3, fixed 2026-12-30)

Manual taps during a quiet read share one follow-up when route approval is needed. Watches
uses a separate completion timestamp, independent of the pending-route read window.

### B170 — A page of future transitions could starve due competitions (S2, fixed 2026-12-30)

The sweep now filters and orders by the next transition before taking 100 rows. A database test
checks the opening boundary with 100 earlier competitions in their dispute windows.

### B171 — A stalled admin response blocked later requests (S2, fixed 2026-12-30)

Requests have a 20-second deadline through body reads. A timed-out refresh releases its lock.
A timed-out change prompts staff to check the saved state before retrying.

### B168 — The goal ring opened Challenges and Start lost Profile drafts (S3, fixed 2026-12-30)

Home opens Weekly goals with a direct return to Home. Start stays on the Profile overview and
is hidden on its subpages. Cancelling from the overview no longer reopens an old inbox entry.

### B172 — Disconnecting a watch repeated cleanup per run (S2, fixed 2026-12-30)

The same account and ordered run locks protect set-based cleanup. A PostgreSQL test for 100
Apple Health runs fell from 802 statements to 9 and verifies a rollback restores the whole set.

### B173 — Competition close wrote each result separately (S2, fixed 2026-12-30)

Batched inserts keep the locked transaction to nine statements for 100 entrants, including
transaction control. The regression checks rollback, scores, ties, inbox and delivery events.

### B174 — Provider delays held up run processing (S2, fixed 2026-12-30)

Long-running workers use a separate sequential delivery loop. Both loops finish in-flight work
before shutdown. One-shot workers retain their bounded single sweep.

### B169 — The guided tour could use up the map credit timer (S3, fixed 2026-12-30)

Covered tabs and retained offscreen Turf skip the timer. The visible map gets the full five
seconds after the overlay closes. Settings still carries the permanent credit.

### B176 — Global boards rescanned history and rewrote unchanged scores (S2, fixed 2026-12-30)

History is limited to accounts with activity in that week. A transaction locks current opt-ins,
drops stale rows and updates only changed standings. PostgreSQL tests compare row versions.

### B177 — Sync loaded the full recording history (S3, fixed 2026-12-30)

SQLite now selects pending rows for this account in the existing order, excluding terminal
server states. History remains available through the separate full list.

### B178 — Retired upload queue still exposed a second upload API (S3, fixed 2026-12-30)

The recorder owns uploads. The original encrypted database retains the logout marker and
clears legacy metadata on logout. Startup leaves existing rows intact.

### B175 — A failed scoring event could leave a challenge active forever (S2, fixed 2026-12-30)

After correcting the cause, an operator can requeue the existing failed event once. The
[recovery steps](docs/audit-remediation.md#recover-a-failed-challenge-score) cover eligibility
and verification. Tests race two retries and check for one result and one notice per runner.

### B179 — Run lists processed routes that the viewer could not see (S3, fixed 2026-12-30)

A hidden map now selects a null route in SQL. Only visible maps need simplification, current
zone clipping and serialization. The response still enforces the same view settings.

### Closed test 0.2.4 — watch data disclosure — 2026-12-16

- ✅ The signed 0.2.4 bundle (code 7) contains policy version `2026-12-16`. Its upload certificate
  matches the 0.2.0 and 0.2.3 bundles. Bundletool validation and 16 KB alignment checks passed.
- ✅ Railway deployed the API and worker from `main` at `c9e2c26`. Both health and readiness
  checks passed. The live notice now shows `2026-12-16` and covers Health Connect, Polar and heart rate.
- 🟡 Confirm Play's Health Connect approval and Data safety answers, then run the phone checks in
  `docs/plans/wearables.md`. The minimum Android version rose from 7.0 in 0.2.0 to 8.0.
  The unused Bluetooth permissions were removed on 2026-12-27 with the strap feature.
- ✅ Agreeing to a new notice no longer refuses an older app's version (409): the API records the
  text in force, as sign-up does. Without this, 0.2.0 testers would have been stuck on the agree
  prompt until they updated.

### Turf map retention and viewport loading — 2026-12-15

- ✅ Hidden maps expire on a RAM-based timer or a memory warning. Returning restores
  the account's last camera and overlay. A GPS fix respects a manually chosen view.
- ✅ Polygon views request a margin, retry the visible bounds if truncated and skip
  the cell grid. Grid and cluster views request the visible bounds directly.
- Check memory recovery, pan responsiveness and grid transitions on a low-RAM Android
  phone with a dense map. Automated tests simulate the timer and memory warnings.

### Phone run uploads — 2026-12-15

- ✅ A replayed create or interrupted upload still checks for missing chunks. Existing
  recordings retain their original 250-point boundaries across the upgrade.
- The immediate worker wake-up needs a session-capable PostgreSQL connection. The five-second
  poll still runs if notifications are unavailable. Device testing on weak mobile data remains open.

### Performance profile — 2026-12-13

- ✅ The owner’s training summary covers counted runs beyond the first page of
  the log. Deletion clears the cached personal best and weekly totals.
- Device review remains open for the three chart periods, large text,
  TalkBack and transitions between the latest run and the full log.

### Friends, Nearby and Turf — 2026-12-16

- ✅ The live map now draws held areas beneath the trail in Turf runs. A failed
  territory request leaves recording, route and pause controls available.
- ✅ Opening a profile no longer pushes the search field or the map controls down.
  Clearing a search drops late replies. The profile and search row share the request status.
- ✅ Nearby separates record values from names and dates. Empty events share one line.
- ✅ The map's history button used dark text on a dark fill in light mode. View history
  uses the theme's primary button pair. Failed history loads offer a retry and leave
  unknown counts blank.
- ✅ Tapping a city used to land between its claims. The camera opens wider and flat,
  with a count from the current layer. Returning from history keeps the selected
  area in view. A failed map refresh offers a retry.

### Mobile screen copy — 2026-12-16

- ✅ Run setup no longer repeats a screen-lock warning while waiting for GPS.
  It keeps the verification method on the run and still stops on a failed or dismissed prompt.
- ✅ Removed duplicate headings and repeated status text in Achievements, Devices and Social.
  The Global board keeps the runner’s rank when it falls outside the visible standings.
  Checked these screens on the Android emulator.
- ✅ Inbox rows skip duplicate labels and generic friend-request text while preserving personal messages.
- ✅ Friend tips now point to username search and invite links. Challenge invites show the
  seven-day expiry. Device imports still explain read access and the effect of deleting runs.

### Run map and results — 2026-12-15

- ✅ New phone runs without a detected loop no longer prompt a claim. A loop can
  close before the last point. Older summaries retain the Map review path.
- ✅ Finish and history now share responsive stats, split rows, sharing and delete confirmation.
  Checked the run map and Turf navigation on Android, and a short result at normal and 200% text.
- Open device checks include cancelling during GPS acquisition, screen lock and recovery,
  haptic cues and button clearance with Android gesture and three-button navigation.

### December audit remediation — Prior automated cycle passed; completion follow-up in verification

- **A04/A05/A07/A30/A33/A34:** Recover completed-local results, retain account-scoped offline runs
  on automatic session expiry, remove local GPS on remote run deletion, retry safety-share discovery,
  tolerate interrupted recorder upgrades, and serialize startup location cleanup. A32 uses incremental
  trace pages and immutable renderer chunks; completion adds incremental loop/quest state and cached source serialization. Retained geometry remains linear and needs device profiling.
- **A13–A19:** Serialize invite/block decisions and consent updates, hide pending erasures from
  third-party identity surfaces, archive a last-owner club on departure, hash email capabilities before
  SQL, commit webhook suppression with deduplication, and use consistent account/link lock ordering.
- **A35–A39:** Keep provider codes server-side behind account-bound completion handles, bind imports
  to exact grant generations, bound provider time/stream bytes, queue revocations before forgetting
  credentials, and reject mixed-sport files. Apply migration 083 (written as 081) before running these paths.
- These notes record implementation, not production deployment or device verification. Wearable,
  club, ML and H3 launch gates remain unchanged. The prior full cycle passed 2,947 unit and 379 PostGIS tests. Shared-service, dependency and performance follow-ups need their new full cycle.

### Audit A06/A08/A28/A31 — Fixed in code 2026-12-07 — Account-bound sessions

- Mobile credentials use one atomic SecureStore value. Reads migrate the previous layout on the
  next write; a persistent sign-out tombstone prevents stale legacy keys from restoring a session.
- Mobile session generations invalidate late refreshes and responses after sign-out/account change.
  Multi-request activity uploads can carry the original account identifier on every request.
- Admin requests retain their sign-in generation across refresh/retry and reject actions carrying
  tokens from another sign-in. Sign-out clears local access immediately and requests server-side
  refresh-family revocation. An offline revoke cannot be confirmed and is not reported as successful.
- Targeted storage/client tests pass. Full workspace/integration verification follows the complete
  remediation batch. Other audit findings remain open until their own fixes and tests complete.

### Audit A01/A02/A03/A29 — Fixed in code 2026-12-07 — Safety blocks, URL privacy and campaign cancellation

- **A01:** Both safety-share recipient readers now check blocks in either direction. An accepted
  contact loses list/update access after either runner blocks the other. A PostGIS regression
  starts an accepted share, makes an update available, then tests both block directions.
- **A02/A03:** The request serializer redacts location query values and invite path capabilities,
  including repeated/encoded query names. Existing email/OAuth redaction stays in place. These
  changes protect new log entries; previously written logs require normal retention/access review.
- **A29:** Admin bodyless mutations no longer declare JSON content. Campaign cancellation can
  reach Fastify's handler; requests with actual JSON bodies retain their header and serialization.
- These IDs refer to the December repository audit, not the branch-local B-number sequences.
  The other audit findings remain open. No product feature gates or staff roles change.

### B1 — ✅ FIXED 2026-11-20 (single-flight refresh, commit f3f0db3) — Users are logged out when several requests hit an expired access token (S1, Confirmed)

- `apps/mobile/src/api-client.ts` `request()`: on 401 each in-flight request calls `this.refresh()`
  independently. There is no single-flight lock.
- `services/api/src/auth.ts` `rotateSession()`: the second use of the same refresh token finds
  `used_at` already set and **revokes the whole family**, which kills the new token the first refresh
  just issued.
- Trigger: any screen that loads in parallel after the access token's 15-minute lifetime. `TurfScreen`
  fires 5 requests via `Promise.all`; FriendsScreen, NotificationsScreen and ClubsScreen also fire
  parallel requests.
- Fix: a shared in-flight refresh promise in the client, and optionally a short server-side grace
  window for the immediately previous token.

### B2 — ✅ FIXED 2026-11-20 (worker week-close job; see correction below) — XP, levels and weekly consistency are never awarded (S2, Confirmed)

> **Correction (2026-11-20):** the current week's XP did show, as a live projection. What never
> happened was persisting _closed_ weeks, so XP and level fell back every Monday. Fixed by a
> state-driven worker job (`progression_week_close`, migration 047) sharing one implementation with
> `POST /v1/progression/sync`, rather than a per-activity event.

- XP is written only by `POST /v1/progression/sync` (`progression-routes.ts`).
- No mobile code calls `syncProgression()` (`HomeScreen.tsx` explicitly avoids it), and the worker has
  no progression step after `processActivity`.
- Result: every account shows level 1 and 0 XP however much it runs.
- Fix: award progression server-side when an activity becomes `derived`, via an outbox event the
  worker consumes. The award is already idempotent through `xp_entries.dedupe_key`.

### B3 — ✅ FIXED 2026-11-20 (isolated jobs, queues drained independently) — The worker loop starves activity processing and has head-of-line failure (S1, Confirmed)

- `services/worker/src/worker.ts` `runWorker()` runs the full `processMaintenance()` (17 jobs,
  including the global-board full recompute) **before every single activity**, then processes at most
  one activity, one challenge and one delivery.
- If any maintenance job throws (geocode, ML feature extraction, campaign), the iteration aborts and
  **no activity is processed at all** until that job stops throwing.
- Fix: separate the queues from the scheduled jobs. Drain the activity and delivery queues in their
  own loop, run maintenance on a timer, and isolate each job with its own try/catch.

### B4 — ✅ FIXED 2026-11-20 (migration 048 + per-run lock + app filter) — The same run can be claimed for territory repeatedly (S2, Confirmed)

- `territory_claims.activity_id` has no unique constraint (migration 031), and
  `POST /v1/territory/claims` doesn't check for an existing claim from that activity.
- `TurfScreen.tsx:173` always offers the most recent `derived` run, even after it has been claimed.
- Effect: repeated self-carving, inflated `capture_count`, events and notifications, and noisy
  leaderboards and history.
- Fix: unique partial index on `(activity_id)`, plus an idempotent "already claimed" result.

### B5 — ✅ FIXED 2026-11-21 (tile advisory locks; PostGIS test fails 4/5 on the old code) — Two simultaneous claims on empty ground both succeed (S3, Likely)

> **Still open.** M2's per-run lock serialises two submissions of the _same_ run; two _different_
> runs on the same empty ground can still both claim.

- The claim transaction serialises only through `SELECT … FOR UPDATE` on _existing_ overlapping
  claims. With none, two concurrent requests both insert overlapping claims.
- Fix: a transaction-level advisory lock keyed on the coarse H3 parent cells (e.g. res 6), or
  SERIALIZABLE isolation with retry.

### B6 — ✅ FIXED 2026-11-20 (ADR-0012): password required, all sessions revoked, login refused while erasure is pending, email copy corrected, Play-required web pages added, address-keyed rows erased. Original finding below.

### B6 (original) — Account deletion is immediate and contradicts its own copy (S1, Confirmed)

- `DELETE /v1/account` (the endpoint mobile uses) sets `deletion_requested_at`, and the worker's
  `convergeAccountDeletion` hard-deletes on the **next sweep** (seconds).
- The `deletion_verify` email says "Deletion begins after a 30-day waiting period, and signing in to
  RunSphere cancels it". Neither is implemented, and login doesn't look at `deletion_requested_at`.
- No re-authentication is required, so a stolen access token is enough to erase an account.
- Fix: decide the policy (product and legal), add `deletion_scheduled_for`, cancel on sign-in, and
  require a password or recent auth.

### B7 — ✅ FIXED in code 2026-11-21 (M3.4): the API serves a page for every email link, plus RFC 8058 one-click unsubscribe; still to confirm with a real staging email — Email action links lead nowhere (S1, Confirmed)

- `services/worker/src/email-delivery.ts` builds links to `/verify-email`, `/reset-password`,
  `/confirm-email-change` and `/confirm-deletion` under `APP_BASE_URL`. No web app, admin route or
  mobile deep link handles them.
- Consequences: email can never be verified, so **safety contacts and shares can't be used** (both
  sides need `email_verified_at` and `trust_established_at`). Password reset and email change also
  can't complete.
- Fix: a minimal web page (or Android App Links / deep links) that POSTs the token to the existing
  `/complete` endpoints.

### B8 — ✅ FIXED 2026-11-20 — A run with zero points stays in `validating` forever (S3, Confirmed)

- `services/api/src/activity.ts` `processActivity`: `if (points.length === 0) return;` exits without a
  status change, and the worker then marks the outbox event processed.
- Fix: transition to `rejected` with reason `no_points`.

### B9 — ✅ FIXED 2026-11-20 — Activity processing is not transactional (S3, Confirmed)

- Four separate writes. `activity_validation_runs` has no `ON CONFLICT`, so a retry after a partial
  failure duplicates rows. A crash between writes leaves derivations without a status change.
- Fix: wrap `processActivity` in `withTransaction`.

### B10 — ✅ FIXED 2026-11-20 — The weekly goal week uses UTC, not Asia/Kolkata (S3, Confirmed)

- `quest-routes.ts weeklyGoalResponse` uses `date_trunc('week', now())`. ADR-0006 mandates
  Asia/Kolkata weeks, and other modules (progression, territory ranks) use Kolkata. Runs between
  Sunday 18:30 and 24:00 UTC count toward the wrong week.

### B11 — ✅ FIXED 2026-11-20 — The Ghost Race limit can be exceeded (S4, Confirmed)

- `territory-claim-routes.ts` counts views and then inserts in a separate statement. Concurrent
  requests exceed 3/hour. The docs claim DB-level enforcement.

### B12 — ⏸ DEFERRED (ADR-0013: no ML at launch) — The ML retrain job targets an endpoint that doesn't exist (S3, Confirmed)

- `ml-retrain-job.ts` POSTs `{ML_TRAINER_URL}/train`. `services/ml` exposes only `/health`, `/score`
  and `/recommend`; training is `python train.py`.

### B13 — ✅ FIXED 2026-11-20 — The Android permission verifier failed on Windows (S4)

- `apps/mobile/src/verify-android-permissions.mjs` passed `URL.pathname` (`/C:/...`) to `aapt` and
  crashed when a debug APK existed without `aapt` on PATH. It now uses `fileURLToPath`, looks for
  `aapt.exe`, and reports and skips the APK check when `aapt` is missing
  (`REQUIRE_APK_PERMISSION_CHECK=1` makes it fatal).

### B14 — ✅ FIXED 2026-11-20 — Lint and formatting kept CI red (S3)

- 92 ESLint errors (dead imports in `services/api/src/app.ts`, `require()`/`any` in mobile, one unused
  domain const) and 32 genuinely unformatted files (CI's first step is `format:check`). Both are now
  clean, so CI reaches typecheck, build, migrate and the PostGIS suites.

### B15 — The production mobile build has no API URL (S1 for release) — ✅ Fixed in config (2026-11-21)

- Each `eas.json` profile now names an EAS environment, the committed LAN IP is gone, and
  `apps/mobile/DEVELOPMENT.md` shows the `eas env:create` commands. The owner still has to set the
  real HTTPS address once a host exists (M4.3).

Was:

- `eas.json` `production` and `preview` define no `EXPO_PUBLIC_API_BASE_URL`. Unless it's set in the
  EAS dashboard, the app starts in the `configuration` failure state. `development` hardcodes a LAN IP.

### B16 — Docs disagree with the code on navigation and scope (S4, Confirmed)

- See PROJECT_ARCHITECTURE.md §9. Landing tab ✅ resolved 2026-11-20: **Home** (docs updated to
  match the code). Other drift remains.

### B17 — ✅ FIXED 2026-11-20 — Activity detail never returned run verification (S3)

- `GET /v1/activities/:activityId` didn't select the verification columns, so a verified run came
  back with no `verification`. It now selects them via `qualifiedVerificationColumns('submission')`.
- Correction to the first report: only **1** of the 4 failing "run verification" tests was this bug.
  The other 3 were a test-harness issue. The suite registers more than 10 accounts a minute from one
  inject address, and the (correct) registration rate limit answered 429. Each test account now uses
  its own `remoteAddress`.

### B18 — ✅ FIXED 2026-11-20 — Weekly-peak test expired with the calendar (S4, not a product bug)

- Correction to the first report: `territory-rank-job.ts` was correct. The test inserted claims into
  the _current_ season but ran the job with hardcoded September 2026 dates, so it has failed every
  day since 1 October. It now uses the 8th and 15th of the current season.

### B19 — Worker season tests fail after the API run-modes suite (S4, Fixed 2026-11-22)

- `services/worker/src/territory-claim-season.integration.test.ts` failed in CI and locally: the
  weekly rank and three-day warning jobs count every current-season claim, and
  `services/api/src/run-modes.integration.test.ts` (M9 9.3) left two rival accounts holding
  current-season claims each time it ran. It wasn't date-dependent, and a fresh CI database didn't
  help, because the API suites run first against the same database.
- Fix: the run-modes suite now erases every account it registers in `afterAll` (inside a
  transaction with `runsphere.account_erasure` on, since registration writes consent history), and
  their claims cascade. Verified: run-modes then the season suite, in CI order, 7/7 and 22/22.

### B20 — A failed upload could never be retried, and history read "offline" (S2, Fixed 2026-11-22)

- Found on a phone during the M9 9.29 device pass. `sync()` accepted runs in `failed` but moved
  them straight to `syncing`; the recorder only allows `failed → queued → syncing`, so it threw.
  "Retry sync" on a failed run therefore never worked, and because one throw aborts
  `syncPending`, Activity history showed "History is offline" on any phone holding one failed
  run, whatever the connection. The unit tests missed it because their recorder double accepted
  any transition.
- Fix: a failed run goes back to `queued` first (`activity-sync.ts`); the test double now enforces
  the recorder's real table (`canTransition`, exported). Verified on the phone: the stuck run
  uploaded and counted, and history loads.

### B21 — Opening any real quest failed, and quests opened as a broken card on the turf map (S2, Fixed 2026-11-24)

- `GET /v1/quests/:questId` grouped by `quest.id` over the `published_quest_versions` view.
  Postgres only infers grouped columns from a table's primary key, not a view's, so every request
  failed (500) and the app showed "Checkpoint details unavailable". No test called the route.
- On the phone, a quest pin on the turf map opened a small card with a stray line and no way in,
  and the quest list put a map and a sheet inside a scroll view, which rendered broken.
- Fix: the detail query groups by every selected column, and the lifecycle suite now calls it.
  A quest opens on its own dark map (`QuestDetailScreen`, `quest-map-model.ts`) with its stops and
  a suggested order. The turf map no longer shows quests, and the quest list is a plain list.
- Still open: the suggested route is straight lines between stops, not street routing. It is
  labelled as a suggested order, and the stops can be passed in any order.

### B22 — Quest completion could be lost after a run was saved (fixed)

Migration 058 queues the check in the same transaction that saves the derived run.
The worker retries temporary failures through the outbox. The migration also queues
checks for older eligible runs whose GPS data is still retained.

### B23 — Achievement checks could be missed after a run was saved (fixed)

Migration 059 queues the achievement check when a run becomes derived. The worker retries
temporary failures through the outbox, and the existing award and XP deduplication handles
retries and concurrent manual syncs. Older runs can still be reconciled by achievement sync.

### B24 — Every refusal read as "your session ended" (S2, fixed 2026-11-28, needs an app build)

- The mobile client turned any 403 into `AuthFailure('invalid-credentials')`. A 403 is the server
  refusing an action for a signed-in runner: racing your own ground or out of region, claiming from
  a Free or Quest run, a sharing pause. Each showed "session ended", and signing in again changed
  nothing. The `ApiFailure` 403 branches in the Ghost Race, clubs, friends and Play models never ran.
- Fix: only a 401 is an ended session (`api-client.ts`). A 403 stays an `ApiFailure` with the
  server's words; the claim button shows them, and a wrong deletion password still reads as one.

### B25 — Unfinished uploads kept raw GPS forever (S2 privacy, fixed 2026-11-28)

- Finalize was the only place that set `raw_trace_retention_until`, and the purge needs it, so an
  upload that never finished (phone died, app removed, abandoned) kept its raw points for good,
  against the 30-day promise. Chunk `sequence` was also unbounded, so one upload could store
  chunks without end.
- Fix: the worker's `abandoned_upload_expiry` job removes the points of any upload still
  unfinished 30 days after it began and rejects it as `upload_incomplete` (migration 060 indexes
  the unfinished ones). `sequence` is capped at 9,999, matching finalize's 10,000 chunks. The app
  now shows reason codes as sentences (`rejectedRunLead`); `no_points` used to appear raw.

### B26 — A deleted run kept its ground and its ghost (S2 privacy, fixed 2026-11-28)

- `DELETE /v1/activities/:id` removed the run's points and route but left its claim held on the
  public map and its trimmed ghost trace raceable by rivals (`ghost-race-access.ts` never looked
  at the run).
- Fix (owner decision, ADR-0011 amendment): the claim is released with `run_deleted_at`
  (migration 061, which also fixes runs deleted earlier), the ghost trace is deleted, and the
  release doesn't count as ground lost. `run-delete-claims.integration.test.ts`.

### B27 — Worker retries spent all five tries at once (S2, fixed 2026-11-28)

- A failed outbox job went straight back to the queue and was retaken in the same worker loop, so
  its five tries took milliseconds. A 30-second email, push or database outage failed every job in
  it for good: lost password-reset emails, unscored challenges, runs stuck checking (B28).
- Fix: one `recordFailedTry` for every queue waits 1, 5, 15, then 60 minutes between tries
  (`retryDelays`, `next_attempt_at`, migration 062), replacing the follow-up-only lease.

### B28 — A run whose check failed for good stayed "checking" forever (S2, fixed 2026-11-28)

- After the fifth failed try the job was given up but the run stayed `validating`. A worker that
  stopped mid-try on the last attempt left any queue's job claimed forever.
- Fix: the last failed try rejects the run as `processing_failed` in the same statement, and
  `failExpiredFinalAttempts` (was follow-ups only) fails expired last tries in every queue and
  closes their runs. Migration 062 closes runs already stuck. The app says it in words.

### B29 — One account that couldn't be erased blocked every erasure behind it (S2 legal, fixed 2026-11-28)

- `convergeAccountDeletion` erased pending accounts oldest first in one loop and stopped at the
  first failure; the next sweep started from the same account, so nobody behind it was erased,
  against ADR-0012's "within minutes", and only a worker log line showed it.
- Fix: each account is erased on its own; a failure rolls back that account alone, is logged by
  account id and database error code (never the message, which can quote erased values), and
  waits before the next try on the B27 schedule (migration 063), never giving up.

### B30 — App requests had no time limit (S3, fixed 2026-11-29, needs an app build)

- React Native's fetch never times out, so a connection that opened and then lost signal left a
  screen spinning, or an upload waiting, until the app was closed.
- Fix: every request is aborted after 25 s (`withRequestTimeout`, `api-client.ts`); the abort is
  a dropped connection, so screens show their offline state and uploads retry.

### B31 — Sign-in guesses were limited per address only (S3, fixed 2026-11-29)

- The login limit was keyed on address plus identifier, so rotating addresses allowed unlimited
  guesses at one account.
- Fix: also at most 20 failed sign-ins per account per 15 minutes from any address, keyed by the
  matched account (email and username share it); only failures count.

### B32 — A claim took the season of the button press, not of the run (S4, fixed 2026-11-29)

- A run on the last evening of a month, claimed after midnight, landed in the new season.
- Fix: `claimSeasonFor` (domain) uses the run's first point; a run whose season has ended is
  refused as `season_ended` instead of written into a closed season no reset would archive.

### B33 — The outbox was never cleaned up (S4, fixed 2026-11-29)

- Processed events were kept forever, and lookups by `aggregate_id` (run delete, erasure,
  challenge enqueue) scanned the whole table.
- Fix: the worker's `outbox_prune` job deletes events processed over 30 days ago, in batches,
  keeping failed and pending ones and a live challenge's marker; migration 064 adds the indexes.

### B34 — The live run clock froze and jumped (S2, fixed 2026-11-29, needs an app build)

- Reported on the v2 Play build: the run time sat still, then jumped 10–15 s. The recorder adds
  time only when a GPS point is saved (5 s apart at best), and the screen showed only that total.
- Worse, a point after an anchor (first clear fix after weak GPS, a 60 s gap, or a resume) was
  itself made an anchor, so after one weak fix the live time and distance stopped for the rest of
  the run. Display only: the server works its totals out from the raw points.
- Fix: anchors connect to the next point (`appendSample`); the screen counts on each second from
  the latest clear point (`liveDurationSeconds`), adding nothing while paused, on weak GPS, or
  past the gap.

### B35 — A locked phone's GPS points were counted more than once (S2, fixed 2026-11-29, needs an app build)

- Android hands screen-off points over in a batch, and each was saved without waiting for the
  one before, so several measured from the same earlier point: 15 s of running read as 30 s,
  with the distance inflated the same way. Display only; the server recomputes from raw points.
- Fix: `appendSample` saves points one at a time, in arrival order.

### B36 — The live totals parted from the server's after a GPS spike (S3, fixed 2026-11-29, needs an app build)

- The server judges each pair of points on its own; the phone also dropped the step after a
  too-fast one, and measured speed over at least 1 s. Now both follow `validateTrace`.

### B37 — Pause or Finish could do nothing straight after a resume (S2, fixed 2026-11-29, needs an app build)

- The first point after a resume makes the saved run `active`; a tap before the screen reread
  it asked for a transition from `resumed`, which was silently not applied, so the run kept
  recording. The screen also restarted the GPS stream on that switch, which could drop points.
- Fix: Pause, Resume and Finish read the saved state first (a second tap is a no-op), and the
  stream is keyed on recording or not. The quest countdown now ticks each second and starts at
  the first clear point, as the server times it.

### B38 — A pause of 60 s or less counted as running time on the server (S3, fixed 2026-12-28, needs an app build)

- Pauses were not uploaded, so `validateTrace` and `computeRunMetrics` joined the points either
  side of a short pause (a wait at a signal) and counted its time, and any distance moved, while
  the phone's live totals left it out. Two 5 s stretches around a 30 s pause became 40 s.
- Fix: the phone sends `afterPause` on the first clear point after a resume, including a
  recovered run, and uses it in its own metrics. A resume now takes priority over the too-fast
  check. Steps touching a weak point never count, so a weak first point needs no marker.
- `upload_after_pause` is set when a run is created and stays off for runs already on the phone,
  so their chunks and checksums don't change. Those runs still count short pauses.

### B39 — The live clock ran backwards on weak GPS and in tunnels (S2, fixed 2026-11-29, needs an app build)

- Found by replaying a run on a real SQLite database (`activity-recorder.sqlite.test.ts`). The
  clock showed counted time, which takes a stretch back once the GPS can't vouch for it: about
  6 s at a weak fix, 60 s after a tunnel.
- Fix: the screen shows a stopwatch (recorder schema 12, `active_seconds`/`active_since`): real
  time, stopped while paused, and for a run the app was closed in, at its last heartbeat.
  Counted time still drives distance, pace and the ghost.

### B40 — Run metrics measured distance 0.11% long (S3, fixed 2026-11-29)

- `computeRunMetrics` used the WGS84 equatorial radius; `validateTrace` and the phone use
  6,371 km, so a run credited 5.00 km read 5.01 km in its detail and splits.
- Fix: metrics measure on the validation sphere; `RUN_METRICS_VERSION` 2 has the worker's
  backfill recompute stored rows whose points are still kept. Credited totals are unchanged.

### B41 — A stolen session could move the account to another inbox for good (S1 security, fixed 2026-12-03, needs an app build)

- `POST /v1/account/email-change` asked for nothing but an access token. The thief confirmed
  from their own inbox, which signed the owner out, then reset the password there.
- The alert to the old address said "change your password", but a reset never cancelled the
  pending move, so the owner's only remedy left the thief's link working for 24 hours.
- The route had no per-account cap (any account could mail strangers), and a confirmation that
  hit a taken address spent its link anyway.
- Fix: the current password, or a fresh sign-in to the linked Google account, as for deletion
  (`reauthentication.ts`); 5 requests a day; a new request, a password reset and the move itself
  cancel other pending moves; confirmation is one transaction. The alert now says to reset the
  password, which cancels the move. The strict schema answers 400 to app builds that send no
  proof, so ship the app with the API.

### B42 — Every runner was signed out 30 days after signing in (S2, fixed 2026-12-03)

- Rotating a refresh token set `rotated_at` but never moved the session's `expires_at`, and
  `rotateSession` refuses an expired session, so daily users were signed out on day 30.
- Fix: each rotation extends the session to 30 days from now (an idle limit, not a fixed one).
  Refresh tokens are now stored as SHA-256 (they are 48 random bytes; argon2 cost a slow hash
  and verify on every refresh), with argon2 rows still accepted until they rotate out.
  Expired and revoked sessions are pruned by the worker (`session_prune`), not on every sign-in.

### B43 — The sign-in limits could be reset or ran out on shared addresses (S3, fixed 2026-12-03)

- The per-account failure counts (B31) shared a map that evicts its oldest entries when full,
  so a flood of made-up usernames evicted a real account's count. Counts for real accounts now
  live in their own map, which drops only expired entries.
- `account-routes.ts` had its own unbounded limiter map; those routes now use the shared
  bounded one.
- Sign-up and Google sign-in allowed 10 a minute per address, which carrier-grade NAT and a
  club signing up on one Wi-Fi would hit. They now allow 30.

### B44 — A safety share followed an email address, not the person who accepted it (S2 privacy, fixed 2026-12-03)

- Every share read matched `safety_contacts.email` to `accounts.email` at read time. A contact
  who changed their address lost the share without notice, and whoever verified that address
  next on another account could read the sharer's live location.
- Fix: migration 067 records `contact_account_id` at acceptance (existing accepted contacts are
  bound to the account holding the address now), and every share read joins on it. Erasure also
  removes contacts bound to the erased account.
- An expired share's updates were readable until the worker's next sweep marked it; the read
  now treats an expired share as expired at once.

### B45 — One oversized upload could stall or crash the worker (S2, fixed 2026-12-03)

- Uploads allow 10,000 chunks of 500 points (5 million points), and validation loads every
  point into memory in one transaction, as do the claim route and the backfills after it.
- Fix: a run over `MAX_RUN_POINTS` (60,000, about 16 hours at one a second) is rejected as
  `too_long` before its points are loaded, with its own line in the app.
- Privacy trimming numbered points with `row_number() OVER ()` over `ST_DumpPoints`, an order
  SQL doesn't promise; a shifted index would keep a point near a home zone. It now uses the
  point's own position (`(dumped.path)[1]`).

### B46 — A slow push or email provider held every run at "checking" (S2, fixed 2026-12-03)

- The FCM and email calls had no time limit (fetch's default is about five minutes), and the
  worker drains its queues one job at a time. Every call now gives up after 10 s and is retried
  like any failed try.
- Any FCM 400 mentioning `INVALID_ARGUMENT` revoked the device, but that is also FCM's answer to
  a malformed message: a bug of ours would have unregistered every phone it touched. Only a bad
  or unregistered token now counts as a dead device.
- The global board was rebuilt from scratch every 30 s; it now runs every five minutes
  (`everyMs` on a maintenance job).

### B47 — Map, run log and search costs and gaps (S3, fixed 2026-12-03)

- The claim map computed an H3 union for up to 400 claims on every pan, answered any viewport
  size, and dropped hidden ("draw my ground" off) claims only after its limit. Polygons are now
  cached by claim and cell set, viewports wider than 2 degrees get nothing (the app asks for
  claims only from zoom 11, about 0.6 degrees), and hidden ground is filtered in SQL.
- The cluster map had no spatial index on `centroid`; migration 068 adds it, plus indexes for the
  session prune.
- Run-log cursors were cut to milliseconds while `created_at` keeps microseconds, so a run in the
  same millisecond as the end of a page was skipped. Cursors carry microseconds now, and route
  thumbnails are simplified to about 2 m in SQL.
- Profile search filtered unsearchable runners after `LIMIT 60`, so real matches could be
  missing; it filters them in SQL. `GET /v1/activities/:id/sync` looked up missing chunks twice.
  A friend request's three writes are now one transaction.

### B48 — A refresh token copied and replayed within 30 seconds forked the session (S2 security, fixed 2026-12-03)

- The M1.2 retry window let a spent refresh token be used again for 30 seconds, and every use
  minted a new live token. A copy replayed inside the window gave a second working session that
  reuse detection never saw. A retry now replaces the successor it was owed (marked
  `superseded_at`, migration 069), refuses if that successor was already used, and presenting a
  superseded token ends the session. A genuine lost-response retry still works.
- Storage: a run's chunks may hold 24 MiB in total (about twice what 60,000 points take). Past
  that the upload settles the run as rejected (`too_long`) and drops its chunks at once, so the
  app stops retrying on its next sync instead of re-sending a refused chunk.

### B49 — Map kept offering to claim a run from last season (S3, fixed 2026-12-04, needs an app build)

- "Claim ground from your last run" showed for a run started in November and opened in
  December. Tapping it was refused as `season_ended` (B32), and after leaving the Map and coming
  back the button returned, as did the Home "Claim your loop" card.
- Fix: the runs list now carries `claimSeasonEnded`, worked out like the claim itself (the run's
  first point, `claimSeasonFor`). The app offers no run whose season has ended, nor any older
  one, and remembers a refusal for the app session. Older APIs fall back to the upload time.

### B50 — Campaign email never started, stopped after 100 people, and could stall the worker (S2, fixed 2026-12-06)

- `queueCampaign` used one parameter as both a uuid and text, which PostgreSQL refuses, so a
  scheduled campaign rolled back and stayed `scheduled`. Past that, a campaign was one outbox
  event that sent a page of 100 and was marked processed, so everybody after the first 100 stayed
  queued for good; a provider 429/5xx marked a recipient `failed` for good and the campaign still
  became `sent`; and a page of 100 at the 10 s provider timeout could hold the sequential worker
  loop (runs, account erasure) for over a quarter of an hour, past the 300 s stale-claim window.
- Fix: each delivery sends at most 25 people within 60 s and queues the next page as its own
  event, only after progress. A provider outage leaves the recipient queued and the outbox
  retries the same event on its backoff. Recipients whose account was deleted are skipped, so a
  campaign can finish. One page per campaign at a time (advisory lock). PostGIS test:
  `services/worker/src/campaign-delivery.integration.test.ts`.

### B51 — A refresh replayed at the wrong moment could still fork the session (S2 security, fixed 2026-12-06)

- B48's fix ran the replay path under the session lock, but a first use marked the token spent
  and issued its successor as two writes outside it. A copy replayed between the two found no
  successor to replace and issued its own, so the session had two live successors.
- Fix: `rotateSession` does the whole rotation in one transaction under the session lock: check
  the token, mark it used or handle the replay, issue the successor, extend the session. A
  session ended while the request waited is refused. The PostGIS test fires a first use and a
  replay together behind a held lock and checks one live successor (the original window was too
  narrow to reproduce on demand).

### B52 — A run deleted while its claim was being worked out kept its ground and ghost (S2 privacy, fixed 2026-12-06)

- The claim route checked the run before its transaction. A delete committing between that check
  and the claim's insert found no claim to release, so the claim and its Ghost trace stayed live
  for a run that no longer existed (against B26).
- Fix: inside the transaction, after the per-run lock and before the ground locks, the claim
  re-reads the run `FOR SHARE`. Deletion updates that row, so a delete already committed is seen
  and refused (404), and a later one waits for the claim and then releases it. The PostGIS test
  holds an uncommitted delete while a claim runs; it fails on the old code.

### B53 — A public deletion link could delete whoever held the address later (S1 privacy, fixed 2026-12-06)

- The public form stored only the email, and confirmation deleted whichever account held that
  address at confirmation time, so an address that moved to another account in between deleted
  that account. Confirmation also spent the token before scheduling erasure, as separate writes.
- Fix (migration 073): the request records its account, and confirmation runs as one
  transaction that deletes only that account, only while it still holds the address the link went
  to, and does what the signed-in path does (sessions revoked, safety shares stopped, audit row).
  A mismatch cancels the request. Requests from before 073 have no account and are refused; they
  expire within a day. PostGIS test: `public-deletion.integration.test.ts`.

### B54 — Safety-share updates ignored privacy zones (S2 privacy, fixed 2026-12-06)

- `POST /v1/safety-shares/:id/updates` coarsened and stored any location, including from inside
  a saved zone, against ADR-0002. No app screen sends updates yet, but the route is live.
- Fix: an update within 200 m of one of the sharer's zones (the claim rule's reach) is dropped
  with 204; the share carries on. Test in `safety-shares-received.integration.test.ts`.

### Safety-share tiles queued before a new privacy zone (S2 privacy, fixed 2026-12-06)

- A location queued before a zone was created could become visible after the delay. Reads now
  conservatively exclude tiles that could overlap a current zone or its 200 m safety margin.
  Covered by `safety-shares-received.integration.test.ts`.

### B55 — Challenges carried on across a block (S2 safety, fixed 2026-12-06)

- Blocking ended friendships and friend requests but not challenges: a blocked runner could
  still see one and accept a pending invite, which notified the runner who blocked.
- Fix: a block cancels open challenges between the two (in the block's transaction), and the
  challenge list, detail, result and answer ignore any challenge across a standing block.
  PostGIS test: `challenge-blocks.integration.test.ts`.

### B56 — A discarded run kept its GPS points on the phone (S2 privacy, fixed 2026-12-06, needs an app build)

- Discarding set the run's state to `discarded` and hid it, but the row and every location
  sample stayed in the encrypted database.
- Fix: discarding erases the run and its points; startup erases runs older builds discarded.
  Tests on real SQLite in `activity-recorder.sqlite.test.ts`.

### B57 — Opening an invite link mid-run cut the run's route (S2, fixed 2026-12-06, needs an app build)

- The invite sheet replaced the whole app, unmounting the run screen with its location stream
  and heartbeat while the run stayed live.
- Fix: an invite opened during a run waits until the run is finished or set aside
  (`showInviteSheet` in `src/invite-link.ts`).

### B58 — Deleting a run while it uploaded could leave it on the server (S2, fixed 2026-12-06, needs an app build)

- Sync ignored whether its state changes succeeded and accepted a run already `syncing`, so two
  uploads could overlap; and a delete while the server was still creating the run removed only
  the phone's copy, and the upload carried on.
- Fix: one upload per run at a time (shared in-process), an upload stops when it can't move the
  run to `syncing`, and a delete waits for an upload in flight and then deletes the server run it
  created.

### B59 — Background sync couldn't open the encrypted run store from a cold start (S2, fixed 2026-12-06, needs an app build and a device check)

- The OS-run task called `syncPending` without the SQLCipher set-up the mounted app does, so it
  failed whenever the app wasn't already open. It now opens the store first
  (`src/background-sync.ts`). Still to confirm on a device: kill the app with a queued run and
  let the background fetch run.

### B60 — A staff token refresh could overwrite a newer session (S3, fixed 2026-12-06)

- An admin refresh that finished after sign-out, or after signing in as someone else, wrote its
  tokens over the current session. It now only applies to the session it started from.

### B61 — Old password reset links stayed usable after a reset or email change (S1 security, fixed 2026-12-06)

- A link sent to the old address could still set the account's password after the address
  changed. A successful reset also left any other issued links usable.
- Completing a reset or email change spends all the account's outstanding reset links in
  the same transaction. The account row lock serializes concurrent completions.
  `email-change.integration.test.ts` covers an old-address link and two competing reset links.

### B62 — Profiles and run logs stayed visible while erasure was queued (S2 privacy, fixed 2026-12-06)

- Requesting erasure updated the account's visibility, but profile search, friend requests
  and run logs read the separate privacy settings.
- Both deletion paths set those settings to hide the profile and run log, turn off search and
  refuse new friend requests. Profile queries also exclude erasure-pending accounts when
  another runner is looking. The public deletion and social identity PostGIS suites cover
  the change before the erasure worker runs.

### B63 — The global board week started at 05:30 in Kolkata (S3, fixed 2026-12-06)

- The worker opened the board's week at midnight UTC, counting the first five and a half
  hours of Kolkata Monday toward the previous week.
- Scoring and prior-week history now use Monday midnight in Asia/Kolkata (ADR-0006).
  `global-boards.test.ts` covers both ends of the scoring window.

### B64 — A revoked opt-in could reappear on the global board (S2 privacy, fixed 2026-12-06)

- A worker that had already read the opt-ins could restore a runner's entry after they left.
- The worker rechecks and locks live opt-ins before writing entries. The API also requires a
  live opt-in for each displayed runner, so a stale materialized row stays hidden.
  The worker board and API standings suites cover revocation during scoring and stale rows.

### B65 — A friend request accepted during a block could leave a friendship (S2 safety, fixed 2026-12-06)

- Accepting a request and creating the friendship were separate writes. A simultaneous block
  could delete the friendship rows before acceptance inserted them.
- The acceptance and both friendship rows now commit together, and a standing block prevents
  acceptance. Blocking revokes pending requests before deleting friendships, and the friend
  list hides blocked accounts in either direction. The social identity PostGIS suite covers
  the concurrent acceptance and existing rows from before the fix.

### B66 — Weak GPS fixes could distort a Turf claim or make it fail (S2, fixed 2026-12-06)

- Turf used fixes estimated to be more than 50 m off that run validation already ignored.
- Claims use the same accuracy cutoff before checking the route and calculating the loop.
  The Turf PostGIS suite claims a usable loop from a run that contains a weak fix off the route.

### B67 — A late GPS fix could be written after pause or finish (S2, fixed 2026-12-06, needs an app build and a device check)

- Pause or finish could land between the recorder's state check and its writes.
- The recorder checks state on both the point insert and the totals update. If the run stops
  between those writes, it removes the uncounted point. `activity-recorder.sqlite.test.ts`
  exercises the pause race. Verify pause and finish with a delayed location update on a device.

### B68 — An old-season claim still offered a Ghost Race before the season sweep (S3, fixed 2026-12-06)

- A claim from an ended season could still look held until the worker archived it.
- Both the ghost trace endpoint and the race-start check require a held claim in the current
  Kolkata month. The run modes PostGIS suite checks both paths with a prior-season claim that
  still has a trace and no release timestamp.

### B69 — Challenge dates could move back a day and shift scoring (S2, fixed 2026-12-06, needs an app build and a device check)

- The API and worker converted PostgreSQL calendar dates through UTC, which could move a
  challenge boundary to the previous day on a host in Asia/Kolkata. Play also used the UTC
  date to display how long a challenge had left.
- The API and worker read the challenge dates as calendar-date strings for friend and club
  challenges. Scoring uses those dates for its Kolkata window, and Play uses the Kolkata date
  for the countdown. Confirm the countdown on a device around Kolkata midnight.

### B78 — Profile listed every counted run twice, and runs past 100 dropped off (S3, fixed 2026-12-06, needs an app build)

- Under the paged Runs log (M9 9.15), Profile still showed the older "Your runs" list. It read
  every run on the phone plus `GET /v1/activities`, which stops at 100. Each counted run
  appeared in both lists, and a run older than the newest 100 that wasn't on this phone
  appeared in neither.
- "Your runs" is gone. Profile shows the Runs log, which opens on the latest 5
  (`GET /v1/runs?limit=5`) and loads 20 more per "Show more". Opening Profile still retries
  runs that haven't uploaded. A run that is unsent or not counted now shows only on its
  result screen after the run, not on Profile.

### B79 — Home and Map loaded up to 100 runs to find one to claim (S3 cost, fixed 2026-12-06, needs an app build)

- Home and Map each read `GET /v1/activities` (the newest 100 runs, with a GPS read per recent
  finished run) to find the run the Claim button offers. Home repeated it up to 8 times while a
  run was checked.
- Only a run uploaded in this Turf season can claim (B32). They now ask for
  `GET /v1/activities?season=current`, which returns only runs uploaded since midnight on the
  1st in Kolkata. A server without `season` drops it and returns the newest 100, as before.

### B80 — A safety contact invitation never reached the invited runner (S2 safety, fixed 2026-12-07, needs an app build)

- `GET /v1/safety-contacts` lists only the invitations you sent, and inviting sent nothing to
  the invited runner. The app put "Accept invite" on the sender's own pending rows, which the
  server always refused. The invited runner had no way to find or accept it, so sharing could
  never start.
- `GET /v1/safety-contacts/invitations` lists the invitations addressed to you, matched the way
  accept matches, by inviter display name and handle, never email. Inviting and accepting each
  add an inbox notice (`SAFETY_INVITE`, `SAFETY_ACCEPTED`, kind `account`, opens Safety), in the
  same transaction. Nothing is listed or sent while either runner blocks the other, and the
  invite answers the same either way. The sender's pending rows read "Waiting for them to
  accept". Tests in `safety-shares-received.integration.test.ts` and `SafetyInvitations`.
- Follow-up (2026-12-07): the invited runner can **decline** (`POST .../decline`, invitee only,
  sender not told, the address can't be invited again). Inviting no longer refuses an address
  with no confirmed runner, which told any confirmed runner which addresses had an account. It
  is saved as pending and reaches that runner once they join and confirm. Refusals are now
  only about the sender: unconfirmed (403), inviting yourself (400), or 50 contacts (409).

### B81 — A safety share never sent a location, and leaving Safety lost its stop control (S2 safety, fixed 2026-12-07, needs an app build)

- The server took share updates (`POST /v1/safety-shares/:id/updates`), but the app had no way
  to send one, so a contact saw an active share that never showed where the runner was. The
  share's id lived only on the Safety screen, so leaving it (or restarting) lost the stop
  control while the share ran on until it expired.
- `GET /v1/safety-shares/active` lists your own running shares. Safety loads it on open and
  shows each with its own Stop. While a run records, `safety-share-sender.ts` sends to those
  shares from the run's own location stream (no second GPS session): the first usable fix, then
  one a minute or on entering a new 500 m tile, skipping fixes worse than 200 m. Offline, only
  the newest waits. A 404 re-reads the list, because the server answers a repeated update the
  same way.
- Sharing sends only while a run records (decision 2026-12-07). Walking home after a run sends
  nothing; sending outside a run would need background location permission.

### B82 — Safety showed a "Shareable map preview" switch that did nothing (S3, fixed 2026-12-07, needs an app build)

- The switch lived only in screen state: nothing saved it and nothing read it, so turning it
  off changed no shared route, and it was back on the next time Safety opened.
- `docs/safety-and-privacy.md` makes this a rule, not a choice ("If trimming leaves too little
  route to safely share, the activity has no map preview"), so the switch is gone.
- **Open:** the rule itself isn't enforced. The server keeps any trimmed route with two or more
  points, and no threshold for "too little" is written down. Suggested default to decide: no
  preview when under 300 m of route is left after trimming. Check every reader of
  `shareable_route` (claims, metrics, run log) before nulling it.

### B83 — Privacy zones reached about 400 m, not the 200 m the app states (S3 privacy, fixed 2026-12-07)

- `privacy_zones.geometry` is already the 200 m circle, and trimming, claims and safety updates
  each measured another 200 m out from it. Runs were trimmed, and claims refused, up to about
  400 m from a zone's centre.
- Trimming and claims now measure from `center` within `radius_meters`: the circle the app
  describes. New runs record `algorithm_version` `m2-canonical-v2`; runs derived before stay
  trimmed at the wider reach (more private, so not re-derived).
- Safety updates (B54) were not narrowed. What a contact sees is the 500 m tile, so an update
  is now dropped when its tile touches a zone, wherever in the tile the point was. The old
  point check let the home tile through from its far side.
  Tests in `integration.test.ts` and `safety-shares-received.integration.test.ts`.

### B84 — A non-ASCII token signature made sign-in checks throw (S4, fixed 2026-12-07)

- `verifyAccessClaims` checked the signature's length in characters, then `timingSafeEqual`
  compared bytes. A signature with multi-byte characters of the right length threw a
  `RangeError` instead of being refused. It now compares byte lengths first.
  Test in `auth-token.test.ts`.
- Reviewed with it: the concurrent-refresh fork was already closed by B51 (one transaction under
  the session lock, tested with two refreshes at once).

### Integration run (2026-12-06, isolated PostGIS database)

The PostGIS run passed 222 API tests and 60 worker tests.

<!-- The iOS release audit below was first numbered B41-B62 on the iOS branch, and its commit
     messages cite those numbers. They are B132-B153 here (+91), past main's B53-B131, so every ID
     in this file is unique. -->

### B132 — iOS builds closed at launch on iOS 27 (S1, fixed 2026-11-29)

- Reproduced: a Release build made with Xcode 27.2 exited within a second, "UIScene life cycle
  is required for apps built with this SDK". iOS 26.5 ran the same SDK build.
- Fix: Expo 57.0.34 with `ios.enableSceneSupport`. `ios-release-config.test.ts` checks the
  committed `Info.plist`; the fixed build launches on the iOS 27.0 Simulator.

### B133 — An invite link during a run stopped GPS (S2, fixed 2026-11-29)

- The invite and changed-terms sheets replaced the run screen, which owns the location stream.
  The clock kept going. Fix: they wait until the run is finished (`mayInterrupt`).

### B134 — Runs were recorded at about 10 m accuracy on iOS (S2, fixed 2026-11-29)

- `Accuracy.High` is `NearestTenMeters` on iOS. Recording and warm-up now ask for `Highest`.
  Check distance and battery on an iPhone.

### B135 — "Save Image" on a shared run had no photo permission text (S2, fixed 2026-11-29)

- iOS closes an app that saves to Photos without `NSPhotoLibraryAddUsageDescription`. Found by
  reading the config, not reproduced.

### B136 — Blocking was only possible for friends and didn't hide names on Turf (S2, fixed 2026-11-29)

- Block is now on runner profiles and friend requests. A blocked runner, either way round, shows
  as "Runner" on the map, claim history, takeovers and territory boards (`runner-relations.ts`).

### B137 — Display names and club names weren't filtered (S2, fixed 2026-11-29)

- Only usernames were. `content-filter.ts` now checks all three, in the app and the API. Names
  saved before this are unchanged; Report covers them.

### B138 — iOS push could never arrive (S3, held back 2026-11-29, open)

- The app sent an APNs token labelled `android`, and the worker sends through FCM. iOS now asks
  for no permission and hides push settings (`IOS_PUSH_ENABLED`). Needs an APNs sender or the
  Firebase iOS SDK.

### B139 — The iOS workflow failed on every run (S3, fixed 2026-11-29, unverified until pushed)

- It compared `ios/` straight after prebuild, before `pod install` had rewritten the plist and
  privacy manifest, and CocoaPods ids never compare equal. It now installs first, compares the
  config-derived files and runs on macOS 26 (Xcode 26, as uploads require).

### B140 — A Release build could ship pointing at this machine (S2, fixed 2026-11-29)

- An Xcode Archive reads `apps/mobile/.env` (`http://localhost:3001`). A Release build now stops
  without a public HTTPS address.

### B141 — A restored iPhone was stuck on "Secure storage unavailable" (S2, fixed 2026-11-29)

- A backup restores the encrypted database but not its Keychain key, and "Try again" could never
  work. Reproduced on the Simulator. The screen now offers to start fresh, after a second tap.

### B142 — "Browse running routes" left the app stuck (S1, fixed 2026-11-29)

- The mode picker was drawn ahead of the routes screen while the tab bar was hidden, so there
  was no way out. Found on the Simulator.

### B143 — The live map stayed at city zoom (S2, fixed 2026-11-29)

- The map's opening view report overwrote the street-level zoom set when following started.

### B144 — The OpenStreetMap credit was hidden or missing (S2, fixed 2026-11-29)

- Under the live run panel, and absent from the Turf map, story, replay, quest and route maps.
  The map data licence requires it.

### B145 — The result screen misled (S3, fixed 2026-11-29)

- It never rechecked a run being verified, showed the route as a dot, and its on-device preview
  counted paused steps. The story's Back and Skip also sat under the status bar.

### B146 — Friends screen misstated privacy; stale copy (S2, fixed 2026-11-29)

- "Nobody sees your route" while friends see counted runs by default (ADR-0015). Also email-only
  friend instructions, a hardcoded "Season 1" and Android wording on iPhone.

### B147 — Erasing anyone who signed a route or model promotion failed forever (S1, fixed 2026-11-29)

- The CHECKs on `curated_routes` and `ml_models` required the signer that erasure empties.
  Reproduced on the Simulator. Migration 065 keeps the signer mandatory at publish and promotion
  time only.

### B148 — A dropped database connection killed the API or worker (S2, fixed 2026-11-29)

- The pool had no `error` listener. Seen when the test database restarted under the worker.

### B149 — A saved route could open off screen behind a map error (S2, fixed 2026-12-01)

- A cached map style loads before the native map has a size, so the camera fit failed and the
  starting view stayed. Intermittent; reproduced on the Simulator on the result and replay screens.
  A fit now waits for the map's first drawn frame, and leaves room for the map credit.

### B150 — Your own standings row was unreadable in dark theme (S3, fixed 2026-12-01)

- A see-through lime replaced the row's paper, leaving ink text on a dark card. It now uses the
  opaque `zone.ownedOnPaper`.

### B151 — "End run" was unreadable in light theme (S2, fixed 2026-12-01)

- The label used the primary text colour, which is near black on light, over deep red.

### B152 — Settings said the maps stay dark (S4, fixed 2026-12-01)

- Maps and the live run have followed the theme since ADR-0017.

### B153 — The location step's artwork was invisible in light theme (S4, fixed 2026-12-01)

- Near-black shapes on the dark map panel. They are lime in both themes now.

### Integration run (2026-11-20, isolated `runsphere_test` database, `CI=true`)

All migrations apply cleanly. **Every PostGIS suite passes with nothing skipped**: API 568/568,
worker 195/195 (including the new account-deletion suite). A mobile test (`api-config`) was also
made independent of an exported `EXPO_PUBLIC_API_BASE_URL`, which had made it fail in shells that
load `.env`.

### B70 — Erased runners' names remained in Turf records (S2 privacy, fixed 2026-12-06)

The Hall of Fame copied a holder's display name and retained it when the account was erased.
Account erasure now replaces that name in the same transaction as deletion. Migration 077
anonymizes records whose account was already erased. The record's area and season remain.
PostGIS coverage checks both the erasure path and the migration.

### B71 — Finalizing a delayed upload extended raw GPS retention (S2 privacy, fixed 2026-12-06)

Finalizing a run restarted the 30-day retention clock, so points uploaded earlier could be kept
longer than promised. The deadline now starts when the submission is created. Migration 078
shortens existing deadlines and updates their raw-trace references. PostGIS coverage checks the
finalization and backfill paths.

### B72 — An unfinished upload could leave raw points after cleanup (S2 privacy, fixed 2026-12-06)

Cleanup selected the run and deleted its chunks in one statement. A chunk committed while that
statement waited for a run lock could be missed by its snapshot. Cleanup now locks the selected
runs before deleting chunks in a fresh statement within the same transaction. Migration 079
removes remnants from runs previously marked purged. PostGIS tests cover an upload holding the
run lock and the repair of an earlier remnant.

### B73 — A Turf claim could arrive after its season closed (S2, fixed 2026-12-06)

An in-flight claim could be inserted after the season's final snapshot and archive. The claim
transaction now holds the season row while publishing, and refuses an already closed season or
one whose month ended. It also opens the season record if the worker has not done so. PostGIS
coverage checks that a closed season refuses a claim.

### B74 — Logging out left the phone registered for the previous account (S2 privacy, fixed 2026-12-06)

Settings logout did not revoke or clear the push registration. A second account on the same
phone could then skip registration because the device token had not changed. Logout now revokes
the registration before clearing the session. The registration test covers switching accounts;
delivery still needs a phone check.

### B75 — Profile session expiry left credentials on the phone (S2, fixed 2026-12-06)

Several Profile screens reset the signed-in UI when a session expired without clearing secure
storage. They now use the same session-expiry cleanup as the other tabs. Mobile lint, typecheck
and logout-coordinator tests pass. A device check remains.

### B76 — Weak first GPS fixes extended timed quests (S3, fixed 2026-12-06)

The timed-quest clock started after inaccurate points were filtered, giving extra time when the
first good fix arrived late. It now starts at the run's first recorded point while checkpoint
matching still uses accurate points. PostGIS coverage exercises an inaccurate first fix.

### B77 — An unpublished quest could still be started (S3, fixed 2026-12-06)

Starting a quest run checked acceptance but not publication, while completion only checks
published quests. New starts now require the quest to remain published and available. Existing
idempotent retries retain their previous behavior. PostGIS coverage checks an unpublished quest.

### B106 — A new privacy zone didn't hide older routes (S2 privacy, fixed 2026-12-07)

The shareable route was trimmed once, at derivation, so a zone added later never touched runs
already shown on a profile, and a held claim's ghost path ignored it too. Routes are now cut by the
runner's current zones on every read (`privacy-zone-clip.ts`, used by the run log and run detail),
and a ghost path near a current zone answers "no trace". Covered in `run-log.integration.test.ts`
and `activity-processing.integration.test.ts`. Claim boundaries on the map are still checked only
when claimed; hiding a held claim later is a product decision, left open.

### B107 — A shared route could draw a line through a privacy zone (S2 privacy, fixed 2026-12-07)

Trimming removed points near a zone, then joined every remaining neighbour into a line, across GPS
gaps, pauses and rejected jumps. Two kept points either side of a zone drew straight through it.
The route now joins only steps the run counted (`routeSegmentsFor`, sharing validation's rule),
and the lines themselves are cut by the zones in SQL. Unit and PostGIS coverage.

### B108 — A provider setup error suppressed real addresses (S2, fixed 2026-12-07)

Every 4xx except 429 from the email provider marked the recipient bounced, so a bad key could
suppress every address, password resets included, and fixing the key didn't undo it. Only a 422
now gives up on one message, and no send error suppresses an address; the bounce webhook does
that. Suppressions already made this way can't be told from real bounces: review any `bounce`
rows created while the provider was misconfigured.

### B109 — Campaign emails after the first had no unsubscribe link (S2 compliance, fixed 2026-12-07)

The single per-account token was stored only as a hash, so only the first campaign (or first
attempt) could carry the link. Each send now mints its own token (`080_email_unsubscribe_links`),
older links keep working, and the link also goes at the foot of the body.

### B110 — A failed webhook write could lose a bounce or complaint (S2, fixed 2026-12-07)

The provider event id was recorded before the suppression, outside a transaction, so a failed
suppression turned the provider's retry into a no-op. Both writes now commit together.

### B111 — A synced run dated in the future passed the 72-hour claim window (S3, fixed 2026-12-07)

The window checked only `receivedAt - endedAt > 72 h`, so an end later than arrival gave a
negative gap and passed. A synced run that says it ended more than 10 minutes after it arrived is
now refused (`synced_ends_later`), with a message that points at the watch's clock.

### B112 — Heart rate was missing from the account export (S2 privacy, fixed 2026-12-07)

The run detail shows average and maximum heart rate, but the export didn't. Each exported run now
carries `heartRate` (null without readings), as ADR-0020 decision 6 requires.

### B85 — A failed write could leave a mixed sign-in on the phone (S3, fixed 2026-12-07)

The access token, refresh token and expiry were three SecureStore writes; one failing after
another succeeded left a session whose parts didn't belong together. The session is now one value
(`runsphere.auth.session`), so a write lands whole or not at all. Sessions saved in the older
three-key layout are still read, and replaced on the next save.

### B86 — Deleting a run kept its metrics and heart rate (S2 privacy, fixed 2026-12-07)

Deleting is soft, and `activity_metrics` only cascades when the submission row goes, so splits,
pace and heart rate stayed for every deleted run, source deletions included. `deleteRun` now
removes them, and `081_delete_metrics_of_deleted_runs` clears the rows left from before.

### B87 — Older Health Connect runs waiting for a route dropped out of sync (S3, fixed 2026-12-07)

The quiet first sync reads 30 days but can't ask about routes, and recorded "synced now" anyway,
so the next sync read only 3 days back and missed the runs it had just listed. With runs still
waiting, the sync now records a time that keeps the oldest of them in the next window.

### B88 — A changed Health Connect run was abandoned mid-upload (S3, fixed 2026-12-07)

The app rebuilds a synced run on each try. If its readings changed after some chunks were stored,
the server answered 409 and the app settled the run for good. Before finalize, a synced run's
changed chunk now replaces it and every later one, and finalize drops chunks past the declared
count. Phone runs keep the strict conflict check.

### B89 — Live email-change and deletion tokens reached PostgreSQL in plaintext (S2, fixed 2026-12-07)

Completing an email change, a deletion or an email verification hashed the token in SQL
(`digest($1, 'sha256')`), so the live token was a bind parameter, and `log_min_duration_statement`
logs the parameters of any slow statement. The API now hashes in Node (`sha256` from
`@runsphere/db`, the same digest), as the worker already did; the stored hashes are unchanged, so
links already sent still work. The placeholder tokens written when a request is made go the same
way.

### B90 — Any FCM 404 revoked the device for good (S2, fixed 2026-12-07)

A 404 from a wrong project id or endpoint would revoke every device it was tried on, and the app
never re-sends a token it already registered. Only a 404 or 400 whose body says the token is dead
(`UNREGISTERED`, or not a valid registration token) revokes now; any other answer is a failure the
outbox retries.

### B91 — Pushes show nothing on the phone (S2, fixed in code, needs an app build and a device check)

The worker sent data-only messages, the app's handler hid banners and list entries, and nothing
posted a local notification, so every push arrived silently. The worker now sends a fixed visible
notification ("You have a new TURFR update") beside the inbox id and deep link, so the provider
still never sees the text, and the app's handler shows it. Confirm on a device with a staging push.

### B92 — A device that failed isn't retried once another succeeded (S3, fixed, migration 084)

Push recorded one dispatch per notification as soon as any device took it, and a retry stopped at
that record, so a second phone that hit a transient error missed that push. Each device's outcome
is now kept in `push_dispatch_device_outcomes`, and a retry goes only to the devices still missing.

### B93 — A run upload could finish under another account (S2, fixed 2026-12-07)

A run upload is several requests (create, chunks, finalize), and each read whichever sign-in was
current. Signing out and into another account mid-upload sent the rest of the first account's run
in under the second. Phone and Health Connect uploads now pass the run's account to every request,
and the client refuses one whose current sign-in belongs to someone else (`session-changed`).

### B94 — Password reset and email-change confirmation could deadlock (S3, fixed 2026-12-07)

Reset locked the account and then the account's email-change rows; confirmation locked its
request row and then the account. Run together, PostgreSQL aborted one. Confirmation now locks
the account first, as reset does, then re-checks its request.

### B95 — An interrupted upgrade from before local schema v5 broke the run store (S2, fixed 2026-12-07)

The v5 step added two columns in one statement with no check, so an app stopped between them
failed on a duplicate column at every later launch. It now checks each column first, like every
later step.

### B96 — A worker stopped mid-run left its event queued for good (S3, fixed 2026-12-07)

The derivation commits before its `activity.finalized` event is marked processed, and the claim
only took runs still `validating`, so nothing reclaimed that event. The claim now takes it anyway;
`processActivity` is a no-op for a run already derived or deleted, and the event is closed.

### B97 — Startup cleanup could stop a run's location service (S2, fixed 2026-12-07)

The leftover-service check read the listener count, then awaited Android before stopping; a run
starting in between lost its service while the shared stream still thought it ran. The check now
runs on the stream's own start/stop queue (`stopLeftover`). Confirm on a device.

### B98 — The live run reread the whole route on every fix (S3, partly fixed 2026-12-07)

Each GPS point and each 5-second heartbeat reread every saved point of the run, so a refresh cost
more the longer the run went. The screen now reads only the points after the last one it has
(`liveSamplesAfter`), and the whole route on a state change, a tap, or once a minute. Still
open: the map's route layers are rebuilt from the full list on each new point. Measure frame
time, memory and battery on a long run on a device before deciding whether that needs work.

Not changed: a client can label any upload `health_connect` (reported 2026-12-07). Origin can't
be proven, but the label buys nothing: a phone run, also unproven, is allowed more than a synced
one (claims at any time, XP in the upload week), so a file sent as either gains nothing it couldn't
already have.

### B99 — The claim button stayed after a loop that can never claim (S4, fixed 2026-12-07)

After "That loop encloses too little ground to claim", "Claim ground from your last run" stayed
up, and every tap got the same answer. Only a derived run is offered, so a refusal decided by its
own loop (`not_closed`, `too_few_points`, `too_small`, `too_large`, `no_duration`,
`run_integrity`) can't change. The map now settles the run (`settledClaimFor`), as it already did
for `already_claimed` and `season_ended`, and the Home card stops offering it too. A faster
holder (`slower_than_holder`) and a private area (`privacy_zone`) can change, so those keep the
button. Still open: what the app remembers lasts one app session, so after a restart the button
can show once more for that run.

### B102 — Back from a Settings page went to Profile, skipping Settings (S4, fixed 2026-12-08)

Privacy & visibility, Notifications, Display name, Weekly progress and Achievements all sent Back
to the Profile overview, while the other Settings pages returned to Settings. Edit profile and
Achievements also open from the overview, so `ProfileScreen` now remembers where each was opened
from (`openFrom`) and Back returns there.

### B101 — Two claims could deadlock on their locks (S4, fixed 2026-12-09)

The tile locks (B5) were taken in the order of the sorted key strings, but the lock is on
`hashtext(key)`, so two claims sharing tiles whose hashes sort the other way round could take them in
opposite orders. Separately, the `FOR UPDATE` on held claims had no `ORDER BY`, so two loops sharing
no tile but overlapping the same two claims could lock those rows in opposite orders. Postgres
detected either case and failed one request (40P01), so no claim was ever decided wrongly, only
refused once. Tiles are now locked in one statement ordered by the hashed value, and held claims
`ORDER BY claim.id` (`territory-claim-routes.ts`). Found while reviewing the claim path, not seen in
production.

### B100 — A fake-GPS app went unnoticed (S3 integrity, partly fixed 2026-12-09)

Android marks a fix that comes from a mock-location app, and the app threw that away, so a route
played from a fake-GPS app at running pace passed every check. The app now keeps the mark
(`location-adapter.ts`, a `mocked` sample column added like the strap's, no schema version) and
uploads `mocked: true` on those points only, so no other run's chunks change. The claim check adds
a `mock_location` finding (`run-integrity.ts`), which records the run in `run_integrity_flags` for
review and still lets it claim: developers turn mock location on, and Android has marked real fixes.
Still open: a modified app can simply not send the mark, and a run that never claims isn't checked.
Closing that needs Play Integrity on run upload (before public launch). Needs a new app build to take
effect.

### B103 — Turf identity and sharing controls (fixed on release branch)

Anonymous Turf holders use a shared placeholder ID and default avatar. Current visibility
settings apply to boards, records, carves and notices. Hidden outlines stay out of recommendations.
A block revokes active safety shares in either direction and prevents a restart while blocked.

### B104 — Review runs that never claim (fixed on release branch)

The worker records deterministic findings on upload. The existing staff queue shows flagged
runs without exposing their route. This supersedes the missing upload check in B100.
The phone's location signal remains advisory and cannot attest to the device.

### B105 — Live Turf ranks and city tagging (fixed on release branch)

The board now ranks numeric totals with a stable tie break. A runner below the first
page sees their actual position. City tagging scans beyond a full batch of unknown cells.

### B113 — Starting a friend challenge always answered 500 (S1, fixed 2026-12-22)

`$6::date + $2` is SQL PostgreSQL refuses ("operator is not unique"), so no challenge could be
created. Club challenges and drafting a competition had the same mistake, and the cell-season map
compared a uuid with text. The unit tests' fake database accepts anything.
`sql-statements.integration.test.ts` now has PostgreSQL read every statement the API and worker
send, and `concurrent-requests.integration.test.ts` creates real challenges.

### B114 — A dropped database connection stopped the API or worker (S2, fixed 2026-12-22)

A connection lost between two statements of a transaction reported its error where nothing
listened, which ends the process. PostgreSQL drops one itself after
`idle_in_transaction_session_timeout`. The transaction now fails alone (`packages/db`, PostGIS test).
A failed advisory unlock no longer returns a connection that may still hold the lock to the pool.

### B115 — Two requests at once (S3, fixed 2026-12-22)

Two runners adding each other left two pending friend requests, and a double tap could answer 500.
A second moderator on one report or appeal was told "done", with an audit entry, though the first
decision stood; it now answers 409. A challenge could be opened as the other runner blocked. Confirming an email could spend the link and not confirm.

### B116 — Anyone could fill an inbox with account emails (S3, fixed 2026-12-22)

Reset, verification and deletion links had only per-minute limits. Nothing more is sent once an
account has about five unused links of that kind from the last hour (`MAX_LIVE_EMAIL_LINKS`), and
the answer doesn't change.

### B117 — People and events shown on Turf too long (S3 privacy, fixed 2026-12-22)

A runner waiting to be erased kept their name, ground and ghost on Turf until the worker finished.
Suspended runners stayed on weekly and finished-season boards, and named in the hall of fame. Both
are now left out for everybody, friends included. Ended
events stayed listed. Old runs imported from a file counted as this week's load for route suggestions.

### B118 — Deleting runs or claims read whole tables (S3, fixed 2026-12-22, migration 085)

Eight foreign keys had no index, so erasing an account slowed with everybody's data. Measured on
20,000 claims and 50,000 runs, deleting 50 claims went from 6.3 s to 0.04 s.

### B119 — The live-run map kept zooming out near a loop's start (S3, fixed 2026-12-22, needs a device check)

While following, the map stored reports of its own moves, which moved it again, one zoom level
further out each time. The same change stops constant re-easing on every run. The contested-ground
and closing-loop pulses now redraw one layer instead of the whole screen.

### B120 — A stalled answer never timed out in the app (S3, fixed 2026-12-22, needs an app build)

The 25-second limit ended when the headers arrived, so a connection lost during the body waited
for good. The limit now covers the body.

### B121 — Run log pages revealed hidden start times (S2 privacy, fixed 2026-12-27)

Even when a runner hid start times, the next page token included the exact start of a watch
or file run if it ended the page. Both run logs now return only the last run's ID. PostgreSQL
looks up its ordering time within that runner's log. Pages opened before the update still work
because the API reads only the ID from older tokens.

### B122 — Processed runs kept raw GPS and heart rate on the phone (S2 privacy, fixed 2026-12-27, needs an app build)

Restarting the recorder left all points of a 50-day-old processed run in SQLite. The app now
removes expired samples after a confirmed result, saves the splits for older runs and keeps
unfinished uploads intact. See [ADR-0027](docs/adr/0027-phone-sample-retention.md).

### B123 — Safety sharing could outlive a run (S2 privacy, fixed 2026-12-27, migration 088 and app build)

An hour-long share could send a second run's locations and reveal more of the first run after
it finished. Each share now belongs to one recording. Finishing or discarding queues a durable
stop. The API checks the recording on every update and erases tiles on closure. A delayed area
needs a later update from that run before a contact can read it. See
[ADR-0028](docs/adr/0028-one-run-safety-shares.md) for offline behavior and rollout.

### B124 — Safety updates could silently stop (S2, fixed 2026-12-27, API and app build)

An earlier successful lookup prevented retries after a failed refresh. The phone now retries
contact checks and individual updates after 5 to 60 seconds using GPS and the recorder heartbeat.
It holds only the newest usable fix in memory and drops it after two minutes or on pause or end.
The live screen warns about failures and stale updates. It shows the oldest last confirmation
across active contacts and distinguishes an area hidden by a privacy zone. A queued area still
needs the delay and a later update before it can appear. See [ADR-0028](docs/adr/0028-one-run-safety-shares.md).

### B125 — Health Connect could restore consent after logout (S2 privacy, fixed 2026-12-28, needs an app build)

Even an empty Health Connect read could finish after logout or account deletion and write
`connected: true` again. Cleanup now invalidates pending reads, uploads and permission requests
for that account and waits for outstanding local writes before removing the preference.
A new sign-in starts independently. Disconnect still waits for an active sync before deleting
imported runs, and that deletion is bound to the account that requested it.

### B126 — Push storage failures could block logout (S2, fixed 2026-12-28, needs an app build)

Push registration errors could prevent both remote logout and local credential removal.
Settings and automatic expiry now attempt credential removal even if push or network calls
fail. The app verifies the signed-out value and keeps account screens closed on failure.
The encrypted queue records pending cleanup before logout and resumes it before session
restoration. Background uploads skip pending sign-outs. Expiry keeps saved runs. A fresh
sign-in claims the push address even if the previous registration could not be erased.

### B127 — Late uploads split weeks in the run log (S3, fixed 2026-12-28)

Phone runs were dated by when they started but ordered by when they uploaded. A run from
19 December uploaded on the 23rd appeared above runs from the 22nd and 20th, so its week showed
twice. Both run logs now order and page by the start time used for the date, with the run ID
breaking ties. Page tokens still contain only the run ID (B121).

### B128 — Deleted watch runs came back on Profile (S3, fixed 2026-12-28, needs an app build)

Disconnecting Health Connect or Polar and deleting its runs left them in two phone caches, so
Profile could show them again for over a minute. A successful bulk delete now drops every cached
run page, the Profile's runs and its training totals, and ignores reads that started earlier. A
run list already on screen reloads. Keeping the runs or a failed delete changes nothing. Health
Connect imports that add runs, automatic or from "Get new runs", now reload Profile the same way.
A run still being checked appears on a later refresh.

### B129 — A runner could withdraw from a competition and still be ranked (S2, fixed 2026-12-28)

The worker read the entrants before it closed a competition, so a withdrawal accepted in between
was still scored and notified. Entering, withdrawing and closing now lock the same competition
row, and the worker reads entrants, scores and notifies in that one transaction. Entry and
withdrawal are refused from Kolkata midnight at the end of the last day, checked after any wait,
even if the worker hasn't closed it yet. The API and worker must both be updated.

### B130 — Large competitions could leave the leader off the standings (S3, fixed 2026-12-28)

The API ranked an arbitrary 500 entrants. In a larger competition it could omit the winner or
the runner viewing the standings. Live ranks could also change at closure because the worker
counted entrants whose profiles were hidden.

The API now reads runs for 1,000 entrants at a time and ranks the same field as the worker.
Live and stored standings show the first 500 visible runners, using display name and account
ID to order ties. Blocks, suspensions and pending account deletions hide profiles without
renumbering ranks or taking up places in the list. The updated app shows a runner's own
rank and score above the list when they fall outside it.

### B131 — Quiet hours and competition alerts were wrong in alert settings (S3, fixed 2026-12-22, needs an app build)

The quiet-hours boxes refused every half-typed time, so a time could not be edited by typing. The
screen also said competition alerts were not available, though the worker announces a closed one.
Fixed with the new inbox: settings moved to their own screen (`NotificationSettingsScreen`), fields
keep what is being typed, and the switch for quests and streaks is hidden until something sends them.

## 2. Security risks

| ID  | Risk                                                                                                                                                                                                                                                                                                                            | Severity      | Confidence | Evidence / note                                                      |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------- | ---------- | -------------------------------------------------------------------- |
| R1  | ✅ FIXED 2026-11-20. `scripts/seed-admin.mjs` used to hardcode an admin password and a personal email. It now reads everything from `SEED_ADMIN_*` env vars, refuses `NODE_ENV=production` without `SEED_ALLOW_PRODUCTION=true`, never resets an existing password unless asked, and masks addresses in output.                 | —             | —          | `pnpm seed:admin`                                                    |
| R2  | ⏸ DEFERRED (ADR-0013); must be fixed before `ML_SCORER_URL` is set. ML `/score` and `/recommend` have no authentication, though the API sends `ML_SCORER_TOKEN`                                                                                                                                                                 | S2 if exposed | Confirmed  | `services/ml/src/*/server.py`                                        |
| R3  | ✅ Fixed: tokens carry their session; a request hook rejects revoked sessions and deleted or erasure-pending accounts (`session-check.ts`). Was: Access tokens can't be revoked: valid up to 15 min after logout, suspension or deletion. `requireAccount` never checks the account state.                                      | S3            | Confirmed  | Acceptable with short TTLs. Sanctions are rechecked at refresh only. |
| R4  | ✅ FIXED 2026-11-20. Auth rate limiting is in-memory and per-process. No `trustProxy`, so behind a load balancer every client shares one IP and registration is capped at 10/min **globally**.                                                                                                                                  | S2 at deploy  | Likely     | `auth-routes.ts allowAuthAttempt`, `app.ts` Fastify options          |
| R5  | ✅ Fixed: per-account limits in `services/api/src/rate-limit.ts` (claims 12/min, territory reads 120/min, other 600/min). Was: no general rate limiting on expensive endpoints (claims run H3 + PostGIS synchronously, leaderboards, clusters)                                                                                  | S2            | Confirmed  | No `@fastify/rate-limit`                                             |
| R6  | ✅ FIXED 2026-11-20. Login timing allows user enumeration: no dummy argon2 verify when the email is unknown                                                                                                                                                                                                                     | S4            | Confirmed  | `auth-routes.ts /v1/auth/login`                                      |
| R7  | ✅ Fixed (2026-11-21): the Esri satellite style route was removed and the app uses OpenFreeMap. Was: `GET /satellite.json` publishes an Esri World Imagery style. Production use requires an Esri licence and contradicts the "approved provider only" map policy.                                                              | S2 (legal)    | Confirmed  | `services/api/src/app.ts`                                            |
| R8  | ✅ FIXED 2026-11-20. `DELETE /v1/account` now requires the current password (ADR-0012).                                                                                                                                                                                                                                         | —             | —          |                                                                      |
| R9  | ✅ FIXED 2026-11-21 (M4.1): two-stage images, `node` user, production dependencies only, tini as PID 1. Was: Docker images are single-stage, run as root, and ship dev dependencies and full sources                                                                                                                            | S3            | Confirmed  | `Dockerfile.api`, `Dockerfile.worker`                                |
| R10 | ✅ FIXED 2026-11-21 (M4.2): deployed services only check the schema and refuse to start on pending migrations; a one-shot `migrate-cli` applies them. Was: Migrations run automatically on **every API and worker boot**, with no down-migrations. A bad migration takes both down, and API replicas race on the advisory lock. | S3            | Confirmed  | `server.ts`, `worker.ts`                                             |
| R11 | ✅ FIXED 2026-11-20 (refresh in `apps/admin/src/api.ts`). Admin keeps the bearer token in React state, with no refresh and no CSRF concern (bearer only). Fine for security, poor for usability.                                                                                                                                | S4            | Confirmed  | `apps/admin/src/shell.tsx`                                           |
| R12 | Untracked `.npmrc` sets a Windows-only `virtual-store-dir=C:\pnpm-vs`. Committing it would break Linux CI and Docker installs.                                                                                                                                                                                                  | S3            | Confirmed  | Keep it local, or move it to the user-level npmrc                    |
| R13 | Untracked `apps/mobile/src/fixtures/*.ndjson` contains GPS coordinates (synthetic), and CONTRIBUTING forbids traces in fixtures. Check it's synthetic before committing.                                                                                                                                                        | S4            | Confirmed  |                                                                      |
| R15 | ✅ FIXED 2026-11-21. Request log lines included the full URL, so opening an emailed link (`/confirm-deletion?token=…`) wrote a live one-time token to the logs. The request serializer now redacts `token=` in URLs (`redactUrlSecrets` in `packages/config`).                                                                  | S2            | Confirmed  | `services/api/src/app.ts` logger options                             |
| R14 | Background sync task runs headless. SQLCipher key retrieval and DB initialization outside the React tree are unverified.                                                                                                                                                                                                        | S3            | Unverified | `App.tsx` `TaskManager.defineTask`                                   |

Positive findings: argon2id passwords; hashed refresh tokens with reuse detection; email tokens rotated
at send time and never stored in plaintext; parameterised SQL throughout (no string-built SQL with user
input seen); pino redaction of tokens, emails and coordinates; CORS allow-list; owner-scoped activity
reads; privacy-zone trimming on the server; safety-share reads gated on verified, accepted contacts.

## 3. Architectural issues

1. **One worker process still handles all job types** (B3/A23). Per-job cadence and fair queue
   draining exist in `services/worker/src/worker.ts`; maintenance is not tied to each activity.
   Long individual handlers can still delay a sweep. The cadence is a soft target, not a deadline.
2. ✅ Fixed 2026-12-07: the worker no longer depends on the API package. Shared operations live in
   `packages/application`; the API is only a development dependency of the worker's tests.
3. **Finished-activity processing remains coupled**: the worker now synchronizes progression and
   achievements after derivation. Territory claims remain a deliberate user action. Do not treat
   the historical lack of worker-triggered XP/achievement processing as an open bug.
4. **Very large route files** (`territory-claim-routes.ts` 2.3k lines, `club-routes.ts` 1.7k,
   `territory-board-routes.ts` 1.1k) mix SQL, policy and HTTP. ✅ The staff-role lookup, once
   copy-pasted in 8 files, is now one `staffRoles` in `services/api/src/staff-roles.ts` (M7.2).
5. **Two staff authorization models** (env allow-list vs DB roles).
6. **Two territory engines** (Turf live, H3 seasons dormant) with separate tables and jobs. Every
   sweep pays for the dormant one's checks, and readers get confused.
7. **Documentation drift**: Earlier backlog and handoff files have been retired. Architecture
   and README describe a much earlier state. Agents following the docs will do wrong work.
8. **Deployment is documented, not proven by source review alone**: API/worker Dockerfiles and
   Railway manifests exist; production boot checks pending migrations instead of auto-applying them.
   Deployment credentials, hosted backups and restore drills still need operator verification.
9. **Mobile render tests use the deprecated `react-test-renderer`**. There are no device or E2E
   tests (Detox or Maestro).

## 4. Test coverage gaps

| Gap                                                                                                                                       | Why it matters                                                 |
| ----------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| ✅ Closed 2026-11-20: PostGIS suites now run and pass locally against `runsphere_test`, and CI reaches them now that lint and format pass | —                                                              |
| No test for concurrent refresh (B1)                                                                                                       | A production-visible logout bug                                |
| No worker-loop test for "a maintenance failure blocks activity processing"                                                                | B3                                                             |
| No test that a derived activity produces XP                                                                                               | B2                                                             |
| No uniqueness test for claiming the same activity twice                                                                                   | B4                                                             |
| No test for zero-point activity processing                                                                                                | B8                                                             |
| Weekly-goal timezone boundary not tested                                                                                                  | B10                                                            |
| `services/ml` (Python) has zero tests                                                                                                     | Anti-cheat scoring contract is untested                        |
| No E2E or device test of record → upload → derive → claim                                                                                 | The core loop has never been verified automatically end to end |
| Admin runtime/browser behavior beyond the existing component/helper suites                                                                | Render/unit tests do not prove real staff flows                |
| No load or perf test of the claim pipeline (synchronous H3 + PostGIS)                                                                     | Cost and latency budget (₹3,000/month)                         |
| ✅ Closed 2026-11-21: CI builds both images (`images` job)                                                                                | Deploy breakage is undetected                                  |
