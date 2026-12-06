import React from 'react';

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { describe, expect, it, vi } from 'vitest';
import type { FoundStrap, StrapSource, StrapStore } from '../heart-rate-strap-model';

vi.mock('react-native', async () => {
  const React = await import('react');
  const native =
    (name: string) =>
    ({ children, ...props }: Record<string, unknown>) =>
      React.createElement(name as React.ElementType, props, children as React.ReactNode);
  return { Pressable: native('Pressable'), Text: native('Text'), View: native('View') };
});
vi.mock('../components/Text', async () => {
  const React = await import('react');
  return {
    Text: ({ children, ...props }: Record<string, unknown>) =>
      React.createElement('Text', props, children as React.ReactNode)
  };
});
vi.mock('../components/styles', () => ({
  useAppStyles: () => new Proxy({}, { get: () => ({}) })
}));
vi.mock('../components/primitives', async () => {
  const React = await import('react');
  return {
    SettingsGroup: ({ title, children }: { title: string; children: React.ReactNode }) =>
      React.createElement('Group', { title }, children),
    Setting: (props: Record<string, unknown>) => React.createElement('Setting', props),
    PrimaryButton: (props: Record<string, unknown>) => React.createElement('Primary', props)
  };
});

const { HeartRateStrap } = await import('./HeartRateStrap.js');

const memoryStore = (): StrapStore => {
  const items = new Map<string, string>();
  return {
    getItemAsync: async (key) => items.get(key) ?? null,
    setItemAsync: async (key, value) => void items.set(key, value),
    deleteItemAsync: async (key) => void items.delete(key)
  };
};

/** A search that finds `nearby` at once and ends when the test says so. */
const source = (nearby: FoundStrap[], overrides: Partial<StrapSource> = {}) => {
  let end: () => void = () => undefined;
  const stop = vi.fn(() => end());
  const strap = {
    bluetooth: vi.fn(async () => 'on' as const),
    requestAccess: vi.fn(async () => true),
    scan: vi.fn((onFound: (strap: FoundStrap) => void) => {
      const done = new Promise<void>((resolve) => {
        end = resolve;
      });
      for (const found of nearby) onFound(found);
      return { done, stop };
    }),
    connect: vi.fn(),
    ...overrides
  } satisfies StrapSource;
  return { strap, stop, finish: () => end() };
};

const mount = async (strap: StrapSource, store = memoryStore()) => {
  let renderer!: ReactTestRenderer;
  await act(async () => {
    renderer = create(<HeartRateStrap accountId="account-1" source={strap} store={store} />);
  });
  return renderer;
};

const texts = (renderer: ReactTestRenderer) =>
  renderer.root
    .findAll((node) => (node.type as unknown) === 'Text')
    .map((node) => [node.props.children].flat().join(''));

const settingLabels = (renderer: ReactTestRenderer) =>
  renderer.root
    .findAll((node) => (node.type as unknown) === 'Setting')
    .map((node) => node.props.label as string);

const press = async (renderer: ReactTestRenderer, type: string, label: string) => {
  const node = renderer.root.find(
    (candidate) => (candidate.type as unknown) === type && candidate.props.label === label
  );
  await act(async () => {
    (node.props.onPress as () => void)();
  });
};

const H10 = { id: 'AA:BB', name: 'Polar H10' };

describe('Heart rate strap in Watches and devices (ADR-0020 6b)', () => {
  it('asks nothing until Add, then lists straps and keeps the one tapped', async () => {
    const { strap, stop } = source([H10, { id: 'CC:DD', name: 'TICKR' }]);
    const store = memoryStore();
    const renderer = await mount(strap, store);
    expect(strap.requestAccess).not.toHaveBeenCalled();
    await press(renderer, 'Primary', 'Add heart rate strap');
    expect(strap.requestAccess).toHaveBeenCalledTimes(1);
    expect(settingLabels(renderer)).toEqual(['Polar H10', 'TICKR']);
    expect(texts(renderer)).toContain('Tap yours to add it.');
    await press(renderer, 'Setting', 'Polar H10');
    expect(stop).toHaveBeenCalled();
    expect(texts(renderer)).toContain('Polar H10 added. It joins your next run.');
    expect(settingLabels(renderer)).toEqual(['Polar H10', 'Remove strap']);
    expect(await store.getItemAsync('turfr.hr-strap.v1.account-1')).toContain('AA:BB');
  });

  it('says when no strap was found', async () => {
    const { strap, finish } = source([]);
    const renderer = await mount(strap);
    await press(renderer, 'Primary', 'Add heart rate strap');
    await act(async () => finish());
    expect(texts(renderer)).toContain(
      'Nothing found. Put your strap on or turn on heart rate sharing on your watch, keep it close to your phone and try again.'
    );
  });

  it('stops at a refused permission or Bluetooth off, without searching', async () => {
    const refused = source([H10], { requestAccess: vi.fn(async () => false) });
    let renderer = await mount(refused.strap);
    await press(renderer, 'Primary', 'Add heart rate strap');
    expect(refused.strap.scan).not.toHaveBeenCalled();
    expect(texts(renderer)).toContain(
      'Nothing was added. Allow nearby devices when Android asks, to find your strap.'
    );

    const off = source([H10], { bluetooth: vi.fn(async () => 'off' as const) });
    renderer = await mount(off.strap);
    await press(renderer, 'Primary', 'Add heart rate strap');
    expect(off.strap.scan).not.toHaveBeenCalled();
    expect(texts(renderer)).toContain('Bluetooth is off. Turn it on, then try again.');
  });

  it('removes a kept strap', async () => {
    const store = memoryStore();
    await store.setItemAsync('turfr.hr-strap.v1.account-1', JSON.stringify(H10));
    const renderer = await mount(source([]).strap, store);
    await press(renderer, 'Setting', 'Remove strap');
    expect(texts(renderer)).toContain('Strap removed.');
    expect(await store.getItemAsync('turfr.hr-strap.v1.account-1')).toBeNull();
    expect(settingLabels(renderer)).toEqual([]);
  });
});
