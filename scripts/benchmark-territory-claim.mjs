// Run pnpm --filter @runsphere/domain build on each revision. Save the old
// packages/domain/dist directory under scratch/ before rebuilding. Then run
// node scripts/benchmark-territory-claim.mjs [path/to/old/dist]
// Synthetic traces stay in memory. Rotate execution order to balance machine
// load. Timings are milliseconds per call, excluding setup and output checks.
import { createHash } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { detectLoopClaim } from '../packages/domain/dist/territory-claim.js';

const variants = { current: detectLoopClaim };
if (process.argv[2]) {
  const url = pathToFileURL(resolve(process.argv[2], 'territory-claim.js'));
  variants.baseline = (await import(url.href)).detectLoopClaim;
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
for (const [shape, size] of [
  ['closed', 1800],
  ['north', 1800],
  ['east', 1800],
  ['partial', 1800],
  ['closed', 60000],
  ['north', 60000]
]) {
  const trace = Array.from({ length: size }, (_, i) => {
    const t = i / (size - 1);
    const offset = shape === 'partial' ? Math.max(0, t - 0.6) : 0;
    const angle = Math.PI * 2 * t * (shape === 'partial' ? 1 / 0.6 : 1);
    return {
      at: new Date(Date.UTC(2026, 0, 1) + i * 1000),
      latitude: 10 + (shape === 'north' ? i / 40000 : shape === 'east' ? 0 : Math.sin(angle) / 200),
      longitude:
        20 +
        (shape === 'east' ? i / 40000 : shape === 'north' ? 0 : Math.cos(angle) / 200 + offset / 20)
    };
  });
  measure('claim-' + shape + '-' + size, trace, size < 2000 ? 4 : 1);
}
