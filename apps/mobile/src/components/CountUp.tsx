import { useEffect, useState, type ReactNode } from 'react';
import type { StyleProp, TextStyle } from 'react-native';
import { useAppTheme } from '../theme/theme';
import { COUNT_UP_FRAME_MS, COUNT_UP_MS, countUpValue } from './count-up-model';
import { Text } from './Text';

/**
 * A number that counts up to its value once, when it mounts
 * (docs/plans/motion-and-feel.md). For a moment, such as a counted run or a
 * claim, never a list or the live run. Give it only a number that is already
 * final: a value that changes later is shown at once, not counted again.
 *
 * Only this text updates while it counts. Screen readers get the final value
 * throughout, and with reduce motion on so does everyone.
 */
export function CountUp({
  value,
  format,
  delayMs = 0,
  durationMs = COUNT_UP_MS,
  style,
  render
}: {
  value: number;
  format: (value: number) => string;
  delayMs?: number;
  durationMs?: number;
  style?: StyleProp<TextStyle>;
  /** Draws the number itself, for one with a smaller unit. Its parent labels it. */
  render?: (shown: string) => ReactNode;
}) {
  const { reduceMotion } = useAppTheme();
  const [target] = useState(value);
  const [elapsed, setElapsed] = useState(0);
  const total = delayMs + durationMs;
  const counting = !reduceMotion && value === target && elapsed < total;

  useEffect(() => {
    if (!counting) return;
    const started = Date.now();
    const timer = setInterval(() => setElapsed(Date.now() - started), COUNT_UP_FRAME_MS);
    return () => clearInterval(timer);
  }, [counting]);

  const shown = format(counting ? countUpValue(value, elapsed, delayMs, durationMs) : value);
  if (render) return <>{render(shown)}</>;
  return (
    <Text accessibilityLabel={format(value)} style={style}>
      {shown}
    </Text>
  );
}
