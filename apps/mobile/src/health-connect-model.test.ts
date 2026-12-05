import { describe, expect, it } from 'vitest';
import {
  accessFromGranted,
  availabilityFromSdkStatus,
  deviceName,
  heartRateFromLibrary,
  routeFromLibrary,
  syncedRunChunks
} from './health-connect-model';
import { healthConnect } from './health-connect';

describe('Health Connect model (ADR-0020 step 4b)', () => {
  it('reads the SDK status codes', () => {
    expect(availabilityFromSdkStatus(3)).toBe('available');
    expect(availabilityFromSdkStatus(2)).toBe('needs-update');
    expect(availabilityFromSdkStatus(1)).toBe('unavailable');
    expect(availabilityFromSdkStatus(0)).toBe('unavailable');
  });

  it('names the watch for the badge without repeating the maker', () => {
    expect(deviceName({ manufacturer: 'Samsung', model: 'Galaxy Watch6' })).toBe(
      'Samsung Galaxy Watch6'
    );
    expect(deviceName({ manufacturer: 'Google', model: 'Google Pixel Watch 2' })).toBe(
      'Google Pixel Watch 2'
    );
    expect(deviceName({ manufacturer: 'Fitbit', model: '  ' })).toBe('Fitbit');
    expect(deviceName({ model: 'Charge 6' })).toBe('Charge 6');
    expect(deviceName({})).toBeUndefined();
    expect(deviceName(undefined)).toBeUndefined();
    expect(deviceName({ model: 'x'.repeat(120) })).toHaveLength(80);
  });

  it('needs exercise read access to read runs; heart rate is separate', () => {
    expect(
      accessFromGranted([
        { accessType: 'read', recordType: 'ExerciseSession' },
        { accessType: 'write', recordType: 'HeartRate' }
      ])
    ).toEqual({ exercise: true, heartRate: false, background: false });
    expect(accessFromGranted([])).toEqual({ exercise: false, heartRate: false, background: false });
    expect(
      accessFromGranted([{ accessType: 'read', recordType: 'BackgroundAccessPermission' }])
        .background
    ).toBe(true);
  });

  // Shaped as the Kotlin side sends it, not as the library's types say.
  it('reads a route as the library really sends it', () => {
    expect(routeFromLibrary({ type: 'CONSENT_REQUIRED', route: [] })).toEqual({ kind: 'ask' });
    expect(routeFromLibrary({ type: 'NO_DATA', route: [] })).toEqual({ kind: 'none' });
    expect(routeFromLibrary(undefined)).toEqual({ kind: 'none' });
    const unknown = { inMeters: 0, inKilometers: 0 };
    expect(
      routeFromLibrary({
        type: 'DATA',
        route: [
          {
            time: '2026-12-03T00:30:10.123456789Z',
            latitude: 10.0001,
            longitude: 20,
            horizontalAccuracy: { inMeters: 4.5 },
            altitude: { inMeters: 12 }
          },
          {
            time: '2026-12-03T00:30:00Z',
            latitude: 10,
            longitude: 20,
            horizontalAccuracy: unknown,
            altitude: unknown
          },
          { time: '2026-12-03T00:30:00Z', latitude: 11, longitude: 21 },
          { time: 'not a time', latitude: 10, longitude: 20 },
          { time: '2026-12-03T00:30:20Z', latitude: 95, longitude: 20 }
        ]
      })
    ).toEqual({
      kind: 'route',
      points: [
        { recordedAt: '2026-12-03T00:30:00.000Z', latitude: 10, longitude: 20 },
        {
          recordedAt: '2026-12-03T00:30:10.123Z',
          latitude: 10.0001,
          longitude: 20,
          accuracyMeters: 4.5,
          altitudeMeters: 12
        }
      ]
    });
  });

  it('flattens heart-rate records and pins each point to a nearby reading', () => {
    const heartRate = heartRateFromLibrary([
      {
        samples: [
          { time: '2026-12-03T00:30:20Z', beatsPerMinute: 300 },
          { time: '2026-12-03T00:30:00Z', beatsPerMinute: 140.6 }
        ]
      },
      { samples: [{ time: 'bad', beatsPerMinute: 120 }] },
      null
    ]);
    expect(heartRate).toHaveLength(2);
    const at = (seconds: number) => new Date(Date.UTC(2026, 11, 3, 0, 30, seconds)).toISOString();
    const [chunk] = syncedRunChunks(
      [
        { recordedAt: at(1), latitude: 10, longitude: 20 },
        { recordedAt: at(19), latitude: 10, longitude: 20 },
        { recordedAt: at(50), latitude: 10, longitude: 20 }
      ],
      heartRate
    );
    // 141 rounded; 300 is outside what the server takes, so it is left off; 50 s is too far.
    expect(chunk?.points.map((point) => point.heartRateBpm)).toEqual([141, undefined, undefined]);
  });

  it('splits a long route into chunks of 250 points', () => {
    const points = Array.from({ length: 501 }, (_, index) => ({
      recordedAt: new Date(Date.UTC(2026, 11, 3) + index * 1000).toISOString(),
      latitude: 10,
      longitude: 20
    }));
    const chunks = syncedRunChunks(points, []);
    expect(chunks.map((chunk) => [chunk.sequence, chunk.points.length])).toEqual([
      [0, 250],
      [1, 250],
      [2, 1]
    ]);
  });

  it('is off outside an Android build', async () => {
    expect(await healthConnect.availability()).toBe('unavailable');
    expect(await healthConnect.requestAccess()).toEqual({
      exercise: false,
      heartRate: false,
      background: false
    });
    expect(await healthConnect.runningSessions(new Date(0), new Date())).toEqual([]);
  });
});
