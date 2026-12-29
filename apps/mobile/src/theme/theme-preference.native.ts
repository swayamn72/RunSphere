import * as SecureStore from 'expo-secure-store';
import { createColourThemeStore, createThemePreferenceStore } from './theme-preference-model';

/** Light, Dark or Match phone, kept on this device. */
export const persistentThemePreferenceStore = createThemePreferenceStore(SecureStore);

/** The colour theme, kept on this device. */
export const persistentColourThemeStore = createColourThemeStore(SecureStore);
