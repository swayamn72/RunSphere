import { describe, expect, it } from 'vitest';
import { createHapticsPreferenceStore, hapticCall } from './haptics-model';

const memory = (initial: Record<string, string> = {}) => {
  const data = { ...initial };
  return {
    data,
    getItemAsync: async (key: string) => data[key] ?? null,
    setItemAsync: async (key: string, value: string) => {
      data[key] = value;
    }
  };
};

describe('haptic calls', () => {
  it('uses the system haptic constants on Android, which follow the touch feedback switch', () => {
    expect(hapticCall('confirm', 'android')).toEqual({ kind: 'android', type: 'confirm' });
    expect(hapticCall('commit', 'android')).toEqual({ kind: 'android', type: 'long-press' });
  });

  it('uses a success notification and a heavy impact on iOS', () => {
    expect(hapticCall('confirm', 'ios')).toEqual({ kind: 'ios-notification', type: 'success' });
    expect(hapticCall('commit', 'ios')).toEqual({ kind: 'ios-impact', style: 'heavy' });
  });

  it('does nothing elsewhere', () => {
    expect(hapticCall('confirm', 'web')).toBeUndefined();
  });
});

describe('haptics preference', () => {
  it('is on until turned off, and remembers either choice', async () => {
    const storage = memory();
    const store = createHapticsPreferenceStore(storage);
    expect(await store.load()).toBe(true);
    await store.save(false);
    expect(await store.load()).toBe(false);
    await store.save(true);
    expect(await store.load()).toBe(true);
  });

  it('treats unreadable storage as on', async () => {
    const store = createHapticsPreferenceStore({
      getItemAsync: async () => {
        throw new Error('locked');
      },
      setItemAsync: async () => undefined
    });
    expect(await store.load()).toBe(true);
  });
});
