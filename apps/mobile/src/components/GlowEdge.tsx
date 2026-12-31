import { useId } from 'react';
import { StyleSheet, View } from 'react-native';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';
import { useGlass } from '../theme/use-glass';

/**
 * A thin line of the theme's gradient around a glass card, so the card catches
 * the glows behind it. Goes inside the card, which must have the same `corner`.
 * For the one card a screen is about, never for lists.
 */
export function GlowEdge({ corner }: { corner: number }) {
  const { hero } = useGlass();
  const id = `edge${useId().replace(/\W/g, '')}`;
  return (
    <View
      pointerEvents="none"
      accessible={false}
      importantForAccessibility="no-hide-descendants"
      style={[styles.fill, { borderRadius: corner }]}
    >
      <Svg width="100%" height="100%">
        <Defs>
          <LinearGradient id={id} x1="0" y1="0" x2="1" y2="1">
            {hero.stops.map((color, index) => (
              <Stop
                key={color}
                offset={index / 2}
                stopColor={color}
                stopOpacity={index === 1 ? 0.3 : 0.85}
              />
            ))}
          </LinearGradient>
        </Defs>
        {/* Drawn on the edge itself: the outer half is clipped, leaving 1.5. */}
        <Rect
          width="100%"
          height="100%"
          rx={corner}
          ry={corner}
          fill="none"
          stroke={`url(#${id})`}
          strokeWidth={3}
        />
      </Svg>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { bottom: 0, left: 0, overflow: 'hidden', position: 'absolute', right: 0, top: 0 }
});
