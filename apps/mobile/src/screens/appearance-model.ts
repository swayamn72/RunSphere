import type { ColourTheme } from '../theme/colour-themes';
import type { ThemePreference } from '../theme/theme-state';

/** The three choices, in the order they are shown. Words follow `docs/voice.md`. */
export const APPEARANCE_OPTIONS: readonly { value: ThemePreference; label: string }[] = [
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
  { value: 'system', label: 'Match phone' }
];

export const colourThemeLabels: Readonly<Record<ColourTheme, string>> = {
  grape: 'Grape',
  lime: 'Lime',
  ocean: 'Ocean',
  mint: 'Mint',
  sunset: 'Sunset',
  gold: 'Gold'
};
