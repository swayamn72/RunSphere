import { performance } from 'node:perf_hooks';
import type { Geometry, Position } from 'geojson';
import type { RecordedLocationSample } from '../apps/mobile/src/activity-recorder-core.ts';
import { LIVE_SAMPLE_PAGE_SIZE } from '../apps/mobile/src/activity-recorder-core.ts';
import {
  appendLiveProjection,
  createLiveProjection
} from '../apps/mobile/src/screens/live-projection-model.ts';
import { liveRouteLayers } from '../apps/mobile/src/screens/live-activity-model.ts';

type Shape = 'continuous' | 'fragmented';
type Report = {
  readonly points: number;
  readonly shape: Shape;
  readonly baseline: Counters;
  readonly projection: Counters;
};
type Counters = {
  readonly p50Ms: number;
  readonly p95Ms: number;
  readonly retainedPages: number;
  readonly changedVertices: number;
  readonly sourceCount: number;
  readonly totalSerializedBytes: number;
  readonly changedSerializedBytes: number;
};

const runs = 31;
const stamp = (index: number) => new Date(Date.UTC(2026, 0, 1, 0, 0, index)).toISOString();

/** Deterministic synthetic coordinates, never printed or persisted by this script. */
const samples = (count: number, shape: Shape): RecordedLocationSample[] =>
  Array.from({ length: count }, (_, index) => ({
    recordedAt: stamp(index),
    latitude: 10 + index / 100_000,
    longitude: 20 + Math.sin(index / 20) / 100_000,
    accuracy: 8,
    altitude: null,
    disposition: index % 97 === 0 && shape === 'fragmented' ? 'gap-anchor' : 'usable',
    segmentBreak: index % 97 === 0 && shape === 'fragmented'
  }));

const vertices = (geometry: Geometry | null | undefined): number => {
  if (!geometry) return 0;
  if (geometry.type === 'LineString') return geometry.coordinates.length;
  if (geometry.type === 'MultiLineString')
    return geometry.coordinates.reduce((sum, line) => sum + line.length, 0);
  return 0;
};

const percentile = (values: readonly number[], p: number): number => {
  const ordered = [...values].sort((left, right) => left - right);
  return ordered[Math.min(ordered.length - 1, Math.ceil(ordered.length * p) - 1)]!;
};

const baseline = (trace: readonly RecordedLocationSample[]): Counters => {
  const elapsed: number[] = [];
  let last = liveRouteLayers([]);
  for (let iteration = 0; iteration < runs; iteration += 1) {
    const split = Math.max(1, trace.length - runs + iteration);
    const start = performance.now();
    last = liveRouteLayers([...trace.slice(0, split), trace[split]!]);
    elapsed.push(performance.now() - start);
  }
  const data = last.map((layer) => layer.data);
  return {
    p50Ms: percentile(elapsed, 0.5),
    p95Ms: percentile(elapsed, 0.95),
    // Baseline rebuild projects every retained raw sample on one append.
    retainedPages: 1,
    changedVertices: trace.length,
    sourceCount: last.length,
    totalSerializedBytes: Buffer.byteLength(JSON.stringify(data)),
    changedSerializedBytes: Buffer.byteLength(JSON.stringify(data))
  };
};

const projection = (trace: readonly RecordedLocationSample[]): Counters => {
  const elapsed: number[] = [];
  let last = createLiveProjection({
    accountId: 'benchmark',
    activityId: 'synthetic',
    generation: 1
  });
  for (let iteration = 0; iteration < runs; iteration += 1) {
    const split = Math.max(1, trace.length - runs + iteration);
    const current = appendLiveProjection(
      createLiveProjection({ accountId: 'benchmark', activityId: 'synthetic', generation: 1 }),
      trace.slice(0, split)
    );
    const start = performance.now();
    last = appendLiveProjection(current, [trace[split]!]);
    elapsed.push(performance.now() - start);
  }
  const retainedPages = Math.ceil(trace.length / LIVE_SAMPLE_PAGE_SIZE);
  const changedVertices = vertices(last.routeLayers.at(-1)?.data.features[0]?.geometry);
  const data = last.routeLayers.map((layer) => layer.data);
  return {
    p50Ms: percentile(elapsed, 0.5),
    p95Ms: percentile(elapsed, 0.95),
    retainedPages,
    changedVertices,
    sourceCount: last.routeLayers.length,
    totalSerializedBytes: Buffer.byteLength(JSON.stringify(data)),
    changedSerializedBytes: Buffer.byteLength(
      JSON.stringify(last.routeLayers.at(-1)?.data)
    )
  };
};

const format = (value: number) => value.toFixed(3);
const sizes = [720, 7_200, 28_800] as const;
const reports: Report[] = sizes.flatMap((points) =>
  (['continuous', 'fragmented'] as const).map((shape) => {
    const trace = samples(points, shape);
    return { points, shape, baseline: baseline(trace), projection: projection(trace) };
  })
);

console.log('# A32 synthetic live projection benchmark');
console.log(
  'Node synthetic CPU measurement; not a device claim. Coordinates are generated in memory and never output.'
);
console.log(
  `Runs per cell: ${runs}; each measurement appends one point to a prebuilt history; page size: ${LIVE_SAMPLE_PAGE_SIZE}.`
);
console.log('');
console.log(
  '| points | shape | model | p50 ms | p95 ms | retained pages | changed vertices/update | source count | total serialized bytes | changed serialized bytes |'
);
console.log('| ---: | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |');
for (const report of reports)
  for (const [model, values] of [
    ['baseline full route', report.baseline],
    ['incremental projection', report.projection]
  ] as const)
    console.log(
      `| ${report.points} | ${report.shape} | ${model} | ${format(values.p50Ms)} | ${format(values.p95Ms)} | ${values.retainedPages} | ${values.changedVertices} | ${values.sourceCount} | ${values.totalSerializedBytes} | ${values.changedSerializedBytes} |`
    );
console.log('');
console.log(
  'Interpretation: each p50/p95 is a single append to an already-built near-final history. Retained pages are history metadata, not pages processed by the timed append. The baseline republishes all retained data; the incremental path publishes one active page (<=257 render vertices including a carry anchor). Total retained sources/bytes remain linear for fragmented histories by design.'
);
