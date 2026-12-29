import { describe, expect, it } from 'vitest';
import {
  GPS_LABEL,
  PANEL_SWIPE_DISTANCE,
  classifyLiveGps,
  liveDurationSeconds,
  panelOpenAfterSwipe,
  liveLoopFeedback,
  liveRouteGeometry,
  liveRouteLayers
} from './live-activity-model.js';
import type { RecordedLocationSample } from '../activity-recorder-core.js';
import type { Position } from 'geojson';
import {
  appendLiveProjection,
  createLiveProjection,
  liveProjectionLoopFeedback,
  LIVE_PROJECTION_PAGE_SIZE,
  yieldLiveProjectionPage
} from './live-projection-model.js';

const sample = (
  disposition: RecordedLocationSample['disposition'],
  minute: number
): RecordedLocationSample => ({
  recordedAt: `2026-08-28T10:${minute.toString().padStart(2, '0')}:00Z`,
  latitude: 19 + minute / 10_000,
  longitude: 72 + minute / 10_000,
  accuracy: disposition === 'weak-accuracy' ? 80 : 8,
  altitude: null,
  disposition,
  segmentBreak: disposition !== 'usable'
});

describe('Live activity model', () => {
  it('guides a large loop back to its start and resets across a recording break', () => {
    const loop = [
      [72, 19],
      [72.001, 19],
      [72.001, 19.001],
      [72, 19.001],
      [72, 19.00005]
    ].map(([longitude, latitude], minute) => ({
      ...sample('usable', minute),
      longitude: longitude!,
      latitude: latitude!
    }));
    expect(liveLoopFeedback(loop.slice(0, 4))?.layer.kind).toBe('loop-return');
    expect(liveLoopFeedback(loop)?.layer.kind).toBe('loop-ready');
    expect(
      liveLoopFeedback(
        loop.map((point, index) => (index === 2 ? { ...point, segmentBreak: true } : point))
      )
    ).toBeUndefined();
  });
  it('creates renderer-local segmented GeoJSON in longitude/latitude order without mutating observations', () => {
    const observations = [
      sample('usable', 0),
      sample('usable', 1),
      sample('weak-accuracy', 2),
      sample('gap-anchor', 3),
      sample('usable', 4)
    ];
    const before = structuredClone(observations);
    expect(liveRouteGeometry(observations)).toEqual({
      type: 'MultiLineString',
      coordinates: [
        [
          [72, 19],
          [72.0001, 19.0001]
        ],
        [
          [72.0003, 19.0003],
          [72.0004, 19.0004]
        ]
      ]
    });
    expect(liveRouteLayers(observations)).toHaveLength(1);
    expect(observations).toEqual(before);
  });

  it('keeps completed route chunks stable and changes only the bounded tail page', () => {
    const first = Array.from({ length: 256 }, (_, minute) => ({
      ...sample('usable', minute),
      recordedAt: new Date(Date.UTC(2026, 7, 28, 10, minute)).toISOString()
    }));
    const identity = { accountId: 'account-a', activityId: 'run-a', generation: 1 };
    const full = appendLiveProjection(createLiveProjection(identity), first);
    const next = appendLiveProjection(full, [
      {
        ...sample('usable', 256),
        recordedAt: new Date(Date.UTC(2026, 7, 28, 10, 256)).toISOString()
      }
    ]);
    const history = next.routeLayers[0]!.data;
    const continued = appendLiveProjection(next, [
      {
        ...sample('usable', 257),
        recordedAt: new Date(Date.UTC(2026, 7, 28, 10, 257)).toISOString()
      }
    ]);
    expect(continued.routeLayers[0]!.data).toBe(history);
    expect(next.routeLayers).toHaveLength(2);
    expect(next.pages).toHaveLength(2);
  });

  it('bounds native history sources across many pages without discarding raw samples', () => {
    const trace = Array.from({ length: 7_200 }, (_, index) => ({
      ...sample('usable', index),
      recordedAt: new Date(Date.UTC(2026, 7, 28, 10, index)).toISOString()
    }));
    let projection = createLiveProjection({ accountId: 'a', activityId: 'r', generation: 1 });
    for (let index = 0; index < trace.length; index += 256)
      projection = appendLiveProjection(projection, trace.slice(index, index + 256));
    expect(projection.routeLayers).toHaveLength(2);
    expect(projection.pages.flatMap((page) => page.samples)).toEqual(trace);
  });

  it('has exactly the full-route edges across page boundaries, without bridging fragments', () => {
    const identity = { accountId: 'account-a', activityId: 'run-a', generation: 1 };
    const base = Array.from({ length: LIVE_PROJECTION_PAGE_SIZE * 4 + 3 }, (_, index) => ({
      ...sample('usable', index),
      recordedAt: new Date(Date.UTC(2026, 7, 28, 10, index)).toISOString()
    }));
    const fragmented = base.map((item, index) =>
      index === LIVE_PROJECTION_PAGE_SIZE
        ? { ...item, disposition: 'gap-anchor' as const, segmentBreak: true }
        : item
    );
    const edges = (layers: ReturnType<typeof liveRouteLayers>) =>
      layers.flatMap((layer) => {
        const geometry = layer.data.features[0]!.geometry!;
        if (geometry.type !== 'LineString' && geometry.type !== 'MultiLineString') return [];
        const paths: readonly (readonly Position[])[] =
          geometry.type === 'LineString' ? [geometry.coordinates] : geometry.coordinates;
        return paths.flatMap((path) =>
          path.slice(1).map((point, index) => `${path[index]!.join(',')}>${point.join(',')}`)
        );
      });
    for (const trace of [base, fragmented]) {
      let projection = createLiveProjection(identity);
      for (let index = 0; index < trace.length; index += 37)
        projection = appendLiveProjection(projection, trace.slice(index, index + 37));
      expect(edges(projection.routeLayers)).toEqual(edges(liveRouteLayers(trace)));
    }
  });

  it('preserves only valid anchor-to-next edges at a page boundary', () => {
    const identity = { accountId: 'account-a', activityId: 'run-a', generation: 1 };
    const trace = Array.from({ length: LIVE_PROJECTION_PAGE_SIZE + 2 }, (_, index) => ({
      ...sample('usable', index),
      recordedAt: new Date(Date.UTC(2026, 7, 28, 10, index)).toISOString()
    }));
    const edgeCount = (layers: ReturnType<typeof liveRouteLayers>) =>
      layers.reduce((count, layer) => {
        const geometry = layer.data.features[0]!.geometry!;
        if (geometry.type === 'LineString') return count + geometry.coordinates.length - 1;
        if (geometry.type === 'MultiLineString')
          return count + geometry.coordinates.reduce((sum, path) => sum + path.length - 1, 0);
        return count;
      }, 0);
    for (const disposition of ['usable', 'gap-anchor', 'resume-anchor'] as const) {
      const boundary = trace.map((point, index) =>
        index === LIVE_PROJECTION_PAGE_SIZE - 1
          ? { ...point, disposition, segmentBreak: disposition !== 'usable' }
          : point
      );
      const projection = appendLiveProjection(createLiveProjection(identity), boundary);
      expect(edgeCount(projection.routeLayers)).toBe(edgeCount(liveRouteLayers(boundary)));
    }
    for (const disposition of ['weak-accuracy', 'impossible-segment'] as const) {
      const boundary = trace.map((point, index) =>
        index === LIVE_PROJECTION_PAGE_SIZE - 1
          ? { ...point, disposition, segmentBreak: true }
          : point
      );
      const projection = appendLiveProjection(createLiveProjection(identity), boundary);
      expect(edgeCount(projection.routeLayers)).toBe(edgeCount(liveRouteLayers(boundary)));
    }
    const nextAnchor = trace.map((point, index) =>
      index === LIVE_PROJECTION_PAGE_SIZE
        ? { ...point, disposition: 'gap-anchor' as const, segmentBreak: true }
        : point
    );
    expect(
      edgeCount(appendLiveProjection(createLiveProjection(identity), nextAnchor).routeLayers)
    ).toBe(edgeCount(liveRouteLayers(nextAnchor)));
  });

  it('reuses history positions without mutating a published snapshot or joining a lone anchor', () => {
    const size = LIVE_PROJECTION_PAGE_SIZE;
    const trace = Array.from({ length: size * 5 + 3 }, (_, i) => ({
      ...sample(
        i === size - 2
          ? 'weak-accuracy'
          : i === size * 2 - 1
            ? 'resume-anchor'
            : i === size * 3
              ? 'gap-anchor'
              : 'usable',
        i
      ),
      recordedAt: new Date(Date.UTC(2026, 7, 28, 10, i)).toISOString()
    }));
    const identity = { accountId: 'account-a', activityId: 'run-a', generation: 1 };
    const first = appendLiveProjection(createLiveProjection(identity), trace.slice(0, size + 1));
    const before = structuredClone(first.routeLayers);
    const readHistory = (projection: ReturnType<typeof createLiveProjection>) =>
      projection.routeLayers.find((layer) => layer.id === 'private-live-route-history')?.data
        .features[0]?.geometry;
    const old = readHistory(first);
    const next = appendLiveProjection(first, trace.slice(size + 1));
    const history = readHistory(next);
    expect(history).toEqual(liveRouteGeometry(trace.slice(0, size * 5)));
    expect(first.routeLayers).toEqual(before);
    if (old?.type !== 'LineString' || history?.type !== 'MultiLineString')
      throw Error('Expected fragmented history');
    expect(history.coordinates[0]![0]).toBe(old.coordinates[0]);
    expect(appendLiveProjection(next, trace)).toBe(next);
  });

  it('matches the full loop verdict incrementally across breaks and prefixes', () => {
    const loop = [
      [72, 19],
      [72.001, 19],
      [72.001, 19.001],
      [72, 19.001],
      [72, 19.00005]
    ].map(([longitude, latitude], minute) => ({
      ...sample('usable', minute),
      longitude: longitude!,
      latitude: latitude!
    }));
    let projection = createLiveProjection({
      accountId: 'account-a',
      activityId: 'run-a',
      generation: 1
    });
    for (let index = 0; index < loop.length; index += 1) {
      projection = appendLiveProjection(projection, [loop[index]!]);
      expect(liveProjectionLoopFeedback(projection)?.ready).toBe(
        liveLoopFeedback(loop.slice(0, index + 1))?.ready
      );
    }
    const broken = appendLiveProjection(projection, [{ ...sample('weak-accuracy', 6) }]);
    expect(liveProjectionLoopFeedback(broken)).toBeUndefined();
  });

  it('yields paged recovery through an injected macrotask scheduler', async () => {
    let continuation: (() => void) | undefined;
    const yielded = yieldLiveProjectionPage((next) => {
      continuation = next;
    });
    let settled = false;
    void yielded.then(() => (settled = true));
    await Promise.resolve();
    expect(settled).toBe(false);
    continuation?.();
    await yielded;
    expect(settled).toBe(true);
  });

  it('classifies weak, gap, recovered, and explicit pause separately', () => {
    const usable = sample('usable', 0);
    expect(
      classifyLiveGps({
        state: 'active',
        samples: [usable, sample('weak-accuracy', 1)],
        now: Date.parse('2026-08-28T10:00:30Z')
      }).state
    ).toBe('weak');
    expect(
      classifyLiveGps({
        state: 'active',
        samples: [usable, sample('weak-accuracy', 1)],
        now: Date.parse('2026-08-28T10:01:50Z')
      }).state
    ).toBe('gap');
    expect(
      classifyLiveGps({
        state: 'active',
        samples: [usable],
        now: Date.parse('2026-08-28T10:01:01Z')
      }).state
    ).toBe('gap');
    expect(
      classifyLiveGps({
        state: 'active',
        samples: [usable, sample('gap-anchor', 2)],
        now: Date.parse('2026-08-28T10:02:00Z')
      }).state
    ).toBe('recovered');
    expect(classifyLiveGps({ state: 'paused', samples: [usable], now: Date.now() }).state).toBe(
      'paused'
    );
  });
});

describe('the run panel', () => {
  it('hides on a drag down, comes back on a drag up, and ignores a short drag', () => {
    expect(panelOpenAfterSwipe(true, PANEL_SWIPE_DISTANCE + 1)).toBe(false);
    expect(panelOpenAfterSwipe(false, -(PANEL_SWIPE_DISTANCE + 1))).toBe(true);
    expect(panelOpenAfterSwipe(true, 10)).toBe(true);
    expect(panelOpenAfterSwipe(false, -10)).toBe(false);
  });

  it('names every GPS state in two plain words', () => {
    for (const label of Object.values(GPS_LABEL))
      expect(label.split(' ').length).toBeLessThanOrEqual(2);
    expect(GPS_LABEL.strong).toBe('GPS good');
  });
});

describe('the run clock', () => {
  const at = (iso: string) => Date.parse(iso);
  const trace = [sample('usable', 0), sample('usable', 1)];

  it('counts on each second from the latest clear point', () => {
    for (const second of [1, 2, 3, 10])
      expect(
        liveDurationSeconds({
          state: 'active',
          durationSeconds: 60,
          samples: trace,
          now: at('2026-08-28T10:01:00Z') + second * 1_000
        })
      ).toBe(60 + second);
  });

  it('adds nothing while paused, on weak GPS, past a gap or before the first point after a resume', () => {
    const now = at('2026-08-28T10:01:10Z');
    expect(liveDurationSeconds({ state: 'paused', durationSeconds: 60, samples: trace, now })).toBe(
      60
    );
    expect(
      liveDurationSeconds({ state: 'resumed', durationSeconds: 60, samples: trace, now })
    ).toBe(60);
    expect(
      liveDurationSeconds({
        state: 'active',
        durationSeconds: 60,
        samples: [...trace, sample('weak-accuracy', 1)],
        now
      })
    ).toBe(60);
    expect(
      liveDurationSeconds({
        state: 'active',
        durationSeconds: 60,
        samples: trace,
        now: at('2026-08-28T10:02:01Z')
      })
    ).toBe(60);
    expect(liveDurationSeconds({ state: 'active', durationSeconds: 0, samples: [], now })).toBe(0);
  });

  it('counts on from an anchor, which the next point connects to', () => {
    expect(
      liveDurationSeconds({
        state: 'active',
        durationSeconds: 60,
        samples: [sample('resume-anchor', 1)],
        now: at('2026-08-28T10:01:05Z')
      })
    ).toBe(65);
  });
});
