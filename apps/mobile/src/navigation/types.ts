export type Tab = 'Home' | 'Map' | 'Social' | 'Profile';

/**
 * Bottom bar destinations, left to right.
 *
 * Starting a run is an action, not a place, so it isn't a tab: the bar draws
 * its Run button in the middle, where the thumb finds it without looking, with
 * two destinations on either side.
 */
export const tabs: readonly Tab[] = ['Home', 'Map', 'Social', 'Profile'];

/**
 * The tab the app opens on, every launch, and the one a sign-out returns to.
 *
 * Home leads: the dashboard answers "where am I in my week" in one screen —
 * streak, distance, zones, and the challenge that is live right now — which is
 * what somebody opening the app before a run actually wants.
 */
export const landingTab: Tab = 'Home';
