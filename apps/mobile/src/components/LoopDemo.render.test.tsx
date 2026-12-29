import React from 'react';

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { describe, expect, it, vi } from 'vitest';

const pan = vi.hoisted(() => ({ handlers: {} as Record<string, (...args: unknown[]) => unknown> }));
vi.mock('react-native', async () => {
  const React = await import('react');
  const native =
    (name: string) =>
    ({ children, ...props }: Record<string, unknown>) =>
      React.createElement(name as React.ElementType, props, children as React.ReactNode);
  return {
    PanResponder: {
      create: (handlers: typeof pan.handlers) => {
        pan.handlers = handlers;
        return { panHandlers: {} };
      }
    },
    Image: native('Image'),
    Platform: { OS: 'android' },
    Pressable: native('Pressable'),
    StyleSheet: { create: <T,>(styles: T) => styles },
    Text: native('Text'),
    View: native('View')
  };
});
vi.mock('../theme/theme', async () => (await import('../theme/theme-mock.js')).themeMock());

const { LoopDemo } = await import('./LoopDemo.js');

describe('the practice loop', () => {
  it('holds the page still from touch to release', () => {
    const onDragging = vi.fn();
    const onClose = vi.fn();
    act(() => {
      create(<LoopDemo closed={false} onClose={onClose} onDragging={onDragging} />);
    });
    onDragging.mockClear();
    act(() => void pan.handlers.onPanResponderGrant!());
    expect(onDragging).toHaveBeenLastCalledWith(true);
    act(() => void pan.handlers.onPanResponderRelease!({}, { dx: 40, dy: 40 }));
    expect(onDragging).toHaveBeenLastCalledWith(false);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('lets go of the page when the loop closes under the finger', () => {
    const onDragging = vi.fn();
    let renderer!: ReactTestRenderer;
    act(() => {
      renderer = create(<LoopDemo closed={false} onClose={() => {}} onDragging={onDragging} />);
    });
    act(() => void pan.handlers.onPanResponderGrant!());
    act(() => renderer.update(<LoopDemo closed onClose={() => {}} onDragging={onDragging} />));
    expect(onDragging).toHaveBeenLastCalledWith(false);
  });
});
