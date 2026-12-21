import React from 'react';

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import type {
  TerritoryClaim,
  TerritoryClaimActivityResponse,
  TerritoryClaimMapResponse,
  TerritoryClaimSummary
} from '@runsphere/contracts';
import { MobileApiClient } from '../api-client';
import { createAuthStorage } from '../auth-storage-core';

const ME = '00000000-0000-4000-8000-00000000000a';
const RIVAL = '00000000-0000-4000-8000-00000000000b';
const location = vi.hoisted(() => ({ position: vi.fn(), setStop: vi.fn() }));
const theme = vi.hoisted(() => ({ reduceMotion: true }));

vi.mock('@maplibre/maplibre-react-native', async () => {
  const React = await import('react');
  const native =
    (name: string) =>
    ({ children, ...props }: Record<string, unknown>) =>
      React.createElement(name as React.ElementType, props, children as React.ReactNode);
  return {
    Camera: React.forwardRef((props, ref) => {
      React.useImperativeHandle(ref, () => ({ setStop: location.setStop }));
      return React.createElement('Camera', props);
    }),
    GeoJSONSource: native('GeoJSONSource'),
    Layer: native('Layer'),
    Map: native('Map'),
    Marker: native('Marker')
  };
});
vi.mock('react-native', async () => {
  const React = await import('react');
  const native =
    (name: string) =>
    ({ children, ...props }: Record<string, unknown>) =>
      React.createElement(name as React.ElementType, props, children as React.ReactNode);
  return {
    Animated: { Value: class {}, View: native('AnimatedView') },
    BackHandler: { addEventListener: () => ({ remove: () => undefined }) },
    Pressable: native('Pressable'),
    ScrollView: native('ScrollView'),
    StyleSheet: { create: <T,>(styles: T) => styles, absoluteFill: {} },
    Text: native('Text'),
    TextInput: native('TextInput'),
    useWindowDimensions: () => ({ width: 400, height: 800 }),
    View: native('View')
  };
});
vi.mock('../maps/use-turf-position', () => ({
  useTurfPosition: () => ({ position: location.position(), requestPosition: async () => false })
}));
vi.mock('../theme/theme', () => ({
  useAppTheme: () => ({
    colorScheme: 'light',
    reduceMotion: theme.reduceMotion,
    tokens: {
      action: { primary: '#0A6' },
      background: { canvas: '#fff', surface: '#f7f7f7', surfaceInset: '#eee' },
      border: { subtle: '#ddd' },
      map: { control: '#fff', controlText: '#111', scrim: '#000a' },
      text: { primary: '#111', secondary: '#555', onAccent: '#fff' },
      // The avatar pins render a crew mascot, which reads these.
      mascot: {
        body: '#D9EAE0',
        outline: '#386755',
        orbit: '#5D8500',
        pointer: '#087B69',
        eye: '#10251F',
        beacon: '#8FBD18'
      }
    }
  })
}));
/** A configured provider, so the map branch renders rather than the fallback. */
vi.mock('../maps/map-config', () => ({
  resolveMapRenderPlan: () => ({
    kind: 'provider',
    provider: { styleUrl: 'https://tiles.example.com/style.json', attribution: 'Example' }
  })
}));

/** No style server in tests: the map draws straight away on the plain style. */
vi.mock('../maps/turf-world-style-cache', () => ({
  cachedTurfWorldStyle: () => undefined,
  hasTurfWorldStyle: () => true,
  loadTurfWorldStyle: async () => undefined
}));

const { TurfScreen } = await import('./TurfScreen.js');
const { forgetSettledClaims } = await import('./territory-claim-model.js');

const claim = (overrides: Partial<TerritoryClaim> = {}): TerritoryClaim => ({
  id: '00000000-0000-4000-8000-0000000000c1',
  owner: { id: RIVAL, displayName: 'Ravi', avatarKey: 'orbit-04', isSelf: false },
  boundary: [
    [72.8777, 19.076],
    [72.8804, 19.076],
    [72.8804, 19.0787],
    [72.8777, 19.0787]
  ],
  centroid: [72.879, 19.0773],
  areaSqm: 90_000,
  distanceMetres: 1200,
  durationSeconds: 600,
  speedMps: 2,
  seasonMonth: '2026-09',
  captureCount: 1,
  status: 'owned',
  claimedAt: '2026-09-06T05:10:00.000Z',
  ...overrides
});

const MAP_NOTE =
  'Territory shows the loops people ran and who holds them. Anyone who can see a claim can see its outline, the holder’s name, and their time.';

const stubApi = (overrides: {
  map?: TerritoryClaimMapResponse;
  summary?: TerritoryClaimSummary;
  activity?: TerritoryClaimActivityResponse;
  runs?: { id: string; status: string }[];
  claim?: () => Promise<unknown>;
  clusters?: unknown[];
  recommendations?: unknown[];
  history?: unknown;
  events?: unknown[];
  board?: unknown;
}): MobileApiClient =>
  ({
    getTerritoryClaims: () =>
      Promise.resolve(overrides.map ?? { claims: [claim()], truncated: false, mapNote: MAP_NOTE }),
    getTerritoryClaimSummary: () =>
      Promise.resolve(overrides.summary ?? { claimCount: 0, totalAreaSqm: 0, lostCount: 0 }),
    getTerritoryClaimActivity: () => Promise.resolve(overrides.activity ?? { data: [] }),
    listActivities: () => Promise.resolve(overrides.runs ?? []),
    getTerritoryClusters: () => Promise.resolve({ clusters: overrides.clusters ?? [] }),
    getTerritoryEvents: () => Promise.resolve({ data: overrides.events ?? [] }),
    getTerritoryLeaderboard: () =>
      Promise.resolve(
        overrides.board ?? {
          scope: 'individual',
          period: 'season',
          seasonMonth: '2026-09',
          metric: 'area',
          entries: [],
          note: 'Total ground currently held.'
        }
      ),
    getTerritoryRecommendations: () =>
      Promise.resolve({
        data: overrides.recommendations ?? [],
        note: 'An estimate, not a promise.'
      }),
    getTerritoryClaimHistory: () =>
      Promise.resolve(
        overrides.history ?? { lineageId: 'lineage-1', captureCount: 0, entries: [] }
      ),
    claimTerritory:
      overrides.claim ??
      (() =>
        Promise.resolve({
          claimed: true,
          message: 'Ground claimed. Nobody held it before you.',
          takenOverCount: 0,
          isFirstClaim: false
        }))
  }) as unknown as MobileApiClient;

const renderTurf = async (
  api: MobileApiClient,
  requestedRunId?: string
): Promise<ReactTestRenderer> => {
  let renderer!: ReactTestRenderer;
  await act(async () => {
    renderer = create(
      React.createElement(TurfScreen, { api, ...(requestedRunId ? { requestedRunId } : {}) })
    );
  });
  await act(async () => {
    await Promise.resolve();
  });
  return renderer;
};

const textOf = (renderer: ReactTestRenderer): string =>
  renderer.root
    .findAllByType('Text' as unknown as React.ElementType)
    .flatMap((node) => node.children.filter((child): child is string => typeof child === 'string'))
    .join(' | ');

/**
 * The claims source by id, not by position: event areas render first, so an
 * index would silently start asserting against the wrong layer.
 */
const claimSource = (renderer: ReactTestRenderer) =>
  renderer.root
    .findAllByType('GeoJSONSource' as unknown as React.ElementType)
    .find((node) => (node.props as { id?: string }).id === 'turf-claims');

const byLabel = (renderer: ReactTestRenderer, label: string) =>
  renderer.root.findAll(
    (node) => (node.props as { accessibilityLabel?: string }).accessibilityLabel === label
  );

const press = async (renderer: ReactTestRenderer, label: string) => {
  const [button] = byLabel(renderer, label);
  if (!button) throw new Error(`Missing control ${label}`);
  await act(async () => (button.props as { onPress: () => void }).onPress());
};

/** Drives the map's region-change handler the way a pan or zoom would. */
const moveMap = async (renderer: ReactTestRenderer, bounds: number[], zoom: number) => {
  const map = renderer.root.findByType('Map' as unknown as React.ElementType);
  await act(async () => {
    (
      map.props as { onRegionDidChange: (event: { nativeEvent: unknown }) => void }
    ).onRegionDidChange({
      nativeEvent: { bounds, zoom, center: [72.88, 19.07], bearing: 0, pitch: 0 }
    });
    await new Promise((resolve) => setTimeout(resolve, 190));
  });
};

describe('the turf map', () => {
  // A refusal is remembered for the app session; each test is a fresh one.
  beforeEach(forgetSettledClaims);
  it('covers the native view until the first map render and shows a fallback on failure', async () => {
    const renderer = await renderTurf(stubApi({}));
    const map = renderer.root.findByType('Map' as unknown as React.ElementType);
    const cover = () =>
      renderer.root.findAll(
        (node) => typeof node.type === 'string' && node.props.testID === 'map-loading-cover'
      );

    expect(map.props.androidView).toBe('texture');
    expect(cover()).toHaveLength(1);
    await act(async () => map.props.onDidFinishRenderingMap());
    expect(cover()).toHaveLength(0);

    await act(async () => map.props.onDidFailLoadingMap());
    expect(textOf(renderer)).toContain("The map isn't available");
    await act(async () => renderer.unmount());
  });

  it('opens the city view when a regional cluster is tapped', async () => {
    const centroid = [72.88, 19.07];
    const renderer = await renderTurf(
      stubApi({
        clusters: [
          { centroid, claimCount: 3, holderCount: 2, totalAreaSqm: 90000, includesSelf: true }
        ]
      })
    );
    await moveMap(renderer, [72.6, 18.8, 73.1, 19.4], 10);
    expect(claimSource(renderer)?.props.data.features).toEqual([]);
    expect(textOf(renderer)).toContain('3 zones');
    expect(byLabel(renderer, 'My Turf')).toHaveLength(0);
    location.setStop.mockClear();
    await press(renderer, '2 runners hold ground here, including you. 900 Turf points in total.');
    expect(location.setStop).toHaveBeenCalledExactlyOnceWith({
      center: centroid,
      zoom: 11.6,
      pitch: 0,
      bearing: 0,
      duration: 0
    });
  });

  it('shows and centers on the first location fix without tapping recenter', async () => {
    location.position.mockReturnValue({ center: [72.9, 19.1], bearing: 10 });
    location.setStop.mockClear();
    try {
      const api = stubApi({});
      const renderer = await renderTurf(api);
      expect(byLabel(renderer, 'Your position').length).toBeGreaterThan(0);
      expect(location.setStop).toHaveBeenCalledExactlyOnceWith({
        center: [72.9, 19.1],
        duration: 0
      });
      location.position.mockReturnValue({ center: [72.91, 19.1], bearing: 10 });
      await act(async () => renderer.update(React.createElement(TurfScreen, { api })));
      expect(location.setStop).toHaveBeenCalledTimes(1);
    } finally {
      location.position.mockReset();
    }
  });

  it('keeps a manually chosen camera when GPS resumes after the hidden map was released', async () => {
    const api = stubApi({});
    const mount = async (accountId: string) => {
      let renderer!: ReactTestRenderer;
      await act(async () => {
        renderer = create(<TurfScreen api={api} accountId={accountId} />);
      });
      return renderer;
    };
    const first = await mount(ME);
    const map = first.root.findByType('Map' as unknown as React.ElementType);
    await act(async () => map.props.onRegionWillChange({ nativeEvent: { userInteraction: true } }));
    await moveMap(first, [72.86, 19.06, 72.9, 19.1], 13);
    await act(async () => first.unmount());

    location.setStop.mockClear();
    location.position.mockReturnValue({ center: claim().centroid, bearing: 10 });
    try {
      const reopened = await mount(ME);
      const camera = reopened.root.findByType('Camera' as unknown as React.ElementType);
      expect(camera.props.initialViewState).toMatchObject({
        center: [72.88, 19.07],
        zoom: 13,
        pitch: 0
      });
      expect(location.setStop).not.toHaveBeenCalled();
      await act(async () => reopened.unmount());
      const other = await mount(RIVAL);
      expect(location.setStop).toHaveBeenCalledTimes(1);
      await act(async () => other.unmount());
    } finally {
      location.position.mockReset();
    }
  });

  it('coalesces five rapid viewport changes into one request for the last view', async () => {
    const api = stubApi({});
    const claims = vi.spyOn(api, 'getTerritoryClaims');
    const renderer = await renderTurf(api);
    claims.mockClear();
    const map = renderer.root.findByType('Map' as unknown as React.ElementType);
    await act(async () => {
      for (const west of [73, 73.2, 73.4, 73.6, 73.8]) {
        map.props.onRegionDidChange({
          nativeEvent: { bounds: [west, 19, west + 0.1, 19.1], zoom: 13, center: [west, 19] }
        });
      }
      await new Promise((resolve) => setTimeout(resolve, 190));
    });
    // The last view plus its 12.5% margin, without the cell grid at zoom 13.
    expect(claims).toHaveBeenCalledTimes(1);
    const [bounds, grid] = claims.mock.calls[0]!;
    expect(bounds.west).toBeCloseTo(73.7875, 9);
    expect(bounds.east).toBeCloseTo(73.9125, 9);
    expect(bounds.south).toBeCloseTo(18.9875, 9);
    expect(bounds.north).toBeCloseTo(19.1125, 9);
    expect(grid).toBe(false);
  });

  it('keeps the latest viewport when an older request finishes after it', async () => {
    const api = stubApi({});
    let finishFirst!: (value: TerritoryClaimMapResponse) => void;
    vi.spyOn(api, 'getTerritoryClaims')
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finishFirst = resolve;
          })
      )
      .mockResolvedValue({ claims: [], truncated: false, mapNote: MAP_NOTE });
    const renderer = await renderTurf(api);

    await moveMap(renderer, [73.8, 19, 73.9, 19.1], 13);
    await act(async () => {
      finishFirst({ claims: [claim()], truncated: false, mapNote: MAP_NOTE });
    });

    expect(
      (claimSource(renderer)?.props as { data: { features: unknown[] } }).data.features
    ).toHaveLength(0);
  });
  it('asks for the cell grid from zoom 15.5 and asks again crossing it either way', async () => {
    const api = stubApi({});
    const claims = vi.spyOn(api, 'getTerritoryClaims');
    const renderer = await renderTurf(api);
    const view = [72.87, 19.07, 72.89, 19.09];
    await moveMap(renderer, view, 15.49);
    expect(claims).toHaveBeenLastCalledWith(expect.anything(), false);
    claims.mockClear();

    // The same box each time: only the zoom line is crossed, and only just.
    await moveMap(renderer, view, 15.5);
    expect(claims).toHaveBeenCalledExactlyOnceWith(
      { west: view[0], south: view[1], east: view[2], north: view[3] },
      true
    );
    await moveMap(renderer, view, 15.49);
    expect(claims).toHaveBeenCalledTimes(2);
    expect(claims).toHaveBeenLastCalledWith(expect.anything(), false);
  });

  it('draws a short pan from the loaded margin and asks again once the view leaves it', async () => {
    const east = claim({
      id: '00000000-0000-4000-8000-0000000000c2',
      boundary: [
        [72.902, 19.08],
        [72.904, 19.08],
        [72.904, 19.082],
        [72.902, 19.082]
      ],
      centroid: [72.903, 19.081]
    });
    // Exercise the real session-scoped client cache, counting network requests.
    const auth = createAuthStorage({
      getItemAsync: async () =>
        JSON.stringify({ accessToken: 'a', refreshToken: 'r', expiresInSeconds: 600 }),
      setItemAsync: async () => undefined,
      deleteItemAsync: async () => undefined
    });
    const now = vi.spyOn(Date, 'now').mockReturnValue(100_000);
    onTestFinished(() => {
      now.mockRestore();
    });
    const fetcher = vi.fn(async () =>
      Response.json({
        claims: [claim(), east],
        truncated: false,
        mapNote: MAP_NOTE
      })
    );
    const client = new MobileApiClient('https://api.runsphere.test', fetcher, auth);
    const api = stubApi({});
    api.getTerritoryClaims = client.getTerritoryClaims.bind(client);
    const renderer = await renderTurf(api);
    await moveMap(renderer, [72.86, 19.06, 72.9, 19.1], 13);
    // The second loop is in the margin, not on screen, so it is neither drawn nor counted.
    expect(claimSource(renderer)?.props.data.features).toHaveLength(1);
    expect(textOf(renderer)).toContain('1 zone');
    fetcher.mockClear();

    // A tenth of the screen east: the loop's edge comes into view.
    await moveMap(renderer, [72.864, 19.06, 72.904, 19.1], 13);
    expect(fetcher).not.toHaveBeenCalled();
    expect(claimSource(renderer)?.props.data.features).toHaveLength(2);
    expect(textOf(renderer)).toContain('2 zones');

    now.mockReturnValue(121_000);
    await moveMap(renderer, [72.863, 19.06, 72.903, 19.1], 13);
    expect(fetcher).toHaveBeenCalledTimes(1);

    // A fifth of the screen further passes the margin, though not the 25% rule.
    await moveMap(renderer, [72.872, 19.06, 72.912, 19.1], 13);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('asks again for exactly the visible box when the padded answer was cut short', async () => {
    const getTerritoryClaims = vi.fn(async (bounds: { west: number }) => ({
      claims: [claim()],
      // Only the padded box (west of 72.8) has more ground than fits.
      truncated: bounds.west < 72.8,
      mapNote: MAP_NOTE
    }));
    const renderer = await renderTurf({
      ...stubApi({}),
      getTerritoryClaims
    } as unknown as MobileApiClient);
    getTerritoryClaims.mockClear();

    await moveMap(renderer, [72.8, 19, 72.95, 19.15], 13);

    expect(getTerritoryClaims).toHaveBeenCalledTimes(2);
    expect(getTerritoryClaims).toHaveBeenLastCalledWith(
      { west: 72.8, south: 19, east: 72.95, north: 19.15 },
      false
    );
    expect(textOf(renderer)).not.toContain('Zoom in to see it all');
    expect(claimSource(renderer)?.props.data.features).toHaveLength(1);

    // Once the margin hits the cap, nearby pans go straight to the visible bounds.
    getTerritoryClaims.mockClear();
    await moveMap(renderer, [72.85, 19, 73, 19.15], 13);
    expect(getTerritoryClaims).toHaveBeenCalledExactlyOnceWith(
      { west: 72.85, south: 19, east: 73, north: 19.15 },
      false
    );
  });

  it('reloads the ground after a claim at the zoom now on screen, not from what was loaded', async () => {
    const api = stubApi({ runs: [{ id: 'run-1', status: 'derived' }] });
    const claims = vi.spyOn(api, 'getTerritoryClaims');
    const renderer = await renderTurf(api);
    const view = [72.87, 19.07, 72.89, 19.09];
    await moveMap(renderer, view, 16);
    claims.mockClear();

    await press(renderer, 'Claim ground from your last run');
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    // The view is inside what was loaded, but that was before the claim.
    expect(claims).toHaveBeenCalledExactlyOnceWith(expect.anything(), true);
  });

  it('defers Map Intel requests until the panel opens', async () => {
    const api = stubApi({});
    const requests = [
      vi.spyOn(api, 'getTerritoryRecommendations'),
      vi.spyOn(api, 'getTerritoryClaimActivity'),
      vi.spyOn(api, 'getTerritoryLeaderboard')
    ];
    const renderer = await renderTurf(api);

    for (const request of requests) expect(request).not.toHaveBeenCalled();
    await press(renderer, 'Open map details');
    for (const request of requests) expect(request).toHaveBeenCalledTimes(1);
  });

  it('switches the map between 3D and flat 2D, and back', async () => {
    const renderer = await renderTurf(stubApi({}));
    location.setStop.mockClear();

    const camera = renderer.root.findByType('Camera' as unknown as React.ElementType);
    expect(camera.props.initialViewState).toMatchObject({ zoom: 11.6, pitch: 0 });
    await press(renderer, 'Show the map in 3D');
    expect(location.setStop).toHaveBeenLastCalledWith({ pitch: 52, duration: 0 });
    await press(renderer, 'Show the map flat');
    expect(location.setStop).toHaveBeenLastCalledWith({ pitch: 0, duration: 0 });
  });

  it('invites somebody holding nothing to claim some', async () => {
    const renderer = await renderTurf(stubApi({}));

    expect(textOf(renderer)).not.toContain('You hold no ground yet');
    await press(renderer, 'Open map details');
    expect(textOf(renderer)).toContain('You hold no ground yet');
  });

  it('draws the ground people hold once the map has moved', async () => {
    const renderer = await renderTurf(stubApi({}));
    await moveMap(renderer, [72.8, 19, 72.95, 19.15], 13);

    const data = (claimSource(renderer)?.props as { data: { features: unknown[] } }).data;
    expect(data.features).toHaveLength(1);
  });

  it('puts a named pin on every claim', async () => {
    const renderer = await renderTurf(stubApi({}));
    await moveMap(renderer, [72.8, 19, 72.95, 19.15], 13);

    // ADR-0011: this map names holders. The pin is the reversal made visible.
    const pins = byLabel(
      renderer,
      'Ravi holds 900 Turf points in 10:00. Beat that time to take it. Held for at least seven days.'
    );
    expect(pins.length).toBeGreaterThan(0);
  });

  it('shows the target pace when a runner taps a rival claim', async () => {
    const renderer = await renderTurf(stubApi({}));
    await moveMap(renderer, [72.8, 19, 72.95, 19.15], 13);

    const [pin] = byLabel(
      renderer,
      'Ravi holds 900 Turf points in 10:00. Beat that time to take it. Held for at least seven days.'
    );
    await act(async () => {
      (pin!.props as { onPress: () => void }).onPress();
      await Promise.resolve();
    });

    expect(byLabel(renderer, 'Target pace: 8:20/km').length).toBeGreaterThan(0);
    expect(textOf(renderer)).toContain('View history');
    expect(textOf(renderer)).not.toContain('Lineage');
    const [historyButton] = byLabel(renderer, 'View history');
    const style = historyButton!.props.style({ pressed: false });
    expect(Object.assign({}, ...style).backgroundColor).toBe('#0A6');
    const label = historyButton!.find(
      (node) => typeof node.type === 'string' && node.props.children === 'View history'
    );
    expect(label.props.style.color).toBe('#fff');
    await act(async () => historyButton!.props.onPress());
    expect(textOf(renderer)).toContain('Turf history');
    await act(async () => byLabel(renderer, 'Back to the map')[0]!.props.onPress());
    expect(textOf(renderer)).toContain('View history');
    const camera = renderer.root.findByType('Camera' as unknown as React.ElementType);
    expect(camera.props.initialViewState).toMatchObject({
      center: [72.88, 19.07],
      zoom: 13,
      pitch: 0
    });
  });

  it('warns the holder that a faster runner takes their ground', async () => {
    const mine = claim({
      id: 'mine',
      owner: { id: ME, displayName: 'Me', avatarKey: 'orbit-01', isSelf: true }
    });
    const renderer = await renderTurf(
      stubApi({ map: { claims: [mine], truncated: false, mapNote: MAP_NOTE } })
    );
    await moveMap(renderer, [72.8, 19, 72.95, 19.15], 13);

    const [pin] = byLabel(
      renderer,
      'Your ground, 900 Turf points, held in 10:00. Held for at least seven days.'
    );
    await act(async () => {
      (pin!.props as { onPress: () => void }).onPress();
      await Promise.resolve();
    });

    expect(textOf(renderer)).toContain('A faster loop can take your turf.');
  });

  it('does not fetch ground while zoomed out to the globe', async () => {
    const getTerritoryClaims = vi.fn(() =>
      Promise.resolve({ claims: [], truncated: false, mapNote: MAP_NOTE })
    );
    const api = {
      ...stubApi({}),
      getTerritoryClaims
    } as unknown as MobileApiClient;
    const renderer = await renderTurf(api);
    // Opening at city zoom asks for the ground under the camera; only the
    // zoom-out matters here.
    getTerritoryClaims.mockClear();

    await moveMap(renderer, [-180, -85, 180, 85], 2);

    expect(getTerritoryClaims).not.toHaveBeenCalled();
    expect(textOf(renderer)).toContain('No turf here yet.');
    expect(byLabel(renderer, 'All Turf')).toHaveLength(0);
    expect(textOf(renderer)).not.toContain('1 zone');
  });

  it('keeps a failed request distinct from an empty area and retries in place', async () => {
    const api = stubApi({});
    const fetch = vi.spyOn(api, 'getTerritoryClaims').mockRejectedValueOnce(new Error('offline'));
    const renderer = await renderTurf(api);
    expect(textOf(renderer)).toContain('Couldn’t load turf.');
    expect(textOf(renderer)).not.toContain('No turf here');
    await press(renderer, 'Retry loading turf');
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(fetch.mock.calls[0]).toEqual(fetch.mock.calls[1]);
    expect(textOf(renderer)).toContain('1 zone');
    expect(byLabel(renderer, 'Retry loading turf')).toHaveLength(0);
  });

  it('asks for the ground under the camera before the map has drawn', async () => {
    const getTerritoryClaims = vi.fn(() =>
      Promise.resolve({ claims: [claim()], truncated: false, mapNote: MAP_NOTE })
    );
    const renderer = await renderTurf({
      ...stubApi({}),
      getTerritoryClaims
    } as unknown as MobileApiClient);

    // No region event yet: the request comes from the opening camera alone.
    expect(getTerritoryClaims).toHaveBeenCalledTimes(1);
    const [bounds] = getTerritoryClaims.mock.calls[0] as unknown as [
      { west: number; east: number; south: number; north: number }
    ];
    expect(bounds.west).toBeLessThan(72.8777);
    expect(bounds.east).toBeGreaterThan(72.8777);
    const drawn = (claimSource(renderer)?.props as { data?: { features: unknown[] } }).data;
    expect(drawn?.features.length).toBeGreaterThan(0);
  });

  it('stays quiet while hidden and refreshes when shown again', async () => {
    const getTerritoryClaims = vi.fn(() =>
      Promise.resolve({ claims: [], truncated: false, mapNote: MAP_NOTE })
    );
    const getTerritoryClaimSummary = vi.fn(() =>
      Promise.resolve({ claimCount: 0, totalAreaSqm: 0, lostCount: 0 })
    );
    const api = {
      ...stubApi({}),
      getTerritoryClaims,
      getTerritoryClaimSummary
    } as unknown as MobileApiClient;
    let renderer!: ReactTestRenderer;
    await act(async () => {
      renderer = create(React.createElement(TurfScreen, { api, visible: true }));
    });
    getTerritoryClaims.mockClear();
    getTerritoryClaimSummary.mockClear();

    await act(async () =>
      renderer.update(React.createElement(TurfScreen, { api, visible: false }))
    );
    expect(getTerritoryClaims).not.toHaveBeenCalled();
    expect(getTerritoryClaimSummary).not.toHaveBeenCalled();

    await act(async () => renderer.update(React.createElement(TurfScreen, { api, visible: true })));
    expect(getTerritoryClaims).toHaveBeenCalledTimes(1);
    expect(getTerritoryClaimSummary).toHaveBeenCalledTimes(1);
  });

  it('says when there was more ground than it could draw', async () => {
    const renderer = await renderTurf(
      stubApi({ map: { claims: [claim()], truncated: true, mapNote: MAP_NOTE } })
    );
    await moveMap(renderer, [72.8, 19, 72.95, 19.15], 13);

    // Silence here would read as "this is all the ground there is".
    expect(textOf(renderer)).toContain('Zoom in to see it all');
  });

  it('says what the map records about people in map intel', async () => {
    const renderer = await renderTurf(stubApi({}));
    await moveMap(renderer, [72.8, 19, 72.95, 19.15], 13);

    await press(renderer, 'Open map details');
    expect(textOf(renderer)).toContain('the holder’s name');
  });

  it('keeps the ground on screen when a refresh fails', async () => {
    let call = 0;
    const api = {
      ...stubApi({}),
      getTerritoryClaims: () => {
        call += 1;
        return call === 1
          ? Promise.resolve({ claims: [claim()], truncated: false, mapNote: MAP_NOTE })
          : Promise.reject(new Error('offline'));
      }
    } as unknown as MobileApiClient;
    const renderer = await renderTurf(api);
    await moveMap(renderer, [72.8, 19, 72.95, 19.15], 13);
    await moveMap(renderer, [73.5, 19, 73.65, 19.15], 13);

    // A map that empties on a dropped request reads as "nobody holds anything
    // here", which is a claim about a city rather than about the network.
    expect(
      (claimSource(renderer)?.props as { data: { features: unknown[] } }).data.features
    ).toHaveLength(1);
    expect(textOf(renderer)).toContain('Showing what was last loaded');
  });

  it('reports takeovers as something that happened to a person', async () => {
    const renderer = await renderTurf(
      stubApi({
        activity: {
          data: [
            {
              id: '00000000-0000-4000-8000-0000000000e1',
              rival: { id: RIVAL, displayName: 'Ravi', avatarKey: 'orbit-04', isSelf: false },
              previousDurationSeconds: 900,
              newDurationSeconds: 720,
              takenFromSelf: true,
              createdAt: '2026-09-06T06:00:00.000Z'
            }
          ]
        }
      })
    );

    await press(renderer, 'Open map details');
    expect(textOf(renderer)).toContain('Ravi took your ground — 12:00 against your 15:00.');
  });

  it('offers to claim a finished run, and never claims one on its own', async () => {
    const claimTerritory = vi.fn(() =>
      Promise.resolve({
        claimed: true,
        message: 'Ground claimed.',
        takenOverCount: 0,
        isFirstClaim: false
      })
    );
    const api = {
      ...stubApi({ runs: [{ id: 'run-1', status: 'derived' }] }),
      claimTerritory
    } as unknown as MobileApiClient;
    const renderer = await renderTurf(api);

    // Putting a name on a public map is an act somebody takes, not something
    // that happens to them because they went for a run (ADR-0011).
    expect(claimTerritory).not.toHaveBeenCalled();

    const [button] = byLabel(renderer, 'Claim ground from your last run');
    await act(async () => {
      (button!.props as { onPress: () => void }).onPress();
      await Promise.resolve();
    });

    expect(claimTerritory).toHaveBeenCalledWith('run-1');
  });

  it('stops offering a run whose loop can never claim, but keeps one a holder beat', async () => {
    const tooSmall = 'That loop encloses too little ground to claim. Go around a bigger block.';
    const claimTerritory = vi.fn(() =>
      Promise.resolve({ claimed: false, refusal: 'too_small', message: tooSmall, carves: [] })
    );
    const api = {
      ...stubApi({ runs: [{ id: 'run-1', status: 'derived' }] }),
      claimTerritory
    } as unknown as MobileApiClient;
    const renderer = await renderTurf(api);

    await press(renderer, 'Claim ground from your last run');

    expect(textOf(renderer)).toContain(tooSmall);
    expect(byLabel(renderer, 'Claim ground from your last run')).toEqual([]);

    const beaten = vi.fn(() =>
      Promise.resolve({
        claimed: false,
        refusal: 'slower_than_holder',
        message: 'Beat them on speed.',
        carves: []
      })
    );
    const again = await renderTurf({
      ...stubApi({ runs: [{ id: 'run-2', status: 'derived' }] }),
      claimTerritory: beaten
    } as unknown as MobileApiClient);

    await press(again, 'Claim ground from your last run');

    expect(beaten).toHaveBeenCalledWith('run-2');
    expect(byLabel(again, 'Claim ground from your last run')).not.toEqual([]);
  });

  it('offers nothing to claim when no run has been validated', async () => {
    const renderer = await renderTurf(stubApi({ runs: [{ id: 'run-1', status: 'validating' }] }));

    expect(byLabel(renderer, 'Claim ground from your last run')).toEqual([]);
  });

  it('claims the run selected in Results even when a newer run can also claim', async () => {
    const claimTerritory = vi.fn(() => Promise.resolve({ claimed: false, message: 'Try again.' }));
    const activityStatus = vi.fn(async () => ({
      status: 'derived',
      geometry: {
        type: 'LineString',
        coordinates: [
          [0, 0],
          [1, 1]
        ]
      }
    }));
    const api = {
      ...stubApi({
        runs: [
          { id: 'newer', status: 'derived' },
          { id: 'selected', status: 'derived' }
        ],
        claim: claimTerritory
      }),
      activityStatus
    } as unknown as MobileApiClient;
    const renderer = await renderTurf(api, 'selected');

    expect(activityStatus).toHaveBeenCalledWith('selected');
    expect(textOf(renderer)).toContain('Preview with privacy settings applied.');
    expect(claimTerritory).not.toHaveBeenCalled();
    await press(renderer, 'Claim ground from this run');
    expect(claimTerritory).toHaveBeenCalledWith('selected');
  });

  it('shows the refusal in the server own words when a loop was not claimable', async () => {
    const api = {
      ...stubApi({ runs: [{ id: 'run-1', status: 'derived' }] }),
      claimTerritory: () =>
        Promise.resolve({
          claimed: false,
          refusal: 'slower_than_holder',
          message: 'Someone already holds this ground with a faster loop.',
          takenOverCount: 0,
          isFirstClaim: false
        })
    } as unknown as MobileApiClient;
    const renderer = await renderTurf(api);

    const [button] = byLabel(renderer, 'Claim ground from your last run');
    await act(async () => {
      (button!.props as { onPress: () => void }).onPress();
      await Promise.resolve();
    });

    expect(textOf(renderer)).toContain('already holds this ground with a faster loop');
  });

  it('warns before a first claim that this goes on a public map', async () => {
    const renderer = await renderTurf(stubApi({ runs: [{ id: 'run-1', status: 'derived' }] }));

    // The people most exposed by this map are the ones who never thought to
    // set a private area, so everybody is told once, when it matters.
    expect(textOf(renderer)).toContain('set a private area in Profile settings first');
  });

  it('does not repeat that warning to somebody who already holds ground', async () => {
    const renderer = await renderTurf(
      stubApi({
        runs: [{ id: 'run-1', status: 'derived' }],
        summary: { claimCount: 3, totalAreaSqm: 270_000, lostCount: 0 }
      })
    );

    expect(textOf(renderer)).not.toContain('set a private area in Profile settings first');
  });

  it('points a first-time claimer at privacy zones once the ground is theirs', async () => {
    const api = {
      ...stubApi({ runs: [{ id: 'run-1', status: 'derived' }] }),
      claimTerritory: () =>
        Promise.resolve({
          claimed: true,
          message: 'Ground claimed.',
          takenOverCount: 0,
          isFirstClaim: true
        })
    } as unknown as MobileApiClient;
    const renderer = await renderTurf(api);

    const [button] = byLabel(renderer, 'Claim ground from your last run');
    await act(async () => {
      (button!.props as { onPress: () => void }).onPress();
      await Promise.resolve();
    });

    expect(textOf(renderer)).toContain('now on a public map with your name on it');
  });

  describe('the moment ground is claimed', () => {
    const mine = claim({
      id: '00000000-0000-4000-8000-0000000000c9',
      owner: { id: ME, displayName: 'Me', avatarKey: 'orbit-01', isSelf: true }
    });
    const claimIt = async (result: Record<string, unknown>) => {
      let claimed = false;
      const base = stubApi({ runs: [{ id: 'run-1', status: 'derived' }] });
      const api = {
        ...base,
        getTerritoryClaims: async () => ({
          claims: claimed ? [mine] : [claim()],
          truncated: false,
          mapNote: MAP_NOTE
        }),
        claimTerritory: async () => {
          claimed = result.claimed === true;
          return { message: 'Ground.', takenOverCount: 1, isFirstClaim: false, ...result };
        }
      } as unknown as MobileApiClient;
      const renderer = await renderTurf(api);
      await press(renderer, 'Claim ground from your last run');
      await act(async () => {
        for (let turn = 0; turn < 10; turn += 1) await Promise.resolve();
      });
      const source = (id: string) =>
        renderer.root
          .findAllByType('GeoJSONSource' as unknown as React.ElementType)
          .find((node) => node.props.id === id);
      const drawn = () =>
        (
          source('turf-claims')!.props.data as { features: { properties: { claimId: string } }[] }
        ).features.map((feature) => feature.properties.claimId);
      return { renderer, source, drawn };
    };

    it('keeps the beaten holder on the map until your colour has covered them, once', async () => {
      theme.reduceMotion = false;
      vi.useFakeTimers();
      onTestFinished(() => {
        theme.reduceMotion = true;
        vi.useRealTimers();
      });
      const { renderer, source, drawn } = await claimIt({ claimed: true, claim: mine });
      expect(source('turf-claim-spread')).toBeDefined();
      expect(drawn()).toEqual([claim().id]);
      await act(async () => void vi.advanceTimersByTime(2_000));
      expect(source('turf-claim-spread')).toBeUndefined();
      expect(drawn()).toEqual([mine.id]);
      act(() => renderer.unmount());
    });

    it('goes straight to the new map with reduce motion on', async () => {
      const { source, drawn } = await claimIt({ claimed: true, claim: mine });
      expect(source('turf-claim-spread')).toBeUndefined();
      expect(drawn()).toEqual([mine.id]);
    });

    it('never plays for a run that claimed nothing', async () => {
      theme.reduceMotion = false;
      onTestFinished(() => void (theme.reduceMotion = true));
      const { renderer, source } = await claimIt({
        claimed: false,
        refusal: 'slower_than_holder',
        claim: mine
      });
      expect(source('turf-claim-spread')).toBeUndefined();
      act(() => renderer.unmount());
    });
  });

  it('shows a live event and what it is for', async () => {
    const renderer = await renderTurf(
      stubApi({
        events: [
          {
            id: 'event-1',
            title: 'Capture the Park',
            description: 'Hold ground in the park this weekend.',
            startsAt: '2000-01-01T00:00:00.000Z',
            endsAt: '2999-01-01T00:00:00.000Z',
            boundary: [
              [72.87, 19.07],
              [72.89, 19.07],
              [72.89, 19.09]
            ],
            centroid: [72.88, 19.08],
            reward: 'A cosmetic badge',
            status: 'live',
            heldClaimCount: 6,
            selfClaimCount: 2
          }
        ]
      })
    );
    await press(renderer, 'Open map details');
    const rendered = textOf(renderer);

    expect(rendered).toContain('Capture the Park');
    expect(rendered).toContain('2 of 6 yours');
    // Rewards are cosmetic only, and the screen says which.
    expect(rendered).toContain('A cosmetic badge');
  });

  it('shows the leaderboard and what it counts', async () => {
    const renderer = await renderTurf(
      stubApi({
        board: {
          scope: 'individual',
          period: 'season',
          seasonMonth: '2026-09',
          metric: 'area',
          entries: [
            {
              rank: 1,
              owner: { id: RIVAL, displayName: 'Ravi', avatarKey: 'orbit-04', isSelf: false },
              totalAreaSqm: 270_000,
              claimCount: 3,
              defendedCount: 1,
              isSelf: false
            }
          ],
          note: 'Total ground currently held. Ground you lose stops counting.'
        }
      })
    );
    await press(renderer, 'Open map details');
    const rendered = textOf(renderer);

    expect(rendered).toContain('Ravi');
    expect(rendered).toContain('2,700 Turf points');
    // A board has to say what it counts, or a rank is just a number.
    expect(rendered).toContain('Ground you lose stops counting');
  });
});

describe('the zone bar', () => {
  const MINE = '00000000-0000-4000-8000-0000000000aa';

  const mixedMap = {
    claims: [
      claim({
        id: '00000000-0000-4000-8000-0000000000d1',
        owner: { id: MINE, displayName: 'You', avatarKey: 'orbit-01', isSelf: true },
        cityTag: 'Mumbai'
      }),
      claim({
        id: '00000000-0000-4000-8000-0000000000d2',
        owner: { id: RIVAL, displayName: 'Ravi', avatarKey: 'orbit-04', isSelf: false },
        cityTag: 'Pune',
        status: 'contested' as const
      })
    ],
    truncated: false,
    mapNote: MAP_NOTE
  };

  /** Selects a zone chip the way a person would, by the name it announces. */
  const chooseFilter = async (renderer: ReactTestRenderer, label: string) => {
    await press(renderer, label);
  };

  const drawnIds = (renderer: ReactTestRenderer): string[] => {
    const source = claimSource(renderer);
    const data = (
      source?.props as { data?: { features?: { properties?: { claimId?: string } }[] } }
    )?.data;
    return (data?.features ?? []).map((feature) => String(feature.properties?.claimId));
  };

  it('offers the four filters and draws everything by default', async () => {
    const renderer = await renderTurf(stubApi({ map: mixedMap }));
    await moveMap(renderer, [72.87, 19.07, 72.89, 19.09], 14);

    expect(byLabel(renderer, 'Territory filters').length).toBeGreaterThan(0);
    for (const label of ['All Turf', 'My Turf', 'Rivals', 'Contested'])
      expect(byLabel(renderer, label).length).toBeGreaterThan(0);
    expect(drawnIds(renderer)).toHaveLength(2);
    expect(textOf(renderer)).toContain('2 zones');
  });

  it('narrows the ground drawn to the chosen filter', async () => {
    const renderer = await renderTurf(stubApi({ map: mixedMap }));
    await moveMap(renderer, [72.87, 19.07, 72.89, 19.09], 14);

    await chooseFilter(renderer, 'My Turf');
    expect(drawnIds(renderer)).toEqual(['00000000-0000-4000-8000-0000000000d1']);
    expect(textOf(renderer)).toContain('1 of 2 zones');

    await chooseFilter(renderer, 'Contested');
    expect(drawnIds(renderer)).toEqual(['00000000-0000-4000-8000-0000000000d2']);
  });

  it('says a filtered view is filtered, so it never reads as unclaimed ground', async () => {
    const onlyRivals = {
      ...mixedMap,
      claims: [mixedMap.claims[1]!]
    };
    const renderer = await renderTurf(stubApi({ map: onlyRivals }));
    await moveMap(renderer, [72.87, 19.07, 72.89, 19.09], 14);

    await chooseFilter(renderer, 'My Turf');
    expect(drawnIds(renderer)).toHaveLength(0);
    const shown = textOf(renderer);
    expect(shown).toContain('No zone here is yours');
    expect(shown).toContain('1 held in this view');
    expect(shown).not.toContain('No ground is held in this view yet.');
  });

  it('says what to tap after Ghost Race was picked on the Run tab (M9 9.6)', async () => {
    const render = async (api: MobileApiClient) => {
      let renderer!: ReactTestRenderer;
      await act(async () => {
        renderer = create(
          React.createElement(TurfScreen, { api, ghostHint: true, onGhostRace: () => undefined })
        );
      });
      await act(async () => {
        await Promise.resolve();
      });
      await moveMap(renderer, [72.8, 19, 72.95, 19.15], 13);
      return renderer;
    };
    const raceable = {
      claims: [claim({ ghostAvailable: true })],
      truncated: false,
      mapNote: MAP_NOTE
    };
    expect(textOf(await render(stubApi({ map: raceable })))).toContain(
      'Tap a rival’s ground to race it.'
    );
    expect(textOf(await render(stubApi({})))).toContain('No rival ground to race here.');
    expect(
      textOf(
        await render(
          stubApi({
            map: raceable,
            summary: { claimCount: 1, totalAreaSqm: 1, lostCount: 0, ghostRacesLeft: 0 }
          })
        )
      )
    ).toContain('No ghost races left this hour.');
    // Without the pick, the map says nothing of the kind.
    expect(textOf(await renderTurf(stubApi({ map: raceable })))).not.toContain('Tap a rival');
  });
});
