import type { ReactNode } from 'react';
import { View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { radius, space } from '@runsphere/ui';
import { useGlass } from '../theme/use-glass';
import { tabBarPosition } from './dock';

/**
 * Android: the same floating capsule as iPhone (ADR-0026). Tinted almost solid
 * instead of blurred: a live blur over the moving map costs frames.
 */
export function TabBarFrame({
  beside = false,
  children
}: {
  /** A start button sits to the right. */
  beside?: boolean;
  children: ReactNode;
}) {
  const { bar } = useGlass();
  const insets = useSafeAreaInsets();
  return (
    <View
      accessibilityRole="tablist"
      style={[
        tabBarPosition(insets, beside),
        {
          backgroundColor: bar.fill,
          borderColor: bar.border,
          borderRadius: radius.pill,
          borderWidth: 1,
          flexDirection: 'row',
          padding: space.xs
        }
      ]}
    >
      {children}
    </View>
  );
}
