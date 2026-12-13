import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { contrastRatio, radius, semanticTokens } from '@runsphere/ui';
import { tutorialTargets } from '../tutorial-targets.js';
import type { Tab } from './types.js';

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const theme = vi.hoisted(() => ({ scheme: 'light' as 'light' | 'dark' }));

vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 42, bottom: 24, left: 0, right: 0 })
}));
vi.mock('react-native', async () => {
  const React = await import('react');
  const native =
    (name: string) =>
    ({ children, ...props }: Record<string, unknown>) =>
      React.createElement(name as React.ElementType, props, children as React.ReactNode);
  const listener = () => ({ remove: () => undefined });
  return {
    Dimensions: { addEventListener: listener },
    Keyboard: { addListener: listener },
    Pressable: native('Pressable'),
    StyleSheet: { create: <T,>(styles: T) => styles, hairlineWidth: 1 },
    Text: native('Text'),
    View: React.forwardRef((props: Record<string, unknown>, ref) =>
      React.createElement('View', { ...props, ref }, props.children as React.ReactNode)
    )
  };
});
vi.mock('../theme/theme', async () => {
  const { themeMock } = await import('../theme/theme-mock.js');
  return { useAppTheme: () => themeMock(theme.scheme).useAppTheme() };
});

const { TabBar } = await import('./TabBar.js');

type Node = ReactTestRenderer['root'];
const hosts = (root: Node, type: string) => root.findAll((node) => (node.type as unknown) === type);
const styleOf = (node: Node) =>
  Object.assign({}, ...[node.props.style].flat(3)) as Record<string, unknown>;

let renderer: ReactTestRenderer | undefined;
const render = async (activeTab: Tab = 'Home') => {
  const onChange = vi.fn();
  const onStartRun = vi.fn();
  await act(async () => {
    renderer = create(
      <TabBar activeTab={activeTab} onChange={onChange} onStartRun={onStartRun} />,
      {
        createNodeMock: () => ({
          measureInWindow: (report: (x: number, y: number, w: number, h: number) => void) =>
            report(174, 720, 52, 52)
        })
      }
    );
  });
  const root = renderer!.root;
  const run = hosts(root, 'Pressable').find(
    (node) => node.props.accessibilityLabel === 'Start run'
  )!;
  return { root, run, onChange, onStartRun };
};

afterEach(async () => {
  await act(async () => renderer?.unmount());
  renderer = undefined;
});

describe('bottom bar', () => {
  it('puts one Start run button between two pairs of tabs', async () => {
    const { root } = await render('Map');
    expect(
      hosts(root, 'Pressable').map((node) => [
        node.props.accessibilityRole,
        node.props.accessibilityLabel
      ])
    ).toEqual([
      ['tab', 'Home'],
      ['tab', 'Map'],
      ['button', 'Start run'],
      ['tab', 'Social'],
      ['tab', 'Profile']
    ]);
    const selected = hosts(root, 'Pressable').filter(
      (node) => node.props.accessibilityState?.selected
    );
    expect(selected.map((node) => node.props.accessibilityLabel)).toEqual(['Map']);
  });

  it('starts a run without changing tab, and changes tab without starting a run', async () => {
    const { root, run, onChange, onStartRun } = await render();
    await act(async () => run.props.onPress());
    expect(onStartRun).toHaveBeenCalledTimes(1);
    expect(onChange).not.toHaveBeenCalled();

    for (const tab of hosts(root, 'Pressable').filter((node) => node !== run))
      await act(async () => tab.props.onPress());
    expect(onChange.mock.calls).toEqual([['Home'], ['Map'], ['Social'], ['Profile']]);
    expect(onStartRun).toHaveBeenCalledTimes(1);
  });

  it.each(['light', 'dark'] as const)(
    'draws Run as a lime circle with a dark runner in the %s theme',
    async (scheme) => {
      theme.scheme = scheme;
      const { run } = await render();
      const tokens = semanticTokens[scheme];
      const circle = hosts(run, 'View')
        .map(styleOf)
        .find((style) => style.borderRadius === radius.pill)!;
      expect(circle.backgroundColor).toBe(tokens.brand.lime);
      expect(circle.width).toBe(circle.height);
      expect(circle.width).toBeGreaterThanOrEqual(48);
      const ink = hosts(run, 'Path')[0]!.props.stroke as string;
      expect(ink).toBe(tokens.text.onSelected);
      expect(contrastRatio(ink, tokens.brand.lime)).toBeGreaterThanOrEqual(4.5);
    }
  );

  it('reports every bar button to the tour, Run included', async () => {
    const { root } = await render();
    await act(async () => {
      for (const view of hosts(root, 'View')) view.props.onLayout?.();
    });
    for (const id of ['tab-home', 'tab-map', 'tab-run', 'tab-social', 'tab-profile'])
      expect(tutorialTargets.rect(id), id).toEqual({ x: 174, y: 720, width: 52, height: 52 });
  });
});
