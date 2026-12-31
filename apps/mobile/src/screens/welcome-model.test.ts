import { describe, expect, it } from 'vitest';
import {
  LOOP_END,
  LOOP_MAP,
  LOOP_START,
  claimedCells,
  closesLoop,
  dragDot,
  isTap
} from './welcome-model';

describe('the practice loop', () => {
  it('closes at the start, not where the dot waits', () => {
    expect(closesLoop(LOOP_END)).toBe(false);
    expect(closesLoop(LOOP_START)).toBe(true);
    expect(closesLoop({ x: LOOP_START.x + 40, y: LOOP_START.y })).toBe(false);
  });

  it('follows the finger at the map’s own scale and stays on the map', () => {
    expect(dragDot(-20, 10, 2)).toEqual({ x: LOOP_END.x - 10, y: LOOP_END.y + 5 });
    expect(dragDot(9_999, 9_999, 1)).toEqual({ x: LOOP_MAP.width, y: LOOP_MAP.height });
    expect(dragDot(-9_999, -9_999, 1)).toEqual({ x: 0, y: 0 });
  });

  it('tells a tap from a drag', () => {
    expect(isTap(2, 3)).toBe(true);
    expect(isTap(10, 0)).toBe(false);
  });

  it('fills the loop with whole hexagons', () => {
    const cells = claimedCells();
    expect(cells.length).toBeGreaterThan(20);
    for (const cell of cells) {
      expect(cell.match(/[ML]/g)).toHaveLength(6);
      expect(cell).not.toMatch(/NaN|Infinity/);
    }
  });
});
