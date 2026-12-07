import { describe, expect, it } from 'vitest';
import {
  CLOSE_AT,
  autoProgress,
  buildCells,
  cellLift,
  loopPoint,
  stepAt,
  storyAt
} from './loop-model';

describe('loop model', () => {
  it('ends the run where it started', () => {
    expect(loopPoint(1).x).toBeCloseTo(loopPoint(0).x);
    expect(loopPoint(1).z).toBeCloseTo(loopPoint(0).z);
  });

  it('claims the middle and leaves the edge of the neighbourhood', () => {
    const cells = buildCells();
    expect(cells.find((cell) => cell.key === '0:0')?.inside).toBe(true);
    expect(cells.find((cell) => cell.key === '8:0')?.inside).toBe(false);
  });

  it('claims nothing until the loop closes', () => {
    expect(storyAt(CLOSE_AT - 0.01)).toMatchObject({ closed: false, claim: 0 });
    expect(storyAt(1)).toEqual({ drawn: 1, closed: true, claim: 1 });
  });

  it('lifts every cell fully by the end of the ripple', () => {
    for (const cell of buildCells()) expect(cellLift(1, cell.delay)).toBe(1);
  });

  it('names the three steps in order', () => {
    expect([0, CLOSE_AT, 1].map(stepAt)).toEqual(['run', 'close', 'claim']);
  });

  it('holds on the claim, then starts again', () => {
    expect(autoProgress(7)).toBe(1);
    expect(autoProgress(9)).toBe(0);
  });
});
