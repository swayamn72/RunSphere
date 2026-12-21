import { describe, expect, it } from 'vitest';
import type { LocalGeoJsonLayer } from '../maps/LocalGeoJsonLayers';
import {
  countingCells,
  drawnRouteLayers,
  FINISH_MOMENT_MS,
  FINISH_ROUTE_MS,
  finishRouteFraction,
  finishShown,
  isFinishWaiting,
  runFinished
} from './run-finish-model';

const layer = (kind: 'line' | 'fill'): LocalGeoJsonLayer => ({
  id: kind,
  kind,
  data: {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        properties: {},
        geometry: {
          type: 'LineString',
          coordinates: [
            [1, 1],
            [1, 1.01]
          ]
        }
      }
    ]
  }
});

describe('the finish moment', () => {
  it('waits for a run just finished, once, and never for an old one', () => {
    expect(isFinishWaiting('old')).toBe(false);
    runFinished('new');
    expect(isFinishWaiting('new')).toBe(true);
    finishShown('new');
    expect(isFinishWaiting('new')).toBe(false);
  });

  it('counts distance then time to exactly the values shown without it, within 1.5 s', () => {
    const cells = [
      { label: 'Distance', value: '5.24 km' },
      { label: 'Elapsed time', value: '31:07' },
      { label: 'Pace', value: '5:56 /km' }
    ];
    const [distance, time, pace] = countingCells(cells, '5.24', 1_867);
    expect(distance!.count!.format(distance!.count!.to)).toBe('5.24 km');
    expect(time!.count!.format(time!.count!.to)).toBe('31:07');
    expect(time!.count!.delayMs).toBeGreaterThan(distance!.count!.delayMs);
    expect(pace).toEqual(cells[2]);
    expect(Math.max(FINISH_MOMENT_MS, FINISH_ROUTE_MS)).toBeLessThanOrEqual(1_500);
  });

  it('draws the line from its start and shades the loop only once it is whole', () => {
    const layers = [layer('fill'), layer('line')];
    expect(finishRouteFraction(0)).toBe(0);
    expect(finishRouteFraction(FINISH_ROUTE_MS)).toBe(1);
    expect(drawnRouteLayers(layers, 0)).toMatchObject([{ id: 'line', data: { features: [] } }]);
    const [half] = drawnRouteLayers(layers, 0.5);
    const { coordinates } = half!.data.features[0]!.geometry as unknown as {
      coordinates: [number, number][][];
    };
    expect(coordinates[0]![0]).toEqual([1, 1]);
    expect(coordinates[0]!.at(-1)![1]).toBeCloseTo(1.005, 4);
    expect(drawnRouteLayers(layers, 1)).toBe(layers);
  });
});
