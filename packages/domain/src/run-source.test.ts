import { describe, expect, it } from 'vitest';
import {
  duplicateDecision,
  isRunSource,
  runSourceRules,
  sameRun,
  sourceClaimRefusal,
  type TimedRun
} from './run-source.js';

const at = (minutes: number) => new Date(Date.UTC(2026, 11, 4, 1, 0) + minutes * 60_000);
const run = (id: string, source: TimedRun['source'], from: number, to: number, claimed = false) =>
  ({ id, source, startedAt: at(from), endedAt: at(to), claimed }) satisfies TimedRun;

describe('run sources', () => {
  it('knows only the sources the database allows', () => {
    expect(isRunSource('garmin')).toBe(true);
    expect(isRunSource('strava')).toBe(false);
    expect(isRunSource(undefined)).toBe(false);
  });

  it('lets a file count for history and its own week, and nothing shared', () => {
    expect(runSourceRules('file')).toEqual({
      canClaim: false,
      canQuest: false,
      countsForAchievements: false,
      xpOnlyInItsOwnWeek: true
    });
    expect(runSourceRules('phone')).toEqual({
      canClaim: true,
      canQuest: true,
      countsForAchievements: true,
      xpOnlyInItsOwnWeek: false
    });
    expect(runSourceRules('garmin').canClaim).toBe(true);
    expect(runSourceRules('health_connect').xpOnlyInItsOwnWeek).toBe(true);
  });
});

describe('claims by source', () => {
  it('never lets a file claim, and lets a phone run claim whenever', () => {
    expect(sourceClaimRefusal('file', { endedAt: at(0), receivedAt: at(1) })).toBe('imported_file');
    expect(sourceClaimRefusal('phone', {})).toBeUndefined();
  });

  it('lets a synced run claim only within 72 hours of its end', () => {
    const hours = (h: number) => at(h * 60);
    expect(sourceClaimRefusal('garmin', { endedAt: hours(0), receivedAt: hours(71) })).toBe(
      undefined
    );
    expect(sourceClaimRefusal('garmin', { endedAt: hours(0), receivedAt: hours(73) })).toBe(
      'synced_too_late'
    );
    expect(sourceClaimRefusal('health_connect', { receivedAt: hours(1) })).toBe('synced_too_late');
  });

  it('refuses a synced run that says it ended after it arrived', () => {
    const hours = (h: number) => at(h * 60);
    // A future end made the gap negative, which passed the 72-hour check.
    expect(
      sourceClaimRefusal('health_connect', { endedAt: hours(200), receivedAt: hours(0) })
    ).toBe('synced_ends_later');
    // A watch clock a few minutes fast is not a reason to refuse.
    const fiveMinutes = 5 * 60 * 1_000;
    expect(
      sourceClaimRefusal('garmin', {
        endedAt: new Date(hours(1).getTime() + fiveMinutes),
        receivedAt: hours(1)
      })
    ).toBeUndefined();
  });
});

describe('duplicate runs', () => {
  it('treats runs overlapping by more than half of the shorter one as the same run', () => {
    expect(sameRun(run('a', 'phone', 0, 40), run('b', 'garmin', 2, 42))).toBe(true);
    expect(sameRun(run('a', 'phone', 0, 40), run('b', 'garmin', 30, 70))).toBe(false);
    // A short warm-up wholly inside a long run is the same run.
    expect(sameRun(run('a', 'phone', 0, 60), run('b', 'file', 10, 20))).toBe(true);
    expect(sameRun(run('a', 'phone', 0, 10), run('b', 'file', 10, 20))).toBe(false);
  });

  it('keeps the first copy of equal standing', () => {
    expect(duplicateDecision(run('new', 'garmin', 1, 41), [run('old', 'polar', 0, 40)])).toEqual({
      keep: 'existing',
      duplicateOf: 'old'
    });
    expect(duplicateDecision(run('new', 'file', 1, 41), [run('old', 'phone', 0, 40)])).toEqual({
      keep: 'existing',
      duplicateOf: 'old'
    });
  });

  it('lets a more trusted copy replace a less trusted one, unless that one already claimed', () => {
    expect(duplicateDecision(run('new', 'phone', 1, 41), [run('old', 'file', 0, 40)])).toEqual({
      keep: 'new',
      replaces: ['old']
    });
    expect(
      duplicateDecision(run('new', 'phone', 1, 41), [run('old', 'garmin', 0, 40, true)])
    ).toEqual({ keep: 'existing', duplicateOf: 'old' });
  });

  it('ignores runs at other times, and the run itself', () => {
    const self = run('new', 'file', 0, 40);
    expect(duplicateDecision(self, [self, run('other', 'phone', 100, 140)])).toEqual({
      keep: 'new'
    });
  });
});
