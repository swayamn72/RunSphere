import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { space } from '@runsphere/ui';
import { useAppTheme } from '../theme/theme';

/** Material marks the selected icon; iOS marks the whole item (ADR-0025). */
export const selectionShape: 'icon' | 'item' = 'icon';

/** Android: an opaque Material bar joined to the bottom edge. */
export function TabBarFrame({ children }: { children: ReactNode }) {
  const { tokens } = useAppTheme();
  const insets = useSafeAreaInsets();
  return (
    <View
      accessibilityRole="tablist"
      style={{
        position: 'absolute',
        bottom: 0,
        left: 0,
        right: 0,
        flexDirection: 'row',
        backgroundColor: tokens.background.surfaceRaised,
        borderTopColor: tokens.border.subtle,
        borderTopWidth: StyleSheet.hairlineWidth,
        paddingTop: space.xs,
        paddingBottom: insets.bottom + space.xs,
        paddingLeft: insets.left,
        paddingRight: insets.right
      }}
    >
      {children}
    </View>
  );
}
