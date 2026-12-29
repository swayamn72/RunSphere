import { describe, expect, it } from 'vitest';
import { SAFETY_SEND_INTERVAL_MS, shouldSendSample, tileKey } from './safety-share-sender-model';

// Synthetic coordinates, nowhere in particular.
const at = (latitude: number, recordedAt: string, accuracy: number | null = 8) => ({
  latitude,
  longitude: 10,
  accuracy,
  recordedAt
});
const T0 = '2026-12-07T05:00:00.000Z';
const later = (ms: number) => new Date(Date.parse(T0) + ms).toISOString();

describe('when a run sends its position to a safety share', () => {
  it('sends the first usable fix straight away', () => {
    expect(shouldSendSample({}, at(1, T0), 500)).toBe(true);
  });

  it('skips a fix too vague to place in the right tile', () => {
    expect(shouldSendSample({}, at(1, T0, 450), 500)).toBe(false);
    expect(shouldSendSample({}, at(1, T0, null), 500)).toBe(true);
  });

  it('waits a minute inside the same tile, but not after crossing into a new one', () => {
    const sent = { lastSentAtMs: Date.parse(T0), lastTile: tileKey(1, 10, 500) };
    expect(shouldSendSample(sent, at(1.0001, later(30_000)), 500)).toBe(false);
    expect(shouldSendSample(sent, at(1.0001, later(SAFETY_SEND_INTERVAL_MS)), 500)).toBe(true);
    expect(shouldSendSample(sent, at(1.01, later(5_000)), 500)).toBe(true);
  });

  it('agrees with the server on which 500 m tile a point is in', () => {
    // Values from the API's `coarseTile` for these synthetic points.
    expect(tileKey(1, 10, 500)).toBe('2226:221');
    expect(tileKey(1.0035, 10, 500)).toBe('2226:221');
  });
});
