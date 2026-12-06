/**
 * Touch target sizes (docs/plans/motion-and-feel.md, tip 8: Fitts's law).
 * Android asks for 48 dp; a target drawn smaller than that gets the difference
 * as invisible `hitSlop`, so it is easy to hit without looking bigger.
 */
export const MIN_TOUCH = 48;

/** hitSlop that grows a square control drawn at `drawn` dp to MIN_TOUCH. */
export const slopFor = (drawn: number): number => Math.max(0, Math.ceil((MIN_TOUCH - drawn) / 2));

/**
 * For a bare text link (a Pressable around one line of text): about 20 dp of
 * text plus 14 above and below makes 48. Less sideways, so links that sit
 * next to each other don't steal each other's taps.
 */
export const TEXT_TAP_SLOP = { top: 14, bottom: 14, left: 8, right: 8 } as const;
