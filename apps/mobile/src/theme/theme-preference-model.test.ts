import { describe, expect, it } from 'vitest';
import {
  createColourThemeStore,
  createThemePreferenceStore,
  type PreferenceStorage
} from './theme-preference-model';

const fakeStorage = (
  initial?: string | null,
  failRead = false
): PreferenceStorage & {
  value: string | null;
} => {
  const box = {
    value: initial ?? null,
    getItemAsync: async () => {
      if (failRead) throw new Error('keychain unavailable');
      return box.value;
    },
    setItemAsync: async (_key: string, value: string) => {
      box.value = value;
    }
  };
  return box;
};

describe('theme preference store', () => {
  it('is dark for a runner who has never chosen', async () => {
    expect(await createThemePreferenceStore(fakeStorage()).load()).toBe('dark');
  });

  it('keeps what the runner chose', async () => {
    const storage = fakeStorage();
    const store = createThemePreferenceStore(storage);
    await store.save('dark');
    expect(await store.load()).toBe('dark');
    await store.save('system');
    expect(await createThemePreferenceStore(storage).load()).toBe('system');
  });

  it('falls back to dark for an unknown value or an unreadable store', async () => {
    expect(await createThemePreferenceStore(fakeStorage('sepia')).load()).toBe('dark');
    expect(await createThemePreferenceStore(fakeStorage('light', true)).load()).toBe('dark');
  });
});

describe('colour theme store', () => {
  it('is Grape until the runner picks, then keeps the pick', async () => {
    const storage = fakeStorage();
    expect(await createColourThemeStore(storage).load()).toBe('grape');
    await createColourThemeStore(storage).save('ocean');
    expect(await createColourThemeStore(storage).load()).toBe('ocean');
  });

  it('falls back to Grape for an unknown value or an unreadable store', async () => {
    expect(await createColourThemeStore(fakeStorage('sepia')).load()).toBe('grape');
    expect(await createColourThemeStore(fakeStorage('ocean', true)).load()).toBe('grape');
  });
});
