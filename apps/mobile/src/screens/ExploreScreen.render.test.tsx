import type { MyQuest, QuestSummary } from '@runsphere/contracts';
import React from 'react';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { beforeEach, describe, expect, it, vi } from 'vitest';

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('react-native', async () => {
  const React = await import('react');
  const native =
    (name: string) =>
    ({ children, ...props }: Record<string, unknown>) =>
      React.createElement(name as React.ElementType, props, children as React.ReactNode);
  return {
    FlatList: ({
      data,
      renderItem,
      ListHeaderComponent,
      ListEmptyComponent
    }: {
      data: readonly { quest: { id: string } }[];
      renderItem: (row: { item: unknown; index: number }) => React.ReactNode;
      ListHeaderComponent: React.ReactNode;
      ListEmptyComponent: React.ReactNode;
    }) =>
      React.createElement(
        'FlatList' as React.ElementType,
        null,
        ListHeaderComponent,
        data.length
          ? data.map((item, index) =>
              React.createElement(
                React.Fragment,
                { key: item.quest.id },
                renderItem({ item, index })
              )
            )
          : ListEmptyComponent
      ),
    Image: native('Image'),
    Platform: { OS: 'android', select: (options: Record<string, unknown>) => options.android },
    Pressable: native('Pressable'),
    ScrollView: native('ScrollView'),
    StyleSheet: { create: <T,>(styles: T) => styles, absoluteFill: {} },
    Text: native('Text'),
    View: native('View')
  };
});
vi.mock('react-native-reanimated', async () => {
  const React = await import('react');
  return {
    default: {
      View: ({ children }: { children?: React.ReactNode }) =>
        React.createElement('View' as React.ElementType, null, children)
    },
    cancelAnimation: vi.fn(),
    useAnimatedStyle: () => ({}),
    useSharedValue: (value: number) => ({ value }),
    withDelay: vi.fn(),
    withSpring: vi.fn()
  };
});
vi.mock('react-native-svg', () => ({
  default: () => null,
  Defs: () => null,
  LinearGradient: () => null,
  Rect: () => null,
  Stop: () => null
}));
vi.mock('../theme/theme', async () => (await import('../theme/theme-mock.js')).themeMock());
vi.mock('../components/Pressable', async () => ({
  Pressable: (await import('react-native')).Pressable
}));
vi.mock('../components/Text', async () => ({ Text: (await import('react-native')).Text }));
vi.mock('../components/Icon', () => ({ Icon: () => null }));
vi.mock('../components/Chevron', () => ({ Chevron: () => null }));
vi.mock('../components/GlowEdge', () => ({ GlowEdge: () => null }));
vi.mock('../components/LoopCallout', () => ({ LoopCallout: () => null }));
vi.mock('../components/useLoopGuidance', () => ({
  useLoopGuidance: () => ({ cue: undefined, dismiss: vi.fn() })
}));
vi.mock('../components/CrewMascot', async () => {
  const React = await import('react');
  return {
    CrewMascot: ({ character }: { character: string }) =>
      React.createElement('CrewMascot' as React.ElementType, { character })
  };
});
vi.mock('../components/MovingMascot', async () => {
  const React = await import('react');
  return {
    MovingMascot: ({ character }: { character: string }) =>
      React.createElement('MovingMascot' as React.ElementType, { character })
  };
});
vi.mock('../quest-assets', () => ({
  questBackdropArt: { violet: 'violet', ocean: 'ocean', sunset: 'sunset', garden: 'garden' }
}));
vi.mock('./dashboard-preview', () => ({ dashboardPreviewEnabled: false, previewTurfQuests: [] }));

const { ExploreScreen } = await import('./ExploreScreen.js');

const quest = (id: string, extra: Partial<QuestSummary> = {}): QuestSummary => ({
  id,
  title: `Quest ${id}`,
  distanceMeters: 2000,
  estimatedActiveMinutes: 14,
  accessibility: 'step-free',
  openHours: { timezone: 'Asia/Kolkata', schedule: 'Daily', status: 'open' },
  checkpointCount: 3,
  ...extra
});
const catalog = [
  quest('a', { picturePath: '/v1/quests/a/picture/1' }),
  quest('b', { mascot: 'zuri' }),
  quest('c', { estimatedActiveMinutes: 45, accessibility: 'steps' as never })
];
const api = {
  listQuests: vi.fn(),
  listMyQuests: vi.fn(),
  questPictureUrl: (item: QuestSummary) =>
    item.picturePath && `https://api.example.test${item.picturePath}`
};

const texts = (node: ReactTestInstance) =>
  node
    .findAll((child) => (child.type as unknown) === 'Text')
    .map((child) => [child.props.children].flat().join(''));
const cards = (renderer: ReactTestRenderer) =>
  renderer.root.findAll(
    (node) =>
      (node.type as unknown) === 'Pressable' && node.props.accessibilityHint === 'Opens the quest'
  );
const press = async (renderer: ReactTestRenderer, label: string) =>
  act(async () => {
    renderer.root
      .findAll(
        (node) =>
          (node.type as unknown) === 'Pressable' &&
          (node.props.accessibilityLabel === label || texts(node).includes(label))
      )[0]!
      .props.onPress();
  });
const show = async (props: Record<string, unknown> = {}) => {
  let renderer!: ReactTestRenderer;
  await act(async () => {
    renderer = create(
      <ExploreScreen
        api={api as never}
        onSelectQuest={vi.fn()}
        onStart={vi.fn()}
        onBack={vi.fn()}
        onSessionExpired={vi.fn()}
        {...props}
      />
    );
  });
  return renderer;
};

describe('the quest list (ADR-0037)', () => {
  beforeEach(() => {
    api.listQuests.mockReset().mockResolvedValue(catalog);
    api.listMyQuests.mockReset().mockResolvedValue([]);
  });

  it('gives each quest its own picture or a backdrop, and staff’s mascot', async () => {
    const renderer = await show();
    const [a, b] = cards(renderer);
    const picture = (card: ReactTestInstance) =>
      card.find((node) => (node.type as unknown) === 'Image').props;
    expect(picture(a!).source).toEqual({ uri: 'https://api.example.test/v1/quests/a/picture/1' });
    expect(picture(b!).source).toEqual(expect.any(String));
    expect(b!.find((node) => (node.type as unknown) === 'CrewMascot').props.character).toBe('zuri');

    // A picture that doesn't load is replaced, never left as a hole.
    await act(async () => picture(a!).onError());
    expect(picture(cards(renderer)[0]!).source).toEqual(expect.any(String));
  });

  it('puts the quest you’re on first, moving, and opens the one you tap', async () => {
    const mine: MyQuest = {
      questId: 'b',
      title: 'Quest b',
      status: 'accepted',
      acceptedAt: '2027-01-01T00:00:00.000Z'
    };
    api.listMyQuests.mockResolvedValue([mine]);
    const onSelectQuest = vi.fn();
    const renderer = await show({ onSelectQuest });
    const [first, second] = cards(renderer);
    expect(texts(first!)).toEqual(['You’re on it', 'Quest b', '2.0 km · 3 stops']);
    expect(first!.findAll((node) => (node.type as unknown) === 'MovingMascot')).toHaveLength(1);
    expect(second!.findAll((node) => (node.type as unknown) === 'MovingMascot')).toHaveLength(0);
    await act(async () => first!.props.onPress());
    expect(onSelectQuest).toHaveBeenCalledWith(catalog[1]);
  });

  it('still lists quests when your own can’t be read', async () => {
    api.listMyQuests.mockRejectedValue(new Error('offline'));
    expect(cards(await show())).toHaveLength(3);
  });

  it('filters, and offers the way back when nothing matches', async () => {
    api.listQuests.mockResolvedValue([catalog[2]!]);
    const renderer = await show();
    await press(renderer, 'Under 30 min');
    expect(cards(renderer)).toHaveLength(0);
    expect(texts(renderer.root)).toContain('No quests match');
    await press(renderer, 'Show all');
    expect(cards(renderer)).toHaveLength(1);
  });
});
