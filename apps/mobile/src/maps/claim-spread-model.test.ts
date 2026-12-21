import { describe, expect, it } from 'vitest';
import { SPREAD_MS, spreadGeometry, spreadProgress } from './claim-spread-model';

const square = {
  type: 'Polygon' as const,
  coordinates: [
    [
      [0, 0],
      [2, 0],
      [2, 2],
      [0, 2],
      [0, 0]
    ]
  ]
};

describe('a claim spreading from its centre', () => {
  it('starts at nothing, ends at the whole, and never goes past either', () => {
    expect(spreadProgress(-5)).toBe(0);
    expect(spreadProgress(SPREAD_MS / 2)).toBeGreaterThan(0.5);
    expect(spreadProgress(SPREAD_MS * 2)).toBe(1);
  });

  it('grows around the centre and finishes as exactly the ground the server sent', () => {
    expect(spreadGeometry(square, [1, 1], 0.5).coordinates[0]!.slice(0, 2)).toEqual([
      [0.5, 0.5],
      [1.5, 0.5]
    ]);
    expect(spreadGeometry(square, [1, 1], 1)).toBe(square);
  });

  it('spreads ground held in several pieces together', () => {
    const pieces = { type: 'MultiPolygon' as const, coordinates: [square.coordinates] };
    expect(spreadGeometry(pieces, [0, 0], 0.5).coordinates[0]![0]![1]).toEqual([1, 0]);
  });
});
