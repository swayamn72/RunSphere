import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { contrastRatio } from '@runsphere/ui';
import { glassFor } from '../theme/glass.js';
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
    Image: native('Image'),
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
let renderer: ReactTestRenderer | undefined;
const render = async (activeTab: Tab = 'Home', avatarKey?: string, onStart?: () => void) => {
  const onChange = vi.fn();
  await act(async () => {
    renderer = create(
      <TabBar activeTab={activeTab} avatarKey={avatarKey} onChange={onChange} onStart={onStart} />,
      {
        createNodeMock: () => ({
          measureInWindow: (report: (x: number, y: number, w: number, h: number) => void) =>
            report(174, 720, 52, 52)
        })
      }
    );
  });
  const root = renderer!.root;
  const run = hosts(root, 'Pressable').find((node) => node.props.accessibilityLabel === 'Run')!;
  return { root, run, onChange };
};

afterEach(async () => {
  await act(async () => renderer?.unmount());
  renderer = undefined;
});

describe('bottom bar', () => {
  it('has one Run tab for the map and recording', async () => {
    const { root } = await render('Run');
    expect(
      hosts(root, 'Pressable').map((node) => [
        node.props.accessibilityRole,
        node.props.accessibilityLabel
      ])
    ).toEqual([
      ['tab', 'Home'],
      ['tab', 'Run'],
      ['tab', 'Social'],
      ['tab', 'Profile']
    ]);
    const selected = hosts(root, 'Pressable').filter(
      (node) => node.props.accessibilityState?.selected
    );
    expect(selected.map((node) => node.props.accessibilityLabel)).toEqual(['Run']);
  });

  it('puts one start button beside the tabs, and none without somewhere to start', async () => {
    const onStart = vi.fn();
    const { root, onChange } = await render('Home', undefined, onStart);
    const start = () =>
      hosts(root, 'Pressable').filter((node) => node.props.accessibilityLabel === 'Start a run');
    expect(start()).toHaveLength(1);
    expect(start()[0]!.props.accessibilityRole).toBe('button');
    await act(async () => start()[0]!.props.onPress());
    expect(onStart).toHaveBeenCalledOnce();
    expect(onChange).not.toHaveBeenCalled();
    // The capsule makes room, so the two never overlap.
    const bar = hosts(root, 'View').find((node) => node.props.accessibilityRole === 'tablist')!;
    expect(Object.assign({}, ...bar.props.style).right).toBeGreaterThan(62);
  });

  it('fills in only the selected tab icon', async () => {
    const { root } = await render('Home');
    const filled = hosts(root, 'Pressable').filter((tab) =>
      hosts(tab, 'Path').some((path) => path.props.fill !== 'none')
    );
    expect(filled.map((tab) => tab.props.accessibilityLabel)).toEqual(['Home']);
  });

  it('opens the Run destination without starting a recording', async () => {
    const { run, onChange } = await render();
    await act(async () => run.props.onPress());
    expect(onChange.mock.calls).toEqual([['Run']]);
  });

  it.each(['light', 'dark'] as const)(
    'marks the open tab with one soft pill, never solid white, in the %s theme',
    async (scheme) => {
      theme.scheme = scheme;
      const { root, run } = await render('Run');
      const { bar } = glassFor(scheme, 'lime');
      const pills = hosts(root, 'View').filter((view) =>
        [view.props.style].flat(3).some((style) => style && style.backgroundColor === bar.selected)
      );
      expect(pills).toHaveLength(1);
      expect(bar.selected).toHaveLength(9); // #RRGGBBAA: see-through
      const [solid, outline] = hosts(run, 'Path');
      expect(solid!.props.fill).toBe(bar.icon);
      expect(outline!.props.stroke).toBe(bar.icon);
      expect(contrastRatio(bar.icon, bar.fill.slice(0, 7))).toBeGreaterThanOrEqual(4.5);
    }
  );

  it('shows icons only, with each name kept for screen readers', async () => {
    const { root } = await render('Home');
    expect(hosts(root, 'Text')).toHaveLength(0);
  });

  it('shows the runner’s mascot on Profile once they have picked one', async () => {
    const { root } = await render('Home', 'crew-zuri');
    const profile = hosts(root, 'Pressable').find(
      (node) => node.props.accessibilityLabel === 'Profile'
    )!;
    expect(hosts(profile, 'Image')).toHaveLength(1);
    expect(hosts(profile, 'Path')).toHaveLength(0);
  });

  it('reports every bar button to the tour, Run included', async () => {
    const { root } = await render();
    await act(async () => {
      for (const view of hosts(root, 'View')) view.props.onLayout?.();
    });
    for (const id of ['tab-home', 'tab-run', 'tab-social', 'tab-profile'])
      expect(tutorialTargets.rect(id), id).toEqual({ x: 174, y: 720, width: 52, height: 52 });
  });
});
