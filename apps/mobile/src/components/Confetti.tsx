import { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, {
  Easing,
  interpolate,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
  type SharedValue
} from 'react-native-reanimated';
import { useAppTheme } from '../theme/theme';

const PIECES = Array.from({ length: 14 }, (_, index) => {
  const angle = (index / 14) * Math.PI * 2 + 0.2;
  const reach = index % 2 ? 0.95 : 0.75;
  return { x: Math.cos(angle) * reach, y: Math.sin(angle) * reach * 0.7, turn: index * 47 };
});

/** One burst from the middle, then it stays put. Already spread with reduce motion. */
export function Confetti({ size }: { size: number }) {
  const { tokens, reduceMotion } = useAppTheme();
  const burst = useSharedValue(reduceMotion ? 1 : 0);
  useEffect(() => {
    if (!reduceMotion)
      burst.value = withTiming(1, { duration: 700, easing: Easing.out(Easing.cubic) });
  }, [burst, reduceMotion]);
  const { violet, amber, coral, azure } = tokens.accent;
  const colours = [tokens.brand.lime, violet, amber, coral, azure];
  return (
    <View
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={styles.layer}
    >
      {PIECES.map((piece, index) => (
        <Piece
          key={piece.turn}
          burst={burst}
          colour={colours[index % colours.length]!}
          turn={piece.turn}
          x={piece.x * size * 0.8}
          y={piece.y * size * 0.8}
        />
      ))}
    </View>
  );
}

function Piece({
  burst,
  colour,
  turn,
  x,
  y
}: {
  burst: SharedValue<number>;
  colour: string;
  turn: number;
  x: number;
  y: number;
}) {
  const moving = useAnimatedStyle(() => ({
    opacity: interpolate(burst.value, [0, 0.2, 1], [0, 1, 1]),
    transform: [
      { translateX: x * burst.value },
      { translateY: y * burst.value },
      { rotate: `${turn * burst.value}deg` }
    ]
  }));
  return <Animated.View style={[styles.piece, { backgroundColor: colour }, moving]} />;
}

const styles = StyleSheet.create({
  layer: {
    alignItems: 'center',
    bottom: 24,
    justifyContent: 'center',
    left: 0,
    position: 'absolute',
    right: 0,
    top: 0
  },
  piece: { borderRadius: 3, height: 16, position: 'absolute', width: 8 }
});
