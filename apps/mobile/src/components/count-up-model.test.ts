import { describe, expect, it } from 'vitest';
import { COUNT_UP_MS, countUpValue } from './count-up-model';

describe('countUpValue', () => {
  it('waits at zero, rises without passing the value, and lands on it exactly', () => {
    expect(countUpValue(5.2, 0, 100)).toBe(0);
    expect(countUpValue(5.2, 100, 100)).toBe(0);
    const steps = [150, 250, 400, 599].map((at) => countUpValue(5.2, at, 100));
    expect([...steps].sort((a, b) => a - b)).toEqual(steps);
    expect(steps.every((step) => step > 0 && step < 5.2)).toBe(true);
    expect(countUpValue(5.2, 100 + COUNT_UP_MS, 100)).toBe(5.2);
    expect(countUpValue(5.2, 0, 0, 0)).toBe(5.2);
  });
});
