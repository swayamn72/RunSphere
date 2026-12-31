# RunSphere — Implementation Roadmap

## December release review

- 2026-12-30 B154–B169 cover sign-up privacy, hiding home, device cleanup, Apple Health,
  watch sync, Home and map previews. Release the API before the app so Home can use live
  claim bounds. Check onboarding offline, restart after deletion, weak GPS and a delayed
  route grant on a phone. Check the tour, Weekly goals and Start against
  [ADR-0033](docs/adr/0033-home-navigation-and-held-ground.md).
- 2026-12-30 B170–B179 cover the scheduler, admin deadlines, batched cleanup and scoring,
  worker delivery, challenge retries, boards, local uploads and hidden maps. No database
  migration is required. See [challenge recovery](docs/audit-remediation.md#recover-a-failed-challenge-score)
  for an exhausted scoring job. Check provider latency and edge access logs on rollout.

- 2026-12-28 B130 ranks a competition's whole field, as the final result does, before hiding anyone
  or cutting the standings to 500. Deploy the API to apply the fix. Showing your own rank above the
  list needs an app build. Older apps keep working, and no database migration is needed.
- 2026-12-28 B129 stops a runner who withdraws as a competition closes from being ranked or
  notified. Deploy the API and worker together, away from a competition's closing midnight: the
  fix only holds once both run it. No app build or database migration is needed.
- 2026-12-28 B128 removes deleted watch runs from Profile at once after a Health Connect or Polar
  disconnect, and reloads an open Profile after a Health Connect import. It needs an app build.
  Check both disconnects on a phone, reopening Profile straight away, and an import with Profile
  open. Imported runs appear once they've been checked and Profile refreshes.
- 2026-12-28 B127 keeps late phone uploads in the week they were run in both run logs. Deploy the
  API to apply the fix. No app build or database migration is needed.
- 2026-12-28 B38 leaves short pauses out of a run's time and distance after upload. It applies to
  runs started on the next app build. Check a 30-second pause on a phone, before and after upload.
- 2026-12-28 B126 separates push revocation from credential cleanup. Queue schema 4 records
  interrupted logouts. Check offline logout, restart and account switching on a shared phone.
- 2026-12-28 B125 keeps Health Connect off after logout or account deletion, including when
  an older read finishes later. Check sign-out during a watch import and reconnect on Android.
- 2026-12-27 B124 retries safety updates during recording and shows the last confirmed queue
  time, privacy gaps and failures. Release the API before the app so it can distinguish queued
  areas from hidden ones. Check offline start, connection loss and recovery on two phones.
- 2026-12-27 B123 binds safety sharing to one run. Migration `088` closes existing shares and
  erases their areas. Coordinate the API and mobile update. Older apps cannot start new shares.
  The revised notice (`2026-12-27`) requires renewed acceptance on release. Check offline finish
  and a second run with two phones. See [ADR-0028](docs/adr/0028-one-run-safety-shares.md).
- 2026-12-27 B122 applies the 30-day limit to confirmed runs on the phone. The next app build
  cleans up existing installations. Check a device upgrade with an interrupted upload and an
  older processed run before release.
- 2026-12-27 B121 keeps hidden start times out of run log page tokens. Deploy the API to apply
  the fix. No app build or database migration is needed.
- 2026-12-22 full review: B113–B120 in `BUGS_AND_RISKS.md` (challenges could not be started, a dropped
  database connection stopped a service, and more). Needs migration `085` and an app build for B119 and B120.
- TURFR 0.2.6 uses Android version code 10 for the next closed test (codes 8 and 9 were already used in Play Console). It adds the Profile's first-run empty states, steadier Social standings, the terms prompt fix (Community guidelines no longer signs you out), the GPS warm-up bar, hold feedback on Hold to unlock, a tidier Polar card and the iPhone fixes. Turf runs show held areas under the trail. The live privacy notice and signed bundle both use version `2026-12-16`. Before uploading, confirm Health Connect approval and Data safety answers and check the upgrade on a phone. See [Play submission](docs/play-store-submission.md).

- Turf keeps the hidden map for 15 to 120 seconds depending on device memory.
  Claim views reuse a 12.5% margin on each side. Cell grids load from zoom 15.5.
  Physical Android memory and frame-time checks remain open.
- New phone runs use 500-point chunks and skip recovery on a confirmed creation. Finalization
  wakes the worker through PostgreSQL, with the existing poll as a fallback.
- Combined the audited application and production changes, including ordered claim locks.
- Applied Turf privacy settings across boards and recommendations and made blocking end safety shares.
- Added deterministic upload checks and staff visibility for flagged runs. ML stays deferred.
- Corrected live Turf ranks and city tagging. Added graceful shutdown and database timeouts.
- Production cutover still needs a verified backup and migration 083's legacy-import drain.
  Follow [the rollout notes](docs/audit-remediation.md) and [release gates](docs/release-plan.md).

> Written 2026-11-20. It is ordered by risk: make the build trustworthy first, then make the core loop
> (record → upload → derive → reward → claim) correct, then make it deployable, then finish features.
> Each task is sized for one small PR, has a clear **done when** check, and can ship on its own.
> IDs like B1 or R4 refer to `BUGS_AND_RISKS.md`.

## Milestone 0 — Green, trustworthy build ✅ DONE 2026-11-20

December audit follow-up, second batch: A06/A08/A28/A31 account-bound session fixes are implemented
with targeted regressions. Remaining privacy, offline-recovery, claim, worker and wearable audit
work is in progress on `vorflux/audit-remediation`; feature gates remain unchanged.

December audit follow-up: A01/A02/A03/A29 are fixed in code on the first remediation branch.
Safety-share readers enforce symmetric blocks; request logs redact location queries and invite
capabilities; admin bodyless cancellation omits the JSON content type. Regression tests accompany
the changes. Other audit findings and unmerged branch integration remain separate work.

Goal: CI is green on `main`, and the PostGIS integration suites run and pass. Every later task
depends on this signal. Done on branch `fix/m0-green-ci-and-db-tests`: with `CI=true` and the
PostGIS gate open, format (LF), lint, typecheck, build, migrate and all **2,082 tests pass with 0
skipped**.

| ID   | Task                                                                                                                                       | Status                                                                                                 |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------ |
| M0.1 | Remove dead imports from `services/api/src/app.ts` (B14)                                                                                   | ✅ API lint clean                                                                                      |
| M0.2 | Mobile lint: image `require()` → typed ES imports (`src/assets.d.ts`); optional native modules keep a guarded, typed, documented `require` | ✅ Mobile lint clean                                                                                   |
| M0.3 | Remove unused domain `MILLIS_PER_DAY`                                                                                                      | ✅ `pnpm lint` exits 0                                                                                 |
| M0.4 | `verify-android-permissions.mjs`: `fileURLToPath`, `aapt.exe` lookup, clear skip when `aapt` is missing (B13)                              | ✅ `pnpm test` exits 0 on Windows                                                                      |
| M0.5 | Run all PostGIS suites against an isolated `runsphere_test` DB and fix failures (B17, B18, two harness issues)                             | ✅ API 568/568, worker 195/195                                                                         |
| M0.6 | Confirm CI is green on GitHub                                                                                                              | ⏳ Needs the PR's Actions run. Also fixed 32 genuinely unformatted files that kept `format:check` red. |
| M0.7 | Renormalise the local Windows checkout to LF so raw `pnpm format:check` passes locally                                                     | Open. Developer-machine only; CI is unaffected.                                                        |

## Milestone 1 — Core loop correctness

| ID    | Task                                                                                                                                                                                                     | Done when                                                                                                                                        |
| ----- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| M1.1  | ✅ DONE: Single-flight token refresh in `MobileApiClient` (one shared promise; concurrent 401s await it) (B1)                                                                                            | New unit test: 5 parallel 401s cause exactly 1 refresh call, and all 5 retries succeed                                                           |
| M1.2  | ✅ DONE (30 s reuse window in `rotateSession`): Server: optional 30-second grace for the immediately previous refresh token, so a lost response doesn't revoke the family                                | Integration test: a replay within the grace returns the same family's current token; a replay after it still revokes                             |
| M1.3  | ✅ DONE: Make `processActivity` transactional and idempotent (B9)                                                                                                                                        | Integration test: an injected failure mid-process leaves no partial rows, and a retry succeeds                                                   |
| M1.4  | ✅ DONE (empty runs; too-short runs stay derived, claims refuse them): Reject zero-point and too-short runs explicitly (`rejected`, reason code) per docs fact 15 (B8)                                   | Integration test: an empty activity reaches `rejected` and is not stuck in `validating`                                                          |
| M1.5  | ✅ DONE (superseded: XP is weekly, so a week-close job replaced the per-activity event): Emit `activity.derived` outbox event at the end of `processActivity`                                            | Integration test: one event per derived activity, none on reprocess                                                                              |
| M1.6  | ✅ DONE (progression_week_close job + migration 047): Worker consumer: award progression (XP and weekly consistency) on `activity.derived` (B2)                                                          | Integration test: derive a run, then `GET /v1/progression` shows XP > 0; reprocessing doesn't double-award                                       |
| M1.7  | ✅ DONE (`achievement-core.ts`, called by `processNextActivity` after each run): Worker consumer: evaluate achievements on `activity.derived` (drop the screen-visit dependency)                         | Same pattern as M1.6                                                                                                                             |
| M1.8  | ✅ DONE: Restructure the worker loop: drain queues (activity, challenge, delivery) independently of maintenance; run maintenance jobs on per-job intervals; isolate each job with try/catch and log (B3) | Unit test: a throwing maintenance job doesn't prevent activity processing; with 100 queued activities, all derive without 100 maintenance sweeps |
| M1.9  | ✅ DONE: Weekly goal uses the Asia/Kolkata week (B10)                                                                                                                                                    | Unit test at the Sunday 18:30 UTC boundary                                                                                                       |
| M1.10 | DONE (2026-12-07): shared `@runsphere/application` owns activity/validation, progression, achievements, quests and wearable operations; worker has no API runtime dependency                             | API remains dev-only for integration tests; worker production image builds/imports without API or Fastify; full completion verification follows  |

## Milestone 2 — Turf integrity

| ID   | Task                                                                                                                                                                                                    | Done when                                                                                                 |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| M2.1 | ✅ DONE: Migration: unique partial index on `territory_claims(activity_id)` (resolve existing duplicates first); route returns an idempotent `already_claimed` result (B4)                              | Integration test: second claim of the same run returns `already_claimed`, and no new rows appear          |
| M2.2 | ✅ DONE: Mobile: offer only unclaimed derived runs (needs a `claimed` flag on activity list or claim summary)                                                                                           | Render test: the claim button is hidden after a successful claim                                          |
| M2.3 | ✅ DONE (sorted ~1 km tile advisory locks, `claimLockKeys`): Serialise claims on empty ground with an advisory lock on coarse H3 parents (B5)                                                           | Integration test: two concurrent claims on the same empty area produce one claim plus one carve or defend |
| M2.4 | ✅ DONE: Atomic Ghost Race limit (an `INSERT … SELECT … WHERE count < 3` or a locked counter) (B11)                                                                                                     | Integration test: 5 concurrent requests produce exactly 3 successes                                       |
| M2.5 | ✅ Done (Social > Nearby > Last season): Mobile: season recap / reset card using the existing `getTerritorySeasonRecap`                                                                                 | Render test plus a manual check on an emulator                                                            |
| M2.6 | ✅ Done (Social > Nearby > Hall of fame, Seasons): Mobile: hall of fame and seasons list (existing client methods)                                                                                      | Render tests                                                                                              |
| M2.7 | 🟡 Trade-flag review and concentration done (admin Turf claims area); event creation needs a map drawing tool: Admin: trade-flag review, concentration and events screens for the existing staff routes | Admin tests cover each staff action                                                                       |

## Milestone 2.5 — UI, UX & Copy Overhaul ("Tactical Night / Neon Turf")

The Astryx-inspired mobile refresh updates shared navigation, buttons and settings
cards, along with the Home metrics and Map controls. See the
[TURFR handoff](docs/plans/turfr-ui-rebrand.md) for the visual changes and device checks.
✅ Follow-up fixes found on the iOS Simulator (2026-12-01): B149–B153.

Goal: before anyone outside the team runs with the app (M5 field validation), replace the flat
dark-green look and the legal/technical copy with a high-contrast, game-like identity that is
legible outdoors at a glance, and put the two things that make RunSphere different, **Turf** and
**Ghost Races**, on the surfaces people open first. It sits here because field-study feedback on a
UI that is about to be replaced is wasted, and because it depends only on data M0–M2 already
provide.

**Palette** (single source of truth: `packages/ui/src/index.ts` `SemanticTokens`):

| Role                 | Hex       | Use                                                              |
| -------------------- | --------- | ---------------------------------------------------------------- |
| Canvas               | `#090D16` | App background, map surround                                     |
| Primary accent: Cyan | `#00E5FF` | Primary actions, _your_ territory, live run trace, focus rings   |
| Success: Green       | `#22C55E` | Claims won, goals met, verified, positive deltas                 |
| Rival / danger: Rose | `#F43F5E` | Rival territory, carves against you, destructive actions, errors |

Surfaces are lighter steps of the canvas, not new hues. Every text/background pair must meet WCAG
2.2 AA (4.5:1 body, 3:1 large text and UI glyphs), checked in tests rather than by eye.

Rules for every task:

- Keep logic in `*-model.ts` with unit tests.
- No copy may claim something the server hasn't confirmed (server authority still applies).
- Keep privacy copy where it is _required_ (permissions, deletion, safety), but rewrite it in plain
  language.
- Visual sign-off is one emulator or device screenshot pass at the end of the milestone (UX.12),
  not per task.

| ID    | Task                                                                                                                                                                                                                                                                                                                                                                                         | Done when                                                                                                                                      |
| ----- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| UX.1  | ✅ DONE (palette de51bf5; full AA matrix test + `text.danger` rose): **Tokens**: replace the dark-green palette in `packages/ui` with the Tactical Night roles above; map existing semantic roles (canvas, surface, action.primary, accent.*, territory owned/rival/neutral, danger) onto it; replace its 45 hard-coded hexes with named steps                                               | `packages/ui` unit test asserts every text/background pair meets AA; `theme.test.ts` updated                                                   |
| UX.2  | ✅ DONE (owner palette moved to `@runsphere/ui`; no-hex guard test): **Contrast audit of screens**: replace remaining inline colours in `apps/mobile/src/components/styles.ts` (1.1k lines) and screens with tokens                                                                                                                                                                          | A test scans `apps/mobile/src` for hex colour literals outside theme files and finds none                                                      |
| UX.3  | ✅ DONE in code (safe-area-context, 64d6d97); emulator check pending: **Status-bar overlap (Android)**: React Native's `SafeAreaView` only insets on iOS. Adopt `react-native-safe-area-context` (`SafeAreaProvider` in `App.tsx`, insets in `ScreenShell`), use light status-bar content on `#090D16`, and revisit the `edgeToEdgeEnabled=false` workaround in `apps/mobile/DEVELOPMENT.md` | Render test: shells apply the top inset from a mocked provider. Manual: no content under the status bar on an Android 14/15 emulator.          |
| UX.4  | ✅ DONE (`SettingsButton`, 64d6d97): **Floating gear overlap**: the absolutely positioned `⚙` in `ProfileOverview.tsx` collides with the header and status bar. Move Settings into the header row with a 44×44 dp hit target and an accessibility label.                                                                                                                                     | Render test finds a labelled "Settings" button in the header row, not absolutely positioned                                                    |
| UX.5  | ✅ DONE (`docs/voice.md`): **Voice guide**: write `docs/voice.md` (short, active, second person, runner vocabulary, no legalese outside legal screens, numbers before adjectives) with before/after examples                                                                                                                                                                                 | Doc merged and referenced from `CLAUDE.md`                                                                                                     |
| UX.6  | ✅ Done (`voice-copy.test.ts` scans every screen string for banned system words and shaming phrases): **Copy: core screens**: rewrite Home, Run (prep/live/results), Map/Turf, Social and Profile strings per the voice guide, moving them into each screen's `*-model.ts` so they're testable                                                                                               | Model tests cover key strings; a banned-phrase test ("provenance", "derivation", "canonical", "policy version", …) passes for user-facing copy |
| UX.7  | ✅ Done (`failure-copy.ts`; GPS copy in `live-activity-model.ts`): **Copy: errors and empty states**: plain, actionable messages for offline, weak GPS, session ended, server unavailable, no curated routes and no quests                                                                                                                                                                   | Each non-state in `docs/product.md` has one tested message; no raw status codes or exception text reach the UI                                 |
| UX.8  | ✅ Done: coach card on Home (592af6c); `rho-coach.ts` cues with a tone test, shown before, during and after a run: **Rho as field coach**: give Rho (`crew.ts`, `loop-guidance.ts`) a field-coach persona (calm, direct, tactical cues such as "Hold this line 400 m to close the loop") for pre-run, mid-run and post-run moments. Stays pace-neutral (ADR-0005) and never shames.          | `loop-guidance` tests cover each moment; a tone test rejects shaming or pace-pressure phrases; `isSafeMascotLabel()` still passes              |
| UX.9  | ✅ DONE (Turf area on Home, 64d6d97/592af6c): **Home: Turf strip**: a compact card with your held area, city rank and days left in the season, from the existing claim summary and leaderboard reads, linking to Map                                                                                                                                                                         | `home-dashboard-model` tests for loaded, no-claims and offline states; render test                                                             |
| UX.10 | ✅ DONE (`ghostAvailable` on claims, `ghostRacesLeft` on summary, Map offer + Home card): **Home + Map: Ghost Race entry points**: a "Race a ghost" card on Home (nearest rival claim with a ghost available) and a visible Ghost Race chip on rival claims on Map, both opening the existing `GhostRaceSheet`, showing races left this hour                                                 | Model tests for available, rate-limited and none-nearby; render tests for both entry points                                                    |
| UX.11 | ✅ DONE (status colours 01b49ea; `TURF_LEGEND` tied to the map palette; stats via existing summary line): **Map: territory stats overlay**: your area, claims held and contested this week, in the new palette (cyan = yours, rose = rival), with a legend                                                                                                                                   | `territory-model` tests; render test of the legend and overlay states                                                                          |
| UX.12 | **Visual QA pass**: emulator screenshots of every tab and the run flow at high brightness and at 200% font scale; fix any truncation and overlap found                                                                                                                                                                                                                                       | Screenshot checklist committed under `docs/design/qa/`; no clipped text at 200% font scale                                                     |

Order: UX.1 → UX.2 → (UX.3, UX.4); UX.5 → (UX.6, UX.7, UX.8); UX.9–UX.11 after UX.1; UX.12 last.
The [TURFR mobile handoff](docs/plans/turfr-ui-rebrand.md) records the approved palette and remaining device checks.

Ghost Race entry points are deferred until after the first launch. Quest runs start from a quest.

- ✅ 2026-12-16 — Live Turf runs show nearby claims beneath the trail. Tap an area for pace or hide the layer. Claiming still requires review after saving.
- ✅ 2026-12-16 — Run setup leaves device confirmation to the system prompt. GPS progress has one status line. A failed check still offers a retry.
- ✅ 2026-12-16 — Turf opens at city scale with visible colour filters. Tap a zone to see it closer. City view returns to the overview. Map details includes the season and 3D building setting.
- ✅ 2026-12-16 — Social and Turf. Friends and the map open the same runner sheet. Nearby pairs each Hall of Fame record with its holder and Turf score. Social and challenge tabs slide the selection unless reduced motion is on. View history opens the holder list and loop stats.
- ✅ 2026-12-26 — Turf map, live run, results and Profile follow the 2026-12-26 designs: glass or Material map
  buttons, lock beside Pause, the route on top of the results, and one achievements row. Shared switch, choice
  list and selection tick per phone (ADR-0025). Not yet checked on a phone.
- ✅ 2026-12-26 — Four welcome steps before sign-up: why you run, pick your runner, a practice loop, and the
  claim. The picked runner becomes the new account's picture. Not yet checked on a phone.
- 🟡 2026-12-29 — Glass redesign (ADR-0026). Done: every screen in glass, dark by default, one tab bar, and
  six colour themes in Settings (Grape by default). Open: check it on a phone.
- ✅ 2027-01-01 — Every quest has a picture and a mascot (ADR-0037), picked by the owner from three designs:
  four cards on a screen, pictures and mascots set by staff in the console, and backdrops for quests without a
  picture. Needs migration 090 and a server update before pictures show. Not yet checked on a phone.
- ✅ 2026-12-31 — Sign-up asks one question at a time (ADR-0036): six short steps in the sign-in screen's look,
  picked by the owner from three designs. A taken username is caught on the name step, and location waits for
  the first run. Not yet checked on a phone.
- ✅ 2026-12-31 — New sign-in screen, picked by the owner from six designs: Rho sits on a glass card with the
  password form, and Apple and Google are logos under it. Rho steps aside while you type. Works in all six
  colour themes, light and dark. Not yet checked on a phone.
- ✅ 2026-12-26 — New Home layout, weekday dots, and a tab bar that follows the platform (ADR-0025). Not yet
  checked on a phone.
- ✅ 2026-12-26 — New crew mascots, and runners pick one (or their initials) as their picture. Not yet
  checked on a phone.
- ✅ 2026-12-26 — Capacity target: 250 runners at once on one API instance (owner decision). The Turf map
  answer is about 90% smaller (gzip, six-decimal coordinates, no undrawn outlines). Measure with
  `services/api/scripts/load-test.ts` against a local `turfr_load` database.
- ✅ 2026-12-16 — Mobile copy review. Achievements opens with the earned count, boards show each rank once, and Devices explains imports before sign-in. Shortened run, club, inbox and setup messages. Social labels the monthly Turf reset separately from nearby seasons. The voice check also covers the tour, Rho, and sign-in and network errors.
- ✅ 2026-12-15 — [Run map](docs/adr/0024-run-map.md). Run opens the street map. Start checks identity and GPS, then records immediately. Live stats expand over the map, with a pocket lock and pause before finish. Saving checks for a loop. Claiming still requires confirmation in Turf. Device checks remain open.

UX.10 is better after M2.4 (atomic ghost limit), so "races left this hour" is exact.

## Milestone 2.6 — Social identity and privacy controls (ADR-0014)

Usernames, discovery and the privacy controls the runner owns. The server enforces every control.

| #    | Task                                                                                                                                                                                                                                                                             | Acceptance                                           |
| ---- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| SI.1 | ✅ Usernames, date of birth (18+), home area, privacy settings, search, profile by username, friend request by username (migration 050)                                                                                                                                          | Integration tests for every visibility rule          |
| SI.2 | ✅ Enforce Turf controls (anonymous holder, hidden ground, Ghost Race opt-out) and the friend board switch                                                                                                                                                                       | Unit and integration tests                           |
| SI.3 | ✅ Invite links and QR codes (hashed, 7-day tokens; migration 051; the app needs the `runsphere://` scheme, see SI.6)                                                                                                                                                            | Integration tests; a used or expired link is refused |
| SI.4 | ✅ Sign-up collects date of birth and username, then keeps both visibility choices across Back and Continue (B154). Runners set their home area in Settings and can hide home at the first run (ADR-0029).                                                                       | Render tests for Back, Continue and pending saves    |
| SI.5 | ✅ App: Privacy & visibility screen, plus a one-time review prompt for existing accounts                                                                                                                                                                                         | Render tests                                         |
| SI.6 | 🟡 Search, profiles, invite sharing and opening `runsphere://invite/…` links done in code (needs an app rebuild to take effect); the QR code is still to do (needs a QR library): App: search, profile pages, tap a name on Turf or a board to open a profile, QR scan and share | Render tests                                         |
| SI.7 | Run controls (who sees my runs, route maps, start times) take effect when a run feed exists; stored now                                                                                                                                                                          | Applies with the feed                                |
| SI.8 | Operator: privacy policy and terms for public profiles, a named grievance officer, legal review                                                                                                                                                                                  | Owner task, before launch                            |

## Milestone 3 — Accounts, email and safety actually work

| ID    | Task                                                                                                                                                                                                                                                                                                                                                            | Done when                                                                      |
| ----- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| M3.1  | ✅ DONE 2026-11-20. Deletion policy decided: immediate, verified, complete (ADR-0012)                                                                                                                                                                                                                                                                           | —                                                                              |
| M3.2  | ✅ DONE 2026-11-20. Implemented: sessions revoked, login refused while pending, address-keyed rows erased, web pages, corrected copy                                                                                                                                                                                                                            | PostGIS integration test passes                                                |
| M3.3  | ✅ DONE 2026-11-20. Password required for `DELETE /v1/account` (R8)                                                                                                                                                                                                                                                                                             | Route tests pass                                                               |
| M3.3a | ✅ DONE 2026-11-20 (B17): Fix activity detail missing the verification columns (B17)                                                                                                                                                                                                                                                                            | The 4 "run verification" PostGIS tests pass                                    |
| M3.3b | ✅ DONE 2026-11-20 (B18): Fix the weekly rank job's peak carry-forward (B18)                                                                                                                                                                                                                                                                                    | The failing territory-claim-season PostGIS test passes                         |
| M3.4  | 🟡 Pages done in code (2026-11-21, `email-link-pages.ts`, route tests); the manual check needs staging email (M3.7): Landing handler for email links: a minimal static page served by the API, or Android App Links → screens that call `/email-verification/complete`, `/password-reset/complete`, `/email-change/complete`, `/deletion-request/complete` (B7) | Manual: an email from staging completes each flow. Route tests for the pages.  |
| M3.5  | ✅ Done: pasted link or code from the email, until M3.4's web page exists: Mobile "Forgot password" and "Change email" screens                                                                                                                                                                                                                                  | Render tests and a manual staging check                                        |
| M3.6  | ✅ Done: stop-share, privacy-zone list/delete, and Shared with you (`GET /v1/safety-shares/received`, check in, open the approximate area): Mobile safety: stop-share button, recipient view of a share (`readDelayedSafetyShare`), privacy-zone list and delete                                                                                                | Render tests                                                                   |
| M3.7  | Configure the email provider in staging (`EMAIL_*`, `APP_BASE_URL`, webhook secret)                                                                                                                                                                                                                                                                             | A staging verification email arrives, and the webhook records a delivery event |
| M3.8  | ✅ DONE (TRUST_PROXY is opt-in): Login: dummy argon2 verify for unknown emails (R6); `trustProxy` configuration (R4)                                                                                                                                                                                                                                            | Unit test for constant-path behaviour; config documented                       |

## Milestone 4 — Deployable staging environment

| ID   | Task                                                                                                                                                                                                                                                               | Done when                                                  |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------- |
| M4.1 | ✅ DONE 2026-11-21 (CI `images` job; both images built and run locally against Postgres): Multi-stage, non-root Dockerfiles for the API and worker (R9); build both in CI                                                                                          | CI job builds both images                                  |
| M4.2 | 🟡 Done in code 2026-11-21 (`prepareSchema`, `migrate-cli`, verified with the images); the staging deploy step waits on M4.3: Decouple migrations from service boot: a one-shot `migrate` job before rollout; services refuse to start on pending migrations (R10) | Staging deploy runs migrate once; API boot doesn't migrate |
| M4.3 | Pick a host and write a minimal deployment manifest for API, worker and managed Postgres+PostGIS within the ₹3,000/month band                                                                                                                                      | Staging URL serves `/ready` = ready                        |
| M4.4 | ✅ Done in config (set the HTTPS address with `eas env:create` once hosted): EAS `preview` and `production` profiles get `EXPO_PUBLIC_API_BASE_URL` from EAS env; remove the committed LAN IP (B15)                                                                | A preview APK talks to staging over HTTPS                  |
| M4.5 | ✅ Done (in-memory limiter, `rate-limit.ts`): Global and route-level rate limiting (`@fastify/rate-limit`, shared store not required at one replica) (R5)                                                                                                          | Route tests for 429 on claims and auth                     |
| M4.6 | ✅ Done: `/satellite.json` removed; the app uses OpenFreeMap (free, OpenStreetMap data). Was: Replace or approve the basemap: remove `/satellite.json` or license it, and set the approved style in EAS env (R7)                                                   | Product sign-off recorded; app renders the approved style  |
| M4.7 | Firebase project + `google-services.json` via EAS secret file; worker FCM credentials                                                                                                                                                                              | A staging push arrives on a device                         |
| M4.8 | ✅ DONE 2026-11-20. `scripts/seed-admin.mjs` reads credentials from env and refuses production (R1)                                                                                                                                                                | `pnpm seed:admin`                                          |

## Milestone 5 — Field validation (needs devices, not code)

| ID   | Task                                                                                                        | Done when                                                      |
| ---- | ----------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| M5.1 | Emulator smoke test of the full loop with synthetic GPS: record → background → upload → derive → XP → claim | Checklist in `docs/` with screenshots                          |
| M5.2 | Verify the headless background sync task on a physical Android device (R14)                                 | Run recorded offline syncs after reconnect with the app closed |
| M5.3 | MMR field study per `docs/territory-field-study.md` (GPS cadence, battery, distance error)                  | Baselines recorded                                             |
| M5.4 | Add a device E2E harness (Maestro) for sign-in, record and claim                                            | Runs in CI on an emulator, or nightly                          |

## Milestone 6 — Content and remaining features

| ID   | Task                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | Done when                                                               |
| ---- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| M6.1 | Seed 5–10 reviewed MMR curated routes (data task)                                                                                                                                                                                                                                                                                                                                                                                                                           | `/v1/routes/suggest` returns routes in staging                          |
| M6.2 | Import a reviewed quest catalogue via `scripts/data/import-reviewed-quests.mjs`                                                                                                                                                                                                                                                                                                                                                                                             | `/v1/quests` is non-empty in staging                                    |
| M6.3 | ✅ Done (`quest-core.ts`; place/area within 30 m, route 80% covered, runs after accepting only; no XP until a rule is published): Quest lifecycle: accept and complete (server-validated from derived activity) writing `quest_acceptances` and `quest_completions`                                                                                                                                                                                                         | Integration tests; `questsCompleted` no longer hardcoded                |
| M6.7 | ✅ Done 2026-11-24: Quest map and time limit. A quest opens on its own map (no turf) with numbered stops and a suggested order; a live quest run re-plans from where you are through the stops still to go. Staff (season_operator or admin) set a time limit per quest in the admin Quests area (migration 057, `/v1/staff/quests`); a quest completes only when one run passes every stop within it (`withinTimeLimit`). Follow-up: street routing for the suggested path | Integration tests (time limit, staff routes, quest detail); model tests |
| M6.4 | ✅ Done earlier (Play screen Enter/Leave the competition): Competition enrollment from mobile (`enrollCompetition`)                                                                                                                                                                                                                                                                                                                                                         | Render test                                                             |
| M6.5 | ⏸ DEFERRED (ADR-0013, no ML at launch): ML: add auth to `services/ml` (R2), a `/train` endpoint or change the worker to a job runner (B12), Python tests, deployment decision                                                                                                                                                                                                                                                                                               | pytest suite; token-checked endpoints                                   |
| M6.6 | 🟡 Refresh-token handling done (57fe528, R11); the support area waits on a privacy review: Admin: refresh-token handling or a re-login prompt; support area                                                                                                                                                                                                                                                                                                                 | Admin tests                                                             |
| M6.8 | 🟡 Done in code 2026-12-01 (ADR-0018, migration 066): Sign in with Google: `POST /v1/auth/google` (sign in, link a verified account, or create one after the 18+ check), Google re-auth for deleting a password-less account, Continue with Google in onboarding. Needs the Google Cloud OAuth clients in `docs/delivery-setup.md` §4                                                                                                                                       | A device signs up, signs in and deletes with Google against staging     |
| M6.9 | 🟡 Done in code 2026-12-30 (ADR-0035, migration 089): Sign in with Apple on iPhone: `POST /v1/auth/apple`, Apple re-auth for deletion and email change, and the token revoked at erasure. Needs the Apple key and server settings in `docs/delivery-setup.md` §5                                                                                                                                                                                                            | An iPhone signs up, signs in and deletes with Apple against production  |

## Milestone 8 — Launch compliance (Play Store, DPDP, IT Rules)

From the compliance review of 2026-11-22. Legal text is drafted from what the code actually does and
**must be reviewed by a lawyer** before launch (SI.8).

| ID   | Task                                                                                                                                                                                                                                                                                                                                                                                                                                     | Done when                                                                        |
| ---- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| C.1  | ✅ DONE 2026-11-22: Stop storing dates of birth after the 18+ check (DPDP data minimisation, migration 052)                                                                                                                                                                                                                                                                                                                              | No `birth_date` is written; existing dates erased                                |
| C.2  | ✅ DONE 2026-11-22 (draft text; banner until C.7): Privacy notice, terms and community guidelines pages served by the API; linked at sign-up and in Settings → Legal; grievance officer from `GRIEVANCE_OFFICER_*`                                                                                                                                                                                                                       | Pages and links exist; route and model tests                                     |
| C.3  | 🟡 Code done 2026-11-22 (foreground service, merged manifest checked, motion permission removed); needs a device run with the screen off and the Play video: Foreground service for run recording so runs continue with the screen locked (no background-location permission)                                                                                                                                                            | Run records with the screen off on a device; Play FGS declaration video recorded |
| C.4  | ✅ DONE 2026-11-22 (`docs/play-store-submission.md`): Play submission guide: Data safety answers, health, FGS and precise-location declarations, reviewer login                                                                                                                                                                                                                                                                          | `docs/play-store-submission.md` matches the code                                 |
| C.5  | 🟡 Drafted 2026-11-22 (`docs/incident-response.md`); waits on owner and legal review: Personal-data breach response plan (DPDP: notify the Board and affected users)                                                                                                                                                                                                                                                                     | `docs/incident-response.md` reviewed by the owner                                |
| C.6  | Owner: Play developer account, identity verification, package name, 12-tester closed test                                                                                                                                                                                                                                                                                                                                                | Production access granted                                                        |
| C.7  | 🟡 Text published as live 2026-11-26 (`2026-11-26`, no draft banner) by owner decision for the closed test; `2026-12-16` adds watch runs and heart rate (ADR-0020). Owner: lawyer review of all legal text; name the grievance officer; processor agreements (host, email, FCM)                                                                                                                                                          | Signed off                                                                       |
| C.8  | ✅ Already existed (found 2026-11-22): run detail → Delete activity calls `DELETE /v1/activities/:id` via the sync coordinator. Follow-up done since: run detail → Delete run asks first and says when it fails (`run-detail-layout-model.ts`)                                                                                                                                                                                           | Run detail has Delete                                                            |
| C.9  | ✅ DONE 2026-11-22 (shared `ReportPanel`): Report a club, and report a runner from their profile page and club member list, not only from Friends (Play UGC policy)                                                                                                                                                                                                                                                                      | Report reachable from every place user content appears                           |
| C.10 | ✅ DONE 2026-11-26 (compliance re-check): Export your data returns everything the notice lists and opens the share sheet; sign-up has an agree checkbox; re-agreeing to later text is a plain "We updated our terms"; DOB required (old checkbox removed); server records its own policy version; notice names friend board and Ghost Races; processors and courts from `LEGAL_HOSTING_PROVIDER`, `LEGAL_EMAIL_PROVIDER`, `LEGAL_COURTS` | `account-export.integration.test.ts`; model and render tests                     |

## Milestone 9 — Independent run modes, metrics, run log and detail, guided tour

- ✅ 2026-12-13 — Performance profile (design C). Training covers the current
  Kolkata week and the preceding weeks in the chosen 4, 8 or 12 week window.
  The overview includes the best recorded 5K, current Turf points and latest
  run. Run log expands to the full paginated history.

Detailed plan, decisions and task list (9.0–9.29): [`docs/plans/m9-run-modes-metrics-tutorial.md`](docs/plans/m9-run-modes-metrics-tutorial.md).
Tick tasks there and here as they land.

| Phase                                                                                       | Tasks     | Status                                                        |
| ------------------------------------------------------------------------------------------- | --------- | ------------------------------------------------------------- |
| A. Modes (Free run, Turf, Quest, Ghost Race; server-enforced) and the start/finish trim fix | 9.0–9.7   | ✅ 9.0–9.7 done 2026-11-22                                    |
| B. Metrics engine (splits, best efforts, elevation, charts)                                 | 9.8–9.12  | ✅ 9.8–9.12 done 2026-11-22                                   |
| C. Run log on profiles                                                                      | 9.13–9.15 | ✅ 9.13–9.15 done (device check pending)                      |
| D. Run detail, open transition, drawn route                                                 | 9.16–9.20 | ✅ 9.16–9.20 done (device check pending)                      |
| E. Guided tour with blur, spotlight and animated Rho                                        | 9.21–9.25 | ✅ 9.21–9.25 done (device check pending)                      |
| F. Privacy, legal and release checks (same build as C)                                      | 9.26–9.29 | 🟡 9.26–9.28 done; 9.29 emulator pass done, phone checks left |

V1 launch polish (2026-11-24):

- ✅ Every map uses the dark TURFR style (free runs showed the plain white map).
- ✅ Clubs held back for v1 behind `CLUBS_ENABLED` (`apps/mobile/src/launch-features.ts`); code stays.
- ✅ Finish screen leads with moving time and moving pace, and shows this run's best efforts.
- 🟡 Share a run as an image (route line only, no map) from the finish screen and run detail. Needs
  an app rebuild (`react-native-view-shot`, `expo-sharing`) and a phone check.
- Pace zones on run detail (pace bands against the runner's own usual pace).
- All-time best efforts across runs.

Turf story, 3D map and replay, light map (2026-11-27, plan: [`docs/plans/turf-tour-3d-light-map.md`](docs/plans/turf-tour-3d-light-map.md)):

- 🟡 Maps follow the app theme (ADR-0017): day palette, claim casing, contrast tests. Phone check left (sunlight).
- 🟡 3D buildings from zoom 15 with a per-device switch in the Turf layers sheet. Phone check left (frame rate).
- 🟡 Tilted 3D camera on the Map tab and the live run, with a 2D/3D button, a compass that turns
  with the map, and greener parks, woods and grounds in both themes. The Map's "explored" fog is
  gone. Checked on the emulator; phone check left (frame rate).

Planned (2026-12-04): tap-to-plan routes, not started
([`docs/plans/route-builder.md`](docs/plans/route-builder.md)).

Wearables (ADR-0020, on `main` since 2026-12-15, behind `WEARABLES_ENABLED`, plan:
[`docs/plans/wearables.md`](docs/plans/wearables.md)):

- ✅ Step 1: ADR-0020.
- ✅ Step 2: import pipeline, server side (migration 070, source rules, GPX/TCX/FIT readers,
  `POST /v1/activities/import`, duplicates, claim and XP rules).
- 🟡 Step 3: app side of file import ("Add a run from a file", source badge, no claim offer for
  file runs). Phone check left; needs a new dev build.
- 🟡 Step 4: Health Connect. ✅ 4a server side (synced uploads, re-sync and deleted-run rules,
  run log dated by the run itself). ✅ 4b native module (`react-native-health-connect` 4.1.3,
  manifest, minSdk 26; checked on an emulator). ✅ 4c sync and "Watches and devices" screen
  (checked on an emulator with no runs in Health Connect; a real watch run still to see on a
  phone). 🟡 4d: ✅ keep-or-delete runs on disconnect (`DELETE /v1/activity-sources/:source/runs`,
  2026-12-05), ✅ "why TURFR asks" screen for Health Connect, ✅ heart rate on the run page
  (2026-12-06); background sync decided against (Android hides other apps' routes in the
  background; plan); Bluetooth strap heart rate removed
  2026-12-27, never switched on; left: Play declaration. ✅ Wahoo and token refresh (2026-12-06); Suunto, Garmin and COROS
  wait on partner access.
- 🟡 Step 5: watch brands' clouds. ✅ 5a shared server groundwork (migration 071, sealed tokens,
  connect/callback/disconnect routes, 2026-12-05). ✅ 5b Polar server + worker (sign-in, signed webhook,
  FIT import job, migration 072, `polar:webhook` script, 2026-12-05; needs an AccessLink client to try
  for real). ✅ 5c app: "Watch accounts" in Watches and devices (2026-12-05).
- Steps 6+: Garmin and other brands (partner access first).

- 🟡 "How Turf works" story: five map scenes, first Map visit and map intel. Phone check left.
- 🟡 Run replay from run detail: follow camera, pace legend, live stats, scrub, 1×/2×/4×. Phone check left.
- 🟡 Motion and feel (2026-12-05, [`docs/plans/motion-and-feel.md`](docs/plans/motion-and-feel.md)):
  sheets fade their scrim and drag to close, save buttons confirm with a pulse, friend actions answer
  at once, icons crossfade, the run result and Turf claim are revealed, every control is 48 dp,
  End run needs a hold, Discard asks first, and a Vibration setting with haptics on save, claim and
  End run. Floating bottom dock. Phone check left (haptics need a new APK).

## Milestone 7 — Housekeeping (any time, low risk)

| ID   | Task                                                                                                                                                                                                                                                                                         | Done when                                 |
| ---- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------- |
| M7.1 | Reconcile docs with code: use the roadmap and implementation status as the current work list; fix the README and `architecture.md` scope; record the landing-tab decision                                                                                                                    | Docs match `IMPLEMENTATION_STATUS.md`     |
| M7.2 | 🟡 Role lookup extracted to `services/api/src/staff-roles.ts` (2026-11-21); unifying with the env allow-list waits on an owner decision (it changes who can open staff areas): Extract the shared `requireStaffRole` helper; unify staff authz (drop the env allow-list or map it to a role) | One implementation; route tests unchanged |
| M7.3 | Split `territory-claim-routes.ts` into pipeline and service modules plus thin routes                                                                                                                                                                                                         | No behaviour change; tests pass           |
| M7.4 | ✅ DONE 2026-11-20: Removed tracked `test-claim.ts`; `scratch/` stays ignored                                                                                                                                                                                                                | File gone                                 |
| M7.5 | Replace `react-test-renderer` with `@testing-library/react-native` incrementally                                                                                                                                                                                                             | Deprecation warnings gone                 |
| M7.6 | Migrate `expo-background-fetch` to `expo-background-task`                                                                                                                                                                                                                                    | Background sync verified on device        |

## Suggested order

M0 ✅ → M1 (M1.1, M1.8 and M1.6 are the biggest user-visible wins) → M2.1/M2.2 → **M2.5 (UI, UX and copy)** → M4 (staging) → M3 → M5 (field validation) → M6. M7 can be interleaved.
