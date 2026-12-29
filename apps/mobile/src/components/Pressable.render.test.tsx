import React from 'react';

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { describe, expect, it, vi } from 'vitest';

vi.mock('react-native', async () => {
  const React = await import('react');
  return {
    Pressable: (props: Record<string, unknown>) =>
      React.createElement('Host' as React.ElementType, props)
  };
});

const { Pressable } = await import('./Pressable');

const render = (element: React.ReactElement) => {
  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = create(element);
  });
  const host = () => renderer.root.findByType('Host' as React.ElementType).props;
  return { host };
};

describe('Pressable', () => {
  it('dims while held and still tells the screen about the touch', () => {
    const onPressIn = vi.fn();
    const { host } = render(<Pressable style={{ padding: 5 }} onPressIn={onPressIn} />);
    expect(host().style).toEqual({ padding: 5 });
    act(() => host().onPressIn({}));
    expect(host().style).toEqual([{ padding: 5 }, { opacity: 0.6 }]);
    expect(onPressIn).toHaveBeenCalledOnce();
    act(() => host().onPressOut({}));
    expect(host().style).toEqual({ padding: 5 });
  });

  it('leaves a control that draws its own pressed look alone', () => {
    const style = () => ({ opacity: 0.8 });
    expect(render(<Pressable style={style} />).host().style).toBe(style);
  });

  it('never dims a quiet surface', () => {
    const { host } = render(<Pressable quiet style={{ padding: 5 }} />);
    expect(host().onPressIn).toBeUndefined();
    expect(host()).not.toHaveProperty('quiet');
  });
});
