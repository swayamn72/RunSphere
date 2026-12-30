# ADR-0032: The Speed T logo

- **Status:** Accepted
- **Date:** 2026-12-30
- **Decided by:** product owner (picked from eight ideas)
- **Amends:** [ADR-0016](0016-design-system-light-default.md), which kept a lime launcher icon and
  splash.

## Decision

The logo is a leaning T with three speed lines, near-black on the Grape gradient (lavender, pink,
peach). It replaces the lime loop on Android and the old globe on iPhone.

- Android: launcher icon, a one-colour version for themed icons, a white one for alerts, and a
  near-black splash with the T in the gradient.
- iPhone: the app icon. The launch screen stays as it was.
- In the app: a small tile beside TURFR on sign-in, sign-up and shared run cards. It keeps the Grape
  colours whatever colour theme the runner picks, so it always matches the icon on the phone.

One drawing makes them all: `apps/mobile/scripts/brand-assets.mjs`.

## Consequences

The Play listing needs the new icon and feature graphic (`docs/assets/`). The logo has not been
checked against registered trade marks.
