import React from 'react';

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { describe, expect, it, vi } from 'vitest';

const scheme = vi.hoisted(() => ({ current: 'light' as 'light' | 'dark' }));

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
    Text: native('Text'),
    View: native('View')
  };
});
vi.mock('react-native-svg', async () => {
  const React = await import('react');
  const native =
    (name: string) =>
    ({ children, ...props }: Record<string, unknown>) =>
      React.createElement(name as React.ElementType, props, children as React.ReactNode);
  return { default: native('Svg'), Path: native('Path') };
});
vi.mock('../theme/theme', async () => {
  const { themeMock } = await import('../theme/theme-mock.js');
  return { useAppTheme: () => themeMock(scheme.current).useAppTheme() };
});

const { GoogleSignInButton } = await import('./GoogleSignInButton');
const { googleButtonColours, googleLogoPaths } = await import('../theme/google-brand');

const render = (onPress = vi.fn()) => {
  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = create(<GoogleSignInButton onPress={onPress} />);
  });
  return renderer;
};

const flatten = (style: unknown): Record<string, unknown> =>
  Array.isArray(style)
    ? Object.assign({}, ...style.map(flatten))
    : ((style ?? {}) as Record<string, unknown>);

const buttonStyle = (renderer: ReactTestRenderer) => {
  const button = renderer.root.findByProps({ testID: 'google-sign-in-button' });
  const style = button.props.style as (state: { pressed: boolean }) => unknown;
  return flatten(style({ pressed: false }));
};

/**
 * Google's branding guidelines (ADR-0018): the standard four-colour G, the
 * approved label, and Google's colours for the theme. A redesign that drifts
 * from any of these breaks Google's terms, not just the look.
 */
describe('GoogleSignInButton', () => {
  it('draws the unmodified four-colour G at 20 beside the approved label', () => {
    scheme.current = 'light';
    const renderer = render();

    const svg = renderer.root.findByType('Svg' as React.ElementType);
    expect(svg.props).toMatchObject({ width: 20, height: 20 });
    expect(svg.findAllByType('Path' as React.ElementType).map((path) => path.props.fill)).toEqual(
      googleLogoPaths.map((path) => path.fill)
    );
    expect(new Set(googleLogoPaths.map((path) => path.fill))).toEqual(
      new Set(['#EA4335', '#4285F4', '#FBBC05', '#34A853'])
    );
    expect(renderer.root.findByType('Text' as React.ElementType).props.children).toBe(
      'Continue with Google'
    );
  });

  it.each(['light', 'dark'] as const)('uses Google’s own %s colours', (name) => {
    scheme.current = name;
    const renderer = render();
    const colours = googleButtonColours[name];

    expect(buttonStyle(renderer)).toMatchObject({
      backgroundColor: colours.fill,
      borderColor: colours.stroke,
      borderWidth: 1,
      paddingLeft: 12,
      paddingRight: 12
    });
    const label = renderer.root.findByType('Text' as React.ElementType);
    expect(flatten(label.props.style)).toMatchObject({
      color: colours.label,
      fontSize: 14,
      lineHeight: 20
    });
  });

  it('matches the colours Google publishes', () => {
    expect(googleButtonColours).toEqual({
      light: { fill: '#FFFFFF', stroke: '#747775', label: '#1F1F1F' },
      dark: { fill: '#131314', stroke: '#8E918F', label: '#E3E3E3' }
    });
  });

  it('signs in when pressed', () => {
    scheme.current = 'light';
    const onPress = vi.fn();
    const renderer = render(onPress);
    act(() => {
      renderer.root.findByProps({ testID: 'google-sign-in-button' }).props.onPress();
    });
    expect(onPress).toHaveBeenCalledOnce();
  });
});
