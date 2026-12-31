import React from 'react';

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { describe, expect, it, vi } from 'vitest';
import { themeMock } from '../theme/theme-mock';
import type { WelcomeState } from './welcome-model';

type Handlers = {
  onPanResponderMove: (event: unknown, gesture: { dx: number; dy: number }) => void;
  onPanResponderRelease: (event: unknown, gesture: { dx: number; dy: number }) => void;
};
const device = vi.hoisted(() => ({
  gesture: undefined as unknown,
  back: undefined as (() => boolean) | undefined
}));

vi.mock('react-native', async () => {
  const React = await import('react');
  const native =
    (name: string) =>
    ({ children, ...props }: Record<string, unknown>) =>
      React.createElement(name as React.ElementType, props, children as React.ReactNode);
  return {
    BackHandler: {
      addEventListener: (_name: string, listener: () => boolean) => {
        device.back = listener;
        return { remove: () => (device.back = undefined) };
      }
    },
    Image: native('Image'),
    Keyboard: { addListener: () => ({ remove: () => undefined }) },
    Platform: { OS: 'android' },
    PanResponder: {
      create: (handlers: unknown) => {
        device.gesture = handlers;
        return { panHandlers: {} };
      }
    },
    Pressable: native('Pressable'),
    StyleSheet: { create: <T,>(styles: T) => styles },
    Text: native('Text'),
    View: native('View'),
    useWindowDimensions: () => ({ width: 390, height: 844 })
  };
});
vi.mock('../theme/theme', () => themeMock('light'));

const { WelcomeScreen } = await import('./WelcomeScreen.js');
const { initialWelcomeState } = await import('./welcome-model.js');

const mount = async () => {
  const handlers = { onGetStarted: vi.fn(), onSignIn: vi.fn() };
  device.back = undefined;
  let latest: WelcomeState = initialWelcomeState;
  const Host = () => {
    const [state, setState] = React.useState(initialWelcomeState);
    latest = state;
    return <WelcomeScreen state={state} onChange={setState} {...handlers} />;
  };
  let renderer!: ReactTestRenderer;
  await act(async () => {
    renderer = create(<Host />);
  });
  const hosts = (match: (props: Record<string, unknown>) => boolean) =>
    renderer.root.findAll(
      (node) => typeof node.type === 'string' && match(node.props as Record<string, unknown>)
    );
  const text = () =>
    hosts((props) => props !== undefined)
      .filter((node) => (node.type as unknown) === 'Text')
      .flatMap((node) => node.children.filter((child) => typeof child === 'string'))
      .join(' | ');
  const press = async (label: string) => {
    const target = renderer.root.findAll(
      (node) =>
        (node.type as unknown) === 'Pressable' &&
        ((node.props as { accessibilityLabel?: string }).accessibilityLabel === label ||
          node.findAll((child) => child.children.length === 1 && child.children[0] === label)
            .length > 0)
    )[0]!;
    expect(target.props['disabled']).not.toBe(true);
    await act(async () => (target.props['onPress'] as () => void)());
  };
  return { renderer, handlers, hosts, press, text, state: () => latest };
};
const drag = (dx: number, dy: number) =>
  act(async () => (device.gesture as Handlers).onPanResponderMove({}, { dx, dy }));
const release = (dx: number, dy: number) =>
  act(async () => (device.gesture as Handlers).onPanResponderRelease({}, { dx, dy }));

const bars = (hosts: Awaited<ReturnType<typeof mount>>['hosts']) =>
  hosts((props) => props['accessibilityRole'] === 'progressbar')[0]!.props['accessibilityLabel'];

describe('welcome steps', () => {
  it('walks from picking a runner to sign-up, keeping the pick', async () => {
    const { handlers, hosts, press, text, state } = await mount();
    expect(text()).toContain('Pick your runner');
    expect(bars(hosts)).toBe('Step 1 of 6');
    await press('Coda');
    await press('Continue');
    expect(state()).toMatchObject({ crew: 'coda', step: 'loop', claimed: false });
    expect(bars(hosts)).toBe('Step 2 of 6');
    await drag(-104, 6);
    // Claimed on the same screen, with Continue where it was.
    expect(text()).toContain('That’s how you claim');
    expect(bars(hosts)).toBe('Step 2 of 6');
    expect(handlers.onGetStarted).not.toHaveBeenCalled();
    await press('Continue');
    expect(handlers.onGetStarted).toHaveBeenCalledOnce();
  });

  it('waits for the loop to close, and lets a stray drag go', async () => {
    const { hosts, press, state } = await mount();
    await press('Continue');
    expect(hosts((props) => props['disabled'] === true)).toHaveLength(1);
    await drag(30, 60);
    await release(30, 60);
    expect(state().claimed).toBe(false);
  });

  it('closes the loop with a tap or a screen reader too', async () => {
    const tapped = await mount();
    await tapped.press('Continue');
    await release(1, 1);
    expect(tapped.state().claimed).toBe(true);

    const spoken = await mount();
    await spoken.press('Continue');
    const [dot] = spoken.hosts((props) => props['accessibilityLabel'] === 'Close the loop');
    await act(async () => (dot!.props['onAccessibilityAction'] as () => void)());
    expect(spoken.state().claimed).toBe(true);
  });

  it('goes back a step, and leaves Android’s back button alone on the first', async () => {
    const { press, state } = await mount();
    expect(device.back).toBeUndefined();
    await press('Continue');
    await act(async () => void device.back!());
    expect(state().step).toBe('runner');
    await press('Continue');
    await press('Go back');
    expect(state().step).toBe('runner');
  });

  it('lets the practice be skipped, and signs in from the first step', async () => {
    const { handlers, press, state } = await mount();
    await press('I already have an account');
    expect(handlers.onSignIn).toHaveBeenCalledOnce();
    await press('Mira');
    await press('Continue');
    await press('Skip to sign up');
    expect(handlers.onGetStarted).toHaveBeenCalledOnce();
    expect(state().crew).toBe('mira');
  });
});
