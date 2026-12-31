# ADR-0036 — Sign-up asks one question at a time

2026-12-31. Amends the sign-up order in [ADR-0014](0014-social-identity-and-privacy-controls.md) and
[ADR-0029](0029-hide-home-at-first-run.md), and replaces the single details form of
[ADR-0018](0018-google-sign-in.md) and [ADR-0035](0035-apple-sign-in.md).

## Context

Sign-up was four welcome screens, then one page with seven boxes, a tick box and three legal
links, then two more screens. The owner found it overwhelming.

## Decision

Six steps, each a glass card with one question, Rho on top and one button in the same place:

1. **Pick your runner.** "What brings you out?" is gone: its answer changed one later sentence.
2. **A practice loop**, claimed on the same screen. It can be skipped.
3. **How to join:** Apple, Google or email. Email adds a screen for the address and password; it
   counts as part of this step. Where email is the only way, that screen comes first.
4. **Name.** A username is suggested from the first name only, because usernames are public. The
   runner can change it. It is looked up before moving on, and a taken one is swapped for another
   like it. With no answer within three seconds sign-up goes on, and Create account checks again.
5. **Birthday and the agreement.** One date field, day first. The 18+ check, the unticked box and
   its wording are unchanged. The three pages open from inside the sentence.
6. **Who can see you**, with the same defaults (ADR-0014, ADR-0015) and "Hide start and finish",
   off. It is one save, and sign-up only ends once it succeeds.

**Sign-up no longer asks for location.** The first run asks for it (ADR-0029), when the reason is
plain. Signing in on a phone that doesn't allow location still shows the location step.

When the server refuses something, sign-up goes back to the screen that asked for it. Android's back
button goes back one screen. Nothing typed is lost either way.

## Consequences

- Turf and Home open without a position until the first run, as they already did for anyone who
  tapped "Continue without location".
- The preview of "What others see" is gone from sign-up. One line says who the runs reach.
- After Google or Apple the account still isn't made until step 5, so nothing is stored for someone
  who stops halfway.
