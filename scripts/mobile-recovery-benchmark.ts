/**
 * Run after building the domain package. To compare another revision, run this
 * same script there with the same machine, Node version and warmup count.
 * pnpm --filter @runsphere/api exec tsx ../../scripts/mobile-recovery-benchmark.ts
 *
 * Replay the ordered SQLite pages used when resuming a run. Excludes I/O,
 * deliberate scheduler yields and the native renderer. Uses only synthetic data.
 * Windows, Node 22.20.0, 15 runs after 3 warmups, median milliseconds.
 * Against df6bb09, 7,200 fixes improved from 17.231 to 7.156 continuous and
 * 13.477 to 5.849 fragmented. At 28,800 fixes the respective measurements
 * were 172.485 to 35.370 and 154.441 to 27.248. Device timings may differ.
 */
import { performance } from 'node:perf_hooks';
import { strict as assert } from 'node:assert';
import {
  LIVE_SAMPLE_PAGE_SIZE,
  type RecordedLocationSample
} from '../apps/mobile/src/activity-recorder-core.ts';
import {
  appendLiveProjection,
  createLiveProjection
} from '../apps/mobile/src/screens/live-projection-model.ts';

const identity = { accountId: 'benchmark', activityId: 'recovery', generation: 1 };
const report = (count: number, fragmented: boolean) => {
  const samples: RecordedLocationSample[] = Array.from({ length: count }, (_, i) => ({
    latitude: i / 100_000,
    longitude: Math.cos(i / 20) / 100_000,
    recordedAt: new Date(1_800_000_000_000 + i * 1_000).toISOString(),
    accuracy: 8,
    altitude: null,
    disposition: fragmented && i % 97 === 0 ? 'gap-anchor' : 'usable',
    segmentBreak: fragmented && i % 97 === 0
  }));
  const pages = Array.from({ length: Math.ceil(count / LIVE_SAMPLE_PAGE_SIZE) }, (_, i) =>
    samples.slice(i * LIVE_SAMPLE_PAGE_SIZE, (i + 1) * LIVE_SAMPLE_PAGE_SIZE)
  );
  const elapsed: number[] = [];
  for (let i = -3; i < 15; i++) {
    const start = performance.now();
    const result = pages.reduce(appendLiveProjection, createLiveProjection(identity));
    const duration = performance.now() - start;
    assert.equal(result.pages.length, pages.length);
    assert.equal(result.latest, samples.at(-1));
    assert.equal(result.routeLayers.length, 2);
    if (i >= 0) elapsed.push(duration);
  }
  elapsed.sort((a, b) => a - b);
  return { count, fragmented, medianMs: elapsed[7]!.toFixed(3), maxMs: elapsed[14]!.toFixed(3) };
};
console.log(process.version);
console.table([7200, 28800].flatMap((count) => [report(count, false), report(count, true)]));
