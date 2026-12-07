import { describe, expect, it } from 'vitest';
import { aggregateChecksum, chunkChecksum } from './api-client.js';
import { canonicalJson } from './activity-checksum.js';

describe('activity checksums', () => {
  it('uses sorted-key canonical JSON and stable aggregate sequence order', () => {
    const chunk = {
      sequence: 0,
      points: [
        {
          longitude: 72.8777,
          recordedAt: '2026-08-28T06:00:00.000Z',
          latitude: 19.076,
          accuracyMeters: 8
        }
      ]
    };
    expect(chunkChecksum(chunk)).toBe(
      'e51dfd4fe874c2abe051b6c9277d94af9c5ba639524d0a1622fe399310df42f1'
    );
    expect(aggregateChecksum([{ ...chunk, sequence: 1 }, chunk])).toBe(
      aggregateChecksum([chunk, { ...chunk, sequence: 1 }])
    );
  });

  it('keeps complete upload payload checksums independent of the live projection pages', () => {
    const points = Array.from({ length: 257 }, (_, index) => ({
      latitude: 19 + index / 100_000,
      longitude: 72 + index / 100_000,
      recordedAt: new Date(Date.UTC(2026, 0, 1, 0, 0, index)).toISOString(),
      accuracyMeters: 8,
      altitudeMeters: 10
    }));
    const complete = { sequence: 0, points };
    const pageShapedCopies = {
      sequence: 0,
      points: [...points.slice(0, 256), ...points.slice(256)]
    };
    expect(canonicalJson(pageShapedCopies)).toBe(canonicalJson(complete));
    expect(chunkChecksum(pageShapedCopies)).toBe(chunkChecksum(complete));
    expect(aggregateChecksum([pageShapedCopies])).toBe(aggregateChecksum([complete]));
  });
});
