# TURFR mobile handoff

TURFR is the public app name. RunSphere remains the repository and internal
project name. Preserve Android package `com.runsphere.app`, the Expo identity,
and the existing `runsphere://` links so installs and invites continue to work.
The [Play submission guide](../play-store-submission.md) covers launch assets and copy.

## Approved design

- The [Home launch screenshot](../assets/turfr-phone-01-home.png) shows
  the near-black, lime and warm off-white palette. Shared colors live in
  [packages/ui](../../packages/ui/src/index.ts). Map-specific colors live in
  [game-world.ts](../../apps/mobile/src/theme/game-world.ts).
- Home reads Turf, Start a run, This week, Quests. The Turf illustration is
  decorative. Turf points are derived from server-reported held area at
  one point per 100 square metres, rounded down, with a less-than-one display
  for positive holdings below the threshold. Ranking uses exact area.
- Weekly activity pips show a count. The API does not supply per-day activity
  for this meter. Quest rows open details and use a bundled Carter Road-inspired
  illustration. The app has no quest image upload feature.
- Home has no level or Find a loop card. Route browsing stays
  hidden until reviewed routes are available (roadmap M6.1).
  A claim-ready run can still open from Home. The Map HUD can show progression.
- Map and live-run screens follow the app theme (ADR-0017). Lime identifies primary actions,
  your Turf and active tabs. Preserve the distinct warning, rival and quest
  accents. Home metrics and quest rows, Social standings and Profile stats use
  warm off-white cards with dark text.
- Run opens the street map (ADR-0024). Tap Start a run there to begin the checks.
  Start quests from their details. Review a saved loop in Turf to claim it.
  Ghost Race entry points are
  deferred. Keep existing race history, API behavior and privacy opt-out intact.
  The separate H3 cell-season engine remains gated.

> **Amended 2026-11-25 by [ADR-0016](../adr/0016-design-system-light-default.md):** both apps are
> now light by default with an optional dark theme. The palette above stays. Maps and the live run follow the theme ([ADR-0017](../adr/0017-maps-follow-app-theme.md)).

## Preview and validation

The Astryx-inspired mobile refresh uses filled selected tabs, common primary
button and settings card shapes (secondary and destructive buttons share the
corner radius), and a single divided weekly metrics group on Home. The Turf map
groups its available controls in a toolbar (an active one is filled lime) and
uses crisp claim outlines in both themes. The bundled screenshots show the earlier layout.
Map appearance follows the app theme under [ADR-0017](../adr/0017-maps-follow-app-theme.md).
Below zoom 11, the Map shows territory clusters you can tap to zoom in. At city
zoom, owner dots sit on the territory outlines. Crew avatars appear from zoom 15
where there is room. Territory details show seven-day holds, defenses, and revenge
status when applicable. Turf opens flat at zoom 11.6 so nearby zones are in
view. Recenter and tapping a cluster return to that scale. The filter row
shows the zone colours. Map details holds the season, profile, XP and 3D
building setting. Run keeps its separate street view.

During a Turf run, the live map opens a little wider so nearby boundaries
fit around the trail. Lime marks your ground, red marks rivals and amber
marks contested ground. Tap an area to see the holder’s pace. The Turf
switch hides the areas for this run and leaves the route and location dot
visible. Opening a pace or toggling the overlay never changes recording or
claims. The full Turf map still handles claim review after the run.

The account forms use the TURFR mark and wordmark above the page title. A divider
separates Google sign-in from password or email registration, and recovery and
privacy setup use the same form headings and surfaces. Social uses a filled
selection in its segmented controls, and Profile keeps identity, level and the settings gear
in a single row. The Performance profile shows weekly distance, run count and
average pace (total active time divided by total distance). The four-week view
includes a labelled scale. Eight and twelve weeks use fewer labels and announce
all values to screen readers. Best 5K comes from measured efforts across all
counted runs, including efforts within longer runs. A dash indicates there is
no recorded time. Turf points use the current season. The latest run opens its
detail, and Run log expands the full history above achievements and XP.

Use the Android dev client and Metro. Set `EXPO_PUBLIC_HOME_PREVIEW=true` in the
local mobile environment for labeled sample Home and Turf data in development.
Use an existing signed-in test session. Validate real account and quest states
with preview mode disabled. Windows runs can use `adb reverse tcp:8081 tcp:8081`
after starting Metro and opening its dev-client URL. IPv4 loopback must reach the
Metro listener. Keep local environment files, screenshots and APKs out of git.

Before ADR-0023, the palette was checked on a Pixel 9a emulator across Home, Map, the former Run picker,
Social and Profile with sample data. Typecheck and 980 mobile Vitest tests passed
during the palette iteration. Android splash and launcher colors are native
resources and require a new native build to see on device. The committed native
project is hand-edited. See [Android development](../../apps/mobile/DEVELOPMENT.md)
before regenerating it.

Still to verify on a physical Android device before release:

- In-place upgrade with a queued run and an existing invite.
- App label, launcher masks and splash with a fresh native build.
- Home and the run journey with large text and TalkBack, plus an outdoor GPS run.
- Real quest, offline and claim-ready states, and production notification,
  email, policy and account deletion journeys using the public branding.

Use the [roadmap](../../IMPLEMENTATION_ROADMAP.md), [status](../../IMPLEMENTATION_STATUS.md)
and [risks](../../BUGS_AND_RISKS.md) for remaining work and release blockers.
