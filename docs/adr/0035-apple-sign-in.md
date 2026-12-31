# ADR-0035: Sign in with Apple

- **Status:** Accepted
- **Date:** 2026-12-30
- **Decided by:** product owner ("add apple sign in as well")
- **Amends:** [ADR-0018](0018-google-sign-in.md) (a second provider, same rules) and
  [ADR-0012](0012-account-deletion-policy.md) §2 (how in-app deletion verifies identity)

## Context

App Review guideline 4.8 says an iPhone app that offers Google sign-in must also offer one that
limits what it collects, lets people hide their email, and doesn't track them. Sign in with Apple is
that option. Apple adds rules of its own: deleting an account must revoke its Apple tokens
(guideline 5.1.1(v), TN3194), and an app must not insist on a name Apple could have given it.

## Decision

1. **ADR-0018's rules apply unchanged:** one route signs in, links or creates an account; the
   identity is the provider's `sub`; new accounts pass the 18+ check; an account being erased looks
   like a failed sign-in. Both routes run the same code (`provider-sign-in.ts`).
2. **`POST /v1/auth/apple` accepts an identity token only when** Apple signed and issued it, its
   audience is our bundle id, it has not expired, and it holds the SHA-256 of the one-time `nonce`
   sent beside it. An address counts only when Apple marks it verified.
3. **Linking by address needs Apple to run the mailbox:** `icloud.com`, `me.com`, `mac.com` or a
   private relay address, and an account that verified its own email. Any other address answers 409.
4. **No link without a token to revoke.** The server swaps Apple's authorization code for a refresh
   token before it links or creates anything, and stores it sealed (AES-256-GCM, `APPLE_TOKEN_KEY`,
   bound to the `sub`; migration 089).
   - The code lasts five minutes and works once, which filling in the sign-up details can outlast.
     So the first call uses it, and the 428 answer returns the sealed token as `grant`. The app
     sends it back with the details. Nothing is stored in between.
   - A known runner still gets in when Apple's token service is down; the older token is kept.
5. **Erasure revokes it, whichever way the account was deleted.** The erasure transaction turns the
   sealed token into an `apple.revoke` job. The worker retries it for about a day, then blanks it. It
   skips the call if the runner has already signed up again, since revoking would end that too.
6. **A fresh Apple sign-in stands in for the password** when deleting or changing the email of an
   account without one: same `sub`, at most 10 minutes old.
7. **iPhone only, and off by default.** The app needs `EXPO_PUBLIC_APPLE_SIGN_IN=true`; the API
   answers 503 until all five `APPLE_*` settings are set, and refuses to start with only some. An
   iPhone release with Google but not Apple fails to build.
8. **The display name is optional after Apple.** Apple shares a name at most once, so the username
   stands in when there is none.
9. **On the sign-in screen the two providers are logos in equal white circles** (2026-12-31), in
   every colour theme: Apple allows a logo-only button only in black or white, from its own artwork
   (`theme/apple-brand.ts`), and not its black style on a dark screen. With one provider, as on
   Android, the full "Continue with…" button shows instead. Sign-up keeps the full buttons, both
   white on a dark screen.

## Consequences

- **Private relay addresses only receive email from registered senders.** The sending domain must be
  registered with Apple, or password resets to those runners are lost.
- **On Android, a runner who signed up with Apple** uses Forgot password to add a password.
- **Losing `APPLE_TOKEN_KEY`** means tokens can't be revoked until each runner signs in again.
- **A sign-up abandoned at the details step** leaves TURFR listed in that person's Apple settings,
  with nothing stored here.
- **Not built:** Apple's server-to-server notices (for example when somebody stops using their Apple
  account with TURFR). Their TURFR session continues until they log out.
- The privacy notice names both providers, so runners are asked to accept version 2026-12-30.

## Verification

- `packages/application/src/apple-sign-in/apple-client.test.ts`: the signed client secret, code
  exchange, revoking, sealing, and half-configured settings.
- `services/api/src/apple-id-token.test.ts`, `apple-sign-in.test.ts` and (PostGIS)
  `apple-sign-in.integration.test.ts`: token checks, sign-up, linking, deletion and email change.
- `services/worker/src/apple-revoke.integration.test.ts` (PostGIS): erasure to revocation, with an
  outage in between.
- `apps/mobile/src/apple-sign-in-model.test.ts` and `screens/OnboardingGoogle.render.test.tsx`: the
  nonce, the details step, and which proof is asked for.
- By hand, on a real iPhone: `docs/delivery-setup.md` §5.
