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

const { MaskReveal } = await import('./MaskReveal.js');

const flatStyle = (node: { props: Record<string, unknown> }) =>
  Object.assign({}, ...[node.props.style].flat(2)) as Record<string, unknown>;

describe('MaskReveal', () => {
  it('keeps its content hidden until it knows its size, then clips it in place', async () => {
    reduceMotion = false;
    let renderer!: ReturnType<typeof create>;
    await act(async () => {
      renderer = create(
        <MaskReveal>
          <React.Fragment>Distance</React.Fragment>
        </MaskReveal>
      );
    });
    const clip = () =>
      renderer.root.findAll((node) => (node.type as unknown) === 'Animated.View')[0]!;
    expect(flatStyle(clip())).toMatchObject({ overflow: 'hidden', opacity: 0 });
    const outer = renderer.root.findAll((node) => (node.type as unknown) === 'View')[0]!;
    await act(async () => {
      (outer.props as { onLayout: (event: unknown) => void }).onLayout({
        nativeEvent: { layout: { width: 300, height: 80 } }
      });
    });
    // Test animations end at once, but mocked styles only update on a render.
    await act(async () => {
      renderer.update(
        <MaskReveal>
          <React.Fragment>Distance</React.Fragment>
        </MaskReveal>
      );
    });
    // Fully uncovered, nothing offset.
    expect(flatStyle(clip())).toMatchObject({ opacity: 1, transform: [{ translateY: 0 }] });
    expect(JSON.stringify(renderer.toJSON())).toContain('Distance');
  });

  it('only fades with reduce motion on', async () => {
    reduceMotion = true;
    let renderer!: ReturnType<typeof create>;
    await act(async () => {
      renderer = create(
        <MaskReveal from="center">
          <React.Fragment>Claimed</React.Fragment>
        </MaskReveal>
      );
    });
    const clip = renderer.root.findAll((node) => (node.type as unknown) === 'Animated.View')[0]!;
    expect(flatStyle(clip)).not.toHaveProperty('transform');
  });
});
