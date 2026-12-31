import { useEffect } from 'react';
import { Image, StyleSheet, View } from 'react-native';
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withSequence,
  withSpring,
  withTiming
} from 'react-native-reanimated';
import { motion, space, springs } from '@runsphere/ui';
import { seatedRho } from '../crew-assets';
import { useAppTheme } from '../theme/theme';
import { SpeechBubble } from './SpeechBubble';

const smooth = Easing.inOut(Easing.sin);
const SWING_MS = 170;

/** How far Rho's legs hang over the card, so the card can leave room for them. */
export const legsOver = (size: number): number => size * (1 - seatedRho.seat);

/**
 * Rho sitting on the top edge of the card that comes right after, with a line
 * to say. He sways once on arriving, from where he sits, and steps out of the
 * way while `away` (the keyboard is up, and the form needs the room). The
 * bubble carries the words, so the picture is decorative.
 */
export function SeatedRho({ size, line, away }: { size: number; line: string; away: boolean }) {
  const { reduceMotion } = useAppTheme();
  const here = useSharedValue(away ? 0 : 1);
  const turn = useSharedValue(0);
  const above = size * seatedRho.seat;

  useEffect(() => {
    here.value = reduceMotion
      ? Number(!away)
      : withTiming(Number(!away), { duration: motion.base, easing: smooth });
  }, [away, here, reduceMotion]);

  useEffect(() => {
    if (reduceMotion) return;
    const swing = (angle: number) => withTiming(angle, { duration: SWING_MS, easing: smooth });
    turn.value = withDelay(
      motion.slow,
      withSequence(swing(-4), swing(4), swing(-3), withSpring(0, springs.pop))
    );
    return () => {
      cancelAnimation(turn);
      turn.value = 0;
    };
  }, [reduceMotion, turn]);

  const room = useAnimatedStyle(() => ({ height: above * here.value, opacity: here.value }));
  const sway = useAnimatedStyle(() => ({ transform: [{ rotate: `${turn.value}deg` }] }));

  return (
    <Animated.View
      pointerEvents="none"
      accessibilityElementsHidden={away}
      importantForAccessibility={away ? 'no-hide-descendants' : 'auto'}
      style={[styles.stage, room]}
    >
      <Animated.View
        accessible={false}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={[
          { height: size, transformOrigin: `50% ${seatedRho.seat * 100}%`, width: size },
          sway
        ]}
      >
        <Image
          accessible={false}
          source={seatedRho.source}
          resizeMode="contain"
          style={{ height: size, width: size }}
        />
      </Animated.View>
      <View style={[styles.bubble, { marginTop: size * 0.1 }]}>
        <SpeechBubble small line={line} />
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  // Over the card below, so the legs are drawn on top of it.
  stage: { alignItems: 'flex-start', flexDirection: 'row', paddingLeft: space.lg, zIndex: 1 },
  bubble: { flexShrink: 1, marginLeft: -space.xs }
});
