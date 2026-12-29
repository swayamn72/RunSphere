import React from 'react';

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { darkTokens, lightTokens } from '@runsphere/ui';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProfileTrainingView } from './profile-training-model';

const scheme = vi.hoisted(() => ({ current: 'dark' as 'light' | 'dark' }));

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
vi.mock('react-native-svg', async () => {
  const React = await import('react');
  const native =
    (name: string) =>
    ({ children, ...props }: Record<string, unknown>) =>
      React.createElement(name as React.ElementType, props, children as React.ReactNode);
  return { default: native('Svg'), Path: native('Path') };
});
vi.mock('../theme/theme', async () => {
  const { themeMock } = await import('../theme/theme-mock.js');
  return { useAppTheme: () => themeMock(scheme.current).useAppTheme() };
});

vi.mock('../components/HeroFill', () => ({ HeroFill: () => null }));

const { ProfileTraining } = await import('./ProfileTraining');

const view: ProfileTrainingView = {
  distance: '46.0 km',
  runs: '11 runs',
  pace: '5:24 /km avg',
  best5k: '24:38',
  empty: false,
  weeks: [
    { label: 'Nov 16', km: 8, value: '8' },
    { label: 'Nov 23', km: 12, value: '12' },
    { label: 'Nov 30', km: 10, value: '10' },
    { label: 'Dec 7', km: 16, value: '16' }
  ]
};

const render = (props: Partial<React.ComponentProps<typeof ProfileTraining>> = {}) => {
  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = create(
      <ProfileTraining
        view={view}
        windowWeeks={4}
        onWindowChange={vi.fn()}
        turfPoints="840"
        loading={false}
        onRetry={vi.fn()}
        {...props}
      />
    );
  });
  return renderer;
};

const flatten = (style: unknown): Record<string, unknown> =>
  Array.isArray(style)
    ? Object.assign({}, ...style.map(flatten))
    : ((style || {}) as Record<string, unknown>);

/** Host elements only, so a wrapper and what it draws don't count twice. */
const hosts = (renderer: ReactTestRenderer, match: (node: ReactTestInstance) => boolean) =>
  renderer.root.findAll((node) => typeof node.type === 'string' && match(node));
const texts = (renderer: ReactTestRenderer) =>
  hosts(renderer, (node) => (node.type as string) === 'Text').map((node) =>
    [node.props.children].flat().join('')
  );
const byTestId = (renderer: ReactTestRenderer, testID: string) =>
  hosts(renderer, (node) => node.props.testID === testID);
const labels = (renderer: ReactTestRenderer) =>
  hosts(renderer, (node) => typeof node.props.accessibilityLabel === 'string').map(
    (node) => node.props.accessibilityLabel as string
  );
const press = (renderer: ReactTestRenderer, label: string) => {
  const target = hosts(
    renderer,
    (node) => (node.type as string) === 'Pressable' && node.props.accessibilityLabel === label
  )[0];
  if (!target) throw new Error(`No button labelled ${label}`);
  act(() => target.props.onPress());
};

describe('ProfileTraining', () => {
  beforeEach(() => {
    scheme.current = 'dark';
  });

  it('shows the figures and a bar for each week, oldest first', () => {
    const renderer = render();
    expect(texts(renderer)).toEqual([
      'Training',
      '46.0 km',
      'Last 4 weeks',
      '0',
      '4',
      '8',
      '12',
      '16',
      '20',
      '8',
      '12',
      '10',
      '16',
      'Nov 16',
      'Nov 23',
      'Nov 30',
      'Dec 7',
      '11 runs',
      '5:24 /km avg',
      'Best 5K',
      '24:38',
      'Turf points',
      '840'
    ]);
    expect(byTestId(renderer, 'training-grid-line')).toHaveLength(6);
    const heights = byTestId(renderer, 'training-bar').map(
      (bar) => flatten(bar.props.style).height as number
    );
    const tallest = heights[3] ?? 0;
    [0.5, 0.75, 0.625, 1].forEach((ratio, i) => expect(heights[i]! / tallest).toBeCloseTo(ratio));
    expect(labels(renderer)).toContain(
      'Distance by week, oldest first. Nov 16, 8 km. Nov 23, 12 km. Nov 30, 10 km. Dec 7, 16 km.'
    );
  });

  it.each([
    ['dark', darkTokens],
    ['light', lightTokens]
  ] as const)('marks only the latest week in lime on %s', (name, tokens) => {
    scheme.current = name;
    const renderer = render();
    const bars = byTestId(renderer, 'training-bar').map((bar) => flatten(bar.props.style));
    expect(bars.map((bar) => bar.backgroundColor === tokens.brand.lime)).toEqual([
      false,
      false,
      false,
      true
    ]);
    // Lime alone can't be seen on a white card.
    expect(bars[3]?.borderColor).toBe(name === 'light' ? tokens.text.accent : undefined);

    const turf = hosts(renderer, (node) => node.props.accessibilityLabel === 'Turf points, 840')[0];
    expect(flatten(turf?.props.style).backgroundColor).toBe(tokens.brand.lime);
    const ink = turf?.findAll((node) => (node.type as unknown) === 'Text') ?? [];
    expect(ink.map((node) => flatten(node.props.style).color)).toEqual([
      tokens.text.onSelected,
      tokens.text.onSelected
    ]);
  });

  it('changes the period from the inline choices, then closes them', () => {
    const onWindowChange = vi.fn();
    const renderer = render({ onWindowChange });
    const radios = () => hosts(renderer, (node) => node.props.accessibilityRole === 'radio');
    expect(radios()).toHaveLength(0);

    press(renderer, 'Training period, Last 4 weeks');
    expect(radios().map((node) => node.props.accessibilityLabel)).toEqual([
      'Last 4 weeks',
      'Last 8 weeks',
      'Last 12 weeks'
    ]);
    expect(radios().map((node) => node.props.accessibilityState.checked)).toEqual([
      true,
      false,
      false
    ]);

    press(renderer, 'Last 8 weeks');
    expect(onWindowChange).toHaveBeenCalledExactlyOnceWith(8);
    expect(radios()).toHaveLength(0);

    press(renderer, 'Training period, Last 4 weeks');
    press(renderer, 'Last 4 weeks');
    expect(onWindowChange).toHaveBeenCalledOnce();
  });

  it.each([
    [8, ['W2', 'W4', 'W6', 'W8'], 8],
    [12, ['W3', 'W6', 'W9', 'W12'], 6]
  ] as const)('thins the text over %i weeks but reads every week out', (count, dates, values) => {
    const weeks = Array.from({ length: count }, (_, index) => ({
      label: `W${index + 1}`,
      km: index + 1,
      value: `${index + 1}.5`
    }));
    const renderer = render({ windowWeeks: count, view: { ...view, weeks } });
    const shown = texts(renderer);
    expect(shown.filter((text) => /^W\d+$/.test(text))).toEqual(dates);
    expect(shown.filter((text) => /^\d+\.5$/.test(text))).toHaveLength(values);
    expect(shown).toContain(`${count}.5`);
    expect(byTestId(renderer, 'training-bar')).toHaveLength(count);
    const summary = labels(renderer).find((label) => label.startsWith('Distance by week'));
    for (const week of weeks) expect(summary).toContain(`${week.label}, ${week.value} km`);
  });

  it('draws no bar for a week without distance', () => {
    const weeks = view.weeks.map((week, index) =>
      index === 1 ? { ...week, km: 0, value: '0' } : week
    );
    const renderer = render({ view: { ...view, weeks } });
    expect(byTestId(renderer, 'training-bar')).toHaveLength(3);
    expect(labels(renderer).join(' ')).toContain('Nov 23, 0 km');
  });

  it.each([
    ['no weeks', []],
    ['weeks of zero', view.weeks.map((week) => ({ ...week, km: 0, value: '0' }))]
  ])('says the chart is empty for %s, with no bars', (_name, weeks) => {
    const renderer = render({
      view: { distance: '0.0 km', runs: '—', pace: '—', best5k: '—', empty: false, weeks }
    });
    expect(byTestId(renderer, 'training-bar')).toHaveLength(0);
    expect(texts(renderer)).toContain('No distance recorded for these weeks.');
    expect(labels(renderer)).toEqual(
      expect.arrayContaining(['No runs to show yet', 'No average pace yet', 'Best 5K, no time yet'])
    );
  });

  it('shrinks to one inviting line when there are no runs in the window', () => {
    const renderer = render({
      view: {
        distance: '0.0 km',
        runs: '0 runs',
        pace: '—',
        best5k: '—',
        empty: true,
        weeks: view.weeks.map((week) => ({ ...week, km: 0, value: '0' }))
      }
    });
    expect(texts(renderer)).toContain('Your weekly distance shows up here after a run.');
    expect(texts(renderer)).not.toContain('No distance recorded for these weeks.');
    // No footer of zeros and dashes, and no lone dash for the best 5K.
    expect(texts(renderer)).not.toContain('0 runs');
    expect(texts(renderer)).toContain('No 5K yet');
    expect(texts(renderer)).not.toContain('—');
  });

  it('shows a busy placeholder on the first load and keeps figures on later ones', () => {
    const first = render({ view: undefined, loading: true });
    expect(labels(first)).toContain('Loading training');
    expect(texts(first)).not.toContain('Try again');

    const later = render({ loading: true });
    expect(labels(later)).not.toContain('Loading training');
    expect(texts(later)).toContain('46.0 km');
    expect(hosts(later, (node) => node.props.accessibilityState?.busy === true)).toHaveLength(1);
  });

  it('offers a retry when training could not load, and still shows Turf points', () => {
    const onRetry = vi.fn();
    const renderer = render({ view: undefined, onRetry });
    expect(texts(renderer)).toContain('840');
    expect(labels(renderer)).toContain('Best 5K, not available right now');
    press(renderer, 'Try again');
    expect(onRetry).toHaveBeenCalledOnce();
  });

  it('says Turf points are unavailable instead of inventing a zero', () => {
    const renderer = render({ turfPoints: undefined });
    expect(labels(renderer)).toContain('Turf points, not available right now');
    expect(texts(renderer).at(-1)).toBe('—');
  });
});
