import { useSyncExternalStore } from 'react';
import { Platform } from 'react-native';
import {
  AndroidHaptics,
  ImpactFeedbackStyle,
  impactAsync,
  NotificationFeedbackType,
  notificationAsync,
  performAndroidHapticsAsync,
  selectionAsync
} from 'expo-haptics';
import { hapticCall, type HapticMoment, type HapticsPreferenceStore } from './haptics-model';

/**
 * The app's one way to make the phone tap back. Screens call `haptic()`;
 * nothing else imports expo-haptics. It never throws: on a build without the
 * native module, on web, or if the OS refuses, it simply does nothing.
 */
let enabled = true;
let store: HapticsPreferenceStore | undefined;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((listener) => listener());

/** Called once at start-up with the device store; loads the saved choice. */
export const configureHaptics = async (next: HapticsPreferenceStore): Promise<void> => {
  store = next;
  enabled = await next.load();
  emit();
};

export const setHapticsEnabled = (next: boolean): void => {
  enabled = next;
  emit();
  // Best effort, like the theme: the change applies now even if it can't be saved.
  void store?.save(next).catch(() => undefined);
};

export const useHapticsEnabled = (): boolean =>
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => enabled
  );

export const haptic = (moment: HapticMoment): void => {
  if (!enabled) return;
  const call = hapticCall(moment, Platform.OS);
  if (!call) return;
  const run = (): Promise<void> => {
    if (call.kind === 'android')
      return performAndroidHapticsAsync(
        call.type === 'confirm'
          ? AndroidHaptics.Confirm
          : call.type === 'tick'
            ? AndroidHaptics.Clock_Tick
            : AndroidHaptics.Long_Press
      );
    if (call.kind === 'ios-notification')
      return notificationAsync(NotificationFeedbackType.Success);
    if (call.kind === 'ios-selection') return selectionAsync();
    return impactAsync(ImpactFeedbackStyle.Heavy);
  };
  try {
    void run().catch(() => undefined);
  } catch {
    // Missing native module on an older build: no tap, no crash.
  }
};
