import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { describe, expect, it, vi } from 'vitest';
import type { RunLogItem } from '@runsphere/contracts';
import type { MobileApiClient } from '../api-client';
import { createProfileCache } from './profile-cache';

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
    ActivityIndicator: native('ActivityIndicator'),
    Pressable: native('Pressable'),
    Text: native('Text'),
    View: native('View')
  };
});
vi.mock('../components/styles', () => ({ useAppStyles: () => new Proxy({}, { get: () => ({}) }) }));
vi.mock('../theme/theme', () => ({
  useAppTheme: () => ({
    tokens: {
      action: { primary: 'action' },
      border: { subtle: 'border' },
      status: { success: 'success' },
      text: { primary: 'text', accent: 'accent' }
    }
  })
}));

const { RunLogSection } = await import('./RunLogSection.js');

const run = (id: string, startedOn: string): RunLogItem => ({
  id,
  startedOn,
  distanceMeters: 5_000,
  durationSeconds: 1_500,
  movingSeconds: 1_500,
  paceSecondsPerKm: 300,
  elevationGainMeters: null,
  runMode: 'free',
  result: {},
  route: [
    [
      [0, 0],
      [0.001, 0.001]
    ]
  ]
});

type Node = ReactTestRenderer['root'];
const nodeTexts = (root: Node) =>
  root
    .findAll((node) => (node.type as unknown) === 'Text')
    .map((node) => [node.props.children].flat().join(''));
const texts = (renderer: ReactTestRenderer) => nodeTexts(renderer.root);

const mount = async (element: React.ReactElement) => {
  let renderer!: ReactTestRenderer;
  await act(async () => {
    renderer = create(element);
  });
  return renderer;
};

describe('run log section (M9 9.15)', () => {
  it('shows cards by week with a drawn route, and loads more on request', async () => {
    const load = vi
      .fn()
      .mockResolvedValueOnce({
        data: [run('a', '2026-11-17'), run('b', '2026-11-03')],
        nextCursor: 'next'
      })
      .mockResolvedValueOnce({ data: [run('c', '2026-10-01')], nextCursor: null });
    const opened: string[] = [];
    const renderer = await mount(
      <RunLogSection load={load} owner onOpenRun={(item) => opened.push(item.id)} />
    );
    const shown = texts(renderer);
    expect(shown).toEqual(
      expect.arrayContaining(['Runs', 'Tue 17 Nov · FREE RUN', '5.00 km · 25:00'])
    );
    expect(renderer.root.findAll((node) => (node.type as unknown) === 'Path')).toHaveLength(2);
    expect(
      shown.filter((line) => line.startsWith('WEEK OF') || line.endsWith('WEEK'))
    ).toHaveLength(2);

    const more = renderer.root.find(
      (node) => (node.type as unknown) === 'Pressable' && nodeTexts(node).includes('Show more')
    );
    await act(async () => {
      more.props.onPress();
    });
    expect(load).toHaveBeenLastCalledWith('next');
    expect(texts(renderer)).toContain('Thu 1 Oct · FREE RUN');
    expect(texts(renderer)).not.toContain('Show more');

    const card = renderer.root.find(
      (node) =>
        (node.type as unknown) === 'Pressable' &&
        String(node.props.accessibilityLabel).startsWith('Tue 17 Nov')
    );
    await act(async () => {
      card.props.onPress();
    });
    // Not laid out in a test renderer, so there is no rectangle to grow from.
    expect(opened).toEqual(['a']);
  });

  it('shows a spinner and disables the button while more runs load', async () => {
    let finish!: (page: { data: RunLogItem[]; nextCursor: string | null }) => void;
    const nextPage = new Promise<{ data: RunLogItem[]; nextCursor: string | null }>((resolve) => {
      finish = resolve;
    });
    const load = vi
      .fn()
      .mockResolvedValueOnce({ data: [run('a', '2026-11-17')], nextCursor: 'next' })
      .mockReturnValueOnce(nextPage);
    const renderer = await mount(<RunLogSection load={load} owner />);
    const button = renderer.root.find(
      (node) =>
        (node.type as unknown) === 'Pressable' && node.props.accessibilityLabel === 'Show more runs'
    );
    await act(async () => {
      button.props.onPress();
    });
    expect(
      renderer.root.findAll((node) => (node.type as unknown) === 'ActivityIndicator')
    ).toHaveLength(1);
    const loading = renderer.root.find(
      (node) =>
        (node.type as unknown) === 'Pressable' &&
        node.props.accessibilityLabel === 'Loading more runs'
    );
    expect(loading.props.accessibilityState).toEqual({ disabled: true, busy: true });
    expect(
      texts(renderer).some((line) => line.startsWith('5.00 km') && line.endsWith('25:00'))
    ).toBe(true);
    await act(async () => {
      finish({ data: [run('b', '2026-10-01')], nextCursor: null });
      await nextPage;
    });
    expect(
      renderer.root.findAll((node) => (node.type as unknown) === 'ActivityIndicator')
    ).toHaveLength(0);
    expect(
      texts(renderer).some((line) => line.startsWith('Thu 1 Oct') && line.endsWith('FREE RUN'))
    ).toBe(true);
  });

  it('drops every page when a bulk delete lands while showing, late pages too (B128)', async () => {
    let finish!: (page: { data: RunLogItem[]; nextCursor: string | null }) => void;
    const olderPage = new Promise<{ data: RunLogItem[]; nextCursor: string | null }>((resolve) => {
      finish = resolve;
    });
    const getRunLog = vi
      .fn()
      .mockResolvedValueOnce({ data: [run('a', '2026-11-17')], nextCursor: 'next' })
      .mockReturnValueOnce(olderPage)
      .mockResolvedValueOnce({ data: [run('c', '2026-10-01')], nextCursor: null });
    const cache = createProfileCache({ getRunLog } as unknown as MobileApiClient);
    const load = (cursor?: string) => (cursor ? getRunLog(cursor) : cache.runs.load());
    const renderer = await mount(
      <RunLogSection load={load} onCleared={cache.runs.onCleared} owner />
    );
    // Only a clear reloads: a single delete takes its own card out.
    await act(async () => cache.runs.invalidate());
    expect(getRunLog).toHaveBeenCalledTimes(1);
    await act(async () => {
      renderer.root
        .find(
          (node) =>
            (node.type as unknown) === 'Pressable' &&
            node.props.accessibilityLabel === 'Show more runs'
        )
        .props.onPress();
    });

    await act(async () => cache.runs.invalidate(true));
    expect(texts(renderer)).toContain('Thu 1 Oct · FREE RUN');
    expect(texts(renderer)).not.toContain('Tue 17 Nov · FREE RUN');
    await act(async () => {
      finish({ data: [run('b', '2026-11-03')], nextCursor: null });
      await olderPage;
    });
    expect(texts(renderer)).not.toContain('Tue 3 Nov · FREE RUN');

    await act(async () => renderer.unmount());
    cache.runs.invalidate(true);
    expect(getRunLog).toHaveBeenCalledTimes(3);
  });

  it('loads again when a watch import lands while showing, ignoring the older answer (B128)', async () => {
    type Page = { data: RunLogItem[]; nextCursor: string | null };
    let finish!: (page: Page) => void;
    const before = new Promise<Page>((resolve) => {
      finish = resolve;
    });
    const getRunLog = vi
      .fn()
      .mockReturnValueOnce(before)
      .mockResolvedValueOnce({
        data: [run('watch', '2026-11-17'), run('phone', '2026-11-03')],
        nextCursor: null
      });
    const cache = createProfileCache({ getRunLog } as unknown as MobileApiClient);
    const renderer = await mount(
      <RunLogSection load={cache.runs.load} onCleared={cache.runs.onCleared} owner />
    );
    expect(getRunLog).toHaveBeenCalledTimes(1);

    await act(async () => cache.runs.invalidate(true));
    expect(getRunLog).toHaveBeenCalledTimes(2);
    expect(texts(renderer)).toContain('Tue 17 Nov · FREE RUN');
    await act(async () => {
      finish({ data: [run('phone', '2026-11-03')], nextCursor: null });
      await before;
    });
    expect(texts(renderer)).toContain('Tue 17 Nov · FREE RUN');
    expect(texts(renderer)).toContain('Tue 3 Nov · FREE RUN');
  });

  it('says when someone keeps their runs to themselves, and when yours are empty', async () => {
    const hidden = await mount(
      <RunLogSection
        load={async () => ({ visible: false, data: [], nextCursor: null })}
        owner={false}
      />
    );
    expect(texts(hidden)).toContain('Runs are private.');
    expect(texts(hidden)).not.toContain('Runs');
    const empty = await mount(
      <RunLogSection load={async () => ({ data: [], nextCursor: null })} owner />
    );
    expect(texts(empty)).toContain('No runs yet.');
  });

  it('gives an empty log of your own one action, when the host offers one', async () => {
    const onPress = vi.fn();
    const renderer = await mount(
      <RunLogSection
        load={async () => ({ data: [], nextCursor: null })}
        owner
        preview
        emptyAction={{ label: 'Start your first run', onPress }}
      />
    );
    expect(texts(renderer)).toContain('No runs yet.');
    const [button] = renderer.root.findAll(
      (node) =>
        typeof node.type === 'string' &&
        node.props.accessibilityRole === 'button' &&
        typeof node.props.onPress === 'function' &&
        JSON.stringify(nodeTexts(node)).includes('Start your first run')
    );
    expect(button).toBeDefined();
    await act(async () => button!.props.onPress());
    expect(onPress).toHaveBeenCalledOnce();
  });

  it('offers a retry when the runs could not load', async () => {
    const load = vi
      .fn()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({ data: [run('a', '2026-11-17')], nextCursor: null });
    const renderer = await mount(<RunLogSection load={load} owner />);
    const retry = renderer.root.find(
      (node) =>
        (node.type as unknown) === 'Pressable' &&
        nodeTexts(node).some((line) => line.endsWith('Tap to try again.'))
    );
    await act(async () => {
      retry.props.onPress();
    });
    expect(texts(renderer)).toContain('5.00 km · 25:00');
  });

  it('opens on the latest run and expands the full log by week', async () => {
    const days = [
      '2026-11-17',
      '2026-11-16',
      '2026-11-12',
      '2026-11-10',
      '2026-11-05',
      '2026-11-03'
    ];
    const load = vi
      .fn()
      .mockResolvedValueOnce({
        data: days.slice(0, 5).map((day, index) => run(`r${index}`, day)),
        nextCursor: 'next'
      })
      .mockResolvedValueOnce({ data: [run('r5', days[5]!)], nextCursor: null });
    const renderer = await mount(<RunLogSection load={load} owner preview />);
    const shown = texts(renderer);
    expect(shown).toContain('Latest run');
    expect(shown).not.toContain('Runs');
    expect(shown.filter((line) => line.endsWith('WEEK') || line.startsWith('WEEK OF'))).toEqual([]);
    expect(renderer.root.findAll((node) => (node.type as unknown) === 'Path')).toHaveLength(1);
    expect(shown).not.toContain('Show more');
    expect(shown).not.toContain('Add a run from a file');

    const seeMore = renderer.root.find(
      (node) => (node.type as unknown) === 'Pressable' && nodeTexts(node).includes('Run log')
    );
    await act(async () => {
      seeMore.props.onPress();
    });
    expect(load).toHaveBeenLastCalledWith('next');
    expect(renderer.root.findAll((node) => (node.type as unknown) === 'Path')).toHaveLength(6);
    expect(texts(renderer)).not.toContain('Run log');
  });

  it('shows a spinner after Run log until the next runs arrive', async () => {
    let finish!: (page: { data: RunLogItem[]; nextCursor: string | null }) => void;
    const nextPage = new Promise<{ data: RunLogItem[]; nextCursor: string | null }>((resolve) => {
      finish = resolve;
    });
    const load = vi
      .fn()
      .mockResolvedValueOnce({
        data: ['a', 'b', 'c', 'd', 'e'].map((id) => run(id, '2026-11-17')),
        nextCursor: 'next'
      })
      .mockReturnValueOnce(nextPage);
    const renderer = await mount(<RunLogSection load={load} owner preview />);
    const spinners = () =>
      renderer.root.findAll((node) => (node.type as unknown) === 'ActivityIndicator');
    expect(spinners()).toHaveLength(0);

    await act(async () => {
      renderer.root
        .find(
          (node) => (node.type as unknown) === 'Pressable' && nodeTexts(node).includes('Run log')
        )
        .props.onPress();
    });
    expect(spinners()).toHaveLength(1);
    const busy = renderer.root.find(
      (node) =>
        (node.type as unknown) === 'Pressable' &&
        node.props.accessibilityLabel === 'Loading more runs'
    );
    expect(busy.props.accessibilityState).toEqual({ disabled: true, busy: true });

    await act(async () => {
      finish({ data: [run('f', '2026-10-01')], nextCursor: null });
      await nextPage;
    });
    expect(spinners()).toHaveLength(0);
    expect(renderer.root.findAll((node) => (node.type as unknown) === 'Path')).toHaveLength(6);
  });

  it('shows one thumbnail with access to every other run, even without a cursor', async () => {
    const six = await mount(
      <RunLogSection
        load={async () => ({
          data: ['a', 'b', 'c', 'd', 'e', 'f'].map((id) => run(id, '2026-11-17')),
          nextCursor: null
        })}
        owner
        preview
      />
    );
    expect(six.root.findAll((node) => (node.type as unknown) === 'Path')).toHaveLength(1);
    expect(texts(six)).toContain('Run log');
    const press = (title: string) =>
      six.root
        .find((node) => (node.type as unknown) === 'Pressable' && nodeTexts(node).includes(title))
        .props.onPress();
    await act(async () => {
      press('Run log');
    });
    expect(six.root.findAll((node) => (node.type as unknown) === 'Path')).toHaveLength(6);
    await act(async () => {
      press('Show latest');
    });
    expect(six.root.findAll((node) => (node.type as unknown) === 'Path')).toHaveLength(1);
    const single = await mount(
      <RunLogSection
        load={async () => ({
          data: [run('a', '2026-11-17')],
          nextCursor: null
        })}
        owner
        preview
      />
    );
    expect(texts(single)).not.toContain('Run log');
  });
});
