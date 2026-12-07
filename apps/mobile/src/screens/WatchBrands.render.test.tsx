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
    Pressable: native('Pressable'),
    Text: native('Text'),
    View: native('View'),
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

const { WatchBrands } = await import('./WatchBrands.js');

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

const find = (renderer: ReactTestRenderer, type: string, label: string) =>
  renderer.root.findAll((node) => (node.type as unknown) === type && node.props.label === label);

const press = async (renderer: ReactTestRenderer, type: string, label: string) => {
  const [node] = find(renderer, type, label);
  if (!node) throw new Error(`no ${type} "${label}"`);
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
    expect(find(renderer, 'Primary', 'Connect Polar')).toHaveLength(1);
    expect(find(renderer, 'Primary', 'Connect Wahoo')).toHaveLength(0);
  });

  it('opens the brand’s sign-in in the browser when the runner taps Connect', async () => {
    const api = fakeApi([polar()]);
    const openUrl = vi.fn(async () => undefined);
    const renderer = await mount(api, createBrandReturnInbox(), { openUrl });
    expect(texts(renderer)).toContain('Only runs you finish after connecting come in.');
    // What TURFR reads is said before the runner signs in (Polar's terms, 3.1.2).
    expect(texts(renderer).some((line) => line.startsWith('TURFR reads your runs'))).toBe(true);
    await press(renderer, 'Primary', 'Connect Polar');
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
    expect(texts(renderer)).toContain(
      'Polar is connected. Your next run from it comes in by itself.'
    );
    const status = find(renderer, 'Setting', 'Polar')[0]!;
    expect(status.props.value).toBe('No runs yet');
    expect(find(renderer, 'Primary', 'Connect Polar')).toHaveLength(0);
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
    expect(texts(renderer)).toContain(
      'Nothing was connected. Allow access on Polar’s page to add your runs.'
    );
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
    expect(texts(renderer)).toContain(
      'Polar stopped sharing your runs. Connect again to keep them coming.'
    );
    expect(find(renderer, 'Primary', 'Connect again')).toHaveLength(1);
  });

  it('asks keep or delete before disconnecting, and deletes when chosen', async () => {
    const api = fakeApi([polar({ connected: true })]);
    const onRunsDeleted = vi.fn();
    const renderer = await mount(api, createBrandReturnInbox(), { onRunsDeleted });
    await press(renderer, 'Setting', 'Disconnect Polar');
    expect(api.disconnectWearable).not.toHaveBeenCalled();
    expect(texts(renderer)).toContain('Keep the runs Polar added?');
    await press(renderer, 'Setting', 'Delete them and disconnect');
    expect(api.disconnectWearable).toHaveBeenCalledWith('polar', 'delete');
    expect(texts(renderer)).toContain('Disconnected. Deleted 3 runs.');
    expect(onRunsDeleted).toHaveBeenCalledTimes(1);
    expect(find(renderer, 'Primary', 'Connect Polar')).toHaveLength(1);
  });

  it('keeps the runs when chosen, and Cancel changes nothing', async () => {
    const api = fakeApi([polar({ connected: true })]);
    const renderer = await mount(api);
    await press(renderer, 'Setting', 'Disconnect Polar');
    await press(renderer, 'Setting', 'Cancel');
    expect(texts(renderer)).not.toContain('Keep the runs Polar added?');
    await press(renderer, 'Setting', 'Disconnect Polar');
    await press(renderer, 'Setting', 'Keep them and disconnect');
    expect(api.disconnectWearable).toHaveBeenCalledWith('polar', 'keep');
    expect(texts(renderer)).toContain('Disconnected. Your runs stay; delete any from its page.');
  });
});
