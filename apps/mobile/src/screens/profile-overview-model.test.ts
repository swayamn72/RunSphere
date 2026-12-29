import { describe, expect, it } from 'vitest';
import { achievementCount, profileTurfPoints } from './profile-overview-model.js';

describe('profile Turf tile', () => {
  it('shows confirmed Turf points when the summary is available', () => {
    expect(profileTurfPoints({ claimCount: 2, totalAreaSqm: 12000, lostCount: 1 })).toBe('120');
    expect(profileTurfPoints(undefined)).toBeUndefined();
    expect(profileTurfPoints({ claimCount: 0, totalAreaSqm: 0, lostCount: 0 })).toBe('0');
  });
});

describe('achievement count', () => {
  it('counts against the list once it has loaded', () => {
    expect(achievementCount(3, 4)).toBe('3 of 4 earned');
    expect(achievementCount(3)).toBe('3 earned');
    // An award whose definition was retired never reads as more than all.
    expect(achievementCount(5, 4)).toBe('4 of 4 earned');
  });

  it('never says none were earned when the count could not load', () => {
    expect(achievementCount(undefined)).toBe('See what you can earn.');
    expect(achievementCount(undefined, 4)).toBe('See what you can earn.');
  });

  it('nudges, rather than showing a zero, before the first one', () => {
    expect(achievementCount(0, 4)).toBe('Your runs earn them as you go.');
  });
});
