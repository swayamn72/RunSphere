import type { ReactNode } from 'react';
import { radius, space } from '@runsphere/ui';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { FloatingSurface } from '../components/FloatingSurface';

export const selectionShape: 'icon' | 'item' = 'item';

/** iPhone: a floating glass capsule (ADR-0025). */
export function TabBarFrame({ children }: { children: ReactNode }) {
  const insets = useSafeAreaInsets();
  return (
    <FloatingSurface
      accessibilityRole="tablist"
      corner={radius.pill}
      style={{
        position: 'absolute',
        bottom: insets.bottom + space.xs,
        left: Math.max(insets.left, space.md),
        right: Math.max(insets.right, space.md),
        flexDirection: 'row',
        padding: space.xs
      }}
    >
      {children}
    </FloatingSurface>
  );
}
