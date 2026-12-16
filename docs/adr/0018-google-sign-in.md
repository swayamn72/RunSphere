# ADR-0018: Sign in with Google

- **Status:** Accepted
- **Date:** 2026-12-01
- **Decided by:** product owner ("add google sign in")
- **Amends:** [ADR-0012](0012-account-deletion-policy.md) §2 (how in-app deletion verifies identity)

## Context

Accounts could only be made with an email and password. Runners asked for Google sign-in. Four
rules already in force constrain it:

- **ADR-0014:** every account passes an 18+ check from a date of birth, which is then dropped.
  Google does not provide a date of birth.
- **ADR-0012:** in-app deletion needs the current password. A Google sign-up has none.
- **R6:** a failed sign-in must not reveal whether an address has an account.
- **Server-authoritative:** the app never decides who someone is. It only passes on proof.

## Decision

1. **The app passes on a Google ID token, and the server checks it.** The phone uses the native
   Google sign-in SDK (`@react-native-google-signin/google-signin`) and sends the OpenID Connect ID
   token to `POST /v1/auth/google`. The API accepts the token only when all of these hold:
   - the signature matches Google's published keys;
   - `iss` is Google;
   - `aud` is one of `GOOGLE_OAUTH_CLIENT_IDS`;
   - the token has not expired;
   - `email_verified` is true.

   `jose` does the verification (`google-id-token.ts`). With no client ids configured, the route
   answers 503 and the app hides the button.

2. **The identity is Google's `sub`, never the address.** `account_identities (provider,
provider_subject)` is unique, cascades with the account, and allows one Google account per
   RunSphere account (migration 066).
3. **One route signs in, links, or creates an account:**
   - **A linked `sub`:** the runner is signed in to that account.
   - **No link, but an account with that address:** Google is linked and the runner signed in only
     when **both** hold:
     - the account has verified its email itself. Otherwise somebody could register a victim's
       address with their own password first, then keep a way in after the victim signs in with
       Google (account pre-hijacking).
     - Google is the authority for the address: a `@gmail.com` address, or a Workspace account
       (`hd` set). For any other address, Google's guide says `email_verified` only means it was
       verified once and the mailbox may have changed hands since.

     Otherwise the route answers 409 ("Sign in with your password") and links nothing.

   - **No account with that address:** the route creates one, after the same 18+ check, username
     and home-area rules as register. Without `dateOfBirth`, the answer is 428 `needs_details`, and
     nothing is stored. The app asks for the details and sends the same token again. The new
     account's email counts as verified, because Google vouched for it.
4. **A Google-only account has no password.** `accounts.password_hash` becomes nullable.
   - **Password login** against such an account pays the same dummy argon2 cost and gives the same
     401 as a wrong password (R6).
   - **To add a password,** the runner uses the existing password reset by email.
5. **Deletion takes a fresh Google sign-in as an alternative to the password (amends ADR-0012
   §2).** `DELETE /v1/account` accepts `{ googleIdToken }` in place of `{ password }`. The token must
   pass the same checks, belong to the **same** `sub` linked to the account, and be at most 10
   minutes old (`iat`). This ensures a token copied off the phone earlier is no use.
   - The app asks for Google when `GET /v1/account/identity` reports `hasPassword: false`.
   - The web deletion path, which proves ownership through the emailed token, is unchanged and
     works for every account.
6. **The same rules apply as for any sign-in:**
   - **An account being erased** answers like a failed sign-in (ADR-0012 §1).
   - **A suspended account** is told why only after Google has proved who is asking.
   - **Rate limits:** sign-in attempts are rate-limited per address.
7. **Export:** the data export lists when a Google account was linked (`googleSignInLinkedAt`).

## Consequences

- **Google is a sign-in provider for the runners who choose it.** The Privacy Notice and the Play
  Data safety form must say so before release.
- **Google receives nothing from TURFR.** The server only fetches Google's public signing keys, and
  stores the `sub` and the address. On a first sign-up the app pre-fills the display-name field
  with the Google account's name; the runner sees and can change it before anything is saved.
- **Releases need registered signing keys.** Each Android build is accepted by Google only if its
  signing certificate's SHA-1 is registered on the Android OAuth client. Debug, upload and Play App
  Signing keys each need one (`docs/delivery-setup.md` §4).
- **There is no unlink, and no linking from settings, yet.** A runner whose existing account has an
  unverified address, or a non-Gmail, non-Workspace address, signs in with the password.
- **iOS needs its own OAuth client.** `EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID` (bundle id
  `com.runsphere.app`) turns it on: `app.config.ts` adds the config plugin's `iosUrlScheme` from it,
  and the app still passes the web client id, so iPhone tokens carry the same audience the API
  already accepts. Unset, the button stays hidden on iPhone.

## Verification

- `services/api/src/google-id-token.test.ts`: bad signature, wrong audience or issuer, expiry and
  unverified address are refused; only Gmail and Workspace addresses count as authoritative.
- `services/api/src/google-sign-in.test.ts`: sign-in, linking only to verified addresses, the
  `needs_details` step, the 18+ check, a pending erasure, and suspension.
- `services/api/src/account-deletion.test.ts`: Google deletion needs the same `sub` and a token at
  most 10 minutes old. A password never matches an account without one.
- `services/api/src/google-sign-in.integration.test.ts` (PostGIS): the same flows against real SQL,
  including the link being erased with the account.
- `apps/mobile/src/google-sign-in-model.test.ts` and `screens/OnboardingGoogle.render.test.tsx`:
  client mapping, the details step, and deletion.
