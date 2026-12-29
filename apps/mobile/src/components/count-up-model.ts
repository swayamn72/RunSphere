/** How long one number takes to count up. */
export const COUNT_UP_MS = 500;

/** Thirty times a second reads as smooth for digits, at half the work of sixty. */
export const COUNT_UP_FRAME_MS = 33;

/**
 * The number to show `elapsedMs` after mounting: zero through the delay, then
 * fast at first and slowing into the exact value, never past it.
 */
export const countUpValue = (
  value: number,
  elapsedMs: number,
  delayMs = 0,
  durationMs = COUNT_UP_MS
): number => {
  const elapsed = elapsedMs - delayMs;
  if (elapsed >= durationMs) return value;
  if (elapsed <= 0) return 0;
  return value * (1 - (1 - elapsed / durationMs) ** 3);
};
