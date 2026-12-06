import { describe, expect, it } from 'vitest';
import { finishNotice, lastRunLabel } from './watch-brands-model';

describe('watch-brand words (ADR-0020 5c)', () => {
  it('has a line for every way a sign-in can end', () => {
    for (const result of ['connected', 'denied', 'taken', 'expired', 'consent', 'failed'] as const)
      expect(finishNotice('polar', result)).toMatch(/\S/);
    expect(finishNotice('garmin', 'consent')).toBe(
      'Garmin needs your OK to share your training. Accept it in your Garmin account, then connect again.'
    );
  });

  it('says when the last run came in', () => {
    const now = new Date('2026-12-05T10:00:00+05:30');
    expect(lastRunLabel(undefined, now)).toBe('No runs yet');
    expect(lastRunLabel('not a date', now)).toBe('No runs yet');
    expect(lastRunLabel('2026-12-01T02:00:00.000Z', now)).toMatch(/^Last run added 1 Dec/);
  });
});
