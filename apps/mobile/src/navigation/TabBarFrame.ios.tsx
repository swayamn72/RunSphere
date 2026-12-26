import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { BlurView } from 'expo-blur';
import { GlassView, isLiquidGlassAvailable } from 'expo-glass-effect';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { radius, space } from '@runsphere/ui';
import { useAppTheme } from '../theme/theme';

export const selectionShape: 'icon' | 'item' = 'item';

/**
 * iPhone: a floating capsule of Liquid Glass on iOS 26 and later, and the
 * system's frosted material before that (ADR-0025). Both turn solid by
 * themselves when the runner has Reduce Transparency on. No shadow or glow is
 * added: the material draws its own edge.
 */
export function TabBarFrame({ children }: { children: ReactNode }) {
  const { colorScheme } = useAppTheme();
  const insets = useSafeAreaInsets();
  return (
    <View
      accessibilityRole="tablist"
      style={{
        position: 'absolute',
        bottom: insets.bottom + space.xs,
        left: Math.max(insets.left, space.md),
        right: Math.max(insets.right, space.md),
        flexDirection: 'row',
        padding: space.xs
      }}
    >
      {isLiquidGlassAvailable() ? (
        <GlassView
          pointerEvents="none"
          glassEffectStyle="regular"
          colorScheme={colorScheme}
          style={styles.material}
        />
      ) : (
        <BlurView
          pointerEvents="none"
          intensity={90}
          tint={colorScheme === 'dark' ? 'systemChromeMaterialDark' : 'systemChromeMaterialLight'}
          style={styles.material}
        />
      )}
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  material: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    borderRadius: radius.pill,
    overflow: 'hidden'
  }
});
