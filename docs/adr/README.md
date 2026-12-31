# Architecture decision records

ADRs record durable decisions. A new ADR is required when a change affects privacy boundaries, location retention, validation authority, scoring fairness, platform support, external place-data use, cost governance, or the gamification rulebook.

- [ADR-0001: H3 territory traversal](0001-h3-territory-traversal.md)
- [ADR-0002: Server-side privacy trimming and provenance](0002-server-side-privacy-trimming.md)
- [ADR-0003: Controlled synthetic GPS test mode](0003-synthetic-gps-test-mode.md)
- [ADR-0004: Curated MMR data with proxied Nominatim discovery](0004-mmr-place-data.md)
- [ADR-0005: Pace-neutral scoring and cosmetic progression](0005-pace-neutral-cosmetic-progression.md)
- [ADR-0006: Asia/Kolkata weekly periods and immutable snapshot resets](0006-weekly-periods-immutable-snapshots.md)
- [ADR-0007: Opt-in, privacy-minimized leaderboards](0007-opt-in-privacy-minimized-leaderboards.md)
- [ADR-0008: Seasonal territory — weekly ownership rounds and capped control-days](0008-seasonal-territory-weekly-resets.md)
- [ADR-0009: Durable notifications first; defer Redis and WebSockets](0009-durable-notifications-first.md)
- [ADR-0010: Cost governance — soft target with approval bands](0010-cost-governance-approval-bands.md)
- [ADR-0011: Enclosure territory claims — named holders and pace-based takeovers](0011-enclosure-territory-claims.md) — **reverses ADR-0005 and ADR-0008 for that mechanic only**; amended 2026-11-28 (deleting a run releases its claim)
- [ADR-0012: Account deletion — prompt, verified, complete erasure](0012-account-deletion-policy.md)
- [ADR-0013: Launch with deterministic rules only; defer ML](0013-defer-ml-at-launch.md)
- [ADR-0014: Social identity, discovery and privacy controls](0014-social-identity-and-privacy-controls.md) — **amends ADR-0007** (discovery, friend board)
- [ADR-0015: Who sees your runs by default](0015-run-visibility-defaults.md) — **amends ADR-0014** (start and finish may be shown)
- [ADR-0016: One design system, light by default](0016-design-system-light-default.md) — **amends the TURFR handoff** (light default; lime and Inter kept)
- [ADR-0017: Maps follow the app theme](0017-maps-follow-app-theme.md) — **amends ADR-0016** (day map in the light theme; 3D buildings)
- [ADR-0018: Sign in with Google](0018-google-sign-in.md) — **amends ADR-0012** (a fresh Google sign-in can stand in for the password when deleting)
- [ADR-0020: Runs and heart rate from wearables and files](0020-wearable-and-imported-runs.md) — **lifts the wearables deferral in `docs/gameplay.md`**; keeps ADR-0005 (heart rate never scores)
- [ADR-0022: Anonymous Turf holders](0022-turf-holder-privacy.md)
- [ADR-0023: One-tap runs and optional Turf claims](0023-one-tap-runs.md)
- [ADR-0024: Start from the run map](0024-run-map.md) — replaces the separate Map tab and countdown in ADR-0023
- [ADR-0025: Bars follow the platform](0025-bars-follow-the-platform.md) — glass on iPhone, Material on Android; **the tab bar and card rules are replaced by ADR-0026**
- [ADR-0026: Glass look, dark by default](0026-glass-look.md) — **amends ADR-0016** (dark default in the mobile app) and **ADR-0025** (one tab bar on both phones; glass cards)
- [ADR-0027: Raw run samples on the phone](0027-phone-sample-retention.md)
- [ADR-0028: One run per safety share](0028-one-run-safety-shares.md)
- [ADR-0029: Ask about hiding home at the first run](0029-hide-home-at-first-run.md) — **amends ADR-0014** (sign-up order) and **ADR-0023** (one question before the first run)
- [ADR-0030: Home is a calm dashboard](0030-home-dashboard.md) — **amends ADR-0026** (Home's glow and gradient card) and **ADR-0024** (the start button beside the tabs begins a run)
  - [ADR-0033 — Home shows current ground and protects edits](0033-home-navigation-and-held-ground.md) amends ADR-0030.
- [ADR-0031: The map credit shows once](0031-map-credit-once.md) — when the app starts, then only in Settings
- [ADR-0035: Sign in with Apple](0035-apple-sign-in.md) — **amends ADR-0018** (a second provider) and **ADR-0012** (a fresh Apple sign-in can stand in for the password; erasure revokes Apple's token)
- [ADR-0036: Sign-up asks one question at a time](0036-sign-up-one-question-at-a-time.md) — **amends ADR-0014** and **ADR-0029** (the order, and location waits for the first run), **ADR-0018** and **ADR-0035** (the details step)
- [ADR-0037: Every quest has a picture and a mascot](0037-quest-pictures.md) — staff add them in the console; the app has backdrops for the rest
