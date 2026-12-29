import { describe, expect, it } from 'vitest';
import { claimSeasonEndedFor, currentSeasonStart } from './activity-routes.js';

// 4 December 2026, mid-morning in Mumbai.
const now = new Date('2026-12-04T05:00:00Z');

describe('claimSeasonEndedFor (B32)', () => {
  it('judges a run by its first recorded point, like the claim does', () => {
    // Started on 30 November in Mumbai, uploaded in December.
    expect(
      claimSeasonEndedFor(
        { first_point_at: '2026-11-30T15:00:00.000Z', created_at: '2026-12-02T03:00:00Z' },
        now
      )
    ).toBe(true);
    // 1 December 00:30 in Mumbai is still 30 November in UTC: this season.
    expect(claimSeasonEndedFor({ first_point_at: '2026-11-30T19:00:00.000Z' }, now)).toBe(false);
  });

  it('falls back to the client start, then the upload, when the points are gone', () => {
    expect(
      claimSeasonEndedFor(
        { first_point_at: null, client_started_at: '2026-11-20T03:00:00Z', created_at: now },
        now
      )
    ).toBe(true);
    expect(claimSeasonEndedFor({ first_point_at: 'not a time', created_at: now }, now)).toBe(false);
    expect(claimSeasonEndedFor({ created_at: '2026-10-01T03:00:00Z' }, now)).toBe(true);
  });

  it('never ends a season for a start in the future (a fast phone clock)', () => {
    expect(claimSeasonEndedFor({ first_point_at: '2027-01-02T03:00:00Z' }, now)).toBe(false);
  });
});

describe('currentSeasonStart', () => {
  it('is midnight on the 1st in Mumbai, which is still the last day of the month in UTC', () => {
    expect(currentSeasonStart(now).toISOString()).toBe('2026-11-30T18:30:00.000Z');
    // 00:30 on 1 January in Mumbai: the new season has begun though UTC is in December.
    expect(currentSeasonStart(new Date('2026-12-31T19:00:00Z')).toISOString()).toBe(
      '2026-12-31T18:30:00.000Z'
    );
  });
});
