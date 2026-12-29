import { useId } from 'react';
import { StyleSheet, View } from 'react-native';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';
import { useGlass } from '../theme/use-glass';

/**
 * The theme's gradient, filling whatever card or button it is the first child
 * of (ADR-0026). The parent needs `overflow: 'hidden'` and `hero.ink` for text.
 */
export function HeroFill() {
  const { hero } = useGlass();
  const id = `hero${useId().replace(/\W/g, '')}`;
  return (
    <View pointerEvents="none" style={styles.fill}>
      <Svg width="100%" height="100%" accessible={false}>
        <Defs>
          <LinearGradient id={id} x1="0" y1="0" x2="1" y2="0.6">
            {hero.stops.map((color, index) => (
              <Stop key={color} offset={index / (hero.stops.length - 1)} stopColor={color} />
            ))}
          </LinearGradient>
        </Defs>
        <Rect width="100%" height="100%" fill={`url(#${id})`} />
      </Svg>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { bottom: 0, left: 0, position: 'absolute', right: 0, top: 0 }
});
