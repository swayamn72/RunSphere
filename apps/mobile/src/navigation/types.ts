export type Tab = 'Home' | 'Run' | 'Social' | 'Profile';

/** Run opens the map. Recording requires an explicit start there. */
export const tabs: readonly Tab[] = ['Home', 'Run', 'Social', 'Profile'];

/**
 * The tab the app opens on, every launch, and the one a sign-out returns to.
 *
 * Home leads: the dashboard answers "where am I in my week" in one screen —
 * streak, distance, zones, and the challenge that is live right now — which is
 * what somebody opening the app before a run actually wants.
 */
export const landingTab: Tab = 'Home';
