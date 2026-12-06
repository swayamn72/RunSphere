import * as SecureStore from 'expo-secure-store';
import { createHapticsPreferenceStore } from './haptics-model';

/** Haptics on or off, kept on this device. */
export const persistentHapticsPreferenceStore = createHapticsPreferenceStore(SecureStore);
