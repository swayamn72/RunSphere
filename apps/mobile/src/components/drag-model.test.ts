import { describe, expect, it } from 'vitest';
import {
  followDrag,
  rubberBand,
  RUBBER_BAND_LIMIT,
  shouldCloseOnDrag,
  startsCloseDrag
} from './drag-model';

describe('dragging to close', () => {
  it('follows the finger down one to one', () => {
    expect(followDrag(0)).toBe(0);
    expect(followDrag(120)).toBe(120);
  });

  it('stretches upward less and less, and never past the limit', () => {
    const small = -followDrag(-20);
    const large = -followDrag(-400);
    expect(small).toBeGreaterThan(0);
    expect(small).toBeLessThan(20);
    expect(large).toBeGreaterThan(small);
    expect(large).toBeLessThan(RUBBER_BAND_LIMIT);
    expect(-followDrag(-1_000_000)).toBeLessThan(RUBBER_BAND_LIMIT);
  });

  it('does not stretch at all with reduce motion on', () => {
    expect(followDrag(-80, true)).toBe(0);
    expect(followDrag(80, true)).toBe(80);
  });

  it('rubberBand keeps the direction and matches followDrag upward', () => {
    expect(rubberBand(30)).toBeCloseTo(-rubberBand(-30));
    expect(rubberBand(-30)).toBeCloseTo(followDrag(-30));
  });

  it('closes on a long drag or a quick flick, never on an upward one', () => {
    expect(shouldCloseOnDrag(120, 0.1)).toBe(true);
    expect(shouldCloseOnDrag(30, 1.4)).toBe(true);
    expect(shouldCloseOnDrag(30, 0.2)).toBe(false);
    expect(shouldCloseOnDrag(-200, 2)).toBe(false);
  });

  it('only a mostly vertical downward drag starts a close', () => {
    expect(startsCloseDrag(20, 2)).toBe(true);
    expect(startsCloseDrag(20, 30)).toBe(false);
    expect(startsCloseDrag(-20, 0)).toBe(false);
  });
});
