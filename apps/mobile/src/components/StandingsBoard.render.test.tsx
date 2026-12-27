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
vi.mock('./styles', () => ({ useAppStyles: () => new Proxy({}, { get: () => ({}) }) }));
vi.mock('../theme/theme', async () => (await import('../theme/theme-mock.js')).themeMock());

const { StandingsBoard } = await import('./StandingsBoard.js');

const row = (rank: number, isSelf = false) => ({
  accountId: `runner-${rank}`,
  rank,
  displayName: `Runner${rank} Last`,
  nameLabel: `Runner${rank} Last${isSelf ? ' (you)' : ''}`,
  avatarKey: 'loop-1',
  minutesLabel: `${100 - rank} min`,
  isSelf,
  accessibilityLabel: `Rank ${rank}`
});
const labels = (count: number) => {
  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = create(
      <StandingsBoard rows={Array.from({ length: count }, (_, i) => row(i + 1, i === 1))} />
    );
  });
  return {
    read: renderer.root
      .findAll((node) => (node.type as unknown) === 'View' && node.props.accessibilityLabel)
      .map((node) => node.props.accessibilityLabel as string),
    text: JSON.stringify(renderer.toJSON())
  };
};

describe('the standings board', () => {
  it('reads out every runner exactly once, podium or not', () => {
    for (const count of [0, 1, 2, 3, 6])
      expect(labels(count).read.sort()).toEqual(
        Array.from({ length: count }, (_, i) => `Rank ${i + 1}`)
      );
  });

  it('stands the first three on a podium, with you named as you', () => {
    expect(labels(2).text).toContain('Runner1 Last');
    const three = labels(3).text;
    expect(three).toContain('"You"');
    expect(three).not.toContain('Runner1 Last');
  });
});
