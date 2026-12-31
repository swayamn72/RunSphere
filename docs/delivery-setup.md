# Push and email delivery — the credentials to supply

**Last updated:** 2026-12-30 (§5 Sign in with Apple)

Both delivery paths are built, tested, and wired into the worker sweep. Neither
sends anything until the credentials below exist, and **that is by design**: an
unconfigured provider logs and drops its events rather than failing them, so the
durable inbox stays the delivery of record (ADR-0009) and no queue fills with
mail nobody can send.

Check what is configured at worker startup:

```
worker.delivery_providers { push: false, email: false }
```

That line is the answer to "why did nothing arrive". `push: true` with nothing
arriving is a different problem from `push: false`.

---

## 1. Push (FCM)

### What is already done

- The FCM HTTP v1 sender, with service-account JWT signing (`push-delivery.ts`).
- Data-only messages: an inbox id and a safe deep link, never a title, body,
  score, or coordinate.
- Server-side suppression by category, quiet hours, and daily cap, recorded in
  `push_dispatches`.
- The device token source (`push-registration.native.ts`), the Android 13+
  runtime permission, and registration on sign-in and session restore.

### What you have to supply

**A Firebase project**, then:

1. **`google-services.json`** — Firebase console → Project settings → your
   Android app (`com.runsphere.app`) → download. Put it at
   `apps/mobile/google-services.json`, or point `GOOGLE_SERVICES_JSON` at it.
   The checked-in Android Gradle project reads it directly. Relative paths
   start at `apps/mobile`. Do not run Android prebuild. To check the file,
   run `gradlew.bat :app:processReleaseGoogleServices` from
   `apps/mobile/android` on Windows. Without a file, the task is absent and
   Android builds without push registration.

   It is **gitignored on purpose**. It is not a secret — it ships inside every
   APK — but it names one specific Firebase project, and a checkout building
   against somebody else's would silently register devices into it.

2. **A service account for the worker** — Enable the Firebase Cloud Messaging
   API for the same project. Create a dedicated service account with the
   [Firebase Cloud Messaging API Admin role](https://firebase.google.com/docs/projects/iam/roles-predefined-product#cloud-messaging).
   Keep its private JSON key outside the checkout and cloud-synced folders.
   Set these three worker variables from the key:

   ```
   FCM_PROJECT_ID=<project_id>
   FCM_CLIENT_EMAIL=<client_email>
   FCM_PRIVATE_KEY=<private_key>
   ```

   `FCM_PRIVATE_KEY` may carry `\n` escapes; the reader unescapes them.

3. **Rebuild the native app.** `expo-notifications` is a native module, so an
   over-the-air update will not pick it up — the APK has to be rebuilt after
   `google-services.json` is in place.

### Verifying it

Sign in on a device, then:

```sql
SELECT platform, revoked_at FROM push_devices WHERE account_id = '<id>';
```

A row means the address arrived. Then trigger any notification and read
`push_dispatches` — `decision` says `sent` or names the reason it was
suppressed.

---

## 2. Email

### What is already done

- The sender, transactional and campaign, behind one seam (`email-delivery.ts`).
- Suppression checks on both paths, consent re-read at campaign send time, and
  RFC 8058 one-click unsubscribe headers.
- Token rotation at send time, so no plaintext token is ever stored — see
  **Why tokens are minted in the worker** below.
- The signed bounce and complaint webhook (`email-webhook-routes.ts`), which is
  what finally writes to `email_suppressions`.
- Every outcome recorded in `email_dispatches`, with no address and no body.

### What you have to supply

**A provider account and an authenticated sending domain** (SPF, DKIM, DMARC —
without these, password resets land in spam), then:

```
EMAIL_API_URL=https://api.provider.example/emails
EMAIL_API_KEY=<key>
EMAIL_FROM=RunSphere <no-reply@yourdomain>
APP_BASE_URL=https://yourdomain
EMAIL_WEBHOOK_SECRET=<signing secret from the provider console>
```

`APP_BASE_URL` is where the links in transactional mail point, so it must be a
host that serves `/verify-email`, `/reset-password`, `/confirm-email-change`,
`/confirm-deletion`, and `/unsubscribe`.

The worker needs the four sending variables above and the same migrated
`DATABASE_URL` as the API. With Resend, use `https://api.resend.com/emails` and a
sending key for your verified domain. Set the mobile app's
`EXPO_PUBLIC_API_BASE_URL` to the public API, and keep sending credentials in
the worker environment. Test with a dedicated account and a mailbox you control.

Sign-in and password reset both accept an email address or a username. A
username-based reset sends the link to the account's existing mailbox and
returns the same response when the username is unknown. Signed-in runners can
change their address in Profile → Settings → Change email.

### The provider contract

`createHttpEmailSender` posts JSON with a bearer key:

```json
{
  "from": "...",
  "to": "...",
  "subject": "...",
  "text": "...",
  "headers": { "List-Unsubscribe": "<...>", "List-Unsubscribe-Post": "..." }
}
```

That is Resend's API closely, Postmark's approximately. **A different provider
is a change to that one function** — the rest of the file knows nothing about
who carries the mail. Response handling: 2xx sends, 429 and 5xx retry under the
outbox attempt budget, any other 4xx suppresses the address.

### Point the webhook at

```
POST https://<api host>/v1/email/provider-events
X-Webhook-Signature: <hex HMAC-SHA256 of the raw body, keyed with EMAIL_WEBHOOK_SECRET>
```

Body: `{ "id": "...", "type": "bounce" | "complaint" | "delivered",
"email": "...", "permanent": true }`.

A provider whose signature scheme differs needs an adapter in
`verifyWebhookSignature`. Without `EMAIL_WEBHOOK_SECRET` the route answers 503
and nothing is accepted — so **suppression stays empty until this is set**, and
an unattended sending domain will eventually stop delivering.

Resend sending works with the HTTP sender above. Its native webhook uses Svix
headers and a different event shape, so it needs an adapter before it can feed
this route.

`permanent` matters: a soft bounce (full mailbox, temporary outage) does **not**
suppress, because suppressing on one would lock somebody out of their own
password reset. A complaint always suppresses.

### Verifying it

```sql
SELECT kind, outcome, created_at FROM email_dispatches ORDER BY created_at DESC LIMIT 20;
SELECT email, reason FROM email_suppressions;
```

---

## Why tokens are minted in the worker

Worth knowing before changing any of this, because it looks like indirection
until you see the constraint.

Every token table in this schema stores **only a hash** —
`password_reset_tokens.token_hash`, `email_verification_tokens.token_hash`,
`email_unsubscribe_tokens.token_hash`. The API generates a secret, writes its
digest, and discards the plaintext inside the same statement. That is correct,
and it means **the API cannot hand a token to an email**: by the time anything
could send one, the only copy is gone.

So the worker rotates instead. When a queued event comes up, it writes a fresh
digest over the same row and keeps the new plaintext in memory for exactly one
send. Consequences:

- Nothing durable holds a usable token — not the outbox payload, not a log line,
  not a dispatch record.
- The digest is computed **in Node, not in SQL**. Letting PostgreSQL hash it
  would send the secret as a bind parameter, and `infra/compose.yaml` sets
  `log_min_duration_statement=500` — one slow statement and a live reset token
  is in a database log.
- A link's lifetime starts when the mail goes out, not when the request was
  made, so a backed-up queue cannot eat somebody's reset window.

`email-delivery.integration.test.ts` asserts the Node digest and PostgreSQL's
`encode(digest(...), 'hex')` agree. If they ever diverge, every link in every
email stops validating at once.

---

---

## 3. Route suggestions — the curated dataset

Route suggestions are built and tested end to end, and **the dataset ships
empty**, so `GET /v1/routes/suggest` answers `no_curated_routes` with words
explaining why. Same pattern as the two above: the code is real, the data is
yours to supply.

Unlike FCM and email, this is not a credential. It is **review work**, and it is
the long pole for the feature.

### What a published route needs

Every column in `curated_routes` is required because a reviewer has to have an
opinion on it (`041_curated_routes.sql`):

- the loop geometry, closed, 1–10 km
- `surface`, `lit`, `traffic_exposure`, `accessibility`
- `provenance` — where the geometry came from
- `reviewed_by_account_id` and `reviewed_at`
- `revalidate_after` — `product.md` requires volatile data to be rechecked every
  30 days, and a route past that date stops being offered on its own

The database **refuses to publish a route nobody reviewed**
(`curated_routes_published_is_reviewed`), and refuses a withdrawal that does not
say when and why. Those are the two constraints that make "never suggests routes
through unverified or private land" (`product.md`) true rather than aspirational.

### The design decision worth revisiting

`product.md` says the system "generates a loop shape ... using curated public MMR
paths". **It selects among reviewed loops instead of generating one**, because:

- no routing engine is operational (Valhalla has `serve_tiles: False` and no
  tiles), and
- more importantly, a loop spliced from reviewed segments is **not itself
  reviewed** — so it cannot carry the promise above.

`territory-recommendation.ts` had already refused to invent routes for the same
reason: "a generated line across a motorway would be worse than no suggestion at
all."

Consequence: "reduce the distance" picks a shorter published loop nearby rather
than tightening a line. `map-ux.md` already asks for that shape of behaviour
("each suggestion is a different loop shape, not just a scaled version of the
same one"), so the UI is unaffected — but it means **the dataset needs several
loops per area at different distances** to feel responsive, not one per area.

If you want true generation later, it needs a reviewed routable graph plus a
routing engine, and the review question moves from "is this loop safe" to "is
every edge safe in every combination" — which is a much larger review job, not a
smaller one.

### Also needed

- **A data steward and a review cadence.** Ownership and cadence still need to be assigned. The 30-day revalidation rule needs somebody whose job it is.
- **An admin surface.** Route suggestion dataset management has no admin UI. Routes are insertable by SQL today.

---

## 4. Sign in with Google (ADR-0018)

### What is already done

- `POST /v1/auth/google` checks a Google ID token, then signs in, links or creates the account.
- Deletion accepts a fresh Google sign-in for an account with no password.
- The app shows **Continue with Google** on the sign-up and sign-in screens.
- The native module autolinks, so `apps/mobile/android` needs no hand edits and no prebuild. It
  needs no `google-services.json` either: the app passes the web client id itself.

Until both settings below are filled in, the API answers 503 on that route and the app hides the
button. Nothing else changes.

### What you have to supply

1. **A Google Cloud project.** Use the Firebase project from M4.7 if it exists, or create one in the
   [Google Cloud console](https://console.cloud.google.com/).
2. **The OAuth consent screen** (APIs & Services → OAuth consent screen):
   - user type **External**;
   - app name **TURFR**, with your support email;
   - links to the privacy and terms pages the API serves (`/privacy`, `/terms`);
   - scopes `openid`, `email` and `profile` only.

   While it is in testing, add your own Google accounts as test users. Publish it before release.

3. **A Web application OAuth client** (Credentials → Create credentials → OAuth client ID → Web
   application). It needs no redirect URIs. Its client id (`….apps.googleusercontent.com`) goes in
   two places:
   - **API:** `GOOGLE_OAUTH_CLIENT_IDS` in the root `.env`, and in the staging/production
     environment.
   - **App:** `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID` in `apps/mobile/.env`, and in EAS env
     (`eas env:create`) for the preview and production profiles.
4. **Android OAuth clients** (Create credentials → OAuth client ID → Android), with package name
   `com.runsphere.app`. Create one per signing certificate, using that certificate's SHA-1:
   - **Debug keystore:**
     `cd apps/mobile/android && ./gradlew signingReport` (variant `debug`).
   - **EAS upload key:** `eas credentials` → Android → Keystore.
   - **Play App Signing key:** Play Console → Test and release → App integrity → App signing.

   Nothing from these clients goes into the code. Google recognises the app from its package name and
   signature, and refuses sign-in from a build whose SHA-1 is not registered. That shows up as
   "Google sign-in didn’t work" (`DEVELOPER_ERROR`, code 10).

5. **Rebuild the app.** The Google module is native code, so the installed dev client or APK must be
   rebuilt: `pnpm --filter @runsphere/mobile android:assemble:debug`, or an EAS build. A JS reload
   is not enough.
6. **Migration 066.** Local dev applies it on boot. In staging and production, run `migrate-cli`
   before the rollout (M4.2).
7. **Disclosures.** Before release, update:
   - the Privacy Notice, to name Google as a sign-in option;
   - the Play Data safety form: sign-in with Google, and the email collected for account management.

### Verifying it

- **API log:** with both values set, a sign-in shows `POST /v1/auth/google`. It answers 428 for a
  new Google account and 200 for a known one.
- **New account:** a new Google account sees **Finish your account**. After it fills that in, it
  lands on the **Who can see you** step.
- **Deletion:** Profile → Delete account offers **Confirm with Google and delete** for that account.

---

## 5. Sign in with Apple (ADR-0035)

Everything is built and off until these are done. Deploy the server before releasing an app that
shows the button.

1. **App ID capability.** Apple developer site → Identifiers → `com.runsphere.app` → tick **Sign In
   with Apple** (as a primary App ID). Xcode's automatic signing can also do this.
2. **A key.** Keys → **+** → tick **Sign in with Apple**, choose `com.runsphere.app`, register and
   download the `.p8`. Apple lets you download it once. Keep it out of git and chat.
3. **Server settings.** On both the API and the worker, with the same values:
   `APPLE_CLIENT_ID=com.runsphere.app`, `APPLE_TEAM_ID`, `APPLE_KEY_ID`, `APPLE_PRIVATE_KEY` and
   `APPLE_TOKEN_KEY` (see `.env.example`). To print the key on one line:
   `awk 'NF {printf "%s\\n", $0}' AuthKey_XXXXXXXXXX.p8`
4. **Deploy** the API and worker with migration 089.
5. **Email relay.** Services → Sign in with Apple for Email Communication → register the domain and
   address the server sends from. Until then, runners who hide their email get no mail from TURFR.
6. **App.** Set `EXPO_PUBLIC_APPLE_SIGN_IN=true` and build.

### Verifying it on an iPhone

- **New account:** Continue with Apple, hide the email, answer the name and birthday steps. The API log
  shows `POST /v1/auth/apple` answering 428, then 201.
- **Slow sign-up:** wait six minutes on **What should we call you?** before going on. It still works.
- **Known account:** log out and continue with Apple again: straight in, 200.
- **Deletion:** delete that account in the app. Within a minute or two the worker logs
  `apple.revoke` with `revoked`, and TURFR is gone from iPhone Settings → your name → Sign in with
  Apple.

---

## Still outstanding

- **The notification catalogue: 9 of 12 types have producers** (`screens.md`;
  `packages/domain/src/notification-catalogue.ts`). Carve success and defence,
  the 3-day season warning, and ghost-race notices were added after this
  document was first written. The three without producers are
  `QUEST_AVAILABLE`, `QUEST_COMPLETE`, and `STREAK`, and none of them is a
  notification problem: no quest is ever assigned or recorded as finished, and
  nothing counts consecutive runs. `NOTIFICATION_TYPES_WITHOUT_PRODUCERS`
  carries the reason for each, and the settings screen says "Nothing sends this
  yet" rather than showing a switch that governs nothing.
- **iOS push.** `expo-notifications` is configured for Android only; iOS needs
  an APNs key and its own entitlement, and is gated behind the Android v1 gates
  (see the [launch plan](release-plan.md)).
- **The ML services** (`docs/ml.md`, `services/ml`). Same treatment as push and
  email: built, tested on the TypeScript side, and honest about being
  unconfigured. `ML_SCORER_URL` unset means no call and no flag; nothing is
  scored until the feature store holds 2,000 labelled runs regardless. The
  Python itself has never run — there is no Python toolchain in CI.
