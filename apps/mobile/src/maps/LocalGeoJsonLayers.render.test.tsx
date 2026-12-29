import React from 'react';

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { semanticTokens, type SemanticTokens } from '@runsphere/ui';
import type { LocalGeoJsonLayer } from './LocalGeoJsonLayers';
import { gameWorld } from '../theme/game-world';

const { sourceRenders } = vi.hoisted(() => ({ sourceRenders: new Map<string, number>() }));

vi.mock('@maplibre/maplibre-react-native', async () => {
  const React = await import('react');
  return {
    GeoJSONSource: ({ children, ...props }: Record<string, unknown>) => {
      const id = String(props.id);
      sourceRenders.set(id, (sourceRenders.get(id) ?? 0) + 1);
      return React.createElement(
        'GeoJSONSource' as React.ElementType,
        props,
        children as React.ReactNode
      );
    },
    Layer: (props: Record<string, unknown>) =>
      React.createElement('Layer' as React.ElementType, props)
  };
});

const { LocalGeoJsonLayers } = await import('./LocalGeoJsonLayers.js');

const tokens = {
  route: { line: '#C9F15A', fill: '#C9F15A33', water: '#144655' },
  checkpoint: { fill: '#C9F15A', text: '#061411', outline: '#F5F7EF' },
  status: { info: '#6FC8DF', success: '#47D5BD', warning: '#FFC968', error: '#FF8E78' }
} as unknown as SemanticTokens;

const line = (id: string, kind: LocalGeoJsonLayer['kind']): LocalGeoJsonLayer => ({
  id,
  kind,
  data: {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        properties: {},
        geometry: {
          type: 'LineString',
          coordinates: [
            [72.838, 19.028],
            [72.842, 19.028],
            [72.842, 19.032]
          ]
        }
      }
    ]
  }
});

const paints = (layers: readonly LocalGeoJsonLayer[]): Record<string, Record<string, unknown>> => {
  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = create(<LocalGeoJsonLayers layers={layers} tokens={tokens} />);
  });
  return Object.fromEntries(
    renderer.root
      .findAllByType('Layer' as never)
      .filter((node) => node.props.id !== 'private-local-overlay-top')
      .map((node) => [String(node.props.id), node.props.paint as Record<string, unknown>])
  );
};

describe('the accepted-route guide', () => {
  it('is a dashed, translucent line, not the solid trace', () => {
    // `map-ux.md` 1.5 requires the guide to be visibly a different thing from
    // the live trace. Painted alike, a suggestion reads as a course.
    const painted = paints([line('trace', 'line'), line('guide', 'guide')]);

    expect(painted['guide-layer']).toMatchObject({
      'line-dasharray': [2, 2],
      'line-opacity': 0.5
    });
    // The trace takes the map palette's route colour (lime at night, olive by day, ADR-0017).
    expect(painted['trace-layer']).toMatchObject({
      'line-color': gameWorld.route.quick,
      'line-opacity': 0.92
    });
    expect(painted['trace-layer']?.['line-dasharray']).toBeUndefined();
  });

  it('differs from the trace in colour and weight as well as dash', () => {
    // Three separate cues, because a dash alone disappears at low zoom and
    // opacity alone disappears against a light basemap.
    const painted = paints([line('trace', 'line'), line('guide', 'guide')]);

    expect(painted['guide-layer']?.['line-color']).not.toBe(painted['trace-layer']?.['line-color']);
    expect(Number(painted['guide-layer']?.['line-width'])).toBeLessThan(
      Number(painted['trace-layer']?.['line-width'])
    );
  });

  it('draws in the order it is given, so the guide sits under the trace', () => {
    let renderer!: ReactTestRenderer;
    act(() => {
      renderer = create(
        <LocalGeoJsonLayers
          layers={[line('guide', 'guide'), line('trace', 'line')]}
          tokens={tokens}
        />
      );
    });

    expect(
      renderer.root
        .findAllByType('Layer' as never)
        .filter((node) => node.props.id !== 'private-local-overlay-top')
        .map((node) => String(node.props.id))
    ).toEqual(['guide-layer', 'trace-layer']);
  });

  it('is a third distinct style from the trace and the guide', () => {
    // A live screen can carry all three at once: your trace, the route you
    // accepted, and the holder's run. Three lines a runner cannot tell apart
    // at a glance is worse than two.
    const painted = paints([line('trace', 'line'), line('guide', 'guide'), line('ghost', 'ghost')]);
    const colours = ['trace', 'guide', 'ghost'].map((id) =>
      String(painted[`${id}-layer`]?.['line-color'])
    );

    expect(new Set(colours).size).toBe(3);
    // The ghost line moves, so it is solid: a moving dash reads as a
    // rendering fault rather than as a runner.
    expect(painted['ghost-layer']?.['line-dasharray']).toBeUndefined();
    expect(painted['ghost-layer']?.['line-color']).toBe(tokens.status.info);
  });

  it('marks where the holder had got to, translucently', () => {
    const painted = paints([line('ghost-head', 'ghost-head')]);

    // A record of somebody else's run, not another runner on the road.
    expect(Number(painted['ghost-head-layer']?.['circle-opacity'])).toBeLessThan(1);
    expect(painted['ghost-head-layer']).toHaveProperty('circle-stroke-color');
  });

  it('leaves the territory and checkpoint kinds alone', () => {
    const painted = paints([line('cells', 'fill'), line('marks', 'circle')]);

    expect(painted['cells-layer']).toHaveProperty('fill-color');
    expect(painted['marks-layer']).toHaveProperty('circle-color');
  });
});

describe('stable renderer-local geometry', () => {
  it('keeps unchanged sources across new layer arrays and unrelated overlay ticks', () => {
    sourceRenders.clear();
    const route = line('stable-trace', 'line');
    const glow: LocalGeoJsonLayer = { ...route, id: 'stable-glow', kind: 'run-glow' };
    const ghost = line('moving-ghost', 'ghost');
    let renderer!: ReactTestRenderer;
    act(() => {
      renderer = create(<LocalGeoJsonLayers layers={[glow, route, ghost]} tokens={tokens} />);
    });
    const before = new Map(sourceRenders);
    act(() => {
      renderer.update(
        <LocalGeoJsonLayers
          layers={[{ ...glow }, { ...route }, line('moving-ghost', 'ghost')]}
          tokens={tokens}
        />
      );
    });
    expect(sourceRenders.get('stable-trace-source')).toBe(before.get('stable-trace-source'));
    expect(sourceRenders.get('stable-glow-source')).toBe(before.get('stable-glow-source'));
    expect(sourceRenders.get('moving-ghost-source')).toBe(
      (before.get('moving-ghost-source') ?? 0) + 1
    );
    act(() => renderer.unmount());
  });

  it('prepares shared line/glow geometry once and reuses its JSON after a style change', () => {
    const route = line('shared-trace', 'line');
    const glow: LocalGeoJsonLayer = { ...route, id: 'shared-glow', kind: 'run-glow' };
    const stringify = vi.spyOn(JSON, 'stringify');
    const geometryCalls = () =>
      stringify.mock.calls.filter(
        ([value]) => (value as { type?: string } | undefined)?.type === 'FeatureCollection'
      ).length;
    let renderer!: ReactTestRenderer;
    try {
      act(() => {
        renderer = create(<LocalGeoJsonLayers layers={[glow, route]} tokens={tokens} />);
      });
      expect(geometryCalls()).toBe(1);
      const sources = renderer.root
        .findAllByType('GeoJSONSource' as never)
        .filter((node) => node.props.id !== 'private-local-overlay-top-source');
      expect(typeof sources[0]?.props.data).toBe('string');
      expect(sources[0]?.props.data).toBe(sources[1]?.props.data);
      expect(JSON.parse(String(sources[0]?.props.data)).type).toBe('FeatureCollection');
      act(() => {
        renderer.update(<LocalGeoJsonLayers layers={[glow, route]} tokens={{ ...tokens }} />);
      });
      expect(geometryCalls()).toBe(1);
    } finally {
      stringify.mockRestore();
      act(() => renderer.unmount());
    }
  });

  it('pulses a ready loop without drawing its source again', () => {
    vi.useFakeTimers();
    onTestFinished(() => void vi.useRealTimers());
    const loop: LocalGeoJsonLayer = { ...line('loop', 'loop-ready'), pulse: true };
    const stringify = vi.spyOn(JSON, 'stringify');
    let renderer!: ReactTestRenderer;
    try {
      act(() => {
        renderer = create(<LocalGeoJsonLayers layers={[loop]} tokens={tokens} />);
      });
      const sourceData = renderer.root
        .findAllByType('GeoJSONSource' as never)
        .find((node) => node.props.id !== 'private-local-overlay-top-source')!.props.data;
      const before = stringify.mock.calls.length;
      const drawn = sourceRenders.get('loop-source');
      act(() => {
        vi.advanceTimersByTime(900);
      });
      expect(sourceRenders.get('loop-source')).toBe(drawn);
      expect(
        renderer.root
          .findAllByType('GeoJSONSource' as never)
          .find((node) => node.props.id !== 'private-local-overlay-top-source')!.props.data
      ).toBe(sourceData);
      expect(
        renderer.root
          .findAllByType('Layer' as never)
          .find((node) => node.props.id !== 'private-local-overlay-top')!.props.paint[
          'line-opacity'
        ]
      ).toBe(0.5);
      expect(
        stringify.mock.calls
          .slice(before)
          .some(([value]) => (value as { type?: string } | undefined)?.type === 'FeatureCollection')
      ).toBe(false);
      // Off, as under reduced motion: full strength, and no timer left behind.
      act(() => {
        renderer.update(
          <LocalGeoJsonLayers layers={[{ ...loop, pulse: false }]} tokens={tokens} />
        );
      });
      expect(
        renderer.root
          .findAllByType('Layer' as never)
          .find((node) => node.props.id !== 'private-local-overlay-top')!.props.paint[
          'line-opacity'
        ]
      ).toBe(1);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      stringify.mockRestore();
      act(() => renderer.unmount());
    }
  });
});

describe('native insertion order', () => {
  it('anchors a late territory response below the route and reports only the tapped id', () => {
    const trace = line('trace', 'line');
    const onClaimPress = vi.fn();
    let renderer!: ReactTestRenderer;
    act(() => {
      renderer = create(<LocalGeoJsonLayers layers={[trace]} tokens={semanticTokens.light} />);
    });
    act(() => {
      renderer.update(
        <LocalGeoJsonLayers
          layers={[{ ...line('turf', 'live-turf'), onClaimPress }, trace]}
          tokens={semanticTokens.light}
        />
      );
    });
    expect(
      renderer.root
        .findAllByType('Layer' as never)
        .map((node) => [node.props.id, node.props.beforeId])
    ).toEqual([
      ['turf-layer', 'turf-outline'],
      ['turf-outline', 'trace-layer'],
      ['trace-layer', 'private-local-overlay-top'],
      ['private-local-overlay-top', undefined]
    ]);
    const source = renderer.root.findByProps({ id: 'turf-source' });
    source.props.onPress({ nativeEvent: { features: [{ properties: { claimId: 'one' } }] } });
    expect(onClaimPress).toHaveBeenCalledExactlyOnceWith('one');
    act(() => renderer.unmount());
  });
  it('anchors a newly mounted route chunk below existing overlays and every glow below every line', () => {
    const first = line('chunk-0', 'line');
    const firstGlow: LocalGeoJsonLayer = { ...first, id: 'chunk-0-glow', kind: 'run-glow' };
    const marker = line('runner', 'runner-location');
    let renderer!: ReactTestRenderer;
    act(() => {
      renderer = create(<LocalGeoJsonLayers layers={[firstGlow, first, marker]} tokens={tokens} />);
    });
    const second = line('chunk-1', 'line');
    const secondGlow: LocalGeoJsonLayer = { ...second, id: 'chunk-1-glow', kind: 'run-glow' };
    act(() => {
      renderer.update(
        <LocalGeoJsonLayers
          layers={[firstGlow, secondGlow, first, second, marker]}
          tokens={tokens}
        />
      );
    });
    expect(
      renderer.root
        .findAllByType('Layer' as never)
        .map((node) => [node.props.id, node.props.beforeId])
    ).toEqual([
      ['chunk-0-glow-layer', 'chunk-1-glow-layer'],
      ['chunk-1-glow-layer', 'chunk-0-layer'],
      ['chunk-0-layer', 'chunk-1-layer'],
      ['chunk-1-layer', 'runner-layer'],
      ['runner-layer', 'private-local-overlay-top'],
      ['private-local-overlay-top', undefined]
    ]);
    act(() => renderer.unmount());
  });
});

it('retains a permanent anchor when the last conditional overlay disappears', () => {
  const route = line('retained-route', 'line');
  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = create(
      <LocalGeoJsonLayers layers={[route, line('conditional', 'circle')]} tokens={tokens} />
    );
  });
  act(() => {
    renderer.update(<LocalGeoJsonLayers layers={[route]} tokens={tokens} />);
  });
  const painted = renderer.root.findAllByType('Layer' as never);
  expect(painted.map((node) => [node.props.id, node.props.beforeId])).toEqual([
    ['retained-route-layer', 'private-local-overlay-top'],
    ['private-local-overlay-top', undefined]
  ]);
  expect(
    renderer.root
      .findAllByType('GeoJSONSource' as never)
      .find((node) => node.props.id === 'private-local-overlay-top-source')?.props.data
  ).toBe('{"type":"FeatureCollection","features":[]}');
  act(() => renderer.unmount());
});
