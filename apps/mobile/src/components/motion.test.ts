import { describe, expect, it } from 'vitest';
import { motion } from '@runsphere/ui';
import { sheetMotion } from './motion';

describe('sheetMotion', () => {
  it('slides the sheet and fades the scrim by default', () => {
    expect(sheetMotion(false)).toEqual({
      slides: true,
      openMs: motion.base,
      closeMs: motion.base
    });
  });

  it('only fades, and quickly, with reduce motion on', () => {
    const reduced = sheetMotion(true);
    expect(reduced.slides).toBe(false);
    expect(reduced.openMs).toBeLessThanOrEqual(motion.fast);
    expect(reduced.closeMs).toBeLessThanOrEqual(motion.fast);
  });
});
