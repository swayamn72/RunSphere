import { describe, expect, it, vi } from 'vitest';
import { coordinateLogout } from './logout-coordinator';
import {
  clearPushRegistration,
  createPushRegistrationStore,
  registerForPush,
  revokePushRegistration,
  type PushPermission,
  type PushRegistrationRecord,
  type PushRegistrationStore
} from './push-registration';

const memoryStore = (initial?: PushRegistrationRecord): PushRegistrationStore => {
  let record = initial;
  return {
    read: vi.fn(async () => record),
    save: vi.fn(async (next: PushRegistrationRecord) => {
      record = next;
    }),
    clear: vi.fn(async () => {
      record = undefined;
    })
  };
};

const source = (permission: PushPermission, token?: string) => ({
  ensurePermission: vi.fn(async () => permission),
  currentToken: vi.fn(async () => token)
});

const api = () => ({
  registerPushDevice: vi.fn(async () => ({ id: 'device-1' })),
  revokePushDevice: vi.fn(async () => undefined)
});

describe('registerForPush', () => {
  it('clears a registration whose secure store write started before account deletion', async () => {
    const storage = memoryStore();
    let finishSave!: () => void;
    const store = {
      ...storage,
      save: vi.fn(async (record: PushRegistrationRecord) => {
        await new Promise<void>((resolve) => {
          finishSave = resolve;
        });
        await storage.save(record);
      })
    };
    const pending = registerForPush({ api: api(), source: source('granted', 'token-1'), store });
    await vi.waitFor(() => expect(store.save).toHaveBeenCalledOnce());

    const cleanup = clearPushRegistration(store);
    finishSave();
    await Promise.all([pending, cleanup]);

    await expect(store.read()).resolves.toBeUndefined();
  });

  it.each([
    ['deletion', (store: PushRegistrationStore) => clearPushRegistration(store)],
    ['logout', (store: PushRegistrationStore) => revokePushRegistration({ api: api(), store })]
  ] as const)(
    'keeps a late registration from overwriting the next account after %s',
    async (_, endSession) => {
      const store = memoryStore();
      const previousApi = api();
      let finishRegistration!: (device: { id: string }) => void;
      previousApi.registerPushDevice.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finishRegistration = resolve;
          })
      );
      const tokenSource = source('granted', 'token-1');
      const pending = registerForPush({ api: previousApi, source: tokenSource, store });
      await vi.waitFor(() => expect(previousApi.registerPushDevice).toHaveBeenCalledOnce());

      await endSession(store);
      const nextApi = api();
      await expect(registerForPush({ api: nextApi, source: tokenSource, store })).resolves.toBe(
        'registered'
      );
      finishRegistration({ id: 'previous-device' });
      await pending;

      await expect(store.read()).resolves.toEqual({ deviceId: 'device-1', token: 'token-1' });
    }
  );

  it('registers the same device for the next account after logout', async () => {
    const store = memoryStore({ deviceId: 'old-device', token: 'token-1' });
    const oldApi = api();
    await coordinateLogout({
      api: { logout: vi.fn().mockResolvedValue(undefined) },
      auth: { clear: vi.fn().mockResolvedValue(undefined) },
      queue: { clear: vi.fn().mockResolvedValue(undefined) },
      push: { revoke: () => revokePushRegistration({ api: oldApi, store }) }
    });
    const nextApi = api();
    expect(oldApi.revokePushDevice).toHaveBeenCalledWith('old-device');
    await expect(
      registerForPush({ api: nextApi, source: source('granted', 'token-1'), store })
    ).resolves.toBe('registered');
    expect(nextApi.registerPushDevice).toHaveBeenCalledWith('token-1');
  });

  it('registers a new token and remembers the device it produced', async () => {
    const store = memoryStore();
    const client = api();

    await expect(
      registerForPush({ api: client, source: source('granted', 'token-1'), store })
    ).resolves.toBe('registered');

    expect(client.registerPushDevice).toHaveBeenCalledWith('token-1');
    expect(store.save).toHaveBeenCalledWith({ deviceId: 'device-1', token: 'token-1' });
  });

  it('reclaims the same token on sign-in even if the old record survived a storage outage', async () => {
    const store = memoryStore({ deviceId: 'old-device', token: 'token-1' });
    vi.mocked(store.clear).mockRejectedValueOnce(new Error('unavailable'));
    const previous = api();
    const auth = { clear: vi.fn() };
    await coordinateLogout({
      api: { logout: vi.fn() },
      auth,
      queue: { clear: vi.fn() },
      push: { revoke: () => revokePushRegistration({ api: previous, store }) }
    });
    expect(auth.clear).toHaveBeenCalledOnce();
    const next = api();
    expect(
      await registerForPush({
        api: next,
        store,
        source: source('granted', 'token-1'),
        freshSignIn: true
      })
    ).toBe('registered');
    expect(next.registerPushDevice).toHaveBeenCalledWith('token-1');
    expect(await store.read()).toEqual({ deviceId: 'device-1', token: 'token-1' });
  });

  it('contains a storage failure during permission withdrawal', async () => {
    const store = memoryStore({ deviceId: 'old-device', token: 'token-1' });
    vi.mocked(store.clear).mockRejectedValueOnce(new Error('unavailable'));
    await expect(registerForPush({ api: api(), store, source: source('denied') })).resolves.toBe(
      'failed'
    );
  });

  it('makes no request when the stored token is still current', async () => {
    const store = memoryStore({ deviceId: 'device-1', token: 'token-1' });
    const client = api();

    await expect(
      registerForPush({ api: client, source: source('granted', 'token-1'), store })
    ).resolves.toBe('unchanged');

    expect(client.registerPushDevice).not.toHaveBeenCalled();
  });

  it('re-registers when the provider rotates the token', async () => {
    const store = memoryStore({ deviceId: 'device-1', token: 'token-1' });
    const client = api();
    client.registerPushDevice.mockResolvedValue({ id: 'device-2' });

    await expect(
      registerForPush({ api: client, source: source('granted', 'token-2'), store })
    ).resolves.toBe('registered');

    expect(store.save).toHaveBeenCalledWith({ deviceId: 'device-2', token: 'token-2' });
  });

  it('revokes the server side registration when permission is withdrawn', async () => {
    const store = memoryStore({ deviceId: 'device-1', token: 'token-1' });
    const client = api();

    await expect(registerForPush({ api: client, source: source('denied'), store })).resolves.toBe(
      'permission-denied'
    );

    expect(client.revokePushDevice).toHaveBeenCalledWith('device-1');
    expect(store.clear).toHaveBeenCalled();
  });

  it('reports an unavailable platform without registering anything', async () => {
    const store = memoryStore();
    const client = api();

    await expect(
      registerForPush({ api: client, source: source('unavailable'), store })
    ).resolves.toBe('unavailable');
    await expect(
      registerForPush({ api: client, source: source('granted', undefined), store })
    ).resolves.toBe('unavailable');

    expect(client.registerPushDevice).not.toHaveBeenCalled();
  });

  it('reports a failed registration without throwing or dropping the old record', async () => {
    const store = memoryStore({ deviceId: 'device-1', token: 'token-1' });
    const client = api();
    client.registerPushDevice.mockRejectedValue(new Error('offline'));

    await expect(
      registerForPush({ api: client, source: source('granted', 'token-2'), store })
    ).resolves.toBe('failed');

    expect(store.clear).not.toHaveBeenCalled();
    await expect(store.read()).resolves.toEqual({ deviceId: 'device-1', token: 'token-1' });
  });

  it('reports a failure when the platform cannot answer, rather than propagating it', async () => {
    const store = memoryStore();
    const client = api();
    const failing = {
      ensurePermission: vi.fn(async () => {
        throw new Error('no notification module');
      }),
      currentToken: vi.fn(async () => undefined)
    };

    await expect(registerForPush({ api: client, source: failing, store })).resolves.toBe('failed');
  });
});

describe('revokePushRegistration', () => {
  it('still clears the local registration when the secure read fails', async () => {
    const store = memoryStore({ deviceId: 'old-device', token: 'token-1' });
    vi.mocked(store.read).mockRejectedValueOnce(new Error('cannot read'));
    const client = api();
    await revokePushRegistration({ api: client, store });
    expect(client.revokePushDevice).not.toHaveBeenCalled();
    expect(await store.read()).toBeUndefined();
  });

  it('does not reject an unawaited registration when storage is unavailable', async () => {
    const store = memoryStore();
    vi.mocked(store.read).mockRejectedValue(new Error('cannot read'));
    await expect(
      registerForPush({ api: api(), source: source('granted', 'token-1'), store })
    ).resolves.toBe('failed');
  });

  it('does nothing when this installation never registered', async () => {
    const store = memoryStore();
    const client = api();

    await revokePushRegistration({ api: client, store });

    expect(client.revokePushDevice).not.toHaveBeenCalled();
    expect(store.clear).not.toHaveBeenCalled();
  });

  it('clears the local record even when the revoke call fails', async () => {
    const store = memoryStore({ deviceId: 'device-1', token: 'token-1' });
    const client = api();
    client.revokePushDevice.mockRejectedValue(new Error('offline'));

    await revokePushRegistration({ api: client, store });

    expect(store.clear).toHaveBeenCalled();
  });
});

describe('createPushRegistrationStore', () => {
  const secureStore = (value: string | null) => ({
    getItemAsync: vi.fn(async () => value),
    setItemAsync: vi.fn(async () => undefined),
    deleteItemAsync: vi.fn(async () => undefined)
  });

  it('overwrites an old token when secure deletion fails', async () => {
    const secure = secureStore(JSON.stringify({ deviceId: 'old-device', token: 'token-1' }));
    secure.deleteItemAsync.mockRejectedValueOnce(new Error('cannot delete'));
    await revokePushRegistration({ api: api(), store: createPushRegistrationStore(secure) });
    expect(secure.setItemAsync).toHaveBeenCalledWith('runsphere.push.registration', 'null');
  });

  it('keeps the provider token in the secure store, not in plain app storage', async () => {
    const secure = secureStore(null);
    await createPushRegistrationStore(secure).save({ deviceId: 'device-1', token: 'token-1' });

    expect(secure.setItemAsync).toHaveBeenCalledWith(
      'runsphere.push.registration',
      JSON.stringify({ deviceId: 'device-1', token: 'token-1' })
    );
  });

  it('reads back a stored registration', async () => {
    const secure = secureStore(JSON.stringify({ deviceId: 'device-1', token: 'token-1' }));
    await expect(createPushRegistrationStore(secure).read()).resolves.toEqual({
      deviceId: 'device-1',
      token: 'token-1'
    });
  });

  it('treats a corrupt or partial record as unregistered rather than throwing', async () => {
    await expect(
      createPushRegistrationStore(secureStore('not json')).read()
    ).resolves.toBeUndefined();
    await expect(
      createPushRegistrationStore(secureStore(JSON.stringify({ deviceId: 'device-1' }))).read()
    ).resolves.toBeUndefined();
  });
});
