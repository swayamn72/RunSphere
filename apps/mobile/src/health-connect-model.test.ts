import { describe, expect, it } from 'vitest';
import { accessFromGranted, availabilityFromSdkStatus, deviceName } from './health-connect-model';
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
    ).toEqual({ exercise: true, heartRate: false });
    expect(accessFromGranted([])).toEqual({ exercise: false, heartRate: false });
  });

  it('is off outside an Android build', async () => {
    expect(await healthConnect.availability()).toBe('unavailable');
    expect(await healthConnect.requestAccess()).toEqual({ exercise: false, heartRate: false });
    expect(await healthConnect.runningSessions(new Date(0), new Date())).toEqual([]);
  });
});
