import { describe, expect, it } from 'vitest';
import {
  GPS_LABEL,
  PANEL_SWIPE_DISTANCE,
  classifyLiveGps,
  liveDurationSeconds,
  panelOpenAfterSwipe,
  liveLoopFeedback,
  liveRouteGeometry,
  liveRouteLayers,
  liveTraceRead,
  LIVE_FULL_REREAD_MS,
  withNewSamples
} from './live-activity-model.js';
import type { RecordedLocationSample } from '../activity-recorder-core.js';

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

describe('reading the live route a piece at a time', () => {
  const route = [sample('usable', 1), sample('usable', 2)];

  it('reads only the points after the last one, and the whole route once a minute', () => {
    expect(liveTraceRead({ trace: route, lastFullReadAt: 0, now: 5_000 })).toEqual({
      kind: 'after',
      after: route[1]!.recordedAt
    });
    expect(liveTraceRead({ trace: route, lastFullReadAt: 0, now: LIVE_FULL_REREAD_MS })).toEqual({
      kind: 'full'
    });
  });

  it('reads the whole route when asked, before any full read, or with no points yet', () => {
    expect(liveTraceRead({ trace: route, lastFullReadAt: 0, now: 1, full: true })).toEqual({
      kind: 'full'
    });
    expect(liveTraceRead({ trace: route, lastFullReadAt: undefined, now: 1 })).toEqual({
      kind: 'full'
    });
    expect(liveTraceRead({ trace: [], lastFullReadAt: 0, now: 1 })).toEqual({ kind: 'full' });
  });

  it('adds new points once and keeps the same route when nothing is new', () => {
    expect(withNewSamples(route, [])).toBe(route);
    // A point already on screen, as two overlapping reads can both return it.
    expect(withNewSamples(route, [route[1]!])).toBe(route);
    expect(withNewSamples(route, [route[1]!, sample('usable', 3)])).toEqual([
      ...route,
      sample('usable', 3)
    ]);
  });
});
