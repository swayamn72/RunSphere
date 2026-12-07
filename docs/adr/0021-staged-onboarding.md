# ADR-0021 — Staged onboarding

This supersedes the onboarding order in ADR-0014. The audience defaults from ADR-0014 and
ADR-0015 still apply.

New runners enter an email address or continue with Google, then go through display name,
handle, and account creation (18+ check and legal agreement). The existing public availability
check previews handle availability. Account creation makes the final claim.

After account creation, TURFR offers a profile photo and separate controls for location and
notifications. The runner then chooses who can see their profile and who can see their runs.
The final screen also offers Hide start and finish. Home area and privacy zones are managed
from Settings. Returning runners reach Home after sign-in.

TURFR asks for neither gender nor access to the camera. A runner may select one image using
the system photo picker. TURFR saves a small JPEG without image metadata after applying the
runner's privacy choices. Only the permitted profile audience can see it. The runner can replace
or remove it, and the account export and deletion cover it.
