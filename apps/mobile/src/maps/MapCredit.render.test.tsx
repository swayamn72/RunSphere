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
    Image: native('Image'),
    Platform: { OS: 'android' },
    Pressable: native('Pressable'),
    StyleSheet: { create: <T,>(styles: T) => styles },
    Text: native('Text'),
    View: native('View')
  };
});
vi.mock('../theme/theme', async () => (await import('../theme/theme-mock.js')).themeMock());

const { MapCredit, CREDIT_OPEN_MS } = await import('./MapCredit.js');

describe('the map credit', () => {
  it('folds away after a moment and comes back on a tap', () => {
    vi.useFakeTimers();
    let renderer!: ReactTestRenderer;
    act(() => {
      renderer = create(<MapCredit credit="Example Maps" bottom={8} />);
    });
    const shown = () => JSON.stringify(renderer.toJSON()).includes('"children":["Example Maps"]');
    expect(shown()).toBe(true);
    act(() => void vi.advanceTimersByTime(CREDIT_OPEN_MS));
    expect(shown()).toBe(false);
    const button = renderer.root.findByType('Pressable' as React.ElementType);
    expect(button.props.accessibilityLabel).toContain('Example Maps');
    act(() => button.props.onPress());
    expect(shown()).toBe(true);
    vi.useRealTimers();
  });
});
