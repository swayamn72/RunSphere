import React from 'react';

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { describe, expect, it, vi } from 'vitest';
import type { ConnectedRunSource } from '@runsphere/contracts';
import type { HealthConnectSource } from '../health-connect-model';
import { saveHealthConnectState, type SyncStore } from '../health-connect-sync';
import { DISCONNECT_DELETE_HINT, GET_RUNS_LABEL, lastCheckedLabel } from './watches-model';

vi.mock('react-native', async () => {
  const React = await import('react');
  const native =
    (name: string) =>
    ({ children, ...props }: Record<string, unknown>) =>
      React.createElement(name as React.ElementType, props, children as React.ReactNode);
  return {
    Image: native('Image'),
    Text: native('Text'),
    View: native('View'),
    StyleSheet: { create: <T,>(sheet: T) => sheet, hairlineWidth: 1 },
    Linking: { openURL: vi.fn(async () => undefined) }
  };
});
vi.mock('../components/Text', async () => {
  const React = await import('react');
  return {
    Text: ({ children, ...props }: Record<string, unknown>) =>
      React.createElement('Text', props, children as React.ReactNode)
  };
});
vi.mock('../components/Icon', () => ({ Icon: () => null }));
vi.mock('../components/Pressable', async () => {
  const React = await import('react');
  return {
    Pressable: ({ children, ...props }: Record<string, unknown>) =>
      React.createElement('Pressable', props, children as React.ReactNode)
  };
});
vi.mock('../../assets/brand/health-connect.png', () => ({ default: 1 }));
vi.mock('../theme/theme', async () => {
  const { darkTokens } = await import('@runsphere/ui');
  return { useAppTheme: () => ({ tokens: darkTokens }) };
});
vi.mock('../theme/use-glass', async () => {
  const { glassFor } = await import('../theme/glass');
  return { useGlass: () => glassFor('dark', 'grape') };
});
vi.mock('../components/primitives', async () => {
  const React = await import('react');
  return {
    BackHeader: ({ label }: { label: string }) => React.createElement('Header', { label }),
    PrimaryButton: (props: Record<string, unknown>) => React.createElement('Primary', props)
  };
});

const { WatchesScreen } = await import('./WatchesScreen.js');

const memoryStore = (): SyncStore => {
  const items = new Map<string, string>();
  return {
    getItemAsync: async (key) => items.get(key) ?? null,
    setItemAsync: async (key, value) => {
      items.set(key, value);
    },
    deleteItemAsync: async (key) => {
      items.delete(key);
    }
  };
};

const source = (overrides: Partial<HealthConnectSource> = {}): HealthConnectSource => ({
  availability: vi.fn(async () => 'available' as const),
  requestAccess: vi.fn(async () => ({ exercise: true, heartRate: true })),
  grantedAccess: vi.fn(async () => ({ exercise: true, heartRate: true })),
  runningSessions: vi.fn(async () => [
    {
      id: 'a',
      startTime: '2026-12-03T00:30:00.000Z',
      endTime: '2026-12-03T01:00:00.000Z',
      treadmill: false,
      route: {
        kind: 'route' as const,
        points: [
          { recordedAt: '2026-12-03T00:30:00.000Z', latitude: 10, longitude: 20 },
          { recordedAt: '2026-12-03T00:30:10.000Z', latitude: 10.0001, longitude: 20 }
        ]
      }
    }
  ]),
  requestRoute: vi.fn(async () => ({ kind: 'none' as const })),
  heartRate: vi.fn(async () => []),
  disconnect: vi.fn(async () => undefined),
  ...overrides
});

const api = {
  createSyncedActivity: vi.fn(async () => ({ id: 'server-a', status: 'received' as const })),
  uploadActivityChunk: vi.fn(async () => undefined),
  finalizeActivity: vi.fn(async () => ({ id: 'server-a', status: 'accepted' as const })),
  deleteRunsFromSource: vi.fn(async (source: ConnectedRunSource) => ({ source, deleted: 2 })),
  // No watch brand can be connected here: that part has its own tests.
  listWearables: vi.fn(async () => ({ connections: [] })),
  connectWearable: vi.fn(),
  finishWearable: vi.fn(),
  disconnectWearable: vi.fn()
};

const mount = async (
  health: HealthConnectSource,
  store = memoryStore(),
  onRunsChanged: () => void = () => undefined
) => {
  let renderer!: ReactTestRenderer;
  await act(async () => {
    renderer = create(
      <WatchesScreen
        api={api}
        accountId="account-1"
        source={health}
        store={store}
        onBack={() => undefined}
        onRunsChanged={onRunsChanged}
      />
    );
  });
  return renderer;
};

const connectButtons = (renderer: ReactTestRenderer) =>
  renderer.root.findAll(
    (node) =>
      (node.type as unknown) === 'Pressable' &&
      node.props.accessibilityLabel === 'Connect to Health Connect'
  );

const texts = (renderer: ReactTestRenderer) =>
  renderer.root
    .findAll((node) => (node.type as unknown) === 'Text')
    .map((node) => [node.props.children].flat().join(''));

/** The line under the name once connected. */
const connectedLine = (renderer: ReactTestRenderer) =>
  texts(renderer).find((line) => line.startsWith('Last checked '));

/** Taps whatever a screen reader calls `label`. */
const press = async (renderer: ReactTestRenderer, label: string) => {
  const node = renderer.root.find(
    (candidate) =>
      ['Primary', 'Pressable'].includes(candidate.type as unknown as string) &&
      (candidate.props.accessibilityLabel ?? candidate.props.label) === label
  );
  await act(async () => {
    (node.props.onPress as () => void)();
  });
};

describe('Watches and devices (ADR-0020 4c)', () => {
  it('asks nothing until the runner taps Connect, then brings their runs in', async () => {
    const health = source();
    const renderer = await mount(health);
    expect(health.requestAccess).not.toHaveBeenCalled();
    expect(texts(renderer)).toContain(
      'TURFR imports your watch runs, routes and heart rate. Only you can see your heart rate. Disconnect anytime.'
    );
    await press(renderer, 'Connect to Health Connect');
    expect(health.requestAccess).toHaveBeenCalledTimes(1);
    expect(api.createSyncedActivity).toHaveBeenCalledTimes(1);
    expect(texts(renderer)).toContain('Added 1 run.');
    expect(connectedLine(renderer)).toMatch(/^Last checked /);
  });

  it('shows the last check, not how far back a waiting run holds the window', async () => {
    const store = memoryStore();
    const lastCheckedAt = '2026-12-04T05:00:00.000Z';
    await saveHealthConnectState(store, 'account-1', {
      connected: true,
      settled: [],
      lastSyncedAt: '2026-11-23T05:00:00.000Z',
      lastCheckedAt
    });
    const renderer = await mount(source(), store);
    expect(connectedLine(renderer)).toBe(lastCheckedLabel(lastCheckedAt));
  });

  it('moves the last check on after Get new runs, even with nothing new', async () => {
    const store = memoryStore();
    const before = '2026-11-23T05:00:00.000Z';
    await saveHealthConnectState(store, 'account-1', {
      connected: true,
      settled: [],
      lastSyncedAt: before,
      lastCheckedAt: before
    });
    const renderer = await mount(source({ runningSessions: vi.fn(async () => []) }), store);
    expect(connectedLine(renderer)).toBe(lastCheckedLabel(before));
    await press(renderer, GET_RUNS_LABEL);
    expect(texts(renderer)).toContain('No new runs.');
    // A time, not a date: checked today.
    expect(connectedLine(renderer)).toMatch(/^Last checked \d{2}:\d{2}$/);
  });

  it('refreshes the run lists only when a sync added runs (B128)', async () => {
    const onRunsChanged = vi.fn();
    const renderer = await mount(source(), memoryStore(), onRunsChanged);
    await press(renderer, 'Connect to Health Connect');
    expect(onRunsChanged).toHaveBeenCalledTimes(1);
    await press(renderer, GET_RUNS_LABEL);
    expect(onRunsChanged).toHaveBeenCalledTimes(1);
  });

  it('drops deleted runs even when the phone can’t finish disconnecting (B128)', async () => {
    const store = memoryStore();
    const onRunsChanged = vi.fn();
    const renderer = await mount(source(), store, onRunsChanged);
    await press(renderer, 'Connect to Health Connect');
    onRunsChanged.mockClear();
    store.deleteItemAsync = store.setItemAsync = async () => {
      throw new Error('storage');
    };
    await press(renderer, 'Health Connect, connected');
    await press(renderer, 'Disconnect Health Connect');
    await press(renderer, 'Delete runs and disconnect');
    expect(onRunsChanged).toHaveBeenCalledTimes(1);
  });

  it('says nothing was connected when Android gets a no', async () => {
    const health = source({
      requestAccess: vi.fn(async () => ({ exercise: false, heartRate: false }))
    });
    const renderer = await mount(health);
    await press(renderer, 'Connect to Health Connect');
    expect(texts(renderer).some((line) => line.startsWith('Allow exercise access'))).toBe(true);
    expect(health.runningSessions).not.toHaveBeenCalled();
  });

  it('points to the Play Store on a phone without Health Connect', async () => {
    const renderer = await mount(
      source({ availability: vi.fn(async () => 'unavailable' as const) })
    );
    expect(texts(renderer).some((line) => line.includes('Install Health Connect'))).toBe(true);
    expect(connectButtons(renderer)).toHaveLength(0);
    await press(renderer, 'Open the Play Store');
  });

  it('speaks of Apple Health, never Android or the Play Store, on an iPhone', async () => {
    const health = source({ kind: 'apple_health', runningSessions: vi.fn(async () => []) });
    const renderer = await mount(health);
    await press(renderer, 'Connect to Apple Health');
    // Apple never says it was refused, so an empty answer says where to look.
    expect(texts(renderer)).toContain('No new runs.');
    expect(connectedLine(renderer)).toMatch(/^Last checked /);
    expect(texts(renderer).some((line) => line.startsWith('Missing a run?'))).toBe(true);
    await press(renderer, 'Apple Health, connected');
    await press(renderer, 'Disconnect Apple Health');
    expect(texts(renderer)).toContain('Keep runs from Apple Health?');
    expect(JSON.stringify(renderer.toJSON())).not.toMatch(/Health Connect|Android|Play Store/);
    // Google's logo is Health Connect's; Apple's needs its own licence.
    expect(renderer.root.findAll((node) => (node.type as unknown) === 'Image')).toHaveLength(0);
  });

  it('leaves Health Connect out on a phone that can never have it (iPhone)', async () => {
    const renderer = await mount(source({ supported: false }));
    expect(texts(renderer)).not.toContain('Health Connect');
    expect(texts(renderer).some((line) => line.includes('Play Store'))).toBe(false);
  });

  it('puts what is connected first, and the rest under Add a device', async () => {
    api.listWearables.mockResolvedValue({
      connections: [{ provider: 'polar', connected: true, available: true }]
    } as never);
    const renderer = await mount(source());
    const order = texts(renderer);
    expect(order.slice(0, 5)).toEqual([
      'Connected',
      'Polar',
      'No runs yet',
      'Add a device',
      'Health Connect'
    ]);
    await press(renderer, 'Connect to Health Connect');
    expect(texts(renderer)).not.toContain('Add a device');
    api.listWearables.mockResolvedValue({ connections: [] });
  });

  it('asks before disconnecting, and Cancel leaves everything as it was', async () => {
    const health = source();
    const renderer = await mount(health);
    await press(renderer, 'Connect to Health Connect');
    await press(renderer, 'Health Connect, connected');
    await press(renderer, 'Disconnect Health Connect');
    expect(health.disconnect).not.toHaveBeenCalled();
    expect(texts(renderer)).toContain('Keep runs from Health Connect?');
    expect(texts(renderer)).toContain(DISCONNECT_DELETE_HINT);
    await press(renderer, 'Cancel');
    expect(health.disconnect).not.toHaveBeenCalled();
    expect(texts(renderer)).not.toContain('Keep runs from Health Connect?');
    expect(connectButtons(renderer)).toHaveLength(0);
  });

  it('disconnects and keeps the runs already added', async () => {
    const health = source();
    api.deleteRunsFromSource.mockClear();
    const onRunsChanged = vi.fn();
    const renderer = await mount(health, memoryStore(), onRunsChanged);
    await press(renderer, 'Connect to Health Connect');
    onRunsChanged.mockClear();
    await press(renderer, 'Health Connect, connected');
    await press(renderer, 'Disconnect Health Connect');
    await press(renderer, 'Keep runs and disconnect');
    expect(onRunsChanged).not.toHaveBeenCalled();
    expect(health.disconnect).toHaveBeenCalled();
    expect(api.deleteRunsFromSource).not.toHaveBeenCalled();
    expect(texts(renderer)).toContain('Disconnected. Runs kept.');
    expect(connectButtons(renderer)).toHaveLength(1);
  });

  it('deletes the runs it added when the runner chooses to', async () => {
    const health = source();
    const onRunsChanged = vi.fn();
    const renderer = await mount(health, memoryStore(), onRunsChanged);
    await press(renderer, 'Connect to Health Connect');
    onRunsChanged.mockClear();
    await press(renderer, 'Health Connect, connected');
    await press(renderer, 'Disconnect Health Connect');
    await press(renderer, 'Delete runs and disconnect');
    expect(api.deleteRunsFromSource).toHaveBeenCalledWith('health_connect', 'account-1');
    expect(health.disconnect).toHaveBeenCalled();
    expect(onRunsChanged).toHaveBeenCalledTimes(1);
    expect(texts(renderer)).toContain('Disconnected. Deleted 2 runs.');
    expect(connectButtons(renderer)).toHaveLength(1);
  });

  it('stays connected when the runs couldn’t be deleted', async () => {
    const health = source();
    const onRunsChanged = vi.fn();
    api.deleteRunsFromSource.mockRejectedValueOnce(new Error('offline'));
    const renderer = await mount(health, memoryStore(), onRunsChanged);
    await press(renderer, 'Connect to Health Connect');
    onRunsChanged.mockClear();
    await press(renderer, 'Health Connect, connected');
    await press(renderer, 'Disconnect Health Connect');
    await press(renderer, 'Delete runs and disconnect');
    expect(health.disconnect).not.toHaveBeenCalled();
    expect(onRunsChanged).not.toHaveBeenCalled();
    expect(texts(renderer)).toContain('Still connected. Couldn’t delete runs. Try again.');
    expect(connectButtons(renderer)).toHaveLength(0);
  });
});
