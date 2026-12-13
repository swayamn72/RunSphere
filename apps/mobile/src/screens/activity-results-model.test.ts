import { describe, expect, it } from 'vitest';
import {
  activityResultPresentation,
  rejectedRunLead,
  calculatedPace,
  derivedResultRouteLayers,
  derivedRouteCenter,
  validDerivedRouteGeometry
} from './activity-results-model.js';

const derived = {
  status: 'derived' as const,
  summary: {
    distanceMeters: 1_000,
    durationSeconds: 330,
    pointCount: 2,
    rejectedPointCount: 0,
    rejectedGapCount: 0,
    privacyTrimmed: true
  },
  geometry: {
    type: 'LineString' as const,
    coordinates: [
      [72.877, 19.076],
      [72.878, 19.077]
    ]
  }
};

describe('activity Results presentation', () => {
  it.each(['received', 'validating', 'accepted'] as const)('keeps %s pending', (status) => {
    expect(activityResultPresentation({ status }).state).toBe('pending');
  });

  it('does not infer validated Results from local state or an absent server detail', () => {
    expect(activityResultPresentation(undefined)).toEqual({ state: 'pending' });
    expect(activityResultPresentation({ status: 'derived' })).toEqual({ state: 'pending' });
  });

  it('renders totals and renderer-local geometry only from a valid derived server response', () => {
    const presentation = activityResultPresentation(derived);
    expect(presentation.state).toBe('validated');
    expect(derivedResultRouteLayers(presentation)).toHaveLength(1);
    expect(calculatedPace(derived.summary)).toBe('5:30');
  });

  it('shades only complete, continuous loops the server detected', () => {
    const route = [
      [0, 0],
      [0, 0.001],
      [0.001, 0.001],
      [0.001, 0],
      [0, 0]
    ];
    const layers = (coordinates: number[][][], privacyTrimmed = false, loopDetected = true) =>
      derivedResultRouteLayers(
        activityResultPresentation({
          ...derived,
          geometry: { type: 'MultiLineString', coordinates },
          summary: { ...derived.summary, privacyTrimmed, loopDetected }
        })
      ).map((layer) => layer.kind);
    expect(layers([route])).toEqual(['fill', 'line', 'route-finish']);
    expect(layers([route], true)).toEqual(['line']);
    expect(layers([route], false, false)).toEqual(['line']);
    expect(layers([route.slice(0, 2), route.slice(3)])).toEqual(['line']);
    expect(layers([[...route, [0, 0.005]]])).toEqual(['line']);
  });

  it('reduces large derived geometry before calculating a render center', () => {
    const line = Array.from({ length: 10_000 }, (_, index) => [index, index / 2]);
    expect(derivedRouteCenter({ type: 'LineString', coordinates: line })).toEqual([
      4999.5, 2499.75
    ]);
  });

  it('does not create a map for rejected, null, malformed, or non-derived geometry', () => {
    expect(activityResultPresentation({ status: 'rejected' }).state).toBe('rejected');
    expect(activityResultPresentation(undefined, 'rejected').state).toBe('rejected');
    expect(activityResultPresentation(undefined, 'deleted').state).toBe('deleted');
    expect(validDerivedRouteGeometry(null)).toBeUndefined();
    expect(
      validDerivedRouteGeometry({ type: 'Point', coordinates: [72.877, 19.076] })
    ).toBeUndefined();
    expect(
      validDerivedRouteGeometry({ type: 'LineString', coordinates: [[72.877], [72.878]] })
    ).toBeUndefined();
    expect(
      derivedResultRouteLayers(activityResultPresentation({ ...derived, geometry: null }))
    ).toEqual([]);
    expect(derivedResultRouteLayers(activityResultPresentation({ status: 'accepted' }))).toEqual(
      []
    );
  });
});

describe('rejectedRunLead', () => {
  it('says why a run was turned away in words, never as a code', () => {
    expect(rejectedRunLead('upload_incomplete')).toMatch(/within 30 days/);
    expect(rejectedRunLead('no_points')).toMatch(/no location points/);
    expect(rejectedRunLead('processing_failed')).toMatch(/after several tries/);
    expect(rejectedRunLead('some_new_code')).toMatch(/doesn't count toward your totals/);
    expect(rejectedRunLead(undefined)).toMatch(/doesn't count toward your totals/);
    expect(rejectedRunLead('Too fast to be a run.')).toBe('Too fast to be a run.');
  });
});
