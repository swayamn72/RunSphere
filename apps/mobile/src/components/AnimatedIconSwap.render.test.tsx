import React from 'react';

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;
import { act, create } from 'react-test-renderer';
import { describe, expect, it, vi } from 'vitest';

let reduceMotion = false;
vi.mock('react-native', async () => {
  const React = await import('react');
  return {
    View: ({ children, ...props }: Record<string, unknown>) =>
      React.createElement('View', props, children as React.ReactNode)
  };
});
vi.mock('../theme/theme', () => ({ useAppTheme: () => ({ reduceMotion }) }));
vi.mock('./Icon', async () => {
  const React = await import('react');
  return { Icon: ({ name }: { name: string }) => React.createElement('Icon', { name }) };
});

const { AnimatedIconSwap } = await import('./AnimatedIconSwap.js');

const iconNames = (renderer: ReturnType<typeof create>) =>
  renderer.root
    .findAll((node) => (node.type as unknown) === 'Icon')
    .map((node) => (node.props as { name: string }).name);

describe('AnimatedIconSwap', () => {
  it('draws the current icon, swapping it when the name changes', async () => {
    reduceMotion = false;
    let renderer!: ReturnType<typeof create>;
    await act(async () => {
      renderer = create(<AnimatedIconSwap name="arrow-right" color="#000" />);
    });
    expect(iconNames(renderer)).toEqual(['arrow-right']);
    await act(async () => {
      renderer.update(<AnimatedIconSwap name="check" color="#000" />);
    });
    expect(iconNames(renderer)).toEqual(['check']);
  });

  it('is a plain icon with reduce motion on', async () => {
    reduceMotion = true;
    let renderer!: ReturnType<typeof create>;
    await act(async () => {
      renderer = create(<AnimatedIconSwap name="eye" color="#000" />);
    });
    expect(iconNames(renderer)).toEqual(['eye']);
    expect(
      renderer.root.findAll((node) => (node.type as unknown) === 'Animated.View')
    ).toHaveLength(0);
  });
});
