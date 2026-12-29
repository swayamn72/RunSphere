import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { contrastRatio, semanticTokens } from '@runsphere/ui';
import type { ActivitySession } from '../activity-recorder-core.js';
import { previewClaims } from './dashboard-preview.js';
import type { MobileApiClient } from '../api-client';

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const mocks = vi.hoisted(() => ({
  recorder: {
    get: vi.fn(),
    liveSamples: vi.fn(),
    liveSamplePage: vi.fn(),
    heartbeat: vi.fn(),
    transition: vi.fn(),
    appendSample: vi.fn(),
    list: vi.fn()
  },
  drag: undefined as ((event: unknown, gesture: { dx: number; dy: number }) => void) | undefined
}));

vi.mock('react-native', async () => {
  const React = await import('react');
  const native =
    (name: string) =>
    ({ children, ...props }: Record<string, unknown>) =>
      React.createElement(name as React.ElementType, props, children as React.ReactNode);
  return {
    useWindowDimensions: () => ({ width: 400, height: 800, fontScale: 1 }),
    AppState: { addEventListener: () => ({ remove: vi.fn() }) },
    Linking: { openSettings: vi.fn() },
    PanResponder: {
      create: (config: { onPanResponderRelease: typeof mocks.drag }) => {
        mocks.drag = config.onPanResponderRelease;
        return { panHandlers: {} };
      }
    },
    Pressable: native('Pressable'),
    StyleSheet: { create: (styles: unknown) => styles, absoluteFill: {}, hairlineWidth: 1 },
    Text: native('Text'),
    View: native('View')
  };
});
vi.mock('expo-location', () => ({}));
vi.mock('../activity-recorder.native', () => ({ activityRecorder: mocks.recorder }));
vi.mock('../run-verification.native', () => ({
  deviceAuthenticator: {},
  verificationDeviceStore: {}
}));
vi.mock('../location-adapter', () => ({
  isSyntheticLocationEnabled: false,
  recordingLocationAdapter: { subscribe: vi.fn() },
  runRecordingLocationAdapter: { subscribe: vi.fn().mockResolvedValue({ remove: vi.fn() }) }
}));
const theme = vi.hoisted(() => ({ scheme: 'light' as 'light' | 'dark' }));
vi.mock('../theme/theme', async () => {
  const { themeMock } = await import('../theme/theme-mock.js');
  return {
    useAppTheme: () => themeMock(theme.scheme).useAppTheme(),
    SurfaceScope: ({ children }: { children: React.ReactNode }) => children
  };
});
vi.mock('../components/HeroFill', () => ({ HeroFill: () => null }));
vi.mock('../components/GlowBackdrop', () => ({ GlowBackdrop: () => null }));
vi.mock('../components/BottomSheet', () => ({ BottomSheet: () => null }));
vi.mock('../components/LoopCallout', () => ({ LoopCallout: () => null }));
vi.mock('../components/primitives', () => ({ PrimaryButton: () => null, Stat: () => null }));
vi.mock('./QuestStopMarkers', () => ({ QuestStopMarkers: () => null }));
vi.mock('./RunShareSheet', () => ({ RunShareAction: () => null }));
vi.mock('../maps/MapSurface', async () => {
  const React = await import('react');
  return {
    MapSurface: (props: Record<string, unknown>) =>
      React.createElement(
        'MapSurface' as React.ElementType,
        props,
        props.showControls ? (props.controlOverlay as React.ReactNode) : null
      )
  };
});

const { liveRunContext } = await import('./LiveRunHud.js');
const { ActivityRecording } = await import('./ActivityScreens.js');

const quiet = { paused: false, recoveredPause: false, gpsWarning: false, freePan: false };

describe('the live run’s one line', () => {
  it('counts down to the start only when it is near, then says the loop closed', () => {
    expect(liveRunContext({ ...quiet, loop: { ready: false, gap: 1_200 } })).toBeUndefined();
    expect(liveRunContext({ ...quiet, loop: { ready: false, gap: 238 } })?.text).toBe(
      'Close the loop · 250 m'
    );
    expect(liveRunContext({ ...quiet, loop: { ready: false, gap: 62 } })?.text).toBe(
      'Close the loop · 60 m'
    );
    expect(
      liveRunContext({ ...quiet, closed: true, loop: { ready: false, gap: 200 } })?.success
    ).toBe(true);
    expect(liveRunContext({ ...quiet, loop: { ready: true, gap: 8 } })?.text).toBe(
      'Loop closed. Keep going if you like.'
    );
  });

  it('shows stops and time on a quest, even beside a GPS warning', () => {
    const stops = [
      { id: 'a', title: 'Gate', passed: true },
      { id: 'b', title: 'Pier', passed: false }
    ];
    const line = liveRunContext({ ...quiet, gpsWarning: true, quest: { stops, secondsLeft: 605 } });
    expect(line).toMatchObject({
      text: '1 of 2 stops passed · any order',
      detail: '10:05 left'
    });
    expect(line?.accessibilityLabel).toContain('Pier, not passed yet');
    expect(liveRunContext({ ...quiet, quest: { stops, secondsLeft: 0 } })?.text).toContain(
      "Time's up"
    );
  });

  it('keeps the route guide and the way back to following', () => {
    expect(liveRunContext({ ...quiet, guideName: 'Sea loop' })?.text).toContain('Sea loop');
    expect(liveRunContext({ ...quiet, guideName: 'Sea loop', freePan: true })?.text).toContain(
      'locate button'
    );
    expect(liveRunContext({ ...quiet, paused: true, recoveredPause: true })?.text).toContain(
      'still paused'
    );
  });
});

describe('the live run’s controls', () => {
  let stored: ActivitySession;
  const base: ActivitySession = {
    id: 'local-1',
    accountId: 'account-1',
    movementType: 'run',
    state: 'active',
    startedAt: '2026-08-28T06:00:00Z',
    updatedAt: '2026-08-28T06:01:00Z',
    durationSeconds: 360,
    distanceMeters: 1_200,
    acceptedSamples: 2,
    lastHeartbeatAt: '2026-08-28T06:01:00Z'
  };

  beforeEach(() => {
    vi.clearAllMocks();
    theme.scheme = 'light';
    stored = { ...base };
    mocks.recorder.get.mockImplementation(async () => stored);
    mocks.recorder.liveSamplePage.mockResolvedValue([]);
    mocks.recorder.liveSamples.mockResolvedValue([]);
    mocks.recorder.heartbeat.mockResolvedValue(undefined);
    mocks.recorder.transition.mockImplementation(async (_id, _account, from, to) => {
      if (from !== stored.state) return false;
      stored = { ...stored, state: to as ActivitySession['state'] };
      return true;
    });
  });

  const open = async (
    state: ActivitySession['state'] = 'active',
    api?: Pick<MobileApiClient, 'getTerritoryClaims'>
  ) => {
    stored = { ...stored, state };
    let renderer!: ReactTestRenderer;
    await act(async () => {
      renderer = create(
        <ActivityRecording
          {...(api ? { api } : {})}
          session={stored}
          accountId={base.accountId}
          onChange={vi.fn()}
          onExit={vi.fn()}
          sync={{ sync: vi.fn(), refresh: vi.fn(), delete: vi.fn(), syncPending: vi.fn() } as never}
        />
      );
    });
    return renderer;
  };
  const buttons = (renderer: ReactTestRenderer, label: string) =>
    renderer.root
      .findAllByType('Pressable' as React.ElementType)
      .filter((node) => node.props['accessibilityLabel'] === label);
  const words = (renderer: ReactTestRenderer) =>
    renderer.root
      .findAllByType('Text' as React.ElementType)
      .flatMap((node) => node.children)
      .filter((value): value is string => typeof value === 'string')
      .join(' ');

  it('keeps the trace and runner above tappable turf and leaves recording alone when hidden', async () => {
    const rival = previewClaims[1]!;
    const rows = rival.boundary.slice(0, 2).map(([longitude, latitude], i) => ({
      longitude,
      latitude,
      disposition: 'usable',
      accuracy: 5,
      segmentBreak: false,
      recordedAt: new Date(Date.parse(base.startedAt) + i * 1000).toISOString()
    }));
    mocks.recorder.liveSamplePage.mockResolvedValueOnce(rows);
    const api = {
      getTerritoryClaims: vi.fn(async () => ({
        claims: [...previewClaims],
        truncated: false,
        mapNote: ''
      }))
    };
    const renderer = await open('active', api);
    const map = () => renderer.root.findByType('MapSurface' as React.ElementType).props;
    const kinds = () => map().localLayers.map((layer: { kind: string }) => layer.kind);
    expect(map().initialFollowZoom).toBe(14);
    expect(buttons(renderer, 'Show turf')[0]!.props.accessibilityState.checked).toBe(true);
    const [x, y] = rival.centroid;
    await act(async () => {
      map().onViewportChange([x - 0.01, y - 0.01, x + 0.01, y + 0.01], 14);
      await new Promise((resolve) => setTimeout(resolve, 600));
    });
    expect(kinds()).toEqual(['live-turf', 'run-glow', 'line', 'runner-location']);
    const layer = map().localLayers[0];
    expect(
      layer.data.features.map(
        (feature: { properties: { colour: string } }) => feature.properties.colour
      )
    ).toEqual([
      semanticTokens.light.zone.owned,
      semanticTokens.light.zone.rival,
      semanticTokens.light.zone.neutral
    ]);
    expect(JSON.stringify(layer.data)).not.toContain(rival.owner.displayName);
    await act(async () => layer.onClaimPress(rival.id));
    expect(words(renderer)).toContain(rival.owner.displayName);
    expect(words(renderer)).toContain('Target pace');
    expect(words(renderer)).toContain('5:11/km');
    await act(async () => buttons(renderer, 'Close turf details')[0]!.props.onPress());
    expect(words(renderer)).not.toContain('Target pace');
    await act(async () => layer.onClaimPress(previewClaims[0]!.id));
    expect(words(renderer)).toContain('Your turf');
    await act(async () => buttons(renderer, 'Show turf')[0]!.props.onPress());
    expect(words(renderer)).not.toContain('Your turf');
    expect(kinds()).toEqual(['run-glow', 'line', 'runner-location']);
    expect(mocks.recorder.transition).not.toHaveBeenCalled();
    await act(async () => buttons(renderer, 'Show turf')[0]!.props.onPress());
    expect(kinds()[0]).toBe('live-turf');
    await act(async () => buttons(renderer, 'Lock run controls')[0]!.props.onPress());
    expect(buttons(renderer, 'Show turf')).toHaveLength(0);
    await act(async () => renderer.unmount());
  });

  it('keeps the overlay available while paused and out of Free runs', async () => {
    const api = { getTerritoryClaims: vi.fn() };
    const paused = await open('paused', api);
    expect(buttons(paused, 'Show turf')).toHaveLength(1);
    await act(async () => paused.unmount());
    stored = { ...base, runStart: { mode: 'free' } };
    const free = await open('active', api);
    expect(buttons(free, 'Show turf')).toHaveLength(0);
    expect(
      free.root.findByType('MapSurface' as React.ElementType).props.onViewportChange
    ).toBeUndefined();
    expect(api.getTerritoryClaims).not.toHaveBeenCalled();
    await act(async () => free.unmount());
  });

  it('offers only Pause while running, and Resume and Finish once paused', async () => {
    const renderer = await open();
    expect(words(renderer)).toContain('Recording');
    expect(words(renderer)).not.toContain('TURF RUN');
    expect(buttons(renderer, 'Finish')).toHaveLength(0);
    expect(buttons(renderer, 'Resume run')).toHaveLength(0);

    await act(async () => buttons(renderer, 'Pause run')[0]!.props.onPress());
    expect(stored.state).toBe('paused');
    expect(buttons(renderer, 'Pause run')).toHaveLength(0);
    expect(buttons(renderer, 'Resume run')).toHaveLength(1);

    // A tap never finishes a run; a hold does.
    await act(async () => buttons(renderer, 'Finish')[0]!.props.onPress());
    expect(stored.state).toBe('paused');
    await act(async () => buttons(renderer, 'Finish')[0]!.props.onLongPress());
    expect(stored.state).toBe('completed-local');
    await act(async () => renderer.unmount());
  });

  it('locks only the controls and requires a hold to unlock', async () => {
    const renderer = await open();
    await act(async () => buttons(renderer, 'Lock run controls')[0]!.props.onPress());
    expect(buttons(renderer, 'Pause run')).toHaveLength(0);
    expect(buttons(renderer, 'Show larger stats')).toHaveLength(0);
    expect(words(renderer)).toContain('1.20');
    const unlock = buttons(renderer, 'Hold to unlock')[0]!;
    // A tap only says to keep holding; it never unlocks.
    await act(async () => unlock.props.onPress());
    expect(buttons(renderer, 'Pause run')).toHaveLength(0);
    expect(words(renderer)).toContain('Keep holding to unlock');
    await act(async () => buttons(renderer, 'Hold to unlock')[0]!.props.onLongPress());
    expect(buttons(renderer, 'Pause run')).toHaveLength(1);
    expect(mocks.recorder.transition).not.toHaveBeenCalled();
    await act(async () => renderer.unmount());
  });

  it.each(['light', 'dark'] as const)(
    'draws Pause in the accent and readable Finish text in %s',
    async (scheme) => {
      theme.scheme = scheme;
      const renderer = await open();
      const pause = buttons(renderer, 'Pause run')[0]!;
      const style = Object.assign({}, ...pause.props.style({ pressed: false }).filter(Boolean));
      expect(style.backgroundColor).toBe(semanticTokens[scheme].brand.lime);
      await act(async () => pause.props.onPress());
      const finish = buttons(renderer, 'Finish')[0]!;
      const fill = Object.assign(
        {},
        ...finish.props.style({ pressed: false }).flat().filter(Boolean)
      );
      const label = finish.findByType('Text' as React.ElementType);
      const ink = Object.assign({}, ...[label.props.style].flat(3));
      expect(contrastRatio(ink.color, fill.backgroundColor)).toBeGreaterThanOrEqual(4.5);
      expect(style.minHeight).toBeGreaterThanOrEqual(48);
      await act(async () => renderer.unmount());
    }
  );

  it('refuses a second control while the first is still being saved', async () => {
    const renderer = await open('paused');
    let release!: () => void;
    mocks.recorder.transition.mockImplementationOnce(
      () =>
        new Promise<boolean>((resolve) => {
          release = () => {
            stored = { ...stored, state: 'resumed' };
            resolve(true);
          };
        })
    );
    const finish = buttons(renderer, 'Finish')[0]!;
    await act(async () => buttons(renderer, 'Resume run')[0]!.props.onPress());
    expect(buttons(renderer, 'Resume run')[0]!.props.disabled).toBe(true);
    await act(async () => finish.props.onLongPress());
    expect(mocks.recorder.transition).toHaveBeenCalledTimes(1);

    await act(async () => release());
    expect(buttons(renderer, 'Pause run')[0]!.props.disabled).toBe(false);
    await act(async () => renderer.unmount());
  });

  it('lets a run interrupted while ending be finished', async () => {
    const renderer = await open('finishing');
    expect(buttons(renderer, 'Pause run')).toHaveLength(0);
    expect(buttons(renderer, 'Resume run')).toHaveLength(0);
    await act(async () => buttons(renderer, 'Finish')[0]!.props.onLongPress());
    expect(stored.state).toBe('completed-local');
    await act(async () => renderer.unmount());
  });

  it('grows and shrinks the stats by tap or swipe, with Pause there throughout', async () => {
    const renderer = await open();
    const map = () => renderer.root.findByType('MapSurface' as React.ElementType);
    // A run opens on the big figures; the handle brings the map up.
    await act(async () => buttons(renderer, 'Show smaller stats')[0]!.props.onPress());
    expect(buttons(renderer, 'Show larger stats')).toHaveLength(1);
    expect(buttons(renderer, 'Pause run')).toHaveLength(1);

    await act(async () => mocks.drag!(undefined, { dx: 0, dy: -80 }));
    expect(buttons(renderer, 'Show smaller stats')).toHaveLength(1);
    await act(async () => mocks.drag!(undefined, { dx: 0, dy: 80 }));
    expect(buttons(renderer, 'Show larger stats')).toHaveLength(1);
    // The map's own buttons stay in reach at either size, until it is locked.
    expect(map().props['showControls']).toBe(true);
    // A sliver of map has no room for them.
    const frame = renderer.root.findAll((node) => Boolean(node.props['onLayout']))[0]!;
    const resize = (height: number) =>
      act(async () => frame.props['onLayout']({ nativeEvent: { layout: { height } } }));
    await resize(150);
    expect(map().props['showControls']).toBe(false);
    await resize(300);
    expect(map().props['showControls']).toBe(true);
    await act(async () => buttons(renderer, 'Lock run controls')[0]!.props.onPress());
    expect(map().props['showControls']).toBe(false);
    expect(buttons(renderer, 'Pause run')).toHaveLength(0);
    await act(async () => buttons(renderer, 'Hold to unlock')[0]!.props.onLongPress());
    expect(buttons(renderer, 'Pause run')).toHaveLength(1);
    expect(words(renderer)).toContain('1.20');
    expect(words(renderer)).toContain('5:00');
    await act(async () => renderer.unmount());
  });
});
