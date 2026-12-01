import type { ThemePreference } from '../theme/theme-state';

/** The three choices, in the order they are shown. Words follow `docs/voice.md`. */
export const APPEARANCE_OPTIONS: readonly { value: ThemePreference; label: string }[] = [
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
  { value: 'system', label: 'Match phone' }
];

/** One line under the choices. Maps and the live run follow the pick too (ADR-0017). */
export const appearanceHint = (preference: ThemePreference): string =>
  preference === 'system'
    ? 'TURFR follows your phone, maps and live run included.'
    : 'Maps and your live run change with it too.';
