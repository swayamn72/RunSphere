import React from 'react';

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const location = vi.hoisted(() => ({
  Accuracy: { High: 4 },
  requestForegroundPermissionsAsync: vi.fn(),
  getCurrentPositionAsync: vi.fn()
}));
vi.mock('expo-location', () => location);
vi.mock('react-native', async () => {
  const React = await import('react');
  const native =
    (name: string) =>
    ({ children, ...props }: Record<string, unknown>) =>
      React.createElement(name as React.ElementType, props, children as React.ReactNode);
  return {
    Pressable: native('Pressable'),
    StyleSheet: { create: <T,>(styles: T) => styles },
    Text: native('Text'),
    View: native('View')
  };
});
vi.mock('../components/styles', () => ({
  useAppStyles: () => new Proxy({}, { get: () => ({}) })
}));
vi.mock('../components/primitives', async () => {
  const React = await import('react');
  return {
    PrimaryButton: (props: Record<string, unknown>) => React.createElement('Pressable', props)
  };
});

const { HomeZoneQuestion } = await import('./HomeZoneQuestion.js');
const { createHomeZoneStore, shouldAskHomeZone, HOME_ZONE_FAILED, HOME_ZONE_IMPRECISE } =
  await import('../home-zone-model.js');

const memory = () => {
  const saved = new Map<string, string>();
  return createHomeZoneStore({
    getItemAsync: (key) => Promise.resolve(saved.get(key) ?? null),
    setItemAsync: (key, value) => Promise.resolve(void saved.set(key, value))
  });
};
const stubApi = () => ({
  listPrivacyZones: vi.fn(async () => [] as never),
  createPrivacyZone: vi.fn(async () => ({}) as never)
});
const zone = { id: 'z' };

const render = async (api: ReturnType<typeof stubApi>, store = memory()) => {
  const onCancel = vi.fn();
  let renderer!: ReactTestRenderer;
  await act(async () => {
    renderer = create(
      <HomeZoneQuestion api={api} store={store} accountId="a" onCancel={onCancel}>
        {React.createElement('RunStart')}
      </HomeZoneQuestion>
    );
  });
  const started = () =>
    renderer.root.findAllByType('RunStart' as unknown as React.ElementType).length === 1;
  const press = (label: string) =>
    act(async () =>
      renderer.root.findAll((node) => node.props.accessibilityLabel === label)[0]!.props.onPress()
    );
  return { renderer, store, onCancel, started, press };
};

describe('hiding home at the first run (ADR-0029)', () => {
  beforeEach(() => {
    location.requestForegroundPermissionsAsync.mockReset().mockResolvedValue({
      status: 'granted',
      granted: true,
      canAskAgain: true,
      android: { accuracy: 'fine' }
    });
    location.getCurrentPositionAsync
      .mockReset()
      .mockResolvedValue({ coords: { latitude: 1, longitude: 2, altitude: 3 } });
  });

  it('asks before the run, says what it costs, then hides home and starts', async () => {
    const api = stubApi();
    const { renderer, store, started, press } = await render(api);
    expect(started()).toBe(false);
    expect(JSON.stringify(renderer.toJSON())).toContain("can't claim ground");
    await press('Yes, hide it');
    expect(api.createPrivacyZone).toHaveBeenCalledWith({
      name: 'Home',
      center: { latitude: 1, longitude: 2 }
    });
    expect(started()).toBe(true);
    expect(await shouldAskHomeZone(stubApi(), store, 'a')).toBe(false);
  });

  it('starts on "Not now", and stops asking after three', async () => {
    const store = memory();
    for (let ask = 0; ask < 3; ask += 1) {
      const api = stubApi();
      const { started, press } = await render(api, store);
      expect(started()).toBe(false);
      await press('Not now');
      expect(started()).toBe(true);
      expect(api.createPrivacyZone).not.toHaveBeenCalled();
    }
    expect((await render(stubApi(), store)).started()).toBe(true);
    // Another account on this phone is still asked.
    expect(await shouldAskHomeZone(stubApi(), store, 'b')).toBe(true);
  });

  it('goes straight to the run with a zone already saved, or no connection', async () => {
    const withZone = stubApi();
    withZone.listPrivacyZones.mockResolvedValue([zone] as never);
    expect((await render(withZone)).started()).toBe(true);
    const offline = stubApi();
    offline.listPrivacyZones.mockRejectedValue(new Error('offline'));
    expect((await render(offline)).started()).toBe(true);
    const slow = { listPrivacyZones: () => new Promise<never>(() => undefined) };
    expect(await shouldAskHomeZone(slow, memory(), 'a', 5)).toBe(false);
  });

  it('never saves an approximate spot, and a failure still lets the run start', async () => {
    location.requestForegroundPermissionsAsync.mockResolvedValueOnce({
      status: 'granted',
      granted: true,
      canAskAgain: true,
      android: { accuracy: 'coarse' }
    });
    const api = stubApi();
    api.createPrivacyZone.mockRejectedValueOnce(new Error('offline'));
    const { renderer, started, press } = await render(api);
    await press('Yes, hide it');
    expect(api.createPrivacyZone).not.toHaveBeenCalled();
    expect(JSON.stringify(renderer.toJSON())).toContain(HOME_ZONE_IMPRECISE);
    await press('Yes, hide it');
    expect(JSON.stringify(renderer.toJSON())).toContain(HOME_ZONE_FAILED);
    expect(started()).toBe(false);
    await press('Not now');
    expect(started()).toBe(true);
  });

  it('saves nothing when the run is cancelled while finding the position', async () => {
    let found!: (value: unknown) => void;
    location.getCurrentPositionAsync.mockReturnValue(new Promise((resolve) => (found = resolve)));
    const api = stubApi();
    const { renderer, onCancel, press } = await render(api);
    await press('Yes, hide it');
    await press('Cancel run');
    expect(onCancel).toHaveBeenCalledOnce();
    await act(async () => renderer.unmount());
    await act(async () => found({ coords: { latitude: 1, longitude: 2 } }));
    expect(api.createPrivacyZone).not.toHaveBeenCalled();
  });
});
