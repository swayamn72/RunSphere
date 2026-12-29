import React from 'react';

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@maplibre/maplibre-react-native', async () => {
  const React = await import('react');
  const native =
    (name: string) =>
    ({ children, ...props }: Record<string, unknown>) =>
      React.createElement(name as React.ElementType, props, children as React.ReactNode);
  return { GeoJSONSource: native('GeoJSONSource'), Layer: native('Layer') };
});

const { ClaimSpread } = await import('./ClaimSpread.js');
const { SPREAD_MS } = await import('./claim-spread-model.js');

const ground = {
  type: 'Polygon' as const,
  coordinates: [
    [
      [0, 0],
      [2, 0],
      [2, 2],
      [0, 0]
    ]
  ]
};
const centre = [1, 1] as const;

describe('the claim spread', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  const show = (playing: boolean, startsAt = Date.now()) => {
    let renderer!: ReactTestRenderer;
    act(() => {
      renderer = create(
        <ClaimSpread
          ground={ground}
          centre={centre}
          colour="lime"
          playing={playing}
          startsAt={startsAt}
        />
      );
    });
    const drawn = () =>
      renderer.root.findByType('GeoJSONSource' as React.ElementType).props.data.geometry;
    return { renderer, drawn };
  };

  it('grows to the whole ground and leaves no timer', () => {
    const { renderer, drawn } = show(true);
    expect(drawn().coordinates[0][1]).toEqual([1, 1]);
    act(() => void vi.advanceTimersByTime(SPREAD_MS / 2));
    expect(drawn().coordinates[0][1][0]).toBeGreaterThan(1.5);
    act(() => void vi.advanceTimersByTime(SPREAD_MS));
    expect(drawn()).toBe(ground);
    expect(vi.getTimerCount()).toBe(0);
    act(() => renderer.unmount());
  });

  it('draws the ground still, with no timer, when it is not playing', () => {
    const { renderer, drawn } = show(false);
    expect(drawn()).toBe(ground);
    expect(vi.getTimerCount()).toBe(0);
    act(() => renderer.unmount());
  });

  it('carries on, rather than starting over, when the map is drawn again', () => {
    const { renderer, drawn } = show(true, Date.now() - SPREAD_MS / 2);
    expect(drawn().coordinates[0][1][0]).toBeGreaterThan(1.5);
    act(() => renderer.unmount());
  });

  it('stops if the map goes away partway', () => {
    const { renderer } = show(true);
    act(() => void vi.advanceTimersByTime(200));
    act(() => renderer.unmount());
    expect(vi.getTimerCount()).toBe(0);
  });
});
