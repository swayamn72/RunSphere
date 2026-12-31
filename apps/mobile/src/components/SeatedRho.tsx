import { useEffect, type ReactNode } from 'react';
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
import { rhoPoses, type RhoPoseName } from '../crew-assets';
import { useAppTheme } from '../theme/theme';
import { SpeechBubble } from './SpeechBubble';

const smooth = Easing.inOut(Easing.sin);
const SWING_MS = 170;

/** Rho gives way on short phones, so the card and its buttons fit without scrolling. */
export const rhoSizeFor = (windowHeight: number): number =>
  Math.round(Math.min(196, Math.max(104, windowHeight * 0.42 - 162)));

/** How far Rho's legs hang over the card, so the card can leave room for them. */
export const legsOver = (size: number, pose: RhoPoseName = 'wave'): number =>
  size * rhoPoses[pose].scale * (1 - rhoPoses[pose].seat);

/**
 * Rho on the top edge of the card that comes right after, with a line to say.
 * He sways once on arriving or changing pose, from where he sits, and steps out
 * of the way while `away` (the keyboard is up, and the form needs the room).
 * The bubble carries the words, so the picture is decorative.
 */
export function SeatedRho({
  size,
  pose = 'wave',
  line,
  away = false,
  children
}: {
  /** The sitting picture's side. Every pose keeps Rho the same size at it. */
  size: number;
  pose?: RhoPoseName;
  line?: string | undefined;
  away?: boolean;
  /** Drawn behind Rho, such as confetti. */
  children?: ReactNode;
}) {
  const { reduceMotion } = useAppTheme();
  const here = useSharedValue(away ? 0 : 1);
  const turn = useSharedValue(0);
  // The same for every pose, so the card stays put from step to step.
  const above = size * rhoPoses.wave.seat;
  const { source, scale, seat } = rhoPoses[pose];
  const side = size * scale;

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
  }, [pose, reduceMotion, turn]);

  const room = useAnimatedStyle(() => ({ height: above * here.value, opacity: here.value }));
  const sway = useAnimatedStyle(() => ({ transform: [{ rotate: `${turn.value}deg` }] }));

  return (
    <Animated.View
      pointerEvents="none"
      accessibilityElementsHidden={away}
      importantForAccessibility={away ? 'no-hide-descendants' : 'auto'}
      style={[styles.stage, room]}
    >
      {children}
      <Animated.View
        accessible={false}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={[
          {
            height: side,
            marginLeft: (size - side) / 2,
            marginRight: (size - side) / 2,
            marginTop: above - side * seat,
            transformOrigin: `50% ${seat * 100}%`,
            width: side
          },
          sway
        ]}
      >
        <Image
          accessible={false}
          source={source}
          resizeMode="contain"
          style={{ height: side, width: side }}
        />
      </Animated.View>
      {line !== undefined && (
        <View style={[styles.bubble, { marginTop: size * 0.1 }]}>
          <SpeechBubble key={line} small line={line} />
        </View>
      )}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  // Over the card below, so the legs are drawn on top of it.
  stage: { alignItems: 'flex-start', flexDirection: 'row', paddingLeft: space.lg, zIndex: 1 },
  bubble: { flexShrink: 1, marginLeft: -space.xs }
});
