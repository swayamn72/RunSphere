# ADR-0034 — Home shows current ground and protects edits

2026-12-30. Amends [ADR-0030](0030-home-dashboard.md) for the Turf card and the Profile
Start button. The rest of the dashboard layout is unchanged.

- A recent run can have lost its ground. Home frames the largest claim the runner still
  holds this season, using bounds from the runner's authenticated summary. The card draws
  only their own ground. When bounds are unavailable it uses the existing sketch. No GPS
  request or search through past runs is needed to position the map.
- Tapping the week's goal opens Weekly goals. Back returns to Home. Opening Weekly goals
  from Settings keeps the return to Settings.
- Opening the run map unmounts the current tab. Start stays beside the tabs on Home, Social
  and the Profile overview. It is hidden on Profile subpages to protect drafts. The run
  starts from the map as described in [ADR-0033](0033-start-on-the-run-map.md).
- The [one-time map credit](0031-map-credit-once.md) needs five visible seconds or a tap.
  A covered screen or a map kept alive offscreen cannot use up the timer.
