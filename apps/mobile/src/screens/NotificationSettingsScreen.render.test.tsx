import React from 'react';

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { describe, expect, it, vi } from 'vitest';
import type { NotificationPreferences } from '@runsphere/contracts';
import type { MobileApiClient } from '../api-client';
import { haptic } from '../haptics';

const platform = vi.hoisted(() => ({ OS: 'android' }));

vi.mock('react-native', async () => {
  const React = await import('react');
  const native =
    (name: string) =>
    ({ children, ...props }: Record<string, unknown>) =>
      React.createElement(name as React.ElementType, props, children as React.ReactNode);
  return {
    BackHandler: { addEventListener: vi.fn(() => ({ remove: vi.fn() })) },
    Pressable: native('Pressable'),
    StyleSheet: { create: <T,>(styles: T) => styles },
    Platform: platform,
    Switch: native('Switch'),
    Text: native('Text'),
    TextInput: native('TextInput'),
    View: native('View')
  };
});
vi.mock('../components/styles', () => ({
  useAppStyles: () => new Proxy({}, { get: () => ({}) })
}));
vi.mock('../theme/theme', async () => (await import('../theme/theme-mock.js')).themeMock('light'));

const { NotificationSettingsScreen } = await import('./NotificationSettingsScreen.js');
const { BackHandler } = await import('react-native');

const preferences = (
  overrides: Partial<NotificationPreferences> = {}
): NotificationPreferences => ({
  categories: {
    friends: true,
    challenges: true,
    clubs: true,
    competitions: true,
    territory: true,
    progress: true,
    account: true,
    marketing: false
  },
  maxPerDay: 50,
  channels: { push: true, email: false },
  marketingConsent: false,
  ...overrides
});

const stubApi = (
  overrides: {
    preferences?: NotificationPreferences;
    update?: (body: unknown) => Promise<NotificationPreferences>;
  } = {}
) => {
  const saved = overrides.preferences ?? preferences();
  return {
    getNotificationPreferences: vi.fn(async () => saved),
    updateNotificationPreferences: vi.fn(overrides.update ?? (async (_body: unknown) => saved))
  } as unknown as MobileApiClient & Record<string, ReturnType<typeof vi.fn>>;
};

const render = async (
  api: MobileApiClient,
  onBack: () => void = () => undefined
): Promise<ReactTestRenderer> => {
  let renderer!: ReactTestRenderer;
  await act(async () => {
    renderer = create(
      <NotificationSettingsScreen api={api} onBack={onBack} onSessionExpired={() => undefined} />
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

describe('Alert settings screen', () => {
  const type = async (renderer: ReactTestRenderer, label: string, value: string) =>
    act(async () =>
      (byLabel(renderer, label)[0]!.props as { onChangeText: (v: string) => void }).onChangeText(
        value
      )
    );
  const quiet = () =>
    preferences({ quietHours: { start: '22:00', end: '07:00', timezone: 'Asia/Kolkata' } });
  const START = 'Quiet hours start, 24 hour clock';

  it('lets a time be typed one character at a time', async () => {
    const api = stubApi({ preferences: quiet() });
    const renderer = await render(api);
    await type(renderer, START, '2');
    expect(byLabel(renderer, START)[0]!.props.value).toBe('2');
    await type(renderer, START, '21:30');
    await act(async () =>
      (
        byLabel(renderer, 'Save notification settings')[0]!.props as { onPress: () => void }
      ).onPress()
    );
    expect(api.updateNotificationPreferences).toHaveBeenCalledWith({
      quietHours: { start: '21:30', end: '07:00', timezone: 'Asia/Kolkata' }
    });
  });

  it('puts the last good time back when an unfinished one is left', async () => {
    const renderer = await render(stubApi({ preferences: quiet() }));
    await type(renderer, START, '21:');
    await act(async () => (byLabel(renderer, START)[0]!.props as { onBlur: () => void }).onBlur());
    expect(byLabel(renderer, START)[0]!.props.value).toBe('22:00');
  });

  it('takes the phone’s back button to where it was opened from', async () => {
    const onBack = vi.fn();
    await render(stubApi(), onBack);
    const [, handler] = vi.mocked(BackHandler.addEventListener).mock.lastCall!;
    expect((handler as () => boolean)()).toBe(true);
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it('offers another try when the settings can’t be loaded', async () => {
    const api = stubApi();
    vi.mocked(api.getNotificationPreferences).mockRejectedValueOnce(new Error('down'));
    const renderer = await render(api);
    expect(text(renderer)).toContain('Couldn’t load your alert settings');
    await act(async () =>
      (byLabel(renderer, 'Try again')[0]!.props as { onPress: () => void }).onPress()
    );
    expect(byLabel(renderer, 'Turf')).toHaveLength(1);
  });

  it('shows no switch for quests and streaks, which nothing sends yet', async () => {
    const renderer = await render(stubApi());
    expect(byLabel(renderer, 'Quests and streaks')).toHaveLength(0);
    expect(byLabel(renderer, 'Competitions')).toHaveLength(1);
  });

  it('says the inbox still works when push cannot be delivered', async () => {
    const renderer = await render(stubApi());
    expect(text(renderer)).toContain('Push alerts aren’t available yet');
    expect(text(renderer)).toContain('Alerts still reach your inbox');
  });

  it('keeps save disabled until something actually changed', async () => {
    const renderer = await render(stubApi());
    const save = byLabel(renderer, 'Save notification settings')[0]!;
    expect(save.props.accessibilityState).toEqual({ disabled: true });

    await act(async () =>
      (
        byLabel(renderer, 'Challenges')[0]!.props as { onValueChange: (v: boolean) => void }
      ).onValueChange(false)
    );
    expect(byLabel(renderer, 'Save notification settings')[0]!.props.accessibilityState).toEqual({
      disabled: false
    });
  });

  it('sends only the preference that changed', async () => {
    const api = stubApi();
    const renderer = await render(api);

    await act(async () =>
      (
        byLabel(renderer, 'Challenges')[0]!.props as { onValueChange: (v: boolean) => void }
      ).onValueChange(false)
    );
    await act(async () =>
      (
        byLabel(renderer, 'Save notification settings')[0]!.props as { onPress: () => void }
      ).onPress()
    );

    expect(api.updateNotificationPreferences).toHaveBeenCalledTimes(1);
    const body = vi.mocked(api.updateNotificationPreferences).mock.calls[0]![0] as Record<
      string,
      unknown
    >;
    expect(Object.keys(body)).toEqual(['categories']);
    expect((body.categories as Record<string, boolean>).challenges).toBe(false);
  });

  it('confirms a save on the button itself, then goes back to the label', async () => {
    vi.useFakeTimers();
    try {
      const renderer = await render(stubApi());
      await act(async () =>
        (
          byLabel(renderer, 'Challenges')[0]!.props as { onValueChange: (v: boolean) => void }
        ).onValueChange(false)
      );
      await act(async () =>
        (
          byLabel(renderer, 'Save notification settings')[0]!.props as { onPress: () => void }
        ).onPress()
      );
      const label = () =>
        renderer.root
          .findAll(
            (node) =>
              (node.type as unknown) === 'Text' &&
              (node.props as { accessibilityLiveRegion?: string }).accessibilityLiveRegion !==
                undefined
          )
          .map((node) => (node.props as { children: unknown }).children);
      expect(label()).toContain('Saved');
      expect(haptic).toHaveBeenCalledWith('confirm');
      await act(async () => {
        vi.advanceTimersByTime(2000);
      });
      expect(label()).toContain('Save notification settings');
    } finally {
      vi.useRealTimers();
    }
  });

  it('clears quiet hours with an explicit null so the window can be switched off', async () => {
    const api = stubApi({
      preferences: preferences({
        quietHours: { start: '22:00', end: '07:00', timezone: 'Asia/Kolkata' }
      })
    });
    const renderer = await render(api);

    await act(async () =>
      (
        byLabel(renderer, 'Quiet hours')[0]!.props as { onValueChange: (v: boolean) => void }
      ).onValueChange(false)
    );
    await act(async () =>
      (
        byLabel(renderer, 'Save notification settings')[0]!.props as { onPress: () => void }
      ).onPress()
    );

    expect(api.updateNotificationPreferences).toHaveBeenCalledWith({ quietHours: null });
  });

  it('reports a save failure as changing nothing', async () => {
    const api = stubApi({
      update: async () => {
        throw new Error('offline');
      }
    });
    const renderer = await render(api);

    await act(async () =>
      (
        byLabel(renderer, 'Quiet hours')[0]!.props as { onValueChange: (v: boolean) => void }
      ).onValueChange(true)
    );
    await act(async () =>
      (
        byLabel(renderer, 'Save notification settings')[0]!.props as { onPress: () => void }
      ).onPress()
    );

    expect(text(renderer)).toContain('Couldn’t save notification settings');
  });

  it('offers only what works on iPhone, where push is held back', async () => {
    platform.OS = 'ios';
    try {
      const renderer = await render(stubApi());
      expect(byLabel(renderer, 'Push alerts')).toHaveLength(0);
      expect(byLabel(renderer, 'Quiet hours')).toHaveLength(0);
      expect(byLabel(renderer, 'Challenges')).toHaveLength(0);
      expect(byLabel(renderer, 'Product news').length).toBeGreaterThan(0);
    } finally {
      platform.OS = 'android';
    }
  });
});
