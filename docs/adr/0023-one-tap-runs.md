# ADR-0023 — One-tap runs and optional Turf claims

Accepted 2026-12-13. Supersedes the mode picker and Run tab in M9.

## Decision

Home, Map, Social and Profile are destinations. Run is the centre action.
An ordinary run goes straight to device verification, location permission and
GPS acquisition. A cancellable three-second countdown follows a clear fix.
Quest credit requires starting from an accepted quest. Ghost Race stays deferred.

The phone sends the existing `turf` mode for ordinary runs so older servers
understand the request. The server checks the saved trace for a loop, including
one closed before the runner finished. A straight run still counts. A live cue
is provisional, and the saved result is authoritative for the offer.

When a loop is found, the runner can review it on Map or leave it for later.
Saving alone never claims ground. The existing claim endpoint checks the route,
season, privacy, eligibility and ownership at confirmation. Sharing preferences
for the run continue to apply independently.

## Compatibility

New phone-run summaries carry an optional `loopDetected` boolean. No raw
outline is added. A missing flag preserves the existing Map review path for
older records. Free and Quest runs retain their original restrictions, as do
imported activities. No historical runs are reclassified.
