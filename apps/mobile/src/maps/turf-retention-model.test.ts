import { describe, expect, it } from 'vitest';
import { TURF_RETENTION_MS, turfRetentionMsForMemory } from './turf-retention-model';

const GIB = 1024 ** 3;

describe('turfRetentionMsForMemory', () => {
  it.each([
    // Marketed 3 GB or less: reported 2.6–3.0 GiB, or 3e9 decimal bytes.
    [2 * GIB, TURF_RETENTION_MS.low],
    [2.7 * GIB, TURF_RETENTION_MS.low],
    [3 * GIB, TURF_RETENTION_MS.low],
    [3e9, TURF_RETENTION_MS.low],
    [3.24 * GIB, TURF_RETENTION_MS.low],
    // Marketed 4 GB: reported a little under 4 GiB.
    [3.25 * GIB, TURF_RETENTION_MS.mid],
    [3.6 * GIB, TURF_RETENTION_MS.mid],
    [4e9, TURF_RETENTION_MS.mid],
    [4 * GIB, TURF_RETENTION_MS.mid],
    [4.24 * GIB, TURF_RETENTION_MS.mid],
    // Marketed 5–7 GB.
    [4.25 * GIB, TURF_RETENTION_MS.standard],
    [4.6 * GIB, TURF_RETENTION_MS.standard],
    [5.5 * GIB, TURF_RETENTION_MS.standard],
    [7 * GIB, TURF_RETENTION_MS.standard],
    // Marketed 8 GB or more, which often reports 7.0–7.5 GiB.
    [8e9, TURF_RETENTION_MS.high],
    [7.1 * GIB, TURF_RETENTION_MS.high],
    [8 * GIB, TURF_RETENTION_MS.high],
    [12 * GIB, TURF_RETENTION_MS.high]
  ])('holds %d bytes for %d ms', (bytes, expected) => {
    expect(turfRetentionMsForMemory(bytes)).toBe(expected);
  });

  it.each([null, undefined, 0, -1, Number.NaN, Number.POSITIVE_INFINITY])(
    'uses the standard hold when memory is unknown (%s)',
    (bytes) => {
      expect(turfRetentionMsForMemory(bytes)).toBe(TURF_RETENTION_MS.standard);
    }
  );

  it('matches the agreed hold lengths', () => {
    expect(TURF_RETENTION_MS).toEqual({
      low: 15_000,
      mid: 30_000,
      standard: 60_000,
      high: 120_000
    });
  });
});
