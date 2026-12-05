import { motion } from '@runsphere/ui';

/**
 * How a bottom sheet comes and goes (docs/plans/motion-and-feel.md, tip 6:
 * stage the focus). The scrim always fades on its own so it dims the screen in
 * place instead of riding up with the sheet. The sheet slides on the `settle`
 * spring, or, with reduce motion on, doesn't move and only fades quickly.
 */
export type SheetMotion = {
  readonly slides: boolean;
  /** Scrim fade-in, and the sheet's fade-in when it doesn't slide. */
  readonly openMs: number;
  /** Scrim and sheet leave together, faster than they arrive. */
  readonly closeMs: number;
};

export const sheetMotion = (reduceMotion: boolean): SheetMotion =>
  reduceMotion
    ? { slides: false, openMs: motion.fast, closeMs: motion.fast }
    : { slides: true, openMs: motion.base, closeMs: motion.base };
