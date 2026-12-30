import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import type { ActivitySession } from '../activity-recorder-core.js';
import { FREE_RUN } from '../run-start.js';
import { haptic } from '../haptics';
import { createSafetyShareSender } from '../safety-share-sender';

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const mocks = vi.hoisted(() => ({
  warmUp: vi.fn().mockResolvedValue({ remove: vi.fn() }),
  getPermission: vi.fn(),
  askPermission: vi.fn(),
  phoneLocationOn: vi.fn(),
  onAppState: vi.fn((_event: string, _listener: (state: string) => void) => ({ remove: vi.fn() })),
  runSubscribe: vi.fn().mockResolvedValue({ remove: vi.fn() }),
  recorder: {
    safety: { nextRecordingId: vi.fn() },
    create: vi.fn(),
    get: vi.fn(),
    liveSamples: vi.fn(),
    deviceMetrics: vi.fn(),
    liveSamplePage: vi.fn(),
    heartbeat: vi.fn(),
    transition: vi.fn(),
    appendSample: vi.fn(),
    list: vi.fn()
  }
}));

// The real sheet needs StyleSheet and Reanimated; here it shows its content only while open.
vi.mock('../components/BottomSheet', async () => {
  const React = await import('react');
  return {
    BottomSheet: ({
      visible,
      title,
      children,
      actions
    }: {
      visible: boolean;
      title: string;
      children?: React.ReactNode;
      actions?: React.ReactNode;
    }) =>
      visible
        ? React.createElement(
            'Sheet',
            { title },
            children as React.ReactNode,
            actions as React.ReactNode
          )
        : null
  };
});
vi.mock('expo-location', () => ({
  getForegroundPermissionsAsync: mocks.getPermission,
  requestForegroundPermissionsAsync: mocks.askPermission,
  hasServicesEnabledAsync: mocks.phoneLocationOn
}));
vi.mock('react-native', async () => {
  const React = await import('react');
  const native =
    (name: string) =>
    ({ children, ...props }: Record<string, unknown>) =>
      React.createElement(name as React.ElementType, props, children as React.ReactNode);
  return {
    Platform: { OS: 'android' },
    useWindowDimensions: () => ({ width: 400, height: 800, fontScale: 1 }),
    AppState: { addEventListener: mocks.onAppState },
    Linking: { openSettings: vi.fn() },
    PanResponder: { create: () => ({ panHandlers: {} }) },
    Pressable: native('Pressable'),
    Text: native('Text'),
    StyleSheet: { create: (styles: unknown) => styles },
    ScrollView: native('ScrollView'),
    View: native('View')
  };
});
vi.mock('../activity-recorder.native', () => ({ activityRecorder: mocks.recorder }));
// `expo-local-authentication` reaches `expo-modules-core`, which touches
// `__DEV__` at import time and cannot load here. The gate's own decisions are
// covered in `run-verification.test.ts`; this file needs the seam to exist and
// to answer, not to be real. The default answer is a phone with no screen lock,
// which is the path that lets preparation proceed without a prompt.
vi.mock('../run-verification.native', () => ({
  deviceAuthenticator: {
    capability: vi.fn().mockResolvedValue({ hasHardware: true, securityLevel: 'none' }),
    authenticate: vi.fn().mockResolvedValue({ outcome: 'success' })
  },
  verificationDeviceStore: { deviceId: vi.fn().mockResolvedValue('test-device') }
}));
vi.mock('../location-adapter', () => ({
  isSyntheticLocationEnabled: false,
  recordingLocationAdapter: { subscribe: mocks.warmUp },
  runRecordingLocationAdapter: { subscribe: mocks.runSubscribe }
}));
vi.mock('../components/styles', () => ({
  SHEET_OVERLAP: 28,
  useAppStyles: () => new Proxy({}, { get: () => ({}) })
}));
// The live screen reads one token directly: the ghost comparison card takes a
// status colour that changes as the race does, so it cannot come from a
// stylesheet entry.
vi.mock('../theme/theme', async () => {
  const mocked = (await import('../theme/theme-mock.js')).themeMock('light');
  return {
    ...mocked,
    useAppTheme: () => ({ ...mocked.useAppTheme(), reduceMotion: motionState.reduce })
  };
});
// Guidance has its own render tests; this file is about lifecycle, and the
// callout would otherwise need the whole theme provider.
vi.mock('../components/LoopCallout', () => ({ LoopCallout: () => null }));
vi.mock('../components/primitives', async () => {
  const React = await import('react');
  return {
    PrimaryButton: ({ label, onPress }: { label: string; onPress: () => void }) =>
      React.createElement('PrimaryButton' as React.ElementType, { label, onPress }),
    Stat: () => null
  };
});
// The quest stop pins are MapLibre markers, which cannot load here.
vi.mock('./QuestStopMarkers', () => ({ QuestStopMarkers: () => null }));
const mapDraws = vi.hoisted(() => vi.fn());
const motionState = vi.hoisted(() => ({ reduce: true }));
vi.mock('../maps/MapSurface', async () => {
  const React = await import('react');
  return {
    MapSurface: (props: Record<string, unknown>) => {
      mapDraws();
      return React.createElement('MapSurface' as React.ElementType, props);
    }
  };
});

const mapPosition = vi.hoisted(() =>
  vi.fn(() => ({ position: undefined, requestPosition: vi.fn() }))
);
vi.mock('../maps/use-turf-position', () => ({ useTurfPosition: mapPosition }));
vi.mock('./HomeDashboard', async () => {
  const React = await import('react');
  return {
    HomeStartButton: (props: Record<string, unknown>) =>
      React.createElement('StartButton' as React.ElementType, props)
  };
});
const { RunMapScreen } = await import('./RunMapScreen.js');
const { runFinished } = await import('./run-finish-model.js');
const { ActivityDetail, ActivityPreparation, ActivityRecording, reseedActivityDetailSession } =
  await import('./ActivityScreens.js');

const session: ActivitySession = {
  id: 'local-1',
  accountId: 'account-1',
  movementType: 'run',
  state: 'active',
  startedAt: '2026-08-28T06:00:00Z',
  updatedAt: '2026-08-28T06:01:00Z',
  durationSeconds: 60,
  distanceMeters: 100,
  acceptedSamples: 2,
  lastHeartbeatAt: '2026-08-28T06:01:00Z'
};

const PRECISE = { status: 'granted', granted: true, android: { accuracy: 'fine' } };
const DENIED = { status: 'denied', granted: false, canAskAgain: true };
const BLOCKED = { ...DENIED, canAskAgain: false };

const text = (renderer: ReactTestRenderer): string =>
  renderer.root
    .findAllByType('Text' as React.ElementType)
    .flatMap((node) => node.children)
    .filter((value): value is string => typeof value === 'string')
    .join(' ');

describe('activity render lifecycle regressions', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getPermission.mockReset().mockResolvedValue(PRECISE);
    mocks.askPermission.mockReset().mockResolvedValue(PRECISE);
    mocks.phoneLocationOn.mockReset().mockResolvedValue(true);
    mocks.recorder.liveSamples.mockResolvedValue([]);
    mocks.recorder.liveSamplePage.mockResolvedValue([]);
    mocks.recorder.appendSample.mockResolvedValue(false);
    mocks.recorder.get.mockResolvedValue(session);
    mocks.recorder.heartbeat.mockResolvedValue(undefined);
    mocks.recorder.transition.mockResolvedValue(true);
  });

  it('keeps the run map open through preparation and only warms up after Start', async () => {
    const onStart = vi.fn();
    const onOpenTurf = vi.fn();
    let renderer!: ReactTestRenderer;
    await act(async () => {
      renderer = create(<RunMapScreen onStart={onStart} onOpenTurf={onOpenTurf} />);
    });
    const map = () => renderer.root.findByType('MapSurface' as React.ElementType);
    const initialMap = map();
    expect(initialMap.props).toMatchObject({ tilt: true, compactControls: true });
    expect(mapPosition).toHaveBeenLastCalledWith(true, false, false);
    expect(mocks.warmUp).not.toHaveBeenCalled();
    const turf = renderer.root.findByProps({ accessibilityLabel: 'Open Turf map' });
    await act(async () => turf.props.onPress());
    expect(onOpenTurf).toHaveBeenCalledOnce();
    expect(onStart).not.toHaveBeenCalled();
    await act(async () =>
      renderer.root.findByType('StartButton' as React.ElementType).props.onPress()
    );
    expect(onStart).toHaveBeenCalledOnce();
    await act(async () => {
      renderer.update(
        <RunMapScreen
          preparation={{
            accountId: session.accountId,
            start: { mode: 'turf' },
            onChange: vi.fn(),
            onExit: vi.fn()
          }}
        />
      );
    });
    expect(map()).toBe(initialMap);
    expect(mapPosition).toHaveBeenLastCalledWith(false, false, false);
    expect(mocks.warmUp).toHaveBeenCalledOnce();
    expect(renderer.root.findAllByType('StartButton' as React.ElementType)).toHaveLength(0);
    expect(mocks.recorder.create).not.toHaveBeenCalled();
    await act(async () => renderer.unmount());
  });

  it('shows the GPS warm-up as a progress bar, not a count of fixes', async () => {
    let renderer!: ReactTestRenderer;
    await act(async () => {
      renderer = create(
        <ActivityPreparation
          accountId={session.accountId}
          start={FREE_RUN}
          onChange={vi.fn()}
          onExit={vi.fn()}
        />
      );
    });
    const [bar] = renderer.root.findAll(
      (node) => typeof node.type === 'string' && node.props.accessibilityRole === 'progressbar'
    );
    expect(bar?.props.accessibilityValue).toEqual({ min: 0, max: 100, now: 0 });
    expect(text(renderer)).toContain('Hold still while GPS locks on.');
    expect(text(renderer)).not.toContain('usable fixes');
    await act(async () => renderer.unmount());
  });

  it('lets the runner retry if Android never finishes setting up the GPS watcher', async () => {
    vi.useFakeTimers();
    try {
      const remove = vi.fn();
      let finishWatcher!: (watcher: { remove: () => void }) => void;
      mocks.warmUp.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finishWatcher = resolve;
          })
      );
      let renderer!: ReactTestRenderer;
      const onChange = vi.fn();
      await act(async () => {
        renderer = create(
          <ActivityPreparation
            accountId={session.accountId}
            start={FREE_RUN}
            onChange={onChange}
            onExit={vi.fn()}
          />
        );
      });
      expect(mocks.warmUp).toHaveBeenCalledTimes(1);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(30_000);
      });
      expect(text(renderer)).toContain("Couldn't find a clear GPS signal.");
      await act(async () => finishWatcher({ remove }));
      expect(remove).toHaveBeenCalledTimes(1);
      expect(onChange).not.toHaveBeenCalled();
      await act(async () => renderer.unmount());
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([true, false])(
    'starts once as soon as GPS is ready unless cancelled while acquiring (cancel %s)',
    async (cancel) => {
      vi.useFakeTimers();
      try {
        const remove = vi.fn();
        const onChange = vi.fn();
        const onExit = vi.fn();
        mocks.warmUp.mockResolvedValueOnce({ remove });
        let renderer!: ReactTestRenderer;
        await act(async () => {
          renderer = create(
            <ActivityPreparation
              accountId={session.accountId}
              start={{ mode: 'turf' }}
              onChange={onChange}
              onExit={onExit}
            />
          );
        });
        expect(mocks.warmUp).toHaveBeenCalledTimes(1);
        const fix = mocks.warmUp.mock.calls[0]![0];
        await act(async () => {
          fix({ accuracy: 5 });
          fix({ accuracy: 5 });
        });
        expect(mocks.recorder.create).not.toHaveBeenCalled();
        expect(text(renderer)).toContain('Finding a clear GPS signal');
        expect(text(renderer)).not.toMatch(/screen lock|unverified|nothing to check/i);
        if (cancel) {
          await act(async () =>
            renderer.root.findByType('Pressable' as React.ElementType).props.onPress()
          );
        }
        await act(async () => {
          fix({ accuracy: 5 });
          fix({ accuracy: 5 });
        });
        expect(remove).toHaveBeenCalledTimes(1);
        expect(text(renderer)).not.toContain('Starting in');
        expect(mocks.recorder.create).toHaveBeenCalledTimes(cancel ? 0 : 1);
        expect(onChange).toHaveBeenCalledTimes(cancel ? 0 : 1);
        expect(onExit).toHaveBeenCalledTimes(cancel ? 1 : 0);
        if (!cancel)
          expect(mocks.recorder.create).toHaveBeenCalledWith(
            expect.objectContaining({
              runStart: { mode: 'turf' },
              verification: expect.objectContaining({ method: 'unenrolled' })
            })
          );
        await act(async () => renderer.unmount());
      } finally {
        vi.useRealTimers();
      }
    }
  );

  describe('starting without location', () => {
    const prepare = async (locationAsked = false) => {
      let renderer!: ReactTestRenderer;
      await act(async () => {
        renderer = create(
          <ActivityPreparation
            accountId={session.accountId}
            start={FREE_RUN}
            locationAsked={locationAsked}
            onChange={vi.fn()}
            onExit={vi.fn()}
          />
        );
      });
      const button = (label: string) =>
        renderer.root.findAll(
          (node) => node.props.label === label && typeof node.props.onPress === 'function'
        )[0];
      return { renderer, button };
    };

    it('records nothing, says why, and asks again only on Try again', async () => {
      mocks.getPermission.mockResolvedValue(DENIED);
      mocks.askPermission.mockResolvedValue(DENIED);
      const { renderer, button } = await prepare(true);
      expect(mocks.askPermission).not.toHaveBeenCalled();
      expect(text(renderer)).toContain('Run not started');
      expect(text(renderer)).toContain('TURFR needs your location to map your run.');
      expect(mocks.warmUp).not.toHaveBeenCalled();
      await act(async () => button('Try again')!.props.onPress());
      expect(mocks.askPermission).toHaveBeenCalledOnce();
      expect(mocks.recorder.create).not.toHaveBeenCalled();
      await act(async () => renderer.unmount());
    });

    it('offers Start run after location is turned on in Settings', async () => {
      mocks.getPermission.mockResolvedValue(BLOCKED);
      mocks.askPermission.mockResolvedValue(BLOCKED);
      const { renderer, button } = await prepare();
      expect(button('Open location settings')).toBeDefined();
      mocks.getPermission.mockResolvedValue(PRECISE);
      await act(async () => mocks.onAppState.mock.lastCall![1]('active'));
      expect(text(renderer)).toContain('Location is on');
      expect(text(renderer)).not.toContain('Starting your run');
      expect(mocks.warmUp).not.toHaveBeenCalled();
      await act(async () => button('Start run')!.props.onPress());
      expect(mocks.warmUp).toHaveBeenCalledOnce();
      await act(async () => renderer.unmount());
    });

    it("says when the phone's own location switch is off", async () => {
      mocks.warmUp.mockRejectedValueOnce(new Error('unavailable'));
      mocks.phoneLocationOn.mockResolvedValue(false);
      const { renderer, button } = await prepare();
      expect(text(renderer)).toContain("Your phone's location is off.");
      expect(button('Try again')).toBeDefined();
      await act(async () => renderer.unmount());
    });
  });

  it('finishes recording without changing hook order', async () => {
    const safetyShares = {
      refresh: vi.fn(),
      observer: vi.fn(),
      tick: vi.fn(),
      pause: vi.fn(),
      end: vi.fn(),
      status: vi.fn(() => ({
        label: 'Safety · Retrying update',
        warning: true,
        lastQueuedAtMs: new Date(2026, 11, 27, 7, 6).getTime()
      }))
    };
    let stored = { ...session };
    mocks.recorder.get.mockImplementation(async () => stored);
    mocks.recorder.transition.mockImplementation(async (_id, _account, _from, to) => {
      stored = { ...stored, state: to as ActivitySession['state'] };
      return true;
    });
    const sync = { sync: vi.fn(), refresh: vi.fn(), delete: vi.fn(), syncPending: vi.fn() };
    const onExit = vi.fn();
    let renderer!: ReactTestRenderer;

    await act(async () => {
      renderer = create(
        <ActivityRecording
          session={session}
          accountId={session.accountId}
          onChange={vi.fn()}
          onExit={onExit}
          safetyShares={safetyShares}
          sync={sync as never}
        />
      );
    });
    // Found by the name a screen reader announces, which stays stable when
    // the visible label changes.
    expect(text(renderer)).toContain('Safety · Retrying update · Last upload 07:06');
    expect(text(renderer)).toContain('500 m areas · At least 15 min behind');
    expect(renderer.root.findAllByProps({ accessibilityLabel: 'Finish' })).toHaveLength(0);
    await act(async () =>
      renderer.root
        .findAllByType('Pressable' as React.ElementType)
        .find((node) => node.props['accessibilityLabel'] === 'Pause run')!
        .props.onPress()
    );
    expect(safetyShares.refresh).toHaveBeenCalledWith(session.id, session.accountId);
    expect(safetyShares.pause).toHaveBeenCalledWith(session.id, session.accountId);
    expect(text(renderer)).toContain('Safety sharing paused');
    expect(safetyShares.end).not.toHaveBeenCalled();
    const finish = renderer.root
      .findAllByType('Pressable' as React.ElementType)
      .find((node) => node.props['accessibilityLabel'] === 'Finish');
    expect(finish).toBeDefined();
    // A tap alone never ends a run: it only says to hold.
    await act(async () => {
      finish!.props.onPress();
    });
    expect(text(renderer)).toContain('Hold to finish');
    expect(text(renderer)).not.toContain('Run done');
    expect(haptic).not.toHaveBeenCalledWith('commit');
    await act(async () => {
      finish!.props.onLongPress();
    });
    expect(haptic).toHaveBeenCalledWith('commit');

    expect(safetyShares.end).toHaveBeenCalledWith(session.id, session.accountId);
    expect(text(renderer)).toContain('Run done');

    // Discarding asks first: one tap on the link alone never throws a run away.
    const pressable = (label: string) =>
      renderer.root
        .findAllByType('Pressable' as React.ElementType)
        .find((node) => node.props['accessibilityLabel'] === label)!;
    await act(async () => pressable('Discard this run').props.onPress());
    expect(text(renderer)).toContain('It won’t be saved');
    await act(async () => pressable('Keep this run').props.onPress());
    expect(text(renderer)).not.toContain('It won’t be saved');
    expect(onExit).not.toHaveBeenCalled();
    await act(async () => pressable('Discard this run').props.onPress());
    await act(async () => pressable('Discard the run for good').props.onPress());
    expect(onExit).toHaveBeenCalled();
  });

  it('recovers safety sharing on the heartbeat even with no second GPS fix', async () => {
    vi.useFakeTimers({ now: Date.parse(session.updatedAt) });
    onTestFinished(() => void vi.useRealTimers());
    const api = {
      listActiveSafetyShares: vi
        .fn()
        .mockRejectedValueOnce(new Error('offline'))
        .mockResolvedValue([
          {
            id: 's1',
            recordingId: session.id,
            status: 'active',
            tileSizeMeters: 500,
            expiresAt: new Date(Date.now() + 3_600_000).toISOString()
          }
        ]),
      sendSafetyShareUpdate: vi.fn().mockResolvedValue({ outcome: 'queued' })
    };
    const sender = createSafetyShareSender(api);
    let renderer!: ReactTestRenderer;
    await act(async () => {
      renderer = create(
        <ActivityRecording
          session={session}
          accountId={session.accountId}
          onChange={vi.fn()}
          onExit={vi.fn()}
          safetyShares={sender}
          sync={{ sync: vi.fn(), refresh: vi.fn(), delete: vi.fn(), syncPending: vi.fn() } as never}
        />
      );
    });
    await act(async () => {
      await mocks.runSubscribe.mock.calls[0]![0]({
        recordedAt: session.updatedAt,
        latitude: 1,
        longitude: 10,
        accuracy: 8,
        altitude: null
      });
      await vi.advanceTimersByTimeAsync(1_000);
    });
    expect(text(renderer)).toContain('Safety · Retrying contact check');
    expect(api.sendSafetyShareUpdate).not.toHaveBeenCalled();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_000);
    });
    expect(api.sendSafetyShareUpdate).toHaveBeenCalledOnce();
    expect(text(renderer)).toContain('Safety · Last upload');
    expect(text(renderer)).not.toContain('Retrying contact check');
    await act(async () => renderer.unmount());
  });

  it('ticks the clock every second without drawing the map again', async () => {
    vi.useFakeTimers({ now: Date.parse(session.updatedAt) });
    onTestFinished(() => void vi.useRealTimers());
    const live = { ...session, activeSeconds: 60, activeSince: session.updatedAt };
    mocks.recorder.get.mockImplementation(async () => ({ ...live }));
    let renderer!: ReactTestRenderer;
    await act(async () => {
      renderer = create(
        <ActivityRecording
          session={live}
          accountId={session.accountId}
          onChange={vi.fn()}
          onExit={vi.fn()}
          sync={{ sync: vi.fn(), refresh: vi.fn(), delete: vi.fn(), syncPending: vi.fn() } as never}
        />
      );
    });
    const before = text(renderer);
    mapDraws.mockClear();
    // One at a time, as the phone does; the five-second reread falls inside.
    for (let second = 0; second < 6; second += 1)
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1_000);
      });
    expect(text(renderer)).not.toBe(before);
    expect(mapDraws).not.toHaveBeenCalled();
    await act(async () => renderer.unmount());
  });

  it('coalesces a burst behind one paged refresh and reads every persisted page', async () => {
    const rows = Array.from({ length: 256 }, (_, index) => ({
      recordedAt: new Date(Date.UTC(2026, 7, 28, 6, 0, index)).toISOString(),
      latitude: 19 + index / 100_000,
      longitude: 72,
      accuracy: 8,
      altitude: null,
      disposition: 'usable' as const,
      segmentBreak: false
    }));
    mocks.recorder.liveSamplePage.mockResolvedValueOnce(rows).mockResolvedValueOnce([]);
    let renderer!: ReactTestRenderer;
    await act(async () => {
      renderer = create(
        <ActivityRecording
          session={session}
          accountId={session.accountId}
          onChange={vi.fn()}
          onExit={vi.fn()}
          sync={{ sync: vi.fn(), refresh: vi.fn(), delete: vi.fn(), syncPending: vi.fn() } as never}
        />
      );
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(mocks.recorder.liveSamplePage).toHaveBeenCalledTimes(2);
    expect(mocks.recorder.liveSamplePage).toHaveBeenLastCalledWith(
      session.id,
      session.accountId,
      rows.at(-1)!.recordedAt
    );
    await act(async () => renderer.unmount());
  });

  it('shows a recoverable notice after a live read fails, then accepts a later refresh', async () => {
    vi.useFakeTimers();
    try {
      mocks.recorder.liveSamplePage.mockRejectedValueOnce(new Error('temporary storage read'));
      let renderer!: ReactTestRenderer;
      await act(async () => {
        renderer = create(
          <ActivityRecording
            session={session}
            accountId={session.accountId}
            onChange={vi.fn()}
            onExit={vi.fn()}
            sync={
              { sync: vi.fn(), refresh: vi.fn(), delete: vi.fn(), syncPending: vi.fn() } as never
            }
          />
        );
        await Promise.resolve();
      });
      expect(text(renderer)).toContain('Run progress could not refresh.');
      await act(async () => {
        await vi.advanceTimersByTimeAsync(5_000);
      });
      expect(mocks.recorder.liveSamplePage).toHaveBeenCalledTimes(2);
      await act(async () => renderer.unmount());
    } finally {
      vi.useRealTimers();
    }
  });

  it('shows a private-route-safe notice when the initial live refresh fails', async () => {
    mocks.recorder.liveSamplePage.mockRejectedValueOnce(new Error('storage unavailable'));
    let renderer!: ReactTestRenderer;
    await act(async () => {
      renderer = create(
        <ActivityRecording
          session={session}
          accountId={session.accountId}
          onChange={vi.fn()}
          onExit={vi.fn()}
          sync={{ sync: vi.fn(), refresh: vi.fn(), delete: vi.fn(), syncPending: vi.fn() } as never}
        />
      );
      await Promise.resolve();
    });
    expect(text(renderer)).toContain(
      'Run progress could not refresh. Your saved route remains private.'
    );
    await act(async () => renderer.unmount());
  });

  it('does not report a pause success when the refresh after transition fails', async () => {
    mocks.recorder.liveSamplePage
      .mockResolvedValueOnce([])
      .mockRejectedValueOnce(new Error('read failed'));
    const onChange = vi.fn();
    let renderer!: ReactTestRenderer;
    await act(async () => {
      renderer = create(
        <ActivityRecording
          session={session}
          accountId={session.accountId}
          onChange={onChange}
          onExit={vi.fn()}
          sync={{ sync: vi.fn(), refresh: vi.fn(), delete: vi.fn(), syncPending: vi.fn() } as never}
        />
      );
    });
    const pause = renderer.root
      .findAllByType('Pressable' as React.ElementType)
      .find((node) => node.props['accessibilityLabel'] === 'Pause run')!;
    await act(async () => pause.props.onPress());
    expect(text(renderer)).toContain(
      'Run progress could not refresh. Your saved route remains private.'
    );
    expect(onChange).not.toHaveBeenCalled();
    await act(async () => renderer.unmount());
  });

  it('names a failed pause write and does not report success', async () => {
    mocks.recorder.transition.mockRejectedValueOnce(new Error('write failed'));
    const onChange = vi.fn();
    let renderer!: ReactTestRenderer;
    await act(async () => {
      renderer = create(
        <ActivityRecording
          session={session}
          accountId={session.accountId}
          onChange={onChange}
          onExit={vi.fn()}
          sync={{ sync: vi.fn(), refresh: vi.fn(), delete: vi.fn(), syncPending: vi.fn() } as never}
        />
      );
    });
    const pause = renderer.root
      .findAllByType('Pressable' as React.ElementType)
      .find((node) => node.props['accessibilityLabel'] === 'Pause run')!;
    await act(async () => pause.props.onPress());
    expect(text(renderer)).toContain('Pausing this run failed. Your saved route remains private.');
    expect(onChange).not.toHaveBeenCalled();
    await act(async () => renderer.unmount());
  });

  it('does not report a finish success when the final refresh fails', async () => {
    mocks.recorder.liveSamplePage
      .mockResolvedValueOnce([])
      .mockRejectedValueOnce(new Error('read failed'));
    mocks.recorder.get.mockResolvedValue({ ...session, state: 'paused' });
    const onChange = vi.fn();
    let renderer!: ReactTestRenderer;
    await act(async () => {
      renderer = create(
        <ActivityRecording
          session={{ ...session, state: 'paused' }}
          accountId={session.accountId}
          onChange={onChange}
          onExit={vi.fn()}
          sync={{ sync: vi.fn(), refresh: vi.fn(), delete: vi.fn(), syncPending: vi.fn() } as never}
        />
      );
    });
    const finish = renderer.root
      .findAllByType('Pressable' as React.ElementType)
      .find((node) => node.props['accessibilityLabel'] === 'Finish')!;
    await act(async () => finish.props.onLongPress());
    expect(text(renderer)).toContain(
      'Run progress could not refresh. Your saved route remains private.'
    );
    expect(onChange).not.toHaveBeenCalled();
    await act(async () => renderer.unmount());
  });

  it('names a failed finish write and does not report success', async () => {
    mocks.recorder.transition.mockRejectedValueOnce(new Error('write failed'));
    mocks.recorder.get.mockResolvedValue({ ...session, state: 'paused' });
    const onChange = vi.fn();
    let renderer!: ReactTestRenderer;
    await act(async () => {
      renderer = create(
        <ActivityRecording
          session={{ ...session, state: 'paused' }}
          accountId={session.accountId}
          onChange={onChange}
          onExit={vi.fn()}
          sync={{ sync: vi.fn(), refresh: vi.fn(), delete: vi.fn(), syncPending: vi.fn() } as never}
        />
      );
    });
    const finish = renderer.root
      .findAllByType('Pressable' as React.ElementType)
      .find((node) => node.props['accessibilityLabel'] === 'Finish')!;
    await act(async () => finish.props.onLongPress());
    expect(text(renderer)).toContain('Ending this run failed. Your saved route remains private.');
    expect(onChange).not.toHaveBeenCalled();
    await act(async () => renderer.unmount());
  });

  it('finishes from the saved state when a point has moved the run on since the screen read it', async () => {
    // On screen the run is still 'resumed'; the first point after the resume
    // has already made the saved run 'active'.
    let stored: ActivitySession = { ...session, state: 'active' };
    // The screen's own reread on opening still sees 'resumed'.
    let reads = 0;
    mocks.recorder.get.mockImplementation(async () =>
      reads++ === 0 ? { ...stored, state: 'resumed' as const } : stored
    );
    mocks.recorder.transition.mockImplementation(async (_id, _account, from, to) => {
      if (from !== stored.state) return false;
      stored = { ...stored, state: to as ActivitySession['state'] };
      return true;
    });
    const sync = { sync: vi.fn(), refresh: vi.fn(), delete: vi.fn(), syncPending: vi.fn() };
    const onChange = vi.fn();
    let renderer!: ReactTestRenderer;
    await act(async () => {
      renderer = create(
        <ActivityRecording
          session={{ ...session, state: 'resumed' }}
          accountId={session.accountId}
          onChange={onChange}
          onExit={vi.fn()}
          sync={sync as never}
        />
      );
    });
    expect(renderer.root.findAllByProps({ accessibilityLabel: 'Finish' })).toHaveLength(0);
    await act(async () =>
      renderer.root
        .findAllByType('Pressable' as React.ElementType)
        .find((node) => node.props['accessibilityLabel'] === 'Pause run')!
        .props.onPress()
    );
    const finish = renderer.root
      .findAllByType('Pressable' as React.ElementType)
      .find((node) => node.props['accessibilityLabel'] === 'Finish');
    await act(async () => {
      finish!.props.onLongPress();
    });
    expect(stored.state).toBe('completed-local');
  });

  it('opens a run from another phone using its remote detail', async () => {
    const remote = {
      ...session,
      id: 'remote-1',
      remoteId: 'remote-1',
      serverOnly: true as const,
      state: 'processed' as const,
      remoteStatus: 'validating' as const
    };
    const refresh = vi.fn().mockResolvedValue({ id: 'remote-1', status: 'validating' });
    const sync = { refresh, sync: vi.fn(), delete: vi.fn() };
    let renderer!: ReactTestRenderer;
    await act(async () => {
      renderer = create(<ActivityDetail session={remote} sync={sync as never} onExit={vi.fn()} />);
    });

    expect(refresh).toHaveBeenCalledExactlyOnceWith(remote);
    expect(mocks.recorder.get).not.toHaveBeenCalled();
    expect(text(renderer)).not.toContain('Send now');
    await act(async () => renderer.unmount());
  });

  it('shows delete progress, ignores duplicate taps, and lets the runner retry', async () => {
    let rejectDelete!: (error: Error) => void;
    const sync = {
      refresh: vi.fn(),
      sync: vi.fn(),
      delete: vi
        .fn()
        .mockImplementationOnce(
          () =>
            new Promise<void>((_, reject) => {
              rejectDelete = reject;
            })
        )
        .mockResolvedValueOnce(undefined)
    };
    const onExit = vi.fn();
    const onDeleted = vi.fn();
    let renderer!: ReactTestRenderer;
    await act(async () => {
      renderer = create(
        <ActivityDetail
          session={session}
          sync={sync as never}
          onExit={onExit}
          onDeleted={onDeleted}
        />
      );
    });
    const deleteButton = (label: string) =>
      renderer.root
        .findAllByType('Pressable' as React.ElementType)
        .find((button) =>
          button
            .findAllByType('Text' as React.ElementType)
            .some((node) => node.children.includes(label))
        )!;
    await act(async () => deleteButton('Delete run').props.onPress());
    expect(sync.delete).not.toHaveBeenCalled();
    await act(async () => deleteButton('Keep it').props.onPress());
    expect(sync.delete).not.toHaveBeenCalled();
    await act(async () => deleteButton('Delete run').props.onPress());
    await act(async () => {
      const tap = deleteButton('Yes, delete it').props.onPress;
      tap();
      tap();
    });
    expect(sync.delete).toHaveBeenCalledTimes(1);
    expect(deleteButton('Deleting…').props.disabled).toBe(true);

    await act(async () => rejectDelete(new Error('Offline')));
    expect(text(renderer)).toContain('Couldn’t delete this run. Try again.');
    expect(onExit).not.toHaveBeenCalled();
    expect(onDeleted).not.toHaveBeenCalled();

    await act(async () => deleteButton('Retry delete').props.onPress());
    expect(sync.delete).toHaveBeenCalledTimes(2);
    expect(onDeleted).toHaveBeenCalledExactlyOnceWith(session);
    expect(onExit).toHaveBeenCalledTimes(1);
    await act(async () => renderer.unmount());
  });

  it('looks again on its own while a run is still being checked, then stops', async () => {
    vi.useFakeTimers();
    try {
      const sync = {
        refresh: vi.fn().mockResolvedValue({ id: 'remote-1', status: 'validating' }),
        sync: vi.fn(),
        delete: vi.fn(),
        syncPending: vi.fn()
      };
      const waiting = {
        ...session,
        state: 'queued' as const,
        remoteId: 'remote-1',
        remoteStatus: 'validating' as const
      };
      mocks.recorder.get.mockResolvedValue(waiting);
      let renderer!: ReactTestRenderer;
      await act(async () => {
        renderer = create(
          <ActivityDetail session={waiting} sync={sync as never} onExit={vi.fn()} />
        );
      });
      const onOpen = sync.refresh.mock.calls.length;

      await act(async () => {
        await vi.advanceTimersByTimeAsync(3_000);
      });
      expect(sync.refresh.mock.calls.length).toBeGreaterThan(onOpen);

      // Bounded: after the last delay it waits for "Check again".
      for (const delay of [5_000, 10_000, 20_000, 30_000])
        await act(async () => {
          await vi.advanceTimersByTimeAsync(delay);
        });
      const settled = sync.refresh.mock.calls.length;
      await act(async () => {
        await vi.advanceTimersByTimeAsync(600_000);
      });
      expect(sync.refresh.mock.calls.length).toBe(settled);
      await act(async () => renderer.unmount());
    } finally {
      vi.useRealTimers();
    }
  });

  it('reseeds from monotonic parent remote updates, then fetches once per stable remote key', async () => {
    const sync = {
      refresh: vi.fn().mockResolvedValue({ id: 'remote-1', status: 'received' }),
      sync: vi.fn(),
      delete: vi.fn(),
      syncPending: vi.fn()
    };
    const local = { ...session, state: 'processed' as const };
    mocks.recorder.get.mockResolvedValue(local);
    let renderer!: ReactTestRenderer;
    await act(async () => {
      renderer = create(<ActivityDetail session={local} sync={sync as never} onExit={vi.fn()} />);
    });
    expect(sync.refresh).not.toHaveBeenCalled();

    const reconciled = { ...local, remoteId: 'remote-1', remoteStatus: 'received' as const };
    mocks.recorder.get.mockResolvedValue(reconciled);
    await act(async () => {
      renderer.update(
        <ActivityDetail session={reconciled} sync={sync as never} onExit={vi.fn()} />
      );
    });
    expect(sync.refresh).toHaveBeenCalledTimes(1);
    expect(sync.refresh).toHaveBeenLastCalledWith(
      expect.objectContaining({ remoteId: 'remote-1' })
    );

    await act(async () => {
      renderer.update(
        <ActivityDetail
          session={{ ...reconciled, remoteStatus: 'derived' }}
          sync={sync as never}
          onExit={vi.fn()}
        />
      );
    });
    expect(sync.refresh).toHaveBeenCalledTimes(2);
    expect(text(renderer)).toContain('Checking run…');
  });

  it('keeps a parent-learned remote ID when retrying a stale no-remote detail session', async () => {
    const parent = {
      ...session,
      state: 'queued' as const,
      remoteId: 'remote-1',
      remoteStatus: 'received' as const
    };
    const stale = { ...session, state: 'queued' as const };
    expect(reseedActivityDetailSession(stale, parent)).toMatchObject({
      remoteId: 'remote-1',
      remoteStatus: 'received'
    });
  });

  it('shows the phone’s splits as Checking…, then the server’s once the run counts (M9 9.12)', async () => {
    // 1.2 km at 5:00/km, one fix a second. Synthetic, not a real place.
    mocks.recorder.liveSamples.mockResolvedValue(
      Array.from({ length: 361 }, (_, index) => ({
        recordedAt: new Date(Date.UTC(2026, 10, 22, 1, 0, index)).toISOString(),
        latitude: 1 + (index * (1_000 / 300)) / 111_195,
        longitude: 1,
        accuracy: 8,
        altitude: null,
        disposition: 'usable',
        segmentBreak: false
      }))
    );
    const pending = {
      ...session,
      state: 'queued' as const,
      remoteId: 'remote-1',
      remoteStatus: 'validating' as const
    };
    let resolveRefresh!: (value: unknown) => void;
    const detailSync = {
      sync: vi.fn(),
      refresh: vi.fn(() => new Promise((resolve) => (resolveRefresh = resolve))),
      delete: vi.fn(),
      syncPending: vi.fn()
    };
    mocks.recorder.get.mockResolvedValue(pending);
    let renderer!: ReactTestRenderer;
    await act(async () => {
      renderer = create(
        <ActivityDetail session={pending} sync={detailSync as never} onExit={vi.fn()} />
      );
    });
    expect(text(renderer)).toContain('Checking…');
    expect(text(renderer)).toContain('Km 1 · Best');
    expect(text(renderer)).toContain('5:00 /km');
    expect(renderer.root.findAllByType('MapSurface' as React.ElementType)).toHaveLength(1);

    await act(async () => {
      resolveRefresh({
        id: 'remote-1',
        status: 'derived',
        summary: {
          distanceMeters: 1_200,
          durationSeconds: 360,
          pointCount: 361,
          rejectedPointCount: 0,
          rejectedGapCount: 0,
          privacyTrimmed: true
        },
        geometry: null,
        metrics: {
          metricsVersion: 1,
          elapsedSeconds: 360,
          activeSeconds: 360,
          movingSeconds: 355,
          distanceMeters: 1_200,
          averagePaceSecondsPerKm: 300,
          movingPaceSecondsPerKm: 295.8,
          splits: [
            {
              km: 1,
              distanceMeters: 1_000,
              movingSeconds: 292,
              paceSecondsPerKm: 292,
              elevationChangeMeters: null,
              partial: false
            },
            {
              km: 2,
              distanceMeters: 200,
              movingSeconds: 63,
              paceSecondsPerKm: 315,
              elevationChangeMeters: null,
              partial: true
            }
          ],
          fastestSplitKm: 1,
          bestEfforts: [],
          elevation: null,
          paceSeries: [],
          elevationSeries: []
        }
      });
      await Promise.resolve();
    });
    expect(text(renderer)).toContain('Run saved');
    // The server removed all geometry. The local preview must disappear too.
    expect(renderer.root.findAllByType('MapSurface' as React.ElementType)).toHaveLength(0);
    expect(text(renderer)).not.toContain('Checking…');
    expect(text(renderer)).toContain('4:52 /km');
    expect(text(renderer)).toContain('Last 0.20 km');
  });

  describe('each mode has its own HUD and result (M9 9.7)', () => {
    const sync = () => ({
      sync: vi.fn(),
      refresh: vi.fn(),
      delete: vi.fn(),
      syncPending: vi.fn()
    });
    const ghost = {
      claimId: 'claim-1',
      holderName: 'Ravi',
      trace: {
        points: [
          { latitude: 19.076, longitude: 72.8777, elapsedSeconds: 0, distanceMetres: 0 },
          { latitude: 19.077, longitude: 72.8777, elapsedSeconds: 600, distanceMetres: 110 }
        ],
        durationSeconds: 600,
        distanceMetres: 110
      },
      privacyNote: '',
      rulesNote: ''
    };
    const renderLive = async (
      runStart: ActivitySession['runStart'],
      extra: Record<string, unknown> = {}
    ) => {
      const live = { ...session, ...(runStart ? { runStart } : {}) };
      mocks.recorder.get.mockResolvedValue(live);
      let renderer!: ReactTestRenderer;
      await act(async () => {
        renderer = create(
          <ActivityRecording
            session={live}
            accountId={session.accountId}
            onChange={vi.fn()}
            onExit={vi.fn()}
            sync={sync() as never}
            {...extra}
          />
        );
      });
      return renderer;
    };

    it('shows a Free run as stats only, even when a ghost is handed in', async () => {
      const renderer = await renderLive({ mode: 'free' }, { ghost });
      expect(text(renderer)).not.toContain('FREE RUN');
      expect(text(renderer)).toContain('Distance');
      expect(text(renderer)).not.toContain('Ravi');
      expect(text(renderer)).not.toMatch(/stops passed/);
    });

    it('shows the ghost card only on a Ghost Race', async () => {
      const renderer = await renderLive({ mode: 'ghost', ghostClaimId: 'claim-1' }, { ghost });
      expect(text(renderer)).not.toContain('GHOST RACE');
      expect(text(renderer)).toContain('Ravi');
    });

    it('lists a Quest run’s stops, ticking off the ones passed', async () => {
      mocks.recorder.liveSamplePage.mockResolvedValue([
        {
          recordedAt: '2026-08-28T06:00:30Z',
          latitude: 19.076,
          longitude: 72.8777,
          accuracy: 8,
          altitude: null,
          disposition: 'usable',
          segmentBreak: false
        }
      ]);
      const quest = {
        checkpoints: [
          {
            id: 'a',
            kind: 'place',
            title: 'Gate',
            geometry: { type: 'Point', coordinates: [72.8777, 19.076] }
          },
          {
            id: 'b',
            kind: 'place',
            title: 'Pier',
            geometry: { type: 'Point', coordinates: [72.9, 19.1] }
          }
        ]
      };
      const renderer = await renderLive({ mode: 'quest', questId: 'quest-1' }, { quest });
      expect(text(renderer)).not.toContain('QUEST RUN');
      expect(text(renderer)).toContain('1 of 2 stops passed · any order');
      expect(
        renderer.root.findAll((node) =>
          String(node.props.accessibilityLabel).includes('Gate, passed')
        ).length
      ).toBeGreaterThan(0);
      expect(
        renderer.root.findAll((node) =>
          String(node.props.accessibilityLabel).includes('Pier, not passed yet')
        ).length
      ).toBeGreaterThan(0);
      expect(text(renderer)).toContain('Time');
      expect(text(renderer)).toContain('Pause');
      expect(text(renderer)).not.toContain('Finish');
    });

    it('replays retained points when a Quest arrives after the recording screen', async () => {
      mocks.recorder.liveSamplePage.mockResolvedValueOnce([
        {
          recordedAt: '2026-08-28T06:00:30Z',
          latitude: 19.076,
          longitude: 72.8777,
          accuracy: 8,
          altitude: null,
          disposition: 'usable',
          segmentBreak: false
        }
      ]);
      const live: ActivitySession = {
        ...session,
        runStart: { mode: 'quest', questId: 'quest-1' }
      };
      mocks.recorder.get.mockResolvedValue(live);
      let renderer!: ReactTestRenderer;
      await act(async () => {
        renderer = create(
          <ActivityRecording
            session={live}
            accountId={session.accountId}
            onChange={vi.fn()}
            onExit={vi.fn()}
            sync={sync() as never}
          />
        );
      });
      expect(text(renderer)).toContain('Pass every stop on this run, in any order.');
      const quest = {
        checkpoints: [
          {
            id: 'a',
            kind: 'place' as const,
            title: 'Gate',
            geometry: { type: 'Point' as const, coordinates: [72.8777, 19.076] }
          }
        ]
      };
      await act(async () => {
        renderer.update(
          <ActivityRecording
            session={live}
            accountId={session.accountId}
            onChange={vi.fn()}
            onExit={vi.fn()}
            sync={sync() as never}
            quest={quest as never}
          />
        );
      });
      expect(text(renderer)).toContain(
        'Every stop passed. Your quest is checked once your run is saved.'
      );
      expect(
        renderer.root.findAll((node) =>
          String(node.props.accessibilityLabel).includes('Gate, passed')
        ).length
      ).toBeGreaterThan(0);
    });

    it.each([
      [{ mode: 'free' as const }, 'Run done'],
      [{ mode: 'quest' as const, questId: 'q' }, 'Quest run done'],
      [{ mode: 'ghost' as const, ghostClaimId: 'c' }, 'Race done'],
      [undefined, 'Run done']
    ])('finishes a %o run on its own result', async (runStart, title) => {
      mocks.recorder.get.mockResolvedValue({
        ...session,
        ...(runStart ? { runStart } : {}),
        state: 'completed-local'
      });
      let finished!: ReactTestRenderer;
      await act(async () => {
        finished = create(
          <ActivityRecording
            session={{ ...session, ...(runStart ? { runStart } : {}), state: 'completed-local' }}
            accountId={session.accountId}
            onChange={vi.fn()}
            onExit={vi.fn()}
            sync={sync() as never}
          />
        );
      });
      expect(text(finished)).toContain(title);
    });

    const counted = async (
      session2: ActivitySession,
      onOpenMap?: () => void,
      loopDetected?: boolean
    ) => {
      const detailSync = sync();
      detailSync.refresh.mockResolvedValue({
        id: 'remote-1',
        status: 'derived',
        summary: { distanceMeters: 1200, durationSeconds: 600, privacyTrimmed: true, loopDetected }
      });
      mocks.recorder.get.mockResolvedValue(session2);
      let renderer!: ReactTestRenderer;
      await act(async () => {
        renderer = create(
          <ActivityDetail
            session={session2}
            sync={detailSync as never}
            onExit={vi.fn()}
            {...(onOpenMap ? { onOpenMap } : {})}
          />
        );
      });
      await act(async () => {
        await Promise.resolve();
      });
      return renderer;
    };
    const claimButton = (renderer: ReactTestRenderer) =>
      renderer.root
        .findAllByType('Pressable' as React.ElementType)
        .find((node) => node.props['accessibilityLabel'] === 'Claim this turf');

    it('shows saved splits without a raw map after the phone points expire', async () => {
      mocks.recorder.deviceMetrics.mockResolvedValueOnce({
        distanceMeters: 1200,
        elapsedSeconds: 600,
        movingPaceSecondsPerKm: 500,
        fastestSplitKm: 1,
        bestEfforts: [],
        splits: [
          {
            km: 1,
            distanceMeters: 1000,
            movingSeconds: 500,
            paceSecondsPerKm: 500,
            elevationChangeMeters: null,
            partial: false
          }
        ]
      });
      const renderer = await counted({
        ...session,
        state: 'processed',
        remoteId: 'remote-1',
        remoteStatus: 'derived'
      });
      expect(mocks.recorder.deviceMetrics).toHaveBeenCalledWith(session.id, session.accountId);
      expect(text(renderer)).toContain('From your phone');
      expect(text(renderer)).toContain('Km 1 · Best');
      expect(renderer.root.findAllByType('MapSurface' as React.ElementType)).toHaveLength(0);
    });

    it('offers to claim a counted Turf run on the Map, but not a counted Free run', async () => {
      const base = {
        ...session,
        state: 'processed' as const,
        remoteId: 'remote-1',
        remoteStatus: 'derived' as const
      };
      const onOpenMap = vi.fn();
      const openRun = await counted({ ...base, runStart: { mode: 'turf' } }, onOpenMap, false);
      expect(claimButton(openRun)).toBeUndefined();
      const turf = await counted({ ...base, runStart: { mode: 'turf' } }, onOpenMap, true);
      expect(text(turf)).toContain('You closed a loop!');
      expect(text(turf)).toContain('Maybe later');
      expect(onOpenMap).not.toHaveBeenCalled();
      claimButton(turf)!.props.onPress();
      expect(onOpenMap).toHaveBeenCalled();
      const free = await counted({ ...base, runStart: { mode: 'free' } }, onOpenMap);
      expect(text(free)).toContain('Run saved');
      expect(claimButton(free)).toBeUndefined();
    });

    it('celebrates a run just finished once the server counts it, and only once', async () => {
      motionState.reduce = false;
      onTestFinished(() => {
        motionState.reduce = true;
      });
      const run = {
        ...session,
        id: 'just-finished',
        state: 'queued' as const,
        remoteId: 'remote-1',
        remoteStatus: 'validating' as const,
        distanceMeters: 1300
      };
      runFinished(run.id);
      vi.mocked(haptic).mockClear();

      // Still being checked: the phone's numbers, plainly, and no buzz.
      mocks.recorder.get.mockResolvedValue(run);
      const detailSync = sync();
      let answer!: (value: unknown) => void;
      detailSync.refresh.mockImplementation(() => new Promise((resolve) => (answer = resolve)));
      let renderer!: ReactTestRenderer;
      await act(async () => {
        renderer = create(
          <ActivityDetail session={run} sync={detailSync as never} onExit={vi.fn()} />
        );
      });
      expect(text(renderer)).toMatch(/1\.30\s+km/);
      expect(haptic).not.toHaveBeenCalled();

      await act(async () => {
        answer({
          id: 'remote-1',
          status: 'derived',
          summary: { distanceMeters: 1200, durationSeconds: 600, privacyTrimmed: false },
          geometry: null
        });
      });
      expect(text(renderer)).toMatch(/0\.00\s+km/);
      expect(JSON.stringify(renderer.toJSON())).toContain('Distance, 1.20 km');
      expect(text(renderer)).toContain('Done');
      expect(haptic).toHaveBeenCalledTimes(1);
      expect(haptic).toHaveBeenCalledWith('confirm');
      await act(async () => new Promise((resolve) => setTimeout(resolve, 1_600)));
      expect(text(renderer)).toMatch(/1\.20\s+km/);
      expect(text(renderer)).toContain('10:00');
      await act(async () => renderer.unmount());

      // Opened again, it is just the result.
      const again = await counted({ ...run, state: 'processed', remoteStatus: 'derived' });
      expect(text(again)).toMatch(/1\.20\s+km/);
      expect(haptic).toHaveBeenCalledTimes(1);
      await act(async () => again.unmount());
    });

    it('says when a Ghost Race was kept as a Turf run', async () => {
      const renderer = await counted({
        ...session,
        state: 'processed',
        remoteId: 'remote-1',
        remoteStatus: 'derived',
        runStart: { mode: 'turf' },
        refusedRunMode: 'ghost'
      });
      expect(text(renderer)).toContain('Saved as a Turf run');
    });
  });
});
