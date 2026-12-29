import { describe, expect, it } from 'vitest';
import {
  adjustMapZoom,
  applyNativeCameraState,
  assertAttributionFontSize,
  decimateCoordinates,
  initialMapCameraState,
  startingView,
  startFollowing,
  FOLLOW_ZOOM,
  hasRoomFor,
  recenterMap,
  resetCompass,
  shouldAnimateCamera,
  resolveSheetState,
  transitionMapLifecycle,
  cameraView,
  toggleTilt,
  TILT_PITCH
} from './map-model.js';

describe('map interaction models', () => {
  it('uses explicit follow and free-pan camera modes', () => {
    const following = recenterMap(initialMapCameraState);
    expect(following.mode).toBe('follow');
    expect(applyNativeCameraState(following, { zoom: 13, bearing: 21 }, true)).toEqual({
      mode: 'free-pan',
      zoom: 13,
      bearing: 21,
      pitch: 0
    });
  });

  it('synchronizes zoom and bearing from native camera events', () => {
    expect(
      applyNativeCameraState(initialMapCameraState, { zoom: 15.5, bearing: 90 }, false)
    ).toEqual({ mode: 'free-pan', zoom: 15.5, bearing: 90, pitch: 0 });
  });

  it('keeps street level when the opening city view is reported after following starts', () => {
    const following = startFollowing(initialMapCameraState);

    expect(applyNativeCameraState(following, { zoom: 11, bearing: 0 }, false)).toEqual({
      mode: 'follow',
      zoom: FOLLOW_ZOOM,
      bearing: 0,
      pitch: 0
    });
  });

  it('keeps reduced-motion camera updates immediate without changing camera mode', () => {
    expect(shouldAnimateCamera(false)).toBe(true);
    expect(shouldAnimateCamera(true)).toBe(false);
  });

  it('bounds pan controls and resets compass state', () => {
    expect(adjustMapZoom({ ...initialMapCameraState, zoom: 22 }, 1).zoom).toBe(22);
    expect(adjustMapZoom({ ...initialMapCameraState, zoom: 1 }, -1).zoom).toBe(1);
    expect(resetCompass({ ...initialMapCameraState, bearing: 42 }).bearing).toBe(0);
  });

  it('models loading, offline, tile failure, retry, and foreground recovery', () => {
    expect(transitionMapLifecycle('loading', 'style-loaded')).toBe('ready');
    expect(transitionMapLifecycle('ready', 'offline')).toBe('offline');
    expect(transitionMapLifecycle('ready', 'tile-failed')).toBe('tile-error');
    expect(transitionMapLifecycle('tile-error', 'retry')).toBe('loading');
    expect(transitionMapLifecycle('loading', 'background')).toBe('fallback');
    expect(transitionMapLifecycle('offline', 'foreground')).toBe('loading');
  });

  it('exposes collapsed, half, expanded, and complete list alternatives', () => {
    expect(resolveSheetState('collapsed', 'expand')).toBe('half');
    expect(resolveSheetState('half', 'expand')).toBe('expanded');
    expect(resolveSheetState('expanded', 'collapse')).toBe('collapsed');
    expect(resolveSheetState('half', 'show-list')).toBe('list');
  });

  it('requires visible attribution to be at least 12sp', () => {
    expect(assertAttributionFontSize(12)).toBe(12);
    expect(() => assertAttributionFontSize(11)).toThrow('12sp');
  });

  it('decimates large renderer traces without altering the stored input', () => {
    const trace = Array.from({ length: 1001 }, (_, index) => index);
    const rendered = decimateCoordinates(trace, 100);
    expect(rendered.length).toBeLessThanOrEqual(101);
    expect(rendered.at(-1)).toBe(1000);
    expect(trace).toHaveLength(1001);
  });
});

describe('where a map opens', () => {
  it('opens on the runner when their position is known', () => {
    expect(startingView(undefined, [72.83, 19.05])).toEqual({ center: [72.83, 19.05], zoom: 12 });
    expect(startingView([72.9, 19.1], [72.83, 19.05]).center).toEqual([72.9, 19.1]);
  });

  it('opens on the launch city, not the whole world, before the first fix', () => {
    const view = startingView(undefined, undefined);
    expect(view.center).toEqual([72.8777, 19.076]);
    expect(view.zoom).toBeGreaterThanOrEqual(10);
  });
});

describe('following you on a run', () => {
  it('closes in to street level, and keeps a closer zoom the runner chose', () => {
    expect(startFollowing(initialMapCameraState)).toEqual({
      mode: 'follow',
      zoom: FOLLOW_ZOOM,
      bearing: 0,
      pitch: 0
    });
    expect(startFollowing({ ...initialMapCameraState, zoom: 18 }).zoom).toBe(18);
  });

  it('starts tilted on a 3D map, and the runner can flatten it and tilt it back', () => {
    const tilted = startFollowing(initialMapCameraState, true);
    expect(tilted.pitch).toBe(TILT_PITCH);
    expect(toggleTilt(tilted).pitch).toBe(0);
    expect(toggleTilt(toggleTilt(tilted)).pitch).toBe(TILT_PITCH);
    // A runner who tilted the map by hand gets a flat map from the button.
    expect(toggleTilt({ ...tilted, pitch: 20 }).pitch).toBe(0);
  });

  it('keeps the tilt when a camera event carries none, and takes it when one does', () => {
    const tilted = startFollowing(initialMapCameraState, true);
    expect(applyNativeCameraState(tilted, { zoom: 16, bearing: 0 }, false).pitch).toBe(TILT_PITCH);
    expect(applyNativeCameraState(tilted, { zoom: 16, bearing: 0, pitch: 30 }, true).pitch).toBe(
      30
    );
    expect(cameraView(tilted)).toEqual({ zoom: FOLLOW_ZOOM, bearing: 0, pitch: TILT_PITCH });
  });
});

describe('room to fit bounds', () => {
  const padding = { top: 40, right: 40, bottom: 40, left: 40 };

  it('has none before the view is measured, or when the padding fills it', () => {
    expect(hasRoomFor(undefined, padding)).toBe(false);
    expect(hasRoomFor({ width: 0, height: 0 }, padding)).toBe(false);
    expect(hasRoomFor({ width: 360, height: 80 }, padding)).toBe(false);
    expect(hasRoomFor({ width: 80, height: 240 }, padding)).toBe(false);
  });

  it('has room once both sides are larger than their padding', () => {
    expect(hasRoomFor({ width: 360, height: 240 }, padding)).toBe(true);
  });
});
