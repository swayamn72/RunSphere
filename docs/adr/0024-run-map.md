# ADR-0024 — Start from the run map

Accepted 2026-12-15. Supersedes the navigation and countdown in [ADR-0023](0023-one-tap-runs.md).

Home, Run, Social and Profile are the four destinations. Run and the Home shortcut open
the street view used during recording. Browsing it neither starts a recording nor requests
a new location permission. The locate control can request foreground access.

Start a run begins device verification, precise location permission and GPS acquisition.
Show progress and cancellation over the map. Begin recording once the checks pass in
the foreground, without a countdown. Warm-up fixes stay out of the saved route.
Quest credit still requires starting from an accepted quest.

Turf opens from the run map and Home. Claim reviews and Turf notifications go straight
to the territory view within Run. The other decisions in ADR-0023 still apply, including
review and explicit confirmation before any territory changes hands.
