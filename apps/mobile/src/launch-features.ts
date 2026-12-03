/**
 * Features built but held back from the v1 launch.
 *
 * Off means hidden from every screen; the code, API client and server routes
 * stay, so switching one back on is this line and a release. Clubs: product
 * decision 2026-11-24, not in v1, wanted later.
 */
export const CLUBS_ENABLED = false;
// Enable after reviewed routes are available (roadmap M6.1).
export const ROUTE_BROWSING_ENABLED = false;

// Runs and heart rate from watches, bands and files (ADR-0020). Off until the
// whole feature is done; the API's import route is off with it (WEARABLES_ENABLED).
export const WEARABLES_ENABLED = false;
