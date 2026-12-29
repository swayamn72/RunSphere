# ADR-0020: Runs and heart rate from wearables and files

- **Status:** Accepted
- **Date:** 2026-12-04
- **Decided by:** product owner (approved the wearables plan; aim: cover as many devices as we can)
- **Lifts:** the "wearables deferred" line in [`docs/gameplay.md`](../gameplay.md)
- **Keeps:** [ADR-0005](0005-pace-neutral-cosmetic-progression.md) (heart rate never scores),
  [ADR-0011](0011-enclosure-territory-claims.md) (claims), [ADR-0012](0012-account-deletion-policy.md)
  (deletion), [ADR-0013](0013-defer-ml-at-launch.md) (only `run-integrity.ts` refuses)
- **Plan:** [`docs/plans/wearables.md`](../plans/wearables.md)

ADR-0019 is held for planned routes and street routing ([`docs/plans/route-builder.md`](../plans/route-builder.md)).

## Context

Runners record on watches, bands and straps as well as on the phone. Until now TURFR took runs only
from its own phone recorder. Devices differ less by brand than by where the run is recorded and how
it gets out, so each way out gets one integration rather than one per brand.

An imported run is easier to fake than a phone recording: there's no start-of-run verification, and
a GPX file is plain text. Heart rate and workout data are health data under India's DPDP Act. And
many runners will record the same run twice, on the phone and on the watch, or sync one watch run
through two paths.

## Decision

1. **Sources, in build order.**
   1. **File import** (GPX, TCX, FIT): the catch-all, and it builds the shared pipeline.
   2. **Health Connect** on Android: Galaxy Watch, Pixel Watch and Fitbit, Wear OS watches, and the
      bands whose phone apps write to it. **Apple Health** is the same thing on iPhone (added
      2026-12-27): same upload, same rules, source `apple_health`, read through our own small
      Swift module (`apps/mobile/modules/turfr-health`) rather than another library.
   3. **Garmin** through its cloud API (Activity API only).
   4. **Polar, Coros, Suunto, Wahoo**, one adapter each behind a shared `WearableProvider`
      interface, in the order testers need them.
   5. **Bluetooth heart-rate straps** (standard Heart Rate service) during a phone-recorded run.
      Removed 2026-12-27 before it was ever switched on (owner): too few runners would use one
      to justify the Bluetooth permissions.

   Later, and each a separate decision: Huawei and Zepp's own APIs (where their apps don't write
   routes to Health Connect), Apple Health and Apple Watch (needs iOS), and TURFR watch apps.

   **Strava is not a source.** Its API terms (late 2024) allow a user's Strava data to be shown
   only to that user, and turf is shared. Revisit only if those terms change.

2. **One pipeline.** An imported run becomes an ordinary `activity_submissions` row with chunks and
   is processed by the same worker: validation, privacy trimming (ADR-0002), distance, derivation.
   There is no second scoring path. The server works everything out from the trace; a device's own
   distance, pace or calories are never trusted for anything that counts.

3. **Trust by source.** The source is stored on the run (migration 070); what it allows is worked
   out from it on every read (`runSourceRules` in `packages/domain`) and enforced by the server:

   | Source                                   | History and stats                      | XP                     | Achievements | Claims and Ghost Race                           | Quests |
   | ---------------------------------------- | -------------------------------------- | ---------------------- | ------------ | ----------------------------------------------- | ------ |
   | Phone recording, with or without a strap | Yes                                    | Yes                    | Yes          | Yes                                             | Yes    |
   | Provider cloud (signed webhook)          | Yes                                    | In the week it was run | Yes          | Yes, if it arrives within 72 h of the run's end | Yes    |
   | Health Connect workout with a route      | Yes                                    | In the week it was run | Yes          | Yes, if it arrives within 72 h of the run's end | Yes    |
   | File import                              | Yes                                    | In the week it was run | **No**       | **No**                                          | **No** |
   | Treadmill (any source, no route)         | Not yet: refused at import (see below) | **No**                 | **No**       | **No**                                          | **No** |

   XP for a phone run counts in the week it was uploaded, as before, because it's uploaded as it
   finishes. Every other source counts in the week it was actually run, so a file of last year's runs
   can't fill this week. A run with no route can't go through the GPS pipeline, so for now it is
   refused at import with a clear reason; keeping it as time-only history is a later step.

   `run-integrity.ts` stays the only place that refuses a run or a claim (ADR-0013), and applies to
   every source. Seasons are judged by the run's own start time from its source (B32), so a run
   synced after its month ended can't claim.

4. **Duplicates.** For one account, two runs whose times overlap by more than half of the shorter
   one are the same run. The first copy to arrive stays, unless the newcomer comes from a more
   trusted source (phone, then synced, then file) and the older copy hasn't claimed; the copy that
   gives way is rejected as a duplicate, with its points kept for the usual 30 days, and a later
   step lets the runner swap them. Two phone runs are never compared. A run claims at most once: if
   either copy claimed, the other can't. `(source,
source_activity_id)` is unique, so a repeated webhook or re-sync changes nothing. A band without
   GPS adds its heart rate to the matching phone run instead of making a second run.

   _Added 2026-12-04 (step 4a):_ a synced run the runner deleted stays deleted. Syncing it again
   gives back the deleted run instead of adding a new copy, or every sync would bring it back.
   A file the runner adds again by hand is still taken, since that is a choice. Deleted runs are
   only removed for good when the account is erased, which is when this stops mattering.

5. **Running only.** Only running sessions are imported (Health Connect running and treadmill
   running, FIT `sport = running`, GPX/TCX marked as a run or unmarked). Everything else is skipped,
   as `movement_type = 'run'` already requires.

6. **Heart rate is the runner's own.** It never raises a score, XP, a claim or a rank (ADR-0005). It
   is shown only to the runner, in their run charts. It is stored on the run's own points, so it
   follows the raw-trace retention rule and is erased with the account (ADR-0012); it joins the
   account export when the app first shows it.

7. **Consent and control.**
   - Each source is connected on its own, from a screen that says what is read and why, and only
     after the runner agrees. Health Connect permissions are asked for only when connecting.
   - Disconnecting revokes and deletes the stored tokens at once. The app asks whether to keep or
     delete the runs already imported from that source.
   - Provider tokens are stored encrypted (AES-GCM, key from the environment) and never logged.
     Webhooks are checked for the provider's signature or token. Raw uploaded files are never kept.
   - No coordinates, heart rate, tokens or file contents in logs: `pinoRedactionPaths` covers the
     new payloads.

8. **Held behind a flag.** `WEARABLES_ENABLED` in `apps/mobile/src/launch-features.ts`, with the
   same check on the new API routes. It stays off until the whole feature is done and checked on
   phones. The work lives on `feat/wearables` until then.

## Consequences

- One pipeline means imported runs get privacy trimming, integrity checks and season rules for
  free, and a fix to processing fixes every source.
- File imports can't move the shared map, which closes the easiest way to fake turf. Runners
  importing old runs keep them as history.
- Health Connect, Bluetooth and the file picker are native modules: each needs a new app build,
  with manifest edits made by hand (`apps/mobile/android` is hand-edited).
- Health Connect needs Android 8.0 (API 26), so the app's minimum rises from Android 7.0 (API 24)
  for everyone, not only runners who connect a watch (step 4b, 2026-12-04; the owner can reverse
  it before merge). Forcing the library into an API 24 build was rejected: its permission hook
  runs at every launch, so an Android 7 phone could fail to open the app at all.
- Outside steps the product owner takes: provider developer applications (Garmin, Polar, later
  Coros and Suunto), Play's Health Connect declaration with the first build that uses it, and a
  privacy policy that covers watch data and heart rate.
- Ongoing work: provider API changes, expired tokens, failed syncs and "my run didn't show up"
  support. Each source shows its last sync and last error to the runner.
- Cost: provider APIs are free to approved developers as far as is known (check each at signup);
  imported runs cost the same to process as phone runs. `docs/cost-model.md` gets a line before
  launch (ADR-0010).
