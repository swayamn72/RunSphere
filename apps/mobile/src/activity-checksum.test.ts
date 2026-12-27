import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { aggregateChecksum, chunkChecksum, prepareUploadChunk } from './api-client.js';
import { canonicalJson } from './activity-checksum.js';

const hash = (input: string) => createHash('sha256').update(input).digest('hex');

describe('activity checksums', () => {
  it('keeps every combination of optional fields canonical on upload and resume', () => {
    const points = Array.from({ length: 32 }, (_, mask) => ({
      ...(mask & 16 ? { afterPause: true } : {}),
      recordedAt: new Date(1_800_000_000_000 + mask * 1000).toISOString(),
      ...(mask & 1 ? { mocked: true } : {}),
      ...(mask & 2 ? { heartRateBpm: 130 } : {}),
      longitude: mask / 10_000_000,
      ...(mask & 4 ? { altitudeMeters: -5.25 } : {}),
      latitude: -mask / 100_000,
      ...(mask & 8 ? { accuracyMeters: 8 } : {})
    }));
    const pending = { sequence: 1, points };
    const uploaded = { sequence: 0, points: [{ ...points[0]! }] };
    const expected = hash(canonicalJson(pending));
    const body = JSON.stringify(pending);
    expect(prepareUploadChunk(pending)).toBe(pending);
    expect(chunkChecksum(pending)).toBe(expected);
    expect(JSON.stringify(pending)).toBe(body);
    expect(aggregateChecksum([pending, uploaded])).toBe(
      hash(hash(canonicalJson(uploaded)) + expected)
    );
    expect(Object.isFrozen(pending)).toBe(true);
    expect(Object.isFrozen(pending.points)).toBe(true);
    expect(pending.points.every(Object.isFrozen)).toBe(true);
    // Ordinary client calls with mutable chunks never reuse a stale digest.
    const previous = chunkChecksum(uploaded);
    uploaded.points[0]!.latitude += 1;
    expect(chunkChecksum(uploaded)).not.toBe(previous);
    expect(chunkChecksum(uploaded)).toBe(hash(canonicalJson(uploaded)));
  });

  it('does not cache shapes with nested fields that can still change', () => {
    const extra = { value: 1 };
    const chunk = {
      sequence: 0,
      points: [{ recordedAt: '2026-01-01T00:00:00Z', latitude: 0, longitude: 0, extra }]
    };
    prepareUploadChunk(chunk);
    expect(chunkChecksum(chunk)).toBe(hash(canonicalJson(chunk)));
    extra.value = 2;
    expect(chunkChecksum(chunk)).toBe(hash(canonicalJson(chunk)));
  });

  it('keeps unknown fields and explicit undefined values compatible with the legacy encoder', () => {
    const point = { recordedAt: '2026-01-01T00:00:00Z', latitude: 0, longitude: 0 };
    for (const extra of ['new field', undefined]) {
      const chunk = { sequence: 1, points: [point, { ...point, extra }] };
      expect(chunkChecksum(prepareUploadChunk(chunk))).toBe(hash(canonicalJson(chunk)));
    }
  });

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
