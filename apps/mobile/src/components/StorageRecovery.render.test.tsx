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
  return { Pressable: native('Pressable'), View: native('View') };
});
vi.mock('./Text', () => ({
  Text: ({ children }: { children: React.ReactNode }) =>
    React.createElement('Text' as React.ElementType, null, children)
}));
vi.mock('./primitives', () => ({
  PrimaryButton: ({ label, onPress }: { label: string; onPress: () => void }) =>
    React.createElement('Pressable' as React.ElementType, { accessibilityLabel: label, onPress })
}));
vi.mock('./styles', () => ({ useAppStyles: () => new Proxy({}, { get: () => ({}) }) }));

const { StorageRecovery } = await import('./StorageRecovery.js');

const render = async (canStartFresh: boolean) => {
  const onRetry = vi.fn();
  const onStartFresh = vi.fn(async () => undefined);
  let renderer!: ReactTestRenderer;
  await act(async () => {
    renderer = create(
      <StorageRecovery
        canStartFresh={canStartFresh}
        onRetry={onRetry}
        onStartFresh={onStartFresh}
      />
    );
  });
  return { renderer, onRetry, onStartFresh };
};

const buttons = (renderer: ReactTestRenderer, text: string) =>
  renderer.root.findAll(
    (node) =>
      (node.type as unknown) === 'Pressable' &&
      (node.props.accessibilityLabel === text ||
        node.findAll((child) => child.props.children === text).length > 0)
  );
const press = (renderer: ReactTestRenderer, text: string) =>
  act(async () => (buttons(renderer, text)[0]!.props as { onPress: () => void }).onPress());

describe('unreadable local storage', () => {
  it('erases only after a second, explicit tap', async () => {
    const { renderer, onStartFresh } = await render(true);

    await press(renderer, 'Start fresh on this phone');
    expect(onStartFresh).not.toHaveBeenCalled();
    await press(renderer, 'Delete and start fresh');

    expect(onStartFresh).toHaveBeenCalledOnce();
  });

  it('keeps the data when the runner backs out', async () => {
    const { renderer, onStartFresh } = await render(true);

    await press(renderer, 'Start fresh on this phone');
    await press(renderer, 'Keep my data');

    expect(buttons(renderer, 'Delete and start fresh')).toHaveLength(0);
    expect(onStartFresh).not.toHaveBeenCalled();
  });

  it('only offers another try when the key isn’t the problem', async () => {
    const { renderer, onRetry } = await render(false);

    expect(buttons(renderer, 'Start fresh on this phone')).toHaveLength(0);
    await press(renderer, 'Try again');
    expect(onRetry).toHaveBeenCalledOnce();
  });
});
