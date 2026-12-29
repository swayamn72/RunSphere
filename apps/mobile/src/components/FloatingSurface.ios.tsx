import { StyleSheet, View } from 'react-native';
import { BlurView } from 'expo-blur';
import { GlassView, isLiquidGlassAvailable } from 'expo-glass-effect';
import { radius } from '@runsphere/ui';
import { useAppTheme } from '../theme/theme';
import type { FloatingSurfaceProps } from './FloatingSurface';

export const floatingCorner: number = radius.pill;

/**
 * iPhone: Liquid Glass on iOS 26 and later, the system's frosted material
 * before that (ADR-0025). Both turn solid by themselves when the runner has
 * Reduce Transparency on. No shadow or glow is added: the material draws its
 * own edge.
 */
export function FloatingSurface({
  corner = floatingCorner,
  style,
  children,
  ...view
}: FloatingSurfaceProps) {
  const { colorScheme } = useAppTheme();
  const material = [styles.material, { borderRadius: corner }];
  return (
    <View {...view} style={[{ borderRadius: corner }, style]}>
      {isLiquidGlassAvailable() ? (
        <GlassView
          pointerEvents="none"
          glassEffectStyle="regular"
          colorScheme={colorScheme}
          style={material}
        />
      ) : (
        <BlurView
          pointerEvents="none"
          intensity={90}
          tint={colorScheme === 'dark' ? 'systemChromeMaterialDark' : 'systemChromeMaterialLight'}
          style={material}
        />
      )}
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  material: { bottom: 0, left: 0, overflow: 'hidden', position: 'absolute', right: 0, top: 0 }
});
