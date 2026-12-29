import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { describe, expect, it, vi } from 'vitest';
import type { AchievementStatus } from '@runsphere/contracts';

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('react-native', async () => {
  const React = await import('react');
  const native =
    (name: string) =>
    ({ children, ...props }: Record<string, unknown>) =>
      React.createElement(name as React.ElementType, props, children as React.ReactNode);
  return { Pressable: native('Pressable'), Text: native('Text'), View: native('View') };
});
vi.mock('../components/Text', async () => {
  const React = await import('react');
  return {
    Text: ({ children }: { children?: React.ReactNode }) =>
      React.createElement('Text' as React.ElementType, {}, children)
  };
});
vi.mock('../components/styles', () => ({ useAppStyles: () => new Proxy({}, { get: () => ({}) }) }));
vi.mock('../theme/theme', () => ({
  useAppTheme: () => ({ tokens: { text: { onSelected: 'ink' } } })
}));
vi.mock('../components/primitives', () => ({ BackHeader: () => null }));
vi.mock('../components/ProgressionArtwork', () => ({ AchievementArt: () => null }));
vi.mock('../components/Icon', async () => {
  const React = await import('react');
  return {
    Icon: ({ name }: { name: string }) => React.createElement('Icon' as React.ElementType, { name })
  };
});

const { AchievementsScreen } = await import('./AchievementsScreen.js');

const achievement = (overrides: Partial<AchievementStatus>): AchievementStatus => ({
  key: 'first_steps',
  ruleVersion: '2026-08',
  title: 'First Steps',
  description: 'Finish your first run.',
  rewardXp: 0,
  earned: false,
  ...overrides
});

const render = async (achievements: readonly AchievementStatus[]): Promise<ReactTestRenderer> => {
  let renderer!: ReactTestRenderer;
  const api = { getAchievements: vi.fn(async () => achievements), syncAchievements: vi.fn() };
  await act(async () => {
    renderer = create(
      <AchievementsScreen api={api as never} onBack={vi.fn()} onSessionExpired={vi.fn()} />
    );
  });
  return renderer;
};

const all = (renderer: ReactTestRenderer, type: string) =>
  renderer.root.findAll((node) => (node.type as unknown) === type);
const bars = (renderer: ReactTestRenderer) =>
  all(renderer, 'View').filter((node) => node.props.accessibilityRole === 'progressbar');

describe('Achievements', () => {
  it('shows the earned share on the bar and ticks only what is earned', async () => {
    const renderer = await render([
      achievement({ earned: true, awardedAt: '2026-12-01T06:00:00.000Z' }),
      achievement({ key: 'level_three', title: 'Level Three' })
    ]);
    expect(bars(renderer)[0]?.props.accessibilityValue).toEqual({ min: 0, max: 100, now: 50 });
    const cards = all(renderer, 'View').filter((node) => node.props.accessible);
    expect(
      cards.map((card) => [
        card.props.accessibilityLabel,
        card.findAll((node) => (node.type as unknown) === 'Icon').length
      ])
    ).toEqual([
      ['First Steps. Earned 1 Dec 2026.', 1],
      ['Level Three. Reach level 3. Locked.', 0]
    ]);
  });

  it('shows no bar when nothing is published', async () => {
    expect(bars(await render([]))).toHaveLength(0);
  });
});
