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
    Pressable: native('Pressable'),
    StyleSheet: { create: <T,>(styles: T) => styles },
    Text: native('Text'),
    View: native('View')
  };
});
const reduce = vi.hoisted(() => ({ motion: false }));
vi.mock('../theme/theme', async () => {
  const { themeMock } = await import('../theme/theme-mock.js');
  return {
    useAppTheme: () => ({ ...themeMock().useAppTheme(), reduceMotion: reduce.motion })
  };
});

const { SegmentedChoice } = await import('./SegmentedTabs');

const options = [
  { key: 4, label: '4 wk' },
  { key: 8, label: '8 wk' }
];
const render = (selected: number | undefined, onChange = vi.fn()) => {
  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = create(
      <SegmentedChoice label="Period" options={options} selected={selected} onChange={onChange} />
    );
  });
  return { renderer, onChange };
};
const byLabel = (renderer: ReactTestRenderer, label: string) =>
  renderer.root.find(
    (node) =>
      (node.type as unknown) === 'Pressable' &&
      (node.props as { accessibilityLabel?: string }).accessibilityLabel === label
  );
const measure = (renderer: ReactTestRenderer, label: string, x: number, width: number) =>
  act(() => byLabel(renderer, label).props.onLayout({ nativeEvent: { layout: { x, width } } }));
const background = (renderer: ReactTestRenderer, label: string) =>
  byLabel(renderer, label).props.style({ pressed: false }).backgroundColor as string;
const thumbs = (renderer: ReactTestRenderer) =>
  renderer.root.findAll((node) => (node.type as unknown) === 'Animated.View');

describe('SegmentedChoice', () => {
  it('marks the choice itself until the sliding background knows where to go', () => {
    reduce.motion = false;
    const { renderer } = render(4);
    expect(thumbs(renderer)).toHaveLength(0);
    expect(background(renderer, '4 wk')).not.toBe('transparent');
    measure(renderer, '4 wk', 0, 60);
    expect(thumbs(renderer)).toHaveLength(1);
    expect(background(renderer, '4 wk')).toBe('transparent');
  });

  it('never slides with reduce motion on', () => {
    reduce.motion = true;
    const { renderer } = render(8);
    measure(renderer, '8 wk', 60, 60);
    expect(thumbs(renderer)).toHaveLength(0);
    expect(background(renderer, '8 wk')).not.toBe('transparent');
  });

  it('highlights nothing while the saved choice is loading', () => {
    reduce.motion = false;
    const { renderer } = render(undefined);
    measure(renderer, '4 wk', 0, 60);
    expect(thumbs(renderer)).toHaveLength(0);
    expect(background(renderer, '4 wk')).toBe('transparent');
  });

  it('reports a new choice and ignores the one already made', () => {
    const { renderer, onChange } = render(4);
    act(() => byLabel(renderer, '4 wk').props.onPress());
    expect(onChange).not.toHaveBeenCalled();
    act(() => byLabel(renderer, '8 wk').props.onPress());
    expect(onChange).toHaveBeenCalledExactlyOnceWith(8);
  });
});
