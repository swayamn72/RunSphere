import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as expoHaptics from 'expo-haptics';
import type * as HapticsModule from './haptics';

const platform = vi.hoisted(() => ({ OS: 'android' }));
vi.mock('react-native', () => ({ Platform: platform }));

// test-setup stubs ./haptics for screens; this file tests the real one.
const { configureHaptics, haptic, setHapticsEnabled } =
  await vi.importActual<typeof HapticsModule>('./haptics');

describe('haptic', () => {
  beforeEach(() => {
    vi.mocked(expoHaptics.performAndroidHapticsAsync).mockClear();
    vi.mocked(expoHaptics.notificationAsync).mockClear();
    setHapticsEnabled(true);
  });

  it('asks Android for its own confirm haptic', () => {
    platform.OS = 'android';
    haptic('confirm');
    expect(expoHaptics.performAndroidHapticsAsync).toHaveBeenCalledWith('confirm');
  });

  it('ticks lightly between choices, in each phone’s own way', () => {
    platform.OS = 'android';
    haptic('select');
    expect(expoHaptics.performAndroidHapticsAsync).toHaveBeenCalledWith('tick');
    platform.OS = 'ios';
    haptic('select');
    expect(expoHaptics.selectionAsync).toHaveBeenCalledTimes(1);
    platform.OS = 'android';
  });

  it('stays silent when turned off, and saves the choice', async () => {
    const saved: boolean[] = [];
    await configureHaptics({
      load: async () => true,
      save: async (value) => void saved.push(value)
    });
    setHapticsEnabled(false);
    haptic('confirm');
    expect(expoHaptics.performAndroidHapticsAsync).not.toHaveBeenCalled();
    expect(saved).toEqual([false]);
  });

  it('never throws when the native module is missing', () => {
    platform.OS = 'ios';
    vi.mocked(expoHaptics.notificationAsync).mockImplementationOnce(() => {
      throw new Error('ExpoHaptics is unavailable');
    });
    expect(() => haptic('confirm')).not.toThrow();
  });
});
