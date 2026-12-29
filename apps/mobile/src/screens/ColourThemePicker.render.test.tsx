import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { beforeEach, describe, expect, it, vi } from 'vitest';

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const mocks = vi.hoisted(() => ({ setColourTheme: vi.fn(), haptic: vi.fn() }));

vi.mock('react-native', async () => {
  const React = await import('react');
  const native =
    (name: string) =>
    ({ children, ...props }: Record<string, unknown>) =>
      React.createElement(name as React.ElementType, props, children as React.ReactNode);
  return {
    Pressable: native('Pressable'),
    StyleSheet: { create: (styles: unknown) => styles },
    Text: native('Text'),
    View: native('View')
  };
});
vi.mock('react-native-svg', () => ({
  default: () => null,
  Defs: () => null,
  LinearGradient: () => null,
  Rect: () => null,
  Stop: () => null
}));
vi.mock('../haptics', () => ({ haptic: mocks.haptic }));
vi.mock('../components/Icon', () => ({ Icon: () => null }));
vi.mock('../components/primitives', () => ({
  SettingsGroup: ({ children }: { children: React.ReactNode }) => children
}));
vi.mock('../theme/theme', async () => {
  const { themeMock } = await import('../theme/theme-mock.js');
  return {
    useAppTheme: () => ({
      ...themeMock('dark').useAppTheme(),
      colourTheme: 'grape',
      setColourTheme: mocks.setColourTheme
    })
  };
});

const { ColourThemePicker } = await import('./ColourThemePicker');

describe('ColourThemePicker', () => {
  beforeEach(() => vi.clearAllMocks());

  const open = () => {
    let renderer!: ReactTestRenderer;
    act(() => {
      renderer = create(<ColourThemePicker />);
    });
    return renderer.root.findAll((node) => node.props.accessibilityRole === 'radio');
  };
  const options = () => open().filter((node) => typeof node.type === 'string');

  it('offers all six colours by name, with only the current one checked', () => {
    const shown = options();
    expect(shown.map((node) => node.props.accessibilityLabel)).toEqual([
      'Grape',
      'Lime',
      'Ocean',
      'Mint',
      'Sunset',
      'Gold'
    ]);
    expect(shown.map((node) => node.props.accessibilityState.checked)).toEqual([
      true,
      false,
      false,
      false,
      false,
      false
    ]);
  });

  it('switches the colour, and buzzes only when it changes', () => {
    const [grape, , ocean] = options();
    act(() => ocean!.props.onPress());
    expect(mocks.setColourTheme).toHaveBeenLastCalledWith('ocean');
    expect(mocks.haptic).toHaveBeenCalledTimes(1);
    act(() => grape!.props.onPress());
    expect(mocks.haptic).toHaveBeenCalledTimes(1);
  });
});
