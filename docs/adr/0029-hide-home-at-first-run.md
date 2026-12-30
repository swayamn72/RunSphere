# ADR-0029 — Ask about hiding home at the first run

Accepted 2026-12-30. Amends the sign-up order in [ADR-0014](0014-social-identity-and-privacy-controls.md)
and adds one question to the one-tap start in [ADR-0023](0023-one-tap-runs.md).

## Context

Sign-up offered to hide home by saving the phone's position at that moment. Someone signing up
anywhere else saved the wrong place, and their real home still showed on shared routes. The same
step asked for a neighbourhood, which Settings already offers.

## Decision

Sign-up's second step asks only who sees the profile and who sees runs, with a preview.
The neighbourhood stays in Privacy & visibility.

Before a run starts, a runner with no privacy zone is asked "Starting from home?". Yes saves
a 200 m zone at the current precise position. The run then starts by itself. "Not now" asks
again on a later run, three times at most. The question says that loops through the zone can't
claim ground, because the claim route refuses them. Zones can always be added or removed in
Location & safety.

The question never blocks a run. It is skipped when the zone list can't be read within 2.5
seconds, since a zone couldn't be saved either. The phone keeps a count of answers for each
account, never a place.

The question needs precise location, so a runner who skipped it at sign-up gets the phone's
location prompt first. If they refuse, the question is skipped without counting as an answer, and
the run's own start says what is missing.

## Consequences

- A runner who starts offline isn't asked, so that run has no home zone.
- Existing runners without a zone are asked too.
