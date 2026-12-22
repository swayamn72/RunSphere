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
vi.mock('../theme/theme', async () => (await import('../theme/theme-mock.js')).themeMock());
vi.mock('./BottomSheet', () => ({
  BottomSheet: ({ visible, children }: { visible: boolean; children: React.ReactNode }) =>
    visible ? children : null
}));

const { ChoiceSheet } = await import('./ChoiceSheet');
const byLabel = (renderer: ReactTestRenderer, label: string) =>
  renderer.root.find(
    (node) =>
      (node.type as unknown) === 'Pressable' &&
      (node.props as { accessibilityLabel?: string }).accessibilityLabel === label
  );

const render = (selected: string | undefined) => {
  const onPick = vi.fn();
  const onClose = vi.fn();
  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = create(
      <ChoiceSheet
        visible
        title="Your area"
        options={['Bandra West', 'Dadar']}
        selected={selected}
        noneLabel="No area"
        onPick={onPick}
        onClose={onClose}
      />
    );
  });
  return { renderer, onPick, onClose };
};

describe('ChoiceSheet', () => {
  it('checks the current choice, picks another and closes', () => {
    const { renderer, onPick, onClose } = render('Dadar');
    expect(byLabel(renderer, 'Dadar').props.accessibilityState).toEqual({ checked: true });
    act(() => byLabel(renderer, 'Bandra West').props.onPress());
    expect(onPick).toHaveBeenCalledExactlyOnceWith('Bandra West');
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('can go back to no choice', () => {
    const { renderer, onPick } = render('Dadar');
    act(() => byLabel(renderer, 'No area').props.onPress());
    expect(onPick).toHaveBeenCalledExactlyOnceWith(undefined);
  });

  it('only closes when the current choice is pressed again', () => {
    const { renderer, onPick, onClose } = render(undefined);
    act(() => byLabel(renderer, 'No area').props.onPress());
    expect(onPick).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledOnce();
  });
});
