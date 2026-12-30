# December audit remediation

## December 13 consolidation

The release candidate combines main, PRs #10 and #11, the claim and navigation
fixes, and the production fixes through 55753bd. The sections below describe
the earlier audit branches. Production still points to feat/wearables until the
operator completes the gates below and switches both services to main.

1. Verify a restorable encrypted backup. Stop legacy wearable import producers
   while the old worker drains the queue. Confirm the migration 083 predicate
   matches zero rows, including unfinished failed jobs.
2. Confirm the exact main commit has passed CI. Keep producers paused through
   the API migration and worker cutover. Check API readiness and verify worker
   schema compatibility and provider configuration before resuming imports.
3. Smoke-test sign-in, upload, activity derivation, claim privacy, safety-share
   revocation and a consented watch sync. Confirm retry queues drain.
4. On failure keep imports paused. Roll both services back together only after
   checking schema and queued payload compatibility. Preserve new grants and
   pending revocations. Do not reset the migration ledger.

Physical Android upgrade, outdoor distance and battery, push delivery,
consent and deletion journeys, store declarations and operator/legal review
still need release evidence. ML remains deferred under ADR-0013.

## Earlier remediation history

## Delivery scope

The main remediation branch starts from main `a7e8b3a67c0d20a530eda5c48bd14a28e250417e`.
It includes the first four fixes plus the later account, mobile, privacy, claims, worker and wearable fixes.
It does not merge feature branches, enable launch gates, or deploy production resources.
Audit IDs A01–A41 are distinct from the older B-number sequences, which collide across branches.
A32 is implemented, but native performance verification remains open. The branch-only repairs remain separate from main.
This is not a claim that all 41 findings are closed or that production is ready.

## Finding status

| IDs                        | Implementation                                                                                                                                                   | Verification and remaining limits                                                                                                  |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| A01–A03, A29               | Blocked safety readers, location/invite log redaction, bodyless admin requests                                                                                   | First-batch and final workspace/PostGIS checks passed                                                                              |
| A04–A08, A28, A31, A33–A34 | Completed-local recovery, non-destructive expiry, account-bound requests/uploads, local GPS deletion, atomic credentials, admin revocation and lifecycle repairs | Unit/storage fault-injection and typechecks passed; native lifecycle remains unverified                                            |
| A09–A12, A20               | Shared/exclusive claim gate, duplicate settlement lock, segment/current-zone route privacy, metrics erasure, idempotent failed contests                          | Real PostGIS checks passed, including rival source-delete/physical-erasure concurrency and geometry                                |
| A13–A19                    | Serialized invite/block and preferences, hidden pending erasures, last-owner archival, hashed capabilities, atomic webhooks, consistent email locks              | Unit and real PostGIS account/social checks passed                                                                                 |
| A21–A27                    | Source-aware relays, topic retry budgets, durable paged push rounds, precise FCM token rejection, crash acknowledgement and visible generic alerts               | Unit and real PostGIS checks passed through production delivery routing; phone receipt/display and load behavior remain unverified |
| A30                        | Offline safety discovery retry with sender-generation isolation                                                                                                  | Deferred-response tests passed; native connectivity remains unverified                                                             |
| A32                        | Committed 256-row paging, immutable route chunks, incremental loop/quest projection, cached map sources                                                          | Host benchmark and model tests passed; total geometry remains linear; native performance remains unverified                        |
| A35–A39                    | Server-side code redemption and sealed completion handles, consent generation locks, bounded provider streams, durable revokes, mixed-sport refusal              | Unit and real PostGIS grant/delete/replacement/expiry checks passed; provider sandbox remains unverified                           |
| A40                        | Main uses declared center/radius plus 5 m margin; separate branch-only patch removes the unmerged doubled-radius regression                                      | Main geometry checks passed. Branch patch applicability passed; branch privacy behavior was not executed                           |
| A41                        | Main retains distinct provider labels; separate branch-only patch repairs the older settings regression                                                          | Isolated branch model passed 3 tests; no live theme/device proof                                                                   |

## Required rollout order

1. Confirm the target branch and preserve local changes.
2. Apply exactly one main patch: combined, or incremental after the first four fixes.
3. Review migration filenames against every deployed/unmerged branch before applying migrations.
4. Pause old wearable producers and drain legacy import events with the pre-083 worker as described below.
5. Run all migrations before the matching new API/worker code handles requests.
6. Deploy matching API and worker revisions together before resuming producers.
7. Keep existing wearable, club, H3 and ML gates unchanged until their release checks pass.

### New forward-only migrations

- `082_claim_attempt_replay_and_metric_cleanup.sql` (written as 080; renumbered after `feat/wearables` took 080 and 081): one failed contest per challenger activity/defending claim; erases historic deleted/duplicate health metrics.
- `083_wearable_consent_generations.sql` (written as 081): connection grant generation and sealed short-lived OAuth completion records.
- `084_push_device_delivery_outcomes.sql`: durable terminal/failed push outcomes and attempted delivery rounds for paged retry.

The numeric gaps are intentional reservations, not missing required migrations. The migration ledger uses full filenames.
Do not rename or edit any migration already applied in an environment. `feat/wearables` (production) already
applied its own `080_email_unsubscribe_links.sql` and `081_delete_metrics_of_deleted_runs.sql`, so this work was
renumbered to 082/083 when it merged into that branch, before any environment applied it.

### Wearable rollout constraints

- Callback URLs remain the existing HTTPS server callback URLs. The app's returned `code` is now an opaque one-time completion handle, never a provider code.
- Existing mobile clients use the same callback/finish schema, but in-flight authorizations that cross deployment can expire/refuse; reconnect instead of replaying them.
- Migration 083 refuses to apply while unfinished legacy `wearable.import` payloads lack `grantId`. Pause old producers first, drain/retry these events with the pre-083 worker, verify the queue is clear, then migrate and deploy the new producer/consumer. New code raises a visible compatibility error for a legacy payload instead of acknowledging it. Never attach an old job to a current grant blindly.
- The matching worker needs the same wearable token key and provider setup to process sealed `wearable.revoke` payloads. Do not disable the revocation consumer while these jobs remain.
- Completion expiry cleanup is bounded and scheduled by worker maintenance. Expiry alone does not instantly delete a row while the worker is stopped. An expired successful `/finish` also queues revocation before deleting the sealed completion.
- Source deletion rotates the grant, invalidating pending import jobs. Future provider events use the current grant.

### Worker limits

Maintenance cadence is a soft target, not a hard deadline. Push attempts at most three devices per delivery call.
Each device has one durable attempt per delivery round, including transport exceptions. Continuation does not
consume the failure budget while untouched devices remain. A completed round with transient failures consumes
one retry; terminal successes are not sent again. Empty continuation pages retain outstanding failures.
Production delivery routing forwards the round context. Channel, category and quiet-hours policy is checked on each page.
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

## Verification status

The prior broad cycle passed 2,947 unit tests and 379 PostGIS tests at `ad7b136`.
The completion cycle passed on `da2b480`:

- Frozen installation, formatting, migration verification, MapLibre verification, lint, typecheck and production build passed.
- Workspace units: 2,966 tests passed across 293 files in 19 workspace tasks.
- Serial real-PostGIS integration: 379 tests passed across 37 files, using only a fresh isolated loopback database.
- Whole-workspace and production dependency audits both reported zero findings. No audit ignores apply.
- Expo fingerprint/minimatch and React Hooks/Zod compatibility verifiers passed and now run in CI.
- Bounded load/race checks produced one activity and 31 idempotent replays from 32 concurrent creates; 100 local health requests passed.
- API and worker production images built. Worker runtime imports succeeded without the API package or Fastify.
- The API health smoke passed with a generated local secret; the initial missing-secret smoke correctly refused startup.

Final mobile fixes at `10c5d85` received 59 targeted renderer/screen/projection/quest tests, mobile lint and typecheck.
These narrow fixes did not trigger another full-suite run. They retain a permanent native map anchor,
release inactive quest queues, and distinguish recorder-write failures from refresh failures.

Completion review assessed server scope at 3/10 Low and mobile scope at 5/10 Medium.
Concrete second-round mobile findings received fixes and targeted tests. No third review or lower risk assessment followed.
Earlier broad API/core reviews blocked their reviewed revisions; later tests do not constitute new approval of those revisions.

The final debug APK built and installed, but it opened Expo DevLauncher rather than the product.
A standalone release-style verification APK then built successfully. Product-flow and native performance checks remain pending.
The emulator and API use isolated sandbox data only. No production data or real provider service was used.
Native background/notification checks, provider sandbox behavior and production deployment remain unverified.

### Completion architecture and dependencies

Shared operations now live in `@runsphere/application`; API source adapters retain existing public exports.
The worker keeps API only as a development dependency for integration fixtures, not in its production runtime closure.
The worker image uses production-only workspace selection and checks that API/Fastify are absent.

Expo remains on SDK 57, with compatible patch updates. React Native 0.86.3, React 19.2.3 and MapLibre 11.3.7 remain unchanged.
The earlier 42 advisories referred to production dependencies; the fresh whole-workspace baseline contained 54.
Both scopes now report zero. See `dependency-remediation.md` for scoped overrides and compatibility evidence.

### Production deployment gate

The documented Railway source is `feat/wearables`. This work reaches it by a merge into that branch, which keeps its
per-email unsubscribe links and its 080/081 migrations. Before deploying, drain legacy `wearable.import` events
(see 083 above) and verify backup/restore.
An exact deployment plan and explicit approval remain required. The draft deployment strategy is not execution authorization.

## Recover a failed challenge score

Check for a due challenge that exhausted its scoring attempts. Record the event ID, attempt
count and time of failure before retrying. The retry clears the failure fields.

```sql
SELECT event.id, event.attempts, event.failed_at
FROM outbox_events event
JOIN challenges challenge ON challenge.id = event.aggregate_id
WHERE event.topic = 'challenge.finished'
  AND event.processed_at IS NULL AND event.failed_at IS NOT NULL
  AND challenge.status = 'active'
  AND challenge.period_end <= (now() AT TIME ZONE 'Asia/Kolkata')::date;
```

Inspect the event's error in the database and correct the cause first. Preserve the agreed
rule and challenge window. In the built worker directory, with `DATABASE_URL` set for the
intended environment, run `node dist/retry-challenge.js <event-id>` for one failed event.
Exit code zero means the same event can run again. Check its `processed_at`, the challenge
result and the two inbox entries after the worker runs. If it fails again, investigate before
retrying. A retry never creates another finish event.

## Other audit work and remaining scope

Removed six ignored-but-tracked scratch scripts/manifests. Corrected stale root migration/branch instructions
and obsolete scheduler/deployment backlog statements. Kept legacy encrypted queue data untouched.

Not included: broad route-module redesign, ML authentication (ML remains deferred), iOS branch integration/pause-upload schema integration,
Android signing-policy changes, or unmerged landing/UI redesigns. These are not silently treated as fixed.
Native performance, physical-phone GPS/battery, real FCM receipt and production rollout remain separate verification obligations.
