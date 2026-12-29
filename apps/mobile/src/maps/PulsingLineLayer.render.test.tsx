import React from 'react';

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@maplibre/maplibre-react-native', async () => {
  const React = await import('react');
  return {
    Layer: (props: Record<string, unknown>) =>
      React.createElement('Layer' as React.ElementType, props)
  };
});

const { PulsingLineLayer } = await import('./PulsingLineLayer.js');

describe('a pulsing line', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  const pulse = (active: boolean) => (
    <PulsingLineLayer
      id="pulse"
      source="turf-claims"
      active={active}
      everyMs={1000}
      fadeMs={900}
      bright={0.95}
      dim={0.25}
      paint={{ 'line-width': 5 }}
    />
  );
  const layer = (renderer: ReactTestRenderer) =>
    renderer.root.findByType('Layer' as React.ElementType).props;

  it('beats between its two strengths, and keeps the source it was given', () => {
    let renderer!: ReactTestRenderer;
    act(() => {
      renderer = create(pulse(true));
    });
    // The map source hands its id to its direct child, so it has to get through.
    expect(layer(renderer)).toMatchObject({ id: 'pulse', source: 'turf-claims', type: 'line' });
    expect(layer(renderer).paint).toMatchObject({ 'line-width': 5, 'line-opacity': 0.95 });
    act(() => void vi.advanceTimersByTime(1000));
    expect(layer(renderer).paint['line-opacity']).toBe(0.25);
    act(() => void vi.advanceTimersByTime(1000));
    expect(layer(renderer).paint['line-opacity']).toBe(0.95);
    act(() => renderer.unmount());
    expect(vi.getTimerCount()).toBe(0);
  });

  it('holds full strength and runs no timer while off', () => {
    let renderer!: ReactTestRenderer;
    act(() => {
      renderer = create(pulse(true));
    });
    act(() => void vi.advanceTimersByTime(1000));
    act(() => renderer.update(pulse(false)));
    expect(layer(renderer).paint['line-opacity']).toBe(0.95);
    expect(vi.getTimerCount()).toBe(0);
    act(() => renderer.unmount());
  });
});
