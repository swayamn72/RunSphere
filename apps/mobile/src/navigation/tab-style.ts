import type { Tab } from './types';

/**
 * Tabs rendered at reduced emphasis. Empty today: every tab in the bar leads
 * to a surface backed by real data, so none of them needs to be visually
 * hedged.
 */
export const quietTabs: readonly Tab[] = [];

export const tabEmphasis = (tab: Tab): 'primary' | 'quiet' =>
  quietTabs.includes(tab) ? 'quiet' : 'primary';

export const tabIcons = {
  Home: 'home',
  Run: 'runner',
  Social: 'social',
  Profile: 'profile'
} as const satisfies Record<Tab, string>;
