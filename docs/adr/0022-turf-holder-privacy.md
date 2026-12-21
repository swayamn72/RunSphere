# ADR-0022 — Anonymous Turf holders

Accepted for the December release. Amends ADR-0011 and applies ADR-0014 across Turf.

When a holder turns off name display, strangers see Runner with a default avatar,
a shared placeholder UUID and no profile link. Friends and the holder retain the
visibility described by ADR-0014. A block takes precedence over friendship.
This applies to live ground, contests, records, snapshots, recaps and new notices.
Deleted accounts no longer display the name stored with a record.

Hiding ground excludes its outline from recommendations as well as map results.
