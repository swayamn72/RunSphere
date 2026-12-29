import { describe, expect, it } from 'vitest';
import { profileTrainingView } from './profile-training-model';

const quiet = () =>
  Array.from({ length: 12 }, (_, index) => ({
    startsOn: new Date(Date.UTC(2026, 9, 5 + 7 * index)).toISOString().slice(0, 10),
    runCount: 0,
    distanceMeters: 0,
    activeSeconds: 0
  }));

describe('profile training', () => {
  it('weights pace by distance, selects complete calendar buckets and keeps the lifetime PB', () => {
    const weeks = quiet();
    Object.assign(weeks[0]!, { distanceMeters: 1000, activeSeconds: 320, runCount: 1 });
    Object.assign(weeks[5]!, { distanceMeters: 5000, activeSeconds: 1400, runCount: 1 });
    Object.assign(weeks[9]!, { distanceMeters: 1000, activeSeconds: 600, runCount: 1 });
    Object.assign(weeks[11]!, { distanceMeters: 9000, activeSeconds: 2400, runCount: 2 });
    const data = { weeks, best5kSeconds: 1400 };
    const four = profileTrainingView(data, 4);
    expect(four).toMatchObject({
      distance: '10.0 km',
      runs: '3 runs',
      pace: '5:00 /km avg',
      best5k: '23:20'
    });
    expect(four.weeks.map((w) => w.label)).toEqual(['Nov 30', 'Dec 7', 'Dec 14', 'Dec 21']);
    expect(four.weeks.map((w) => w.value)).toEqual(['0', '1', '0', '9']);
    expect(profileTrainingView(data, 8).distance).toBe('15.0 km');
    expect(profileTrainingView(data, 12).distance).toBe('16.0 km');
  });
  it('does not invent a record or a pace for an empty history', () => {
    const data = { weeks: quiet(), best5kSeconds: null };
    expect(profileTrainingView(data, 4)).toMatchObject({
      runs: '0 runs',
      distance: '0.0 km',
      pace: '—',
      best5k: '—'
    });
    Object.assign(data.weeks[11]!, { distanceMeters: 35, activeSeconds: 10, runCount: 1 });
    expect(profileTrainingView(data, 4)).toMatchObject({ runs: '1 run', distance: '<0.1 km' });
  });
});
