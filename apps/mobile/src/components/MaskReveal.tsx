import type React from 'react';
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withTiming
} from 'react-native-reanimated';
import { motion } from '@runsphere/ui';
import { useAppTheme } from '../theme/theme';

export type RevealFrom = 'bottom' | 'center';

/**
 * Uncovers its content with a moving edge instead of fading it in
 * (docs/plans/motion-and-feel.md, tip 5). `bottom` wipes upward, like
 * something filling in; `center` opens outward from the middle.
 *
 * It works by moving a clipping window one way and the content the other, so
 * the content never moves and the layout never shifts. It plays once, when it
 * mounts, so put it on a moment (a finished run, a claim), never on list rows
 * you scroll past often (tip 7). With reduce motion on it is a quick fade.
 */
export function MaskReveal({
  from = 'bottom',
  children
}: {
  from?: RevealFrom;
  children: React.ReactNode;
}) {
  const { reduceMotion } = useAppTheme();
  const [size, setSize] = useState<{ width: number; height: number }>();
  const progress = useSharedValue(0);

  useEffect(() => {
    if (!size && !reduceMotion) return;
    progress.value = withTiming(1, {
      duration: reduceMotion ? motion.fast : motion.slow,
      easing: Easing.out(Easing.cubic)
    });
  }, [size, reduceMotion, progress]);

  const windowStyle = useAnimatedStyle(() => {
    if (reduceMotion) return { opacity: progress.value };
    // Hidden until measured, so it never flashes fully drawn for a frame.
    if (!size) return { opacity: 0 };
    if (from === 'center')
      return { opacity: 1, transform: [{ scaleX: Math.max(progress.value, 0.001) }] };
    return { opacity: 1, transform: [{ translateY: (1 - progress.value) * size.height }] };
  });
  const contentStyle = useAnimatedStyle(() => {
    if (reduceMotion || !size) return {};
    if (from === 'center') return { transform: [{ scaleX: 1 / Math.max(progress.value, 0.001) }] };
    return { transform: [{ translateY: -(1 - progress.value) * size.height }] };
  });

  return (
    <View
      onLayout={(event) => {
        if (size) return;
        const { width, height } = event.nativeEvent.layout;
        setSize({ width, height });
      }}
    >
      <Animated.View style={[{ overflow: 'hidden' }, windowStyle]}>
        <Animated.View style={contentStyle}>{children}</Animated.View>
      </Animated.View>
    </View>
  );
}
