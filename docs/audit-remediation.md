# December audit remediation

## Delivery scope

The main remediation branch starts from main `a7e8b3a67c0d20a530eda5c48bd14a28e250417e`.
It includes the first four fixes plus the later account, mobile, privacy, claims, worker and wearable fixes.
It does not merge feature branches, enable launch gates, or deploy production resources.
Audit IDs A01–A41 are distinct from the older B-number sequences, which collide across branches.

## Finding status

| IDs                        | Implementation                                                                                                                                                                | Verification requirement                                                                                    |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| A01–A03, A29               | Blocked safety readers, location/invite log redaction, bodyless admin requests                                                                                                | First-batch checks passed; broad regression pass follows                                                    |
| A04–A08, A28, A31, A33–A34 | Completed-local recovery, non-destructive expiry, account-bound requests/uploads, local GPS deletion, atomic credentials, admin revocation and lifecycle repairs              | Unit/storage fault-injection and app typechecks passed; no device proof                                     |
| A09–A12, A20               | Shared/exclusive claim gate, duplicate settlement lock, segment/current-zone route privacy, metrics erasure, idempotent failed contests                                       | Unit checks passed; real PostGIS concurrency and geometry pass required                                     |
| A13–A19                    | Serialized invite/block and preferences, hidden pending erasures, last-owner archival, hashed capabilities, atomic webhooks, consistent email locks                           | Unit checks passed; real PostGIS account/social regressions required                                        |
| A21–A27                    | Source-aware relays, topic retry budgets, paged push continuation, precise FCM token rejection, crash acknowledgement, visible generic alerts and durable per-device outcomes | Unit checks passed; real PostGIS persistence pass and phone notification checks required                    |
| A30                        | Offline safety discovery retry with sender-generation isolation                                                                                                               | Unit deferred-response tests passed; native connectivity test remains                                       |
| A32                        | Partial optimization: incremental ownership-checked SQLite reads, no repeated reads when no points arrive                                                                     | Full immutable trace merge/render still grows with route length; no device benchmark                        |
| A35–A39                    | Server-side code redemption and sealed completion handles, consent generation locks, bounded provider streams, durable revokes, mixed-sport refusal                           | Unit checks passed; real PostGIS grant/delete/replacement regressions required; provider sandbox not tested |
| A40                        | Main's new privacy helper uses declared center/radius plus 5 m margin; separate branch-only patch removes the unmerged doubled-radius regression                              | Current-zone/radius PostGIS test required; branch compatibility remains separate                            |
| A41                        | Main already retains distinct provider labels; separate branch-only patch fixes the unmerged settings regression                                                              | Branch model test/static patch check; no live theme/device proof                                            |

## Required rollout order

1. Confirm the target branch and preserve local changes.
2. Apply the main patch once. Do not apply the old first-four-fixes patch as well.
3. Review migration filenames against every deployed/unmerged branch before applying migrations.
4. Run all migrations before new API/worker code handles requests.
5. Deploy the matching API and worker revisions together.
6. Keep existing wearable, club, H3 and ML gates unchanged until their existing release checks pass.

### New forward-only migrations

- `080_claim_attempt_replay_and_metric_cleanup.sql`: one failed contest per challenger activity/defending claim; erases historic deleted/duplicate health metrics.
- `081_wearable_consent_generations.sql`: connection grant generation and sealed short-lived OAuth completion records.
- `084_push_device_delivery_outcomes.sql`: durable terminal/failed push outcomes and attempted delivery rounds for paged retry.

The numeric gaps are intentional reservations, not missing required migrations. The migration ledger uses full filenames.
Do not rename or edit any migration already applied in an environment. The old unmerged wearable branch also has
080/081 filenames, so reconcile that branch and deployment ledger before choosing a merge/deployment order.
Never import old migration files blindly or replace this branch with that older snapshot.

### Wearable rollout constraints

- Callback URLs remain the existing HTTPS server callback URLs. The app's returned `code` is now an opaque one-time completion handle, never a provider code.
- Existing mobile clients use the same callback/finish schema, but in-flight authorizations that cross deployment can expire/refuse; reconnect instead of replaying them.
- Migration 081 refuses to apply while unfinished legacy `wearable.import` payloads lack `grantId`. Pause old producers first, drain/retry these events with the pre-081 worker, verify the queue is clear, then migrate and deploy the new producer/consumer. New code raises a visible compatibility error for a legacy payload instead of acknowledging it. Never attach an old job to a current grant blindly.
- The matching worker needs the same wearable token key and provider setup to process sealed `wearable.revoke` payloads. Do not disable the revocation consumer while these jobs remain.
- Completion expiry cleanup is bounded and scheduled by worker maintenance. Expiry alone does not instantly delete a row while the worker is stopped.
- Source deletion rotates the grant, invalidating pending import jobs. Future provider events use the current grant.

### Worker limits

Maintenance cadence is a soft target, not a hard deadline. Push attempts at most three devices per delivery call.
Each device has one durable attempt per delivery round, including transport exceptions. Continuation does not
consume the failure budget while untouched devices remain. A completed round with transient failures consumes
one retry; terminal successes are not sent again. Channel, category and quiet-hours policy is checked on each page.
An already-admitted notification retains its daily-cap reservation. Later cap reductions do not stop its remaining pages.
A page can still spend about 30–40 seconds on external FCM calls.
A single wearable import can spend about 90 seconds across bounded refresh/metadata/file requests.
Database/parser delays are not a hard global latency guarantee. Real FCM/phone and load tests remain necessary.

### Data and session compatibility

- SecureStore reads the legacy three-key layout and writes one canonical session value on the next save.
- Sign-out retains an invalid canonical tombstone so failed legacy-key cleanup cannot restore old credentials.
- Automatic expiry retains account-partitioned encrypted recordings; explicit sign-out/deletion retains existing destructive cleanup policy.
- Recorder pre-v5 migration checks columns independently; existing resumable upload bytes/checksums remain unchanged.
- Local run deletion follows successful remote deletion. Failure remains visible rather than claiming the local GPS was erased.
- New log redaction protects new records only. Operators must review retention/access for older logs.

## Other audit work

Removed six ignored-but-tracked scratch scripts/manifests. Corrected stale root migration/branch instructions
and obsolete scheduler/deployment backlog statements. Kept legacy encrypted queue data untouched.

Not included: an architectural worker/API-package split, broad route-module redesign, dependency major-version
upgrades, ML authentication (ML remains deferred), iOS branch integration/pause-upload schema integration,
Android signing-policy changes, or unmerged landing/UI redesigns. These are not silently treated as fixed.
The dependency audit's 42 advisories need a separate compatible Expo/tooling upgrade and reachability review.

## Verification status

Implementation and focused checks are complete. Independent review and a serial full isolated-PostGIS pass
must finish before the final handoff is described as verified. Native live/theme/background/notification checks,
provider sandbox behavior, production deployment and performance benchmarks are not verified by source/unit tests.
