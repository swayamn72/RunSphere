import { describe, expect, it, vi } from 'vitest';
import { createAuthStorage, type SecureKeyValueStore } from './auth-storage-core.js';

class MemorySecureStore implements SecureKeyValueStore {
  readonly values = new Map<string, string>();
  async getItemAsync(key: string): Promise<string | null> {
    return this.values.get(key) ?? null;
  }
  async setItemAsync(key: string, value: string): Promise<void> {
    this.values.set(key, value);
  }
  async deleteItemAsync(key: string): Promise<void> {
    this.values.delete(key);
  }
}

describe('auth storage', () => {
  it('blocks old credentials in memory if the sign-out write does not stick and allows a retry', async () => {
    const store = new MemorySecureStore();
    const storage = createAuthStorage(store);
    const session = { accessToken: 'access', refreshToken: 'refresh', expiresInSeconds: 900 };
    await storage.save(session);
    const before = await storage.readCurrent();
    vi.spyOn(store, 'setItemAsync').mockResolvedValueOnce(undefined);
    await expect(storage.clear()).rejects.toThrow('Could not confirm session removal.');
    expect(storage.isCurrent(before!)).toBe(false);
    expect(await storage.read()).toBeUndefined();
    expect(await storage.readCurrent()).toBeUndefined();
    expect(await createAuthStorage(store).read()).toEqual(session);
    await storage.clear();
    expect(await createAuthStorage(store).read()).toBeUndefined();
    await storage.save({ ...session, accessToken: 'new' });
    expect((await storage.read())?.accessToken).toBe('new');
  });

  it('stores a whole session atomically, then clears its credentials', async () => {
    const storage = createAuthStorage(new MemorySecureStore());
    const session = {
      accessToken: 'bearer-token',
      refreshToken: 'rotating-refresh-token',
      expiresInSeconds: 900
    };
    await storage.save(session);
    await expect(storage.read()).resolves.toEqual(session);
    await storage.clear();
    await expect(storage.read()).resolves.toBeUndefined();
  });

  it('keeps the old session whole when a rotation write fails', async () => {
    // One value per session: a failed write can't leave a new access token
    // beside an old refresh token.
    const store = new MemorySecureStore();
    const storage = createAuthStorage(store);
    const session = { accessToken: 'access-1', refreshToken: 'refresh-1', expiresInSeconds: 900 };
    await storage.save(session);
    const previous = await storage.readCurrent();
    vi.spyOn(store, 'setItemAsync').mockRejectedValueOnce(new Error('keystore busy'));

    await expect(
      storage.rotate(previous!, { ...session, accessToken: 'access-2', refreshToken: 'refresh-2' })
    ).rejects.toThrow('keystore busy');
    await expect(storage.read()).resolves.toEqual(session);
  });

  it('reads a session saved by the earlier layout, and replaces it on the next save', async () => {
    const store = new MemorySecureStore();
    store.values.set('runsphere.auth.access-token', 'old-access');
    store.values.set('runsphere.auth.refresh-token', 'old-refresh');
    store.values.set('runsphere.auth.session-metadata', '{"expiresInSeconds":900}');
    const storage = createAuthStorage(store);

    await expect(storage.read()).resolves.toEqual({
      accessToken: 'old-access',
      refreshToken: 'old-refresh',
      expiresInSeconds: 900
    });
    await storage.save({ accessToken: 'new', refreshToken: 'new-refresh', expiresInSeconds: 600 });
    expect([...store.values.keys()]).toEqual(['runsphere.auth.session']);
  });

  it('clears credentials after all queued rotation writes settle', async () => {
    const store = new MemorySecureStore();
    const storage = createAuthStorage(store);
    const session = { accessToken: 'access', refreshToken: 'refresh', expiresInSeconds: 900 };
    await storage.save(session);
    const previous = await storage.readCurrent();
    expect(previous).toBeDefined();

    let allowWrite!: () => void;
    const waitingWrite = new Promise<void>((resolve) => {
      allowWrite = resolve;
    });
    vi.spyOn(store, 'setItemAsync').mockImplementationOnce(async (key, value) => {
      await waitingWrite;
      store.values.set(key, value);
    });
    const rotation = storage.rotate(previous!, { ...session, accessToken: 'rotated' });
    await vi.waitFor(() => expect(store.setItemAsync).toHaveBeenCalled());
    const clear = storage.clear();
    allowWrite();

    await expect(rotation).resolves.toBe(false);
    await clear;
    await expect(storage.read()).resolves.toBeUndefined();
    expect(store.values.get('runsphere.auth.session')).toBe('null');
  });

  it('does not resurrect legacy credentials after a failed cleanup and restart', async () => {
    const store = new MemorySecureStore();
    store.values.set('runsphere.auth.access-token', 'old-access');
    store.values.set('runsphere.auth.refresh-token', 'old-refresh');
    store.values.set('runsphere.auth.session-metadata', '{"expiresInSeconds":900}');
    vi.spyOn(store, 'deleteItemAsync').mockRejectedValue(new Error('keystore busy'));
    await createAuthStorage(store).clear();
    await expect(createAuthStorage(store).read()).resolves.toBeUndefined();
  });
});
