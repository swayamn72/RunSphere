import React from 'react';

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { describe, expect, it, vi } from 'vitest';
import type { InboxEntry } from '@runsphere/contracts';
import type { MobileApiClient } from '../api-client';
import { NOTIFICATIONS_EMPTY, type NotificationTarget } from './notifications-model';

vi.mock('react-native', async () => {
  const React = await import('react');
  const native =
    (name: string) =>
    ({ children, ...props }: Record<string, unknown>) =>
      React.createElement(name as React.ElementType, props, children as React.ReactNode);
  return {
    Pressable: native('Pressable'),
    StyleSheet: { create: <T,>(styles: T) => styles },
    Switch: native('Switch'),
    Text: native('Text'),
    TextInput: native('TextInput'),
    View: native('View')
  };
});
vi.mock('../components/styles', () => ({
  useAppStyles: () => new Proxy({}, { get: () => ({}) })
}));
vi.mock('../theme/theme', () => ({
  useAppTheme: () => ({
    colorScheme: 'light',
    reduceMotion: true,
    tokens: {
      action: { selected: '#cf4' },
      background: { surface: '#fff', surfaceInset: '#eee' },
      border: { subtle: '#333' },
      text: {
        primary: '#111',
        secondary: '#555',
        tertiary: '#666',
        accent: '#350',
        onSelected: '#111'
      }
    }
  })
}));

const { NotificationsScreen } = await import('./NotificationsScreen.js');

const entry = (overrides: Partial<InboxEntry> = {}): InboxEntry => ({
  id: 'n-1',
  kind: 'challenge_invite',
  title: 'New challenge invite',
  body: 'A friend invited you to a challenge.',
  createdAt: new Date().toISOString(),
  ...overrides
});

const stubApi = (
  overrides: {
    entries?: InboxEntry[];
  } = {}
) => {
  return {
    getNotificationInbox: vi.fn(async () => overrides.entries ?? []),
    markNotificationsRead: vi.fn(async (_ids: readonly string[]) => undefined)
  } as unknown as MobileApiClient & Record<string, ReturnType<typeof vi.fn>>;
};

const render = async (
  api: MobileApiClient,
  onOpenTarget: (target: NotificationTarget) => void = () => undefined,
  onOpenSettings: () => void = () => undefined
): Promise<ReactTestRenderer> => {
  let renderer!: ReactTestRenderer;
  await act(async () => {
    renderer = create(
      <NotificationsScreen
        api={api}
        onBack={() => undefined}
        onOpenSettings={onOpenSettings}
        onOpenTarget={onOpenTarget}
        onSessionExpired={() => undefined}
      />
    );
  });
  await act(async () => undefined);
  return renderer;
};

const text = (renderer: ReactTestRenderer): string =>
  renderer.root
    .findAllByType('Text' as React.ElementType)
    .flatMap((node) => node.children.filter((child): child is string => typeof child === 'string'))
    .join(' | ');

const byLabel = (renderer: ReactTestRenderer, label: string) =>
  renderer.root.findAll(
    (node) =>
      typeof node.type === 'string' &&
      (node.props as Record<string, unknown>)['accessibilityLabel'] === label
  );

const press = (renderer: ReactTestRenderer, match: (label: string) => boolean) =>
  act(async () =>
    (
      renderer.root.find(
        (node) =>
          (node.type as unknown) === 'Pressable' &&
          match(String((node.props as Record<string, unknown>)['accessibilityLabel']))
      ).props as { onPress: () => void }
    ).onPress()
  );

describe('Notifications screen', () => {
  it('renders an inbox entry and marks it read because a person opened it', async () => {
    const api = stubApi({ entries: [entry()] });
    const renderer = await render(api);

    expect(text(renderer)).toContain('New challenge invite');
    expect(api.markNotificationsRead).toHaveBeenCalledWith(['n-1']);
  });

  it('marks an unread set only once, not on every render', async () => {
    const api = stubApi({ entries: [entry()] });
    await render(api);
    expect(api.markNotificationsRead).toHaveBeenCalledTimes(1);
  });

  it('opens each entry by pressing the row itself', async () => {
    const opened: string[] = [];
    const renderer = await render(
      stubApi({
        entries: [
          entry({ id: 'a', deepLink: 'runsphere://challenges/1' }),
          entry({ id: 'b', kind: 'friend_request', title: 'New friend request', body: 'Maya did.' })
        ]
      }),
      (target) => opened.push(target)
    );
    await press(renderer, (label) => label.includes('New challenge invite'));
    await press(renderer, (label) => label.includes('New friend request'));
    expect(opened).toEqual(['challenges', 'friends']);
  });

  it('leaves an entry with nowhere to go readable but not pressable', async () => {
    const renderer = await render(
      stubApi({ entries: [entry({ kind: 'system', title: 'Scheduled maintenance' })] })
    );
    const [row] = renderer.root.findAll(
      (node) =>
        typeof node.type === 'string' &&
        String((node.props as Record<string, unknown>)['accessibilityLabel']).includes(
          'Scheduled maintenance'
        )
    );
    expect(row!.type).toBe('View');
  });

  it('puts unread ground news on the dark card, once, with a way to the map', async () => {
    const opened: string[] = [];
    const renderer = await render(
      stubApi({
        entries: [
          entry({
            kind: 'territory_claim',
            title: 'Your ground was carved',
            body: 'Ravi ran through your ground.',
            deepLink: 'runsphere://turf/claim/1'
          })
        ]
      }),
      (target) => opened.push(target)
    );
    expect(text(renderer).split('Your ground was carved')).toHaveLength(2);
    expect(text(renderer)).not.toContain('Today');
    await press(renderer, (label) => label === 'Open Turf');
    expect(opened).toEqual(['map']);
  });

  it('keeps what is new looking new after it has been marked read', async () => {
    const renderer = await render(stubApi({ entries: [entry()] }));
    expect(byLabel(renderer, 'Alert settings')).toHaveLength(1);
    expect(
      renderer.root.findAll((node) =>
        String((node.props as Record<string, unknown>)['accessibilityLabel']).startsWith('Unread.')
      ).length
    ).toBeGreaterThan(0);
  });

  it('opens alert settings from the header', async () => {
    const onOpenSettings = vi.fn();
    const renderer = await render(stubApi(), undefined, onOpenSettings);
    await press(renderer, (label) => label === 'Alert settings');
    expect(onOpenSettings).toHaveBeenCalledTimes(1);
  });

  it('offers another try when the inbox can’t be loaded', async () => {
    const api = stubApi({ entries: [entry()] });
    vi.mocked(api.getNotificationInbox).mockRejectedValueOnce(new Error('down'));
    const renderer = await render(api);
    expect(text(renderer)).toContain('Couldn’t load notifications');
    await press(renderer, (label) => label === 'Try again');
    expect(text(renderer)).toContain('New challenge invite');
    expect(text(renderer)).not.toContain('Couldn’t load');
  });

  it('shows an empty inbox as nothing yet, not as a failure', async () => {
    const renderer = await render(stubApi());
    expect(text(renderer)).toContain(NOTIFICATIONS_EMPTY);
  });
});
