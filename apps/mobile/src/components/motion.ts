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

/**
 * How long a button shows its "done" state after an action works (tip 1:
 * pulse to confirm). Long enough to read a short word, short enough that the
 * button is back before you reach for it again.
 */
export const CONFIRM_HOLD_MS = 1400;
