import React from 'react';

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { describe, expect, it, vi } from 'vitest';

vi.mock('react-native', async () => {
  const React = await import('react');
  const native =
    (name: string) =>
    ({ children, ...props }: Record<string, unknown>) =>
      React.createElement(name as React.ElementType, props, children as React.ReactNode);
  return {
    Platform: { OS: 'android' },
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
vi.mock('../components/primitives', async () => {
  const React = await import('react');
  return {
    BackHeader: () => null,
    SettingsGroup: ({ children }: { children: React.ReactNode }) =>
      React.createElement('View', null, children)
  };
});
vi.mock('../theme/theme', async () => (await import('../theme/theme-mock.js')).themeMock());
vi.mock('../components/BottomSheet', () => ({
  BottomSheet: ({ visible, children }: { visible: boolean; children: React.ReactNode }) =>
    visible ? children : null
}));

const { UsernameAndArea } = await import('./UsernameAndArea.js');

const maya = { username: 'maya_runs', hasDateOfBirth: true };
const stubApi = () => ({
  getIdentity: vi.fn(async () => maya),
  saveIdentity: vi.fn(async () => maya)
});

const render = async (api: ReturnType<typeof stubApi>, onSaved?: () => void) => {
  let renderer!: ReactTestRenderer;
  await act(async () => {
    renderer = create(<UsernameAndArea api={api} {...(onSaved ? { onSaved } : {})} />);
  });
  return renderer;
};

describe('username and area on Your profile (ADR-0014)', () => {
  const press = (renderer: ReactTestRenderer, label: string) =>
    act(async () =>
      (
        renderer.root.find(
          (node) =>
            (node.type as unknown) === 'Pressable' &&
            (node.props as { accessibilityLabel?: string }).accessibilityLabel === label
        ).props as { onPress: () => void }
      ).onPress()
    );
  const shows = (renderer: ReactTestRenderer, words: string) =>
    renderer.root.findAll(
      (node) => (node.type as unknown) === 'Text' && node.props.children === words
    ).length;

  it('shows a picked area at once, before the save comes back', async () => {
    const api = stubApi();
    let answer!: (value: { username: string; hasDateOfBirth: boolean }) => void;
    api.saveIdentity.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
    const renderer = await render(api);
    await press(renderer, 'Choose your area');
    await press(renderer, 'Set your area to Bandra West');
    expect(api.saveIdentity).toHaveBeenCalledWith({ homeArea: 'Bandra West' });
    expect(shows(renderer, 'Bandra West')).toBe(1);
    await act(async () => answer({ username: 'maya_runs', hasDateOfBirth: true }));
  });

  it('puts the old area back when it can’t be saved', async () => {
    const api = stubApi();
    api.saveIdentity.mockRejectedValueOnce(new Error('offline'));
    const renderer = await render(api);
    await press(renderer, 'Choose your area');
    await press(renderer, 'Set your area to Bandra West');
    expect(shows(renderer, 'Not set')).toBe(1);
  });

  it('hands the saved identity back, so Profile shows it straight away', async () => {
    const onSaved = vi.fn();
    const renderer = await render(stubApi(), onSaved);
    await press(renderer, 'Choose your area');
    await press(renderer, 'Set your area to Bandra West');
    expect(onSaved).toHaveBeenCalledWith(maya);
  });
});
