import { useEffect } from 'react';
import { Image } from 'react-native';
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSequence,
  withSpring,
  withTiming
} from 'react-native-reanimated';
import { springs } from '@runsphere/ui';
import { crewArt } from '../crew-assets';
import type { CrewCharacter } from '../crew';
import { useAppTheme } from '../theme/theme';

export type MascotMood = 'idle' | 'wave' | 'cheer' | 'lean';

const smooth = Easing.inOut(Easing.sin);
const SWING_MS = 130;

/**
 * A mascot that floats, and acts out `mood` when it, `beat` or the character
 * changes. Still with reduce motion. Decorative: the words beside it carry the
 * message. Not for lists, maps or the live run (docs/plans/motion-and-feel.md,
 * tip 7).
 */
export function MovingMascot({
  character,
  size,
  mood = 'idle',
  beat = 0
}: {
  character: CrewCharacter;
  size: number;
  mood?: MascotMood;
  beat?: number;
}) {
  const { reduceMotion } = useAppTheme();
  const float = useSharedValue(0);
  const turn = useSharedValue(0);
  const jump = useSharedValue(0);
  const squash = useSharedValue(0);

  useEffect(() => {
    if (reduceMotion) return;
    float.value = withRepeat(withTiming(1, { duration: 1_600, easing: smooth }), -1, true);
    return () => {
      cancelAnimation(float);
      float.value = 0;
    };
  }, [reduceMotion, float]);

  useEffect(() => {
    if (reduceMotion || mood === 'idle') return;
    const swing = (angle: number) => withTiming(angle, { duration: SWING_MS, easing: smooth });
    if (mood === 'wave')
      turn.value = withSequence(swing(-8), swing(8), swing(-6), withSpring(0, springs.pop));
    if (mood === 'lean') turn.value = withSequence(swing(9), withSpring(5, springs.pop));
    if (mood === 'cheer') {
      squash.value = withSequence(withTiming(1, { duration: 110 }), withSpring(0, springs.pop));
      jump.value = withSequence(
        withTiming(0, { duration: 110 }),
        withTiming(1, { duration: 200, easing: Easing.out(Easing.cubic) }),
        withSpring(0, springs.pop)
      );
    }
    return () => {
      for (const value of [turn, jump, squash]) {
        cancelAnimation(value);
        value.value = 0;
      }
    };
  }, [mood, beat, character, reduceMotion, turn, jump, squash]);

  const moving = useAnimatedStyle(() => ({
    transform: [
      { translateY: -(float.value * 0.035 + jump.value * 0.14) * size },
      { rotate: `${turn.value}deg` },
      { scaleX: 1 + squash.value * 0.08 },
      { scaleY: 1 - squash.value * 0.12 }
    ]
  }));

  return (
    <Animated.View
      accessible={false}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[{ width: size, height: size, transformOrigin: '50% 95%' }, moving]}
    >
      <Image
        accessible={false}
        source={crewArt[character].source}
        resizeMode="contain"
        style={{ width: size, height: size }}
      />
    </Animated.View>
  );
}
