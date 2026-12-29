import { describe, expect, it } from 'vitest';
import { runStartResponse } from './activity-routes.js';

describe('runStartResponse (ADR-0020)', () => {
  it('dates a watch or file run by its first point, then the start it sent', () => {
    expect(
      runStartResponse({
        source: 'health_connect',
        run_started_at: new Date('2026-10-15T00:30:00Z'),
        client_started_at: '2026-10-15T00:29:00Z'
      })
    ).toEqual({ runStartedAt: '2026-10-15T00:30:00.000Z' });
    expect(
      runStartResponse({ source: 'health_connect', client_started_at: '2026-10-15T00:29:00Z' })
    ).toEqual({ runStartedAt: '2026-10-15T00:29:00.000Z' });
  });

  it('says nothing for a phone run, or a run with no start', () => {
    expect(runStartResponse({ source: 'phone', run_started_at: '2026-10-15T00:30:00Z' })).toEqual(
      {}
    );
    expect(runStartResponse({ source: null })).toEqual({});
    expect(runStartResponse({ source: 'file', run_started_at: null })).toEqual({});
    expect(runStartResponse({ source: 'file', run_started_at: 'not a date' })).toEqual({});
  });
});
