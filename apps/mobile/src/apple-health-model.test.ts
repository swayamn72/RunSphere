import { describe, expect, it, vi } from 'vitest';
import {
  appleHealthSource,
  heartRateFromAppleHealth,
  routeFromAppleHealth,
  sessionsFromAppleHealth,
  type AppleHealthModule
} from './apple-health-model';

const start = Date.UTC(2026, 11, 3, 0, 30);
const workout = (extra: Record<string, unknown> = {}) => ({
  id: 'A',
  startTime: start,
  endTime: start + 1_800_000,
  indoor: false,
  typedIn: false,
  productType: 'Watch7,1',
  ...extra
});

const module = (extra: Partial<AppleHealthModule> = {}): AppleHealthModule => ({
  isAvailable: () => true,
  requestAccess: vi.fn(async () => undefined),
  wasAsked: vi.fn(async () => true),
  runningWorkouts: vi.fn(async () => [workout()]),
  route: vi.fn(async () => []),
  heartRate: vi.fn(async () => []),
  ...extra
});

describe('Apple Health (ADR-0020)', () => {
  it('reads a watch run, leaving its route for later', () => {
    expect(sessionsFromAppleHealth([workout()])).toEqual([
      {
        id: 'A',
        startTime: '2026-12-03T00:30:00.000Z',
        endTime: '2026-12-03T01:00:00.000Z',
        treadmill: false,
        device: 'Apple Watch',
        route: { kind: 'later' }
      }
    ]);
    expect(sessionsFromAppleHealth([workout({ indoor: true })])[0]?.treadmill).toBe(true);
    expect(
      sessionsFromAppleHealth([
        workout({ productType: 'iPhone17,1', manufacturer: 'Garmin', model: 'Forerunner' })
      ])[0]?.device
    ).toBe('Garmin Forerunner');
  });

  it('leaves out runs typed in by hand and anything unreadable', () => {
    expect(
      sessionsFromAppleHealth([
        workout({ typedIn: true }),
        workout({ id: '' }),
        workout({ startTime: Number.NaN }),
        null
      ])
    ).toEqual([]);
    expect(sessionsFromAppleHealth(undefined)).toEqual([]);
  });

  it('puts route points in order and drops ones it cannot use', () => {
    // Synthetic points on a made-up grid.
    const point = (seconds: number, extra: Record<string, unknown> = {}) => ({
      at: start + seconds * 1000,
      latitude: 10 + seconds * 0.0001,
      longitude: 20,
      accuracy: 4,
      altitude: 12,
      ...extra
    });
    const route = routeFromAppleHealth([point(2), point(1), point(1), point(3, { latitude: 200 })]);
    expect(route.kind === 'route' && route.points.map((found) => found.recordedAt)).toEqual([
      '2026-12-03T00:30:01.000Z',
      '2026-12-03T00:30:02.000Z'
    ]);
    expect(route.kind === 'route' && route.points[0]).toMatchObject({
      accuracyMeters: 4,
      altitudeMeters: 12
    });
    expect(routeFromAppleHealth([])).toEqual({ kind: 'none' });
  });

  it('puts heart rate in order', () => {
    expect(
      heartRateFromAppleHealth([{ at: 2, bpm: 150 }, { at: 1, bpm: 140 }, { at: 3 }, null])
    ).toEqual([
      { at: 1, bpm: 140 },
      { at: 2, bpm: 150 }
    ]);
  });

  it('asks Apple only when access is requested', async () => {
    const native = module();
    const source = appleHealthSource(native);
    expect(await source.availability()).toBe('available');
    await source.grantedAccess();
    await source.runningSessions(new Date(0), new Date(1));
    expect(native.requestAccess).not.toHaveBeenCalled();
    expect(await source.requestAccess()).toEqual({ exercise: true, heartRate: true });
    expect(native.requestAccess).toHaveBeenCalledTimes(1);
  });

  it('is left out of a build without the Swift part', async () => {
    const source = appleHealthSource(null);
    expect(source.supported).toBe(false);
    expect(await source.availability()).toBe('unavailable');
    expect(await source.runningSessions(new Date(0), new Date(1))).toEqual([]);
  });
});
