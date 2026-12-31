import React from 'react';

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { describe, expect, it, vi } from 'vitest';
import type { WearableConnection } from '@runsphere/contracts';
import { createBrandReturnInbox } from '../brand-sign-in-return';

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
    PrimaryButton: (props: Record<string, unknown>) => React.createElement('Primary', props)
  };
});

const { useWatchBrands } = await import('./use-watch-brands.js');
const { DeviceSections } = await import('./DeviceSections.js');

const WatchBrands = (props: Parameters<typeof useWatchBrands>[0]) => (
  <DeviceSections devices={useWatchBrands(props).devices} />
);

const polar = (overrides: Partial<WearableConnection> = {}): WearableConnection => ({
  provider: 'polar',
  connected: false,
  available: true,
  ...overrides
});

/** A stand-in API whose brand list follows connects and disconnects. */
const fakeApi = (start: WearableConnection[]) => {
  let connections = start;
  return {
    listWearables: vi.fn(async () => ({ connections })),
    connectWearable: vi.fn(async () => ({ authorizeUrl: 'https://flow.polar.com/oauth2/x' })),
    finishWearable: vi.fn(async () => {
      connections = [polar({ connected: true, connectedAt: '2026-12-05T01:00:00.000Z' })];
      return { result: 'connected' as const };
    }),
    disconnectWearable: vi.fn(async (_provider: 'polar', runs: 'keep' | 'delete') => {
      connections = [polar()];
      return { provider: 'polar' as const, deleted: runs === 'delete' ? 3 : 0 };
    })
  };
};

const mount = async (
  api: ReturnType<typeof fakeApi>,
  inbox = createBrandReturnInbox(),
  extra: { openUrl?: (url: string) => Promise<unknown>; onRunsDeleted?: () => void } = {}
) => {
  let renderer!: ReactTestRenderer;
  await act(async () => {
    renderer = create(
      <WatchBrands
        api={api}
        brandReturns={inbox}
        openUrl={extra.openUrl ?? (async () => undefined)}
        {...(extra.onRunsDeleted ? { onRunsDeleted: extra.onRunsDeleted } : {})}
      />
    );
  });
  return renderer;
};

const texts = (renderer: ReactTestRenderer) =>
  renderer.root
    .findAll((node) => (node.type as unknown) === 'Text')
    .map((node) => [node.props.children].flat().join(''));

/** Anything to tap that a screen reader calls `label`. */
const find = (renderer: ReactTestRenderer, label: string) =>
  renderer.root.findAll(
    (node) =>
      ['Primary', 'Pressable'].includes(node.type as unknown as string) &&
      (node.props.accessibilityLabel ?? node.props.label) === label
  );

const press = async (renderer: ReactTestRenderer, label: string) => {
  const [node] = find(renderer, label);
  if (!node) throw new Error(`nothing to tap called "${label}"`);
  await act(async () => {
    (node.props.onPress as () => void)();
  });
};

describe('watch accounts (ADR-0020 5c)', () => {
  it('shows nothing while no brand can be connected', async () => {
    const renderer = await mount(fakeApi([]));
    expect(renderer.toJSON()).toBeNull();
  });

  it('offers only the brands the app launches with, whatever the server has', async () => {
    const renderer = await mount(
      fakeApi([polar(), { provider: 'wahoo', connected: false, available: true }])
    );
    expect(find(renderer, 'Connect Polar')).toHaveLength(1);
    expect(find(renderer, 'Connect Wahoo')).toHaveLength(0);
  });

  it('opens the brand’s sign-in in the browser when the runner taps Connect', async () => {
    const api = fakeApi([polar()]);
    const openUrl = vi.fn(async () => undefined);
    const renderer = await mount(api, createBrandReturnInbox(), { openUrl });
    expect(texts(renderer)).toContain('Add a device');
    expect(texts(renderer)).not.toContain('Connected');
    await press(renderer, 'Connect Polar');
    expect(api.connectWearable).toHaveBeenCalledWith('polar');
    expect(openUrl).toHaveBeenCalledWith('https://flow.polar.com/oauth2/x');
  });

  it('finishes the sign-in the link brings back, and shows the brand connected', async () => {
    const api = fakeApi([polar()]);
    const inbox = createBrandReturnInbox();
    const renderer = await mount(api, inbox);
    await act(async () => {
      inbox.put({ provider: 'polar', state: 's-1', code: 'c-1' });
    });
    expect(api.finishWearable).toHaveBeenCalledWith('polar', { state: 's-1', code: 'c-1' });
    // Its place says it: no separate "Polar connected." line under it.
    expect(texts(renderer)).not.toContain('Polar connected.');
    expect(texts(renderer)).toEqual(['Connected', 'Polar', 'No runs yet']);
    expect(find(renderer, 'Connect Polar')).toHaveLength(0);
  });

  it('finishes a sign-in that came back before the screen opened', async () => {
    const api = fakeApi([polar()]);
    const inbox = createBrandReturnInbox();
    inbox.put({ provider: 'polar', state: 's-1', error: 'access_denied' });
    api.finishWearable.mockResolvedValueOnce({ result: 'denied' as never });
    const renderer = await mount(api, inbox);
    expect(api.finishWearable).toHaveBeenCalledWith('polar', {
      state: 's-1',
      error: 'access_denied'
    });
    expect(texts(renderer)).toContain('Allow access in Polar to import runs.');
  });

  it('says where to give Polar its OK when consents are missing', async () => {
    const api = fakeApi([polar()]);
    api.finishWearable.mockResolvedValueOnce({ result: 'consent' as never });
    const inbox = createBrandReturnInbox();
    const renderer = await mount(api, inbox);
    await act(async () => {
      inbox.put({ provider: 'polar', state: 's', code: 'c' });
    });
    expect(texts(renderer).some((line) => line.includes('account.polar.com'))).toBe(true);
  });

  it('asks the runner to connect again when the brand stopped sharing', async () => {
    const renderer = await mount(fakeApi([polar({ connected: true, needsReconnect: true })]));
    expect(texts(renderer)).toContain('Polar access lost. Reconnect to import runs.');
    // Not under a heading that says it is connected.
    expect(texts(renderer)[0]).toBe('Your devices');
    expect(find(renderer, 'Connect again')).toHaveLength(1);
  });

  it('keeps Disconnect a tap away, with why there is no Get new runs', async () => {
    const renderer = await mount(fakeApi([polar({ connected: true })]));
    const row = () => find(renderer, 'Polar, connected')[0]!;
    expect(row().props.accessibilityState).toMatchObject({ expanded: false });
    expect(find(renderer, 'Disconnect Polar')).toHaveLength(0);
    await press(renderer, 'Polar, connected');
    expect(row().props.accessibilityState).toMatchObject({ expanded: true });
    expect(texts(renderer)).toContain('New runs come in by themselves.');
    expect(find(renderer, 'Disconnect Polar')).toHaveLength(1);
    // Closing it takes back a half-made choice.
    await press(renderer, 'Disconnect Polar');
    await press(renderer, 'Polar, connected');
    await press(renderer, 'Polar, connected');
    expect(texts(renderer)).not.toContain('Keep runs from Polar?');
  });

  it('asks keep or delete before disconnecting, and deletes when chosen', async () => {
    const api = fakeApi([polar({ connected: true })]);
    const onRunsDeleted = vi.fn();
    const renderer = await mount(api, createBrandReturnInbox(), { onRunsDeleted });
    await press(renderer, 'Polar, connected');
    await press(renderer, 'Disconnect Polar');
    expect(api.disconnectWearable).not.toHaveBeenCalled();
    expect(texts(renderer)).toContain('Keep runs from Polar?');
    expect(texts(renderer).join(' ')).toContain('its copy won’t replace the one you delete');
    await press(renderer, 'Delete runs and disconnect');
    expect(api.disconnectWearable).toHaveBeenCalledWith('polar', 'delete');
    expect(texts(renderer)).toContain('Disconnected. Deleted 3 runs.');
    expect(onRunsDeleted).toHaveBeenCalledTimes(1);
    expect(find(renderer, 'Connect Polar')).toHaveLength(1);
  });

  it('drops the runs only once a delete succeeds, even if a retry finds none (B128)', async () => {
    const api = fakeApi([polar({ connected: true })]);
    const onRunsDeleted = vi.fn();
    const renderer = await mount(api, createBrandReturnInbox(), { onRunsDeleted });
    api.disconnectWearable.mockRejectedValueOnce(new Error('offline'));
    await press(renderer, 'Polar, connected');
    await press(renderer, 'Disconnect Polar');
    await press(renderer, 'Delete runs and disconnect');
    expect(onRunsDeleted).not.toHaveBeenCalled();
    api.disconnectWearable.mockResolvedValueOnce({ provider: 'polar', deleted: 0 });
    await press(renderer, 'Disconnect Polar');
    await press(renderer, 'Delete runs and disconnect');
    expect(onRunsDeleted).toHaveBeenCalledTimes(1);
  });

  it('keeps the runs when chosen, and Cancel changes nothing', async () => {
    const api = fakeApi([polar({ connected: true })]);
    const onRunsDeleted = vi.fn();
    const renderer = await mount(api, createBrandReturnInbox(), { onRunsDeleted });
    await press(renderer, 'Polar, connected');
    await press(renderer, 'Disconnect Polar');
    await press(renderer, 'Cancel');
    expect(texts(renderer)).not.toContain('Keep runs from Polar?');
    await press(renderer, 'Disconnect Polar');
    await press(renderer, 'Keep runs and disconnect');
    expect(api.disconnectWearable).toHaveBeenCalledWith('polar', 'keep');
    expect(texts(renderer)).toContain('Disconnected. Runs kept.');
    expect(onRunsDeleted).not.toHaveBeenCalled();
  });
});
