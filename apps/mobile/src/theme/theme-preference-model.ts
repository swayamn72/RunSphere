import { defaultColourTheme, isColourTheme, type ColourTheme } from './colour-themes';
import { defaultThemePreference, isThemePreference, type ThemePreference } from './theme-state';

const KEY = 'turfr.theme-preference.v1';
const COLOUR_KEY = 'turfr.colour-theme.v1';

/** The slice of expo-secure-store this needs, so tests can pass a fake. */
export interface PreferenceStorage {
  getItemAsync(key: string): Promise<string | null>;
  setItemAsync(key: string, value: string): Promise<void>;
}

interface ChoiceStore<Choice> {
  load(): Promise<Choice>;
  save(choice: Choice): Promise<void>;
}

export type ThemePreferenceStore = ChoiceStore<ThemePreference>;
export type ColourThemeStore = ChoiceStore<ColourTheme>;

/**
 * Device-level settings, not per account: how the phone looks doesn't change
 * when somebody else signs in. A missing, unreadable or unknown value is the
 * default, because a theme must never be the reason the app doesn't open.
 */
const choiceStore = <Choice extends string>(
  storage: PreferenceStorage,
  key: string,
  isChoice: (value: unknown) => value is Choice,
  fallback: Choice
): ChoiceStore<Choice> => ({
  async load() {
    try {
      const stored = await storage.getItemAsync(key);
      return isChoice(stored) ? stored : fallback;
    } catch {
      return fallback;
    }
  },
  async save(choice) {
    await storage.setItemAsync(key, choice);
  }
});

/** Light, Dark or Match phone. */
export const createThemePreferenceStore = (storage: PreferenceStorage): ThemePreferenceStore =>
  choiceStore(storage, KEY, isThemePreference, defaultThemePreference);

/** Which of the colour themes. */
export const createColourThemeStore = (storage: PreferenceStorage): ColourThemeStore =>
  choiceStore(storage, COLOUR_KEY, isColourTheme, defaultColourTheme);
