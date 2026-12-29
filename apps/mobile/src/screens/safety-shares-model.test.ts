import { describe, expect, it } from 'vitest';
import type { SafetyShareResponse } from '@runsphere/contracts';
import { activeShareLabel, withShare } from './safety-shares-model';

const share = (id: string): SafetyShareResponse => ({
  id,
  recordingId: 'one-run',
  safetyContactId: 'c1',
  status: 'active',
  delayMinutes: 15,
  tileSizeMeters: 500,
  expiresAt: '2026-12-07T06:00:00.000Z'
});

describe('your running safety shares', () => {
  it('names the contact the share goes to', () => {
    expect(
      activeShareLabel(share('s1'), [
        { id: 'c1', email: 'friend@example.test', status: 'accepted' }
      ])
    ).toMatch(/^One run with friend@example\.test · Ends by \d\d:\d\d$/);
    expect(activeShareLabel(share('s1'), [])).toMatch(/^One run with your contact · Ends by/);
  });

  it('puts a new share first without repeating one', () => {
    expect(withShare([share('a'), share('b')], share('b')).map((item) => item.id)).toEqual([
      'b',
      'a'
    ]);
  });
});
