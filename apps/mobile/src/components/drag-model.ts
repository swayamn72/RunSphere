/**
 * Dragging a sheet or the run detail down to close it
 * (docs/plans/motion-and-feel.md, tip 4). Pure, so the feel is tested here
 * and the views only apply it. All distances are in dp, down is positive.
 * `rubberBand` and `followDrag` are worklets: they run on the UI thread too.
 */

/** Drag down at least this far, or flick this fast, and it closes. */
export const CLOSE_DRAG_DISTANCE = 96;
export const CLOSE_DRAG_VELOCITY = 0.9;

export const shouldCloseOnDrag = (dy: number, vy: number): boolean =>
  dy > CLOSE_DRAG_DISTANCE || (dy > 16 && vy > CLOSE_DRAG_VELOCITY);

/** Only a mostly vertical drag downward is a close; anything else stays a scroll or a tap. */
export const startsCloseDrag = (dy: number, dx: number): boolean =>
  dy > 8 && Math.abs(dy) > Math.abs(dx) * 1.5;

/** How far a rubber band can ever stretch past the edge. */
export const RUBBER_BAND_LIMIT = 48;

/**
 * Past the edge, movement resists more the further it goes and never passes
 * `limit` (the iOS-style curve: 1 - 1 / (x / limit + 1)). Sign is kept.
 */
export const rubberBand = (overshoot: number, limit = RUBBER_BAND_LIMIT): number => {
  'worklet';
  const distance = Math.abs(overshoot);
  const stretched = limit * (1 - 1 / (distance / limit + 1));
  return Math.sign(overshoot) * stretched;
};

/**
 * Where the dragged view sits for a finger offset: it follows the finger down
 * one to one, and stretches upward past where it rests. With reduce motion on
 * there is no stretch, it just stops at the edge.
 */
export const followDrag = (dy: number, reduceMotion = false): number => {
  'worklet';
  if (dy >= 0) return dy;
  return reduceMotion ? 0 : rubberBand(dy);
};
