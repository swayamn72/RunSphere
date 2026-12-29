import { describe, expect, it } from 'vitest';
import {
  availabilityNotice,
  connectNotice,
  disconnectedNote,
  lastCheckedLabel,
  resultLines
} from './watches-model';

const nothing = { added: 0, needRoute: [], skipped: 0 };
const session = {
  id: 'a',
  startTime: '2026-12-03T00:30:00Z',
  endTime: '2026-12-03T01:00:00Z',
  treadmill: false,
  route: { kind: 'ask' as const }
};

describe('Watches and devices words (ADR-0020 4c)', () => {
  it('says what came in, and what is left to do', () => {
    expect(resultLines(nothing)).toEqual(['No new runs.']);
    expect(resultLines({ ...nothing, added: 1 })).toEqual(['Added 1 run.']);
    expect(resultLines({ ...nothing, added: 2, needRoute: [session], skipped: 3 })).toEqual([
      'Added 2 runs.',
      'Tap Get new runs to allow route access for 1 run.',
      'Skipped 3 runs without a route.'
    ]);
    expect(resultLines({ ...nothing, stopped: 'offline' })).toEqual([
      'Offline. Try again when connected.'
    ]);
    expect(resultLines({ ...nothing, stopped: 'no-access' })[0]).toMatch(/access is off/);
  });

  it('explains a phone that can’t connect, and a no from Android', () => {
    expect(availabilityNotice('available')).toBeUndefined();
    expect(availabilityNotice('unavailable')).toMatch(/Install Health Connect/);
    expect(availabilityNotice('needs-update')).toMatch(/Update Health Connect/);
    expect(connectNotice('connected')).toBeUndefined();
    expect(connectNotice('not-allowed')).toMatch(/Allow exercise access/);
  });

  it('shows when runs were last checked', () => {
    const now = new Date('2026-12-04T10:00:00');
    expect(lastCheckedLabel(undefined, now)).toBe('Not checked yet');
    expect(lastCheckedLabel('2026-12-04T07:42:00', now)).toMatch(/^Last checked 07:42$/);
    expect(lastCheckedLabel('2026-12-03T07:42:00', now)).toMatch(/^Last checked 3 Dec$/);
  });

  it('says what happened to the runs on disconnect (ADR-0020 decision 7)', () => {
    expect(disconnectedNote('kept')).toBe('Disconnected. Runs kept.');
    expect(disconnectedNote(0)).toBe('Disconnected. There were no runs to delete.');
    expect(disconnectedNote(1)).toBe('Disconnected. Deleted 1 run.');
    expect(disconnectedNote(4)).toBe('Disconnected. Deleted 4 runs.');
  });
});
