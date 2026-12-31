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
    Pressable: native('Pressable'),
    StyleSheet: { create: <T,>(styles: T) => styles },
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

const { PROVIDER_LOGO_SIZE, ProviderLogoButton } = await import('./ProviderLogoButton');
const { googleLogoPaths } = await import('../theme/google-brand');

const flatten = (style: unknown): Record<string, unknown> =>
  Array.isArray(style)
    ? Object.assign({}, ...style.map(flatten))
    : ((style || {}) as Record<string, unknown>);

const render = (provider: 'apple' | 'google', name: 'light' | 'dark', onPress = vi.fn()) => {
  scheme.current = name;
  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = create(<ProviderLogoButton provider={provider} onPress={onPress} />);
  });
  const button = renderer.root.findByType('Pressable' as React.ElementType);
  return {
    button,
    shape: flatten(
      (button.props.style as (s: { pressed: boolean }) => unknown)({ pressed: false })
    ),
    circle: flatten(renderer.root.findByType('View' as React.ElementType).props.style),
    svg: renderer.root.findByType('Svg' as React.ElementType),
    paths: renderer.root.findAllByType('Path' as React.ElementType)
  };
};

/**
 * Apple and Google each review how their logo is used. A redesign that drifts
 * from these breaks their rules, not just the look.
 */
describe('ProviderLogoButton', () => {
  it.each(['light', 'dark'] as const)('gives both the same white circle in %s', (name) => {
    const apple = render('apple', name);
    const google = render('google', name);
    for (const { shape, circle } of [apple, google]) {
      expect(shape).toMatchObject({ height: PROVIDER_LOGO_SIZE, width: PROVIDER_LOGO_SIZE });
      expect(circle).toMatchObject({ backgroundColor: '#FFFFFF' });
    }
  });

  it('keeps Apple’s own artwork uncropped, in black', () => {
    const { svg, paths } = render('apple', 'dark');
    // The file's own 44 × 44 button square, filling the button: no added or lost padding.
    expect(svg.props).toMatchObject({
      height: PROVIDER_LOGO_SIZE,
      viewBox: '6 6 44 44',
      width: PROVIDER_LOGO_SIZE
    });
    expect(paths.map((path) => path.props.fill)).toEqual(['#000000']);
  });

  it('outlines Apple’s only on a light screen', () => {
    expect(render('apple', 'light').circle).toMatchObject({ borderWidth: 1 });
    expect(render('apple', 'dark').circle).not.toHaveProperty('borderWidth');
  });

  it('keeps Google’s four-colour G at half the button', () => {
    const { svg, paths } = render('google', 'dark');
    expect(svg.props).toMatchObject({ height: PROVIDER_LOGO_SIZE / 2 });
    expect(paths.map((path) => path.props.fill)).toEqual(googleLogoPaths.map((path) => path.fill));
  });

  it.each([
    ['apple', 'Continue with Apple'],
    ['google', 'Continue with Google']
  ] as const)('says what the %s logo does, and does it', (provider, label) => {
    const onPress = vi.fn();
    const { button } = render(provider, 'dark', onPress);
    expect(button.props.accessibilityLabel).toBe(label);
    act(() => button.props.onPress());
    expect(onPress).toHaveBeenCalledOnce();
  });
});
