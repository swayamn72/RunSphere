import { describe, expect, it } from 'vitest';
import { liveStrapLine, searchNotice, strapAdded } from './heart-rate-strap-screen-model';

describe('heart rate strap words (ADR-0020 6b)', () => {
  it('shows a line during a run only while a strap is set', () => {
    expect(liveStrapLine(undefined, undefined)).toBeUndefined();
    expect(liveStrapLine('connecting', undefined)).toBe('Finding your strap…');
    expect(liveStrapLine('live', 152)).toBe('Heart rate 152 bpm');
    expect(liveStrapLine('live', undefined)).toBeUndefined();
    expect(liveStrapLine('lost', 152)).toBe('Strap out of reach. Trying again…');
  });

  it('says why a search could not start, and nothing when it can', () => {
    expect(searchNotice('ready')).toBeUndefined();
    expect(searchNotice('unavailable')).toBe('This phone can’t use a heart rate strap.');
    expect(strapAdded('Polar H10')).toBe('Polar H10 added. It joins your next run.');
  });
});
