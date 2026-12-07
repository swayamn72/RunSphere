import { describe, expect, it } from 'vitest';
import { computeRunMetrics } from '@runsphere/domain';
import {
  distanceMeters,
  chunkHash,
  routeSegmentsFor,
  summarize,
  validateTrace,
  type TracePoint
} from './activity.js';

describe('the lines a shareable route draws', () => {
  // About 30 m a step every 10 s: an easy run. Positions are synthetic.
  const at = (step: number, seconds: number, extra: Partial<TracePoint> = {}): TracePoint => ({
    latitude: step * 0.00027,
    longitude: 0,
    recordedAt: new Date(Date.UTC(2026, 0, 1, 6) + seconds * 1_000).toISOString(),
    ...extra
  });
  const all = (count: number) => new Set(Array.from({ length: count }, (_, index) => index));

  it('joins counted steps into one line', () => {
    const trace = [at(0, 0), at(1, 10), at(2, 20)];
    expect(routeSegmentsFor(trace, all(3))).toEqual([trace]);
  });

  it('never draws across a GPS gap the run did not count', () => {
    // Two kept points either side of a long gap could sit either side of a
    // privacy zone; a straight line between them would cross it.
    const trace = [at(0, 0), at(1, 10), at(40, 400), at(41, 410)];
    expect(routeSegmentsFor(trace, all(4))).toEqual([trace.slice(0, 2), trace.slice(2)]);
  });

  it('breaks at a pause and at a jump too fast to be running', () => {
    const paused = [at(0, 0), at(1, 10), at(2, 20, { afterPause: true }), at(3, 30)];
    expect(routeSegmentsFor(paused, all(4))).toEqual([paused.slice(0, 2), paused.slice(2)]);
    const jump = [at(0, 0), at(1, 10), at(200, 20), at(201, 30)];
    expect(routeSegmentsFor(jump, all(4))).toEqual([jump.slice(0, 2), jump.slice(2)]);
  });

  it('drops an inaccurate fix and leaves no single-point lines', () => {
    const trace = [at(0, 0), at(1, 10), at(2, 20, { accuracyMeters: 120 }), at(3, 30), at(4, 40)];
    expect(routeSegmentsFor(trace, all(5))).toEqual([trace.slice(0, 2), trace.slice(3)]);
  });

  it('breaks where the privacy trim removed points', () => {
    const trace = [at(0, 0), at(1, 10), at(2, 20), at(3, 30), at(4, 40)];
    expect(routeSegmentsFor(trace, new Set([0, 1, 3, 4]))).toEqual([
      trace.slice(0, 2),
      trace.slice(3)
    ]);
  });
});

const points: TracePoint[] = [
  { latitude: 19.076, longitude: 72.8777, recordedAt: '2026-08-27T10:00:00.000Z' },
  { latitude: 19.077, longitude: 72.8787, recordedAt: '2026-08-27T10:01:00.000Z' }
];

describe('canonical activity summaries', () => {
  it('calculates geodesic distance and duration from submitted points', () => {
    expect(distanceMeters(points[0]!, points[1]!)).toBeGreaterThan(100);
    expect(summarize(points)).toMatchObject({
      pointCount: 2,
      durationSeconds: 60,
      privacyTrimmed: false
    });
  });

  it('reuses a supplied validation result when creating the authoritative summary', () => {
    const validation = {
      activeDurationSeconds: 42,
      distanceMeters: 123,
      acceptedPointCount: 2,
      rejectedPointCount: 0,
      rejectedGapCount: 0
    };
    expect(summarize(points, validation)).toMatchObject({
      distanceMeters: 123,
      durationSeconds: 42,
      pointCount: 2
    });
  });

  it('uses shared canonical JSON for replay-stable chunk checksums', () => {
    expect(chunkHash({ sequence: 0, points })).toBe(chunkHash({ points, sequence: 0 }));
  });

  it('excludes rejected GPS gaps and invalid samples from active time and distance', () => {
    const output = validateTrace([
      {
        latitude: 19.076,
        longitude: 72.8777,
        recordedAt: '2026-08-27T10:00:00.000Z',
        accuracyMeters: 5
      },
      {
        latitude: 19.077,
        longitude: 72.8787,
        recordedAt: '2026-08-27T10:01:00.000Z',
        accuracyMeters: 5
      },
      {
        latitude: 19.078,
        longitude: 72.8797,
        recordedAt: '2026-08-27T10:03:30.000Z',
        accuracyMeters: 5
      },
      {
        latitude: 19.079,
        longitude: 72.8807,
        recordedAt: '2026-08-27T10:04:30.000Z',
        accuracyMeters: 120
      }
    ]);
    expect(output).toMatchObject({
      activeDurationSeconds: 60,
      acceptedPointCount: 3,
      rejectedPointCount: 1,
      rejectedGapCount: 1
    });
  });
});

describe('a pause shorter than the gap limit', () => {
  // About 11 m north every 10 s; the third point was saved 20 s later, after a resume.
  const paused: TracePoint[] = [0, 10, 30, 40].map((second, index) => ({
    latitude: 19.07 + index * 0.0001,
    longitude: 72.87,
    recordedAt: new Date(Date.UTC(2026, 10, 29, 1, 0, second)).toISOString(),
    accuracyMeters: 8,
    ...(index === 2 ? { afterPause: true } : {})
  }));

  it('adds no distance or time, and is not counted as a rejected gap', () => {
    const output = validateTrace(paused);

    expect(output.activeDurationSeconds).toBe(20);
    expect(output.distanceMeters).toBeCloseTo(2 * 11.12, 1);
    expect(output.rejectedGapCount).toBe(0);
    expect(output.acceptedPointCount).toBe(4);
  });

  it('reads the same in the run metrics', () => {
    const credited = validateTrace(paused);
    const metrics = computeRunMetrics(paused);

    expect(metrics.distanceMeters).toBeCloseTo(credited.distanceMeters, 0);
    expect(metrics.activeSeconds).toBeCloseTo(credited.activeDurationSeconds, 0);
  });
});

describe('run metrics and the credited totals', () => {
  it('measure the same distance and time, so a run reads the same everywhere (B39)', () => {
    const trace: TracePoint[] = Array.from({ length: 400 }, (_, index) => ({
      latitude: 19.07 + (index * 15 * Math.cos(index / 60)) / 111_195,
      longitude: 72.87 + (index * 15 * Math.sin(index / 60)) / 105_000,
      recordedAt: new Date(Date.UTC(2026, 10, 29, 1, 0, 0) + index * 5_000).toISOString(),
      accuracyMeters: index % 37 === 0 ? 70 : 8
    }));
    const credited = validateTrace(trace);
    const metrics = computeRunMetrics(trace);
    expect(metrics.distanceMeters).toBeCloseTo(credited.distanceMeters, 0);
    expect(metrics.activeSeconds).toBeCloseTo(credited.activeDurationSeconds, 0);
  });
});
