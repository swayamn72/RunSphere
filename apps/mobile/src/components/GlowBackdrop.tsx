import { StyleSheet, View } from 'react-native';
import Svg, { Defs, RadialGradient, Rect, Stop } from 'react-native-svg';
import { themeTokens } from '../theme/colour-themes';
import { useAppTheme } from '../theme/theme';
import { useGlass } from '../theme/use-glass';

/** Home's glow next to the others (ADR-0030): a hint of the colour, not a wash. */
const FAINT = 0.35;

/**
 * The colour glows behind a glass screen (ADR-0026). Drawn once and never
 * animated; the screen scrolls over it.
 */
export function GlowBackdrop({ faint = false }: { faint?: boolean }) {
  const { colorScheme, colourTheme } = useAppTheme();
  // Solid even inside a glass scope, where the canvas token is see-through.
  const canvas = themeTokens(colorScheme, colourTheme).solid.background.canvas;
  const { glow } = useGlass();
  const opacity = glow.opacity * (faint ? FAINT : 1);
  const spots = [
    { id: 'glow-start', color: glow.start, cx: 14, cy: 4 },
    { id: 'glow-end', color: glow.end, cx: 90, cy: 6 }
  ];
  return (
    <View
      pointerEvents="none"
      accessible={false}
      importantForAccessibility="no-hide-descendants"
      style={[styles.fill, { backgroundColor: canvas }]}
    >
      <Svg width="100%" height="100%" viewBox="0 0 100 100" preserveAspectRatio="none">
        <Defs>
          {spots.map(({ id, color, cx, cy }) => (
            <RadialGradient
              key={id}
              id={id}
              gradientUnits="userSpaceOnUse"
              cx={cx}
              cy={cy}
              rx={72}
              ry={46}
              fx={cx}
              fy={cy}
            >
              <Stop offset="0" stopColor={color} stopOpacity={opacity} />
              <Stop offset="0.5" stopColor={color} stopOpacity={opacity * 0.42} />
              <Stop offset="1" stopColor={color} stopOpacity={0} />
            </RadialGradient>
          ))}
        </Defs>
        {spots.map(({ id }) => (
          <Rect key={id} x={0} y={0} width={100} height={100} fill={`url(#${id})`} />
        ))}
      </Svg>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { bottom: 0, left: 0, position: 'absolute', right: 0, top: 0 }
});
