import React from 'react';

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { describe, expect, it, vi } from 'vitest';

const native = vi.hoisted(() => ({ moves: [] as { zoom: number }[] }));

vi.mock('react-native', async () => {
  const React = await import('react');
  const element =
    (name: string) =>
    ({ children, ...props }: Record<string, unknown>) =>
      React.createElement(name as React.ElementType, props, children as React.ReactNode);
  return {
    Platform: { OS: 'android' },
    AppState: { addEventListener: () => ({ remove: vi.fn() }) },
    Pressable: element('Pressable'),
    StyleSheet: { absoluteFill: {}, create: <T,>(styles: T) => styles },
    Text: element('Text'),
    View: element('View')
  };
});
const camera = vi.hoisted(() => ({ fitBounds: vi.fn() }));
vi.mock('@maplibre/maplibre-react-native', async () => {
  const React = await import('react');
  return {
    Camera: React.forwardRef((props: Record<string, unknown>, ref) => {
      React.useImperativeHandle(ref, () => {
        const move = (view: { zoom: number }) => native.moves.push(view);
        return { fitBounds: camera.fitBounds, jumpTo: move, easeTo: move, setStop: move };
      });
      return React.createElement('Camera' as React.ElementType, props);
    }),
    Map: ({ children, ...props }: Record<string, unknown>) =>
      React.createElement('Map' as React.ElementType, props, children as React.ReactNode)
  };
});
vi.mock('../theme/theme', async () => (await import('../theme/theme-mock.js')).themeMock());
vi.mock('./map-config', () => ({
  mapProductCopy: () => 'Map unavailable',
  resolveMapRenderPlan: () => ({
    kind: 'provider',
    provider: { styleUrl: 'https://maps.example/style.json', attribution: 'Example Maps' }
  })
}));
vi.mock('./LocalGeoJsonLayers', () => ({ LocalGeoJsonLayers: () => null }));

const { MapSurface } = await import('./MapSurface.js');
const { FIT_FALLBACK_MS } = await import('./use-deferred-fit.js');
const { resetTurfWorldStyleCache } = await import('./turf-world-style-cache.js');

describe('map render interaction', () => {
  it('passes settled viewports to the host and can follow from a wider scale', async () => {
    const viewport = vi.fn();
    let renderer!: ReactTestRenderer;
    await act(async () => {
      renderer = create(
        <MapSurface
          accessibilityLabel="Preview"
          world={false}
          initialFollow
          initialFollowZoom={14}
          liveCenter={[1, 1]}
          onViewportChange={viewport}
          controlOverlay={<React.Fragment>Extra control</React.Fragment>}
        />
      );
    });
    expect(
      renderer.root.findByType('Camera' as React.ElementType).props.initialViewState.zoom
    ).toBe(14);
    const map = renderer.root.findByType('Map' as React.ElementType);
    const event = { bounds: [0, 0, 2, 2], zoom: 14, pitch: 0, bearing: 0, userInteraction: false };
    await act(async () => map.props.onRegionDidChange({ nativeEvent: event }));
    expect(viewport).toHaveBeenCalledWith(event.bounds, 14);
    await act(async () => renderer.unmount());
  });
  it('zooms out once near the start of a loop, however often the map reports its own moves', async () => {
    const surface = (liveCenter: [number, number], approachingStart: boolean) => (
      <MapSurface
        accessibilityLabel="Live run"
        world={false}
        initialFollow
        liveCenter={liveCenter}
        approachingStart={approachingStart}
      />
    );
    let renderer!: ReactTestRenderer;
    await act(async () => {
      renderer = create(surface([1, 1], false));
    });
    const map = () => renderer.root.findByType('Map' as React.ElementType);
    await act(async () => map().props.onDidFinishLoadingStyle());
    // The native map reports where every move settled, the app's own included.
    const settle = async () => {
      for (let round = 0; round < 6; round += 1) {
        const last = native.moves.at(-1)!;
        await act(async () =>
          map().props.onRegionDidChange({
            nativeEvent: { bearing: 0, pitch: 0, ...last, userInteraction: false }
          })
        );
      }
    };
    await settle();
    const followed = native.moves.at(-1)!.zoom;

    native.moves.length = 0;
    await act(async () => renderer.update(surface([1, 1], true)));
    await settle();
    expect(native.moves.map((move) => move.zoom)).toEqual([followed - 1]);

    // Away from the start again, the street view comes back.
    native.moves.length = 0;
    await act(async () => renderer.update(surface([1, 1], false)));
    await settle();
    expect(native.moves.map((move) => move.zoom)).toEqual([followed]);
    await act(async () => renderer.unmount());
  });
  it('reports follow to free-pan and delegates explicit recenter requests', async () => {
    const onEnterFreePan = vi.fn();
    const onRequestRecenter = vi.fn();
    let renderer!: ReactTestRenderer;
    await act(async () => {
      renderer = create(
        <MapSurface
          accessibilityLabel="Private map"
          world={false}
          initialFollow
          liveCenter={[72.877, 19.076]}
          recenterEnabled
          onEnterFreePan={onEnterFreePan}
          onRequestRecenter={onRequestRecenter}
        />
      );
    });
    const controls = renderer.root.findAllByType('Pressable' as React.ElementType);
    // North, 3D, zoom in, zoom out, recenter: a map that follows you offers 3D.
    expect(controls).toHaveLength(5);
    for (const control of controls) {
      // The button fills its surface, which is what carries the 48 dp target.
      expect(control.props.style({ pressed: false })).toMatchObject({ flex: 1 });
      const surface = control.parent!.parent!.parent!.props.style.flat(2);
      expect(Object.assign({}, ...surface)).toMatchObject({ height: 48, width: 48 });
    }
    const map = renderer.root.findByType('Map' as React.ElementType);
    await act(async () => {
      map.props.onRegionDidChange({ nativeEvent: { zoom: 13, bearing: 0, userInteraction: true } });
    });
    expect(onEnterFreePan).toHaveBeenCalledTimes(1);

    const recenter = renderer.root
      .findAllByType('Pressable' as React.ElementType)
      .find((node) => node.props.accessibilityLabel === 'Recenter current location');
    expect(recenter).toBeDefined();
    await act(async () => {
      recenter!.props.onPress();
    });
    expect(onRequestRecenter).toHaveBeenCalledTimes(1);
  });

  it('fits bounds only once the map has drawn and its view has room', async () => {
    const bounds: [number, number, number, number] = [72.81, 19.04, 72.83, 19.05];
    let renderer!: ReactTestRenderer;
    await act(async () => {
      renderer = create(
        <MapSurface
          accessibilityLabel="Route map"
          world={false}
          fitBounds={{ bounds, padding: 40, duration: 0 }}
        />
      );
    });
    const map = () => renderer.root.findByType('Map' as React.ElementType);
    const measure = async (width: number, height: number) => {
      const [root] = renderer.root.findAll(
        (node) => typeof (node.props as { onLayout?: unknown }).onLayout === 'function'
      );
      await act(async () => root!.props.onLayout({ nativeEvent: { layout: { width, height } } }));
    };

    await act(async () => map().props.onDidFinishLoadingStyle());
    await measure(0, 0);
    expect(camera.fitBounds).not.toHaveBeenCalled();

    // Measured by React, but the native map has not drawn: still too early.
    await measure(360, 240);
    expect(camera.fitBounds).not.toHaveBeenCalled();

    await act(async () => map().props.onDidFinishRenderingFrameFully());
    expect(camera.fitBounds).toHaveBeenCalledTimes(1);
    expect(camera.fitBounds).toHaveBeenCalledWith(bounds, {
      // Extra room underneath, so the map credit does not cover the route.
      padding: { top: 40, right: 40, bottom: 68, left: 40 },
      duration: 0
    });

    // Later frames and resizes leave the camera where the runner put it.
    await act(async () => map().props.onDidFinishRenderingFrame());
    await measure(360, 300);
    expect(camera.fitBounds).toHaveBeenCalledTimes(1);
  });

  it('still fits when the map draws no further frame after its style loads', async () => {
    vi.useFakeTimers();
    camera.fitBounds.mockClear();
    let renderer!: ReactTestRenderer;
    await act(async () => {
      renderer = create(
        <MapSurface
          accessibilityLabel="Route map"
          world={false}
          fitBounds={{ bounds: [72.81, 19.04, 72.83, 19.05], padding: 40, duration: 0 }}
        />
      );
    });
    const [root] = renderer.root.findAll(
      (node) => typeof (node.props as { onLayout?: unknown }).onLayout === 'function'
    );
    await act(async () => {
      root!.props.onLayout({ nativeEvent: { layout: { width: 360, height: 240 } } });
      renderer.root.findByType('Map' as React.ElementType).props.onDidFinishLoadingStyle();
    });
    expect(camera.fitBounds).not.toHaveBeenCalled();
    await act(async () => {
      vi.advanceTimersByTime(FIT_FALLBACK_MS);
    });
    expect(camera.fitBounds).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });

  it('opens a following map tilted in 3D and lets the runner flatten it', async () => {
    let renderer!: ReactTestRenderer;
    await act(async () => {
      renderer = create(
        <MapSurface
          accessibilityLabel="Run map"
          world={false}
          initialFollow
          liveCenter={[72.877, 19.076]}
        />
      );
    });
    const button = (label: string) =>
      renderer.root
        .findAllByType('Pressable' as React.ElementType)
        .find((node) => node.props.accessibilityLabel === label);
    expect(button('Show the map flat')).toBeDefined();
    await act(async () => {
      button('Show the map flat')!.props.onPress();
    });
    expect(button('Show the map in 3D')).toBeDefined();
    // A remount (the map comes back from the lock screen) opens flat, as chosen.
    expect(
      renderer.root.findByType('Camera' as React.ElementType).props.initialViewState.pitch
    ).toBe(0);
  });

  it('keeps a map that only shows a route flat, with no 3D button', async () => {
    let renderer!: ReactTestRenderer;
    await act(async () => {
      renderer = create(<MapSurface accessibilityLabel="Route map" world={false} />);
    });
    const labels = renderer.root
      .findAllByType('Pressable' as React.ElementType)
      .map((node) => node.props.accessibilityLabel as string);
    expect(labels.some((label) => label.includes('3D') || label.includes('flat'))).toBe(false);
  });

  it('draws the dark game-world style by default, and the provider style if it cannot load', async () => {
    const provider = {
      version: 8,
      sources: {},
      layers: [
        { id: 'road_primary', type: 'line', source: 'osm', 'source-layer': 'transportation' }
      ]
    };
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: true, json: async () => provider }))
    );
    let renderer!: ReactTestRenderer;
    await act(async () => {
      renderer = create(<MapSurface accessibilityLabel="Run map" />);
    });
    const themed = renderer.root.findByType('Map' as React.ElementType);
    // A style object, not the provider's URL: the world style was built from it.
    expect(typeof themed.props.mapStyle).toBe('object');

    // A fresh session: the first render kept the good download.
    resetTurfWorldStyleCache();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: false, json: async () => undefined }))
    );
    await act(async () => {
      renderer = create(<MapSurface accessibilityLabel="Run map" />);
    });
    expect(renderer.root.findByType('Map' as React.ElementType).props.mapStyle).toBe(
      'https://maps.example/style.json'
    );
    vi.unstubAllGlobals();
  });

  it('covers the map in its ground colour until the style has drawn', async () => {
    // MapLibre clears to white first; in dark mode that flashed before the map.
    resetTurfWorldStyleCache();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: true, json: async () => ({ version: 8, sources: {}, layers: [] }) }))
    );
    let renderer!: ReactTestRenderer;
    await act(async () => {
      renderer = create(<MapSurface accessibilityLabel="Run map" />);
    });
    const covers = () =>
      renderer.root.findAll(
        (node) => typeof node.type === 'string' && node.props.testID === 'map-loading-cover'
      );
    expect(covers()).toHaveLength(1);

    await act(async () => {
      renderer.root.findByType('Map' as React.ElementType).props.onDidFinishLoadingStyle();
    });
    expect(covers()).toHaveLength(0);
    vi.unstubAllGlobals();
  });
});
