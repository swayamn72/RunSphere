import React, { type ComponentProps } from 'react';

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const keyboard = vi.hoisted(() => ({ listeners: new Map<string, () => void>() }));

vi.mock('react-native', async () => {
  const React = await import('react');
  const native =
    (name: string) =>
    ({ children, ...props }: Record<string, unknown>) =>
      React.createElement(name as React.ElementType, props, children as React.ReactNode);
  return {
    Image: native('Image'),
    Keyboard: {
      addListener: (event: string, run: () => void) => {
        keyboard.listeners.set(event, run);
        return { remove: () => keyboard.listeners.delete(event) };
      }
    },
    Platform: { OS: 'android' },
    Pressable: native('Pressable'),
    StyleSheet: { create: <T,>(styles: T) => styles },
    View: native('View'),
    useWindowDimensions: () => ({ width: 390, height: 844 })
  };
});
vi.mock('react-native-svg', async () => {
  const React = await import('react');
  const native =
    (name: string) =>
    ({ children, ...props }: Record<string, unknown>) =>
      React.createElement(name as React.ElementType, props, children as React.ReactNode);
  return {
    default: native('Svg'),
    Circle: native('Circle'),
    Defs: native('Defs'),
    Line: native('Line'),
    LinearGradient: native('LinearGradient'),
    Path: native('Path'),
    Rect: native('Rect'),
    Stop: native('Stop')
  };
});
vi.mock('../theme/theme', async () => (await import('../theme/theme-mock.js')).themeMock());
vi.mock('../components/Text', async () => {
  const React = await import('react');
  const native =
    (name: string) =>
    ({ children, ...props }: Record<string, unknown>) =>
      React.createElement(name as React.ElementType, props, children as React.ReactNode);
  return { Text: native('Text'), TextInput: native('TextInput') };
});
vi.mock('../components/styles', () => ({
  useAppStyles: () => new Proxy({}, { get: () => ({}) })
}));
vi.mock('../components/AnimatedIconSwap', () => ({ AnimatedIconSwap: () => null }));
vi.mock('../components/primitives', async () => {
  const React = await import('react');
  return {
    PrimaryButton: (props: Record<string, unknown>) => React.createElement('Pressable', props)
  };
});
vi.mock('../components/SeatedRho', async () => {
  const React = await import('react');
  return {
    legsOver: (size: number) => size / 4,
    SeatedRho: (props: Record<string, unknown>) => React.createElement('SeatedRho', props)
  };
});
// Drawn by iOS, so a stand-in shows where it goes.
vi.mock('../components/AppleSignInButton', async () => {
  const React = await import('react');
  return {
    AppleSignInButton: (props: Record<string, unknown>) =>
      React.createElement('FullAppleButton', props)
  };
});

const { SignInStep, rhoSizeFor } = await import('./SignInStep.js');

type Props = ComponentProps<typeof SignInStep>;
const props = (over: Partial<Props> = {}): Props => ({
  identifier: '',
  password: '',
  busy: false,
  problems: { identifier: null, password: null },
  notice: undefined,
  error: undefined,
  onIdentifier: vi.fn(),
  onPassword: vi.fn(),
  onSubmit: vi.fn(),
  onApple: vi.fn(),
  onGoogle: vi.fn(),
  onForgot: vi.fn(),
  onCreateAccount: vi.fn(),
  onBack: vi.fn(),
  ...over
});
const render = (given: Props) => {
  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = create(<SignInStep {...given} />);
  });
  return renderer;
};
const host = (renderer: ReactTestRenderer, type: string) =>
  renderer.root.findAll((node) => (node.type as unknown) === type);
const labelled = (renderer: ReactTestRenderer, label: string) =>
  renderer.root.findAll(
    (node) => typeof node.type === 'string' && node.props.accessibilityLabel === label
  );
const ids = (renderer: ReactTestRenderer) =>
  host(renderer, 'Pressable').map((node) => node.props.testID as string | undefined);

describe('SignInStep', () => {
  beforeEach(() => keyboard.listeners.clear());

  it('shows both logos as equal circles when both are on offer', () => {
    const given = props();
    const renderer = render(given);
    expect(ids(renderer)).toEqual(
      expect.arrayContaining(['apple-logo-button', 'google-logo-button'])
    );
    expect(ids(renderer)).not.toContain('google-sign-in-button');
    act(() => labelled(renderer, 'Continue with Apple')[0]!.props.onPress());
    act(() => labelled(renderer, 'Continue with Google')[0]!.props.onPress());
    expect(given.onApple).toHaveBeenCalledOnce();
    expect(given.onGoogle).toHaveBeenCalledOnce();
  });

  it('spells the button out when there is only one', () => {
    const google = render(props({ onApple: undefined }));
    expect(ids(google)).toContain('google-sign-in-button');
    expect(ids(google)).not.toContain('google-logo-button');
    expect(host(render(props({ onGoogle: undefined })), 'FullAppleButton')).toHaveLength(1);
  });

  it('shows neither, and no "or", when neither is available', () => {
    const renderer = render(props({ onApple: undefined, onGoogle: undefined }));
    expect(ids(renderer).filter(Boolean)).toEqual([]);
    expect(host(renderer, 'Text').some((text) => /^or\b/.test(String(text.props.children)))).toBe(
      false
    );
  });

  it('moves Rho out of the way while the keyboard is up', () => {
    const renderer = render(props());
    const away = () => host(renderer, 'SeatedRho')[0]!.props.away as boolean;
    expect(away()).toBe(false);
    act(() => keyboard.listeners.get('keyboardDidShow')!());
    expect(away()).toBe(true);
    act(() => keyboard.listeners.get('keyboardDidHide')!());
    expect(away()).toBe(false);
  });

  it('names both fields for screen readers and signs in from the keyboard', () => {
    const given = props({ identifier: 'maya_runs', password: 'secret123' });
    const renderer = render(given);
    const [identifier, password] = host(renderer, 'TextInput');
    expect(identifier!.props.accessibilityLabel).toBe('Email or username');
    expect(password!.props).toMatchObject({
      accessibilityLabel: 'Password',
      secureTextEntry: true
    });
    act(() => password!.props.onSubmitEditing());
    expect(given.onSubmit).toHaveBeenCalledOnce();

    act(() => labelled(renderer, 'Show password')[0]!.props.onPress());
    expect(host(renderer, 'TextInput')[1]!.props.secureTextEntry).toBe(false);
  });

  it('locks every way in while one is under way', () => {
    const renderer = render(props({ busy: true }));
    for (const field of host(renderer, 'TextInput')) expect(field.props.editable).toBe(false);
    for (const label of [
      'Sign in',
      'Continue with Apple',
      'Continue with Google',
      'Forgot password?',
      'New here? Create account'
    ])
      expect(labelled(renderer, label)[0]!.props.disabled, label).toBe(true);
  });

  it('makes Rho smaller on short phones, within limits', () => {
    expect(rhoSizeFor(844)).toBeGreaterThan(rhoSizeFor(700));
    expect(rhoSizeFor(480)).toBe(104);
    expect(rhoSizeFor(1200)).toBe(196);
  });
});
