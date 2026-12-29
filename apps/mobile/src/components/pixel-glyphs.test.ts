import { describe, expect, it } from 'vitest';
import { pixelLabel } from './pixel-glyphs.js';

describe('dot-matrix label', () => {
  it('lays letters out six dots apart, spaces included', () => {
    expect(pixelLabel('Turf points').width).toBe(65);
    expect(pixelLabel('I I').path).toContain('M12 0');
  });

  it('refuses a letter it has no drawing for, rather than leaving a gap', () => {
    expect(() => pixelLabel('Quiz')).toThrow('Q');
  });
});
