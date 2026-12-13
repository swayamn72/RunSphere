// Run pnpm --filter @runsphere/domain build on each revision. Save the old
// packages/domain/dist directory under scratch/ before rebuilding. Then run
// node scripts/benchmark-run-metrics.mjs [path/to/old/dist]
// Synthetic traces stay in memory. Rotate execution order to balance machine
// load. Timings are milliseconds per call, excluding setup and output checks.
import { createHash } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { computeRunMetrics } from '../packages/domain/dist/run-metrics.js';

const variants = { current: computeRunMetrics };
if (process.argv[2]) {
  const url = pathToFileURL(resolve(process.argv[2], 'run-metrics.js'));
  variants.baseline = (await import(url.href)).computeRunMetrics;
}

const measure = (name, trace, batch) => {
  const tasks = Object.entries(variants).map(([version, fn]) => ({ version, fn, timings: [] }));
  for (let i = -8; i < 31; i++) {
    tasks.reverse();
    for (const task of tasks) {
      const start = performance.now();
      for (let j = 0; j < batch; j++) task.out = task.fn(trace);
      if (i >= 0) task.timings.push((performance.now() - start) / batch);
    }
  }
  const expected = JSON.stringify(tasks[0].out);
  for (const { version, timings, out } of tasks) {
    if (JSON.stringify(out) !== expected) throw new Error('Output mismatch in ' + name);
    timings.sort((x, y) => x - y);
    console.log(
      JSON.stringify({
        name,
        version,
        p50Ms: +timings[15].toFixed(4),
        p95Ms: +timings[29].toFixed(4),
        sha256: createHash('sha256').update(expected).digest('hex').slice(0, 16)
      })
    );
  }
};
for (const [size, sensors] of [
  [1500, false],
  [7500, false],
  [7500, true],
  [60000, true]
]) {
  const trace = Array.from({ length: size }, (_, i) => ({
    recordedAt: new Date(Date.UTC(2026, 0, 1) + i * 1000).toISOString(),
    latitude: 10 + i / 40000,
    longitude: 20 + Math.sin(i / 30) / 8000,
    accuracyMeters: i % 997 === 1 ? 80 : 5,
    afterPause: i % 1800 === 1799,
    ...(sensors
      ? { altitudeMeters: 10 + 15 * Math.sin(i / 250), heartRateBpm: 130 + (i % 25) }
      : {})
  }));
  measure('run-metrics-' + size + (sensors ? '-sensors' : ''), trace, size < 2000 ? 6 : 1);
}
