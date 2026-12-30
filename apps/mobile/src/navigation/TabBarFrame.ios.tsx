import type { ReactNode } from 'react';
import { radius, space } from '@runsphere/ui';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { FloatingSurface } from '../components/FloatingSurface';
import { tabBarPosition } from './dock';

/** iPhone: the floating capsule in the system's own glass (ADR-0025, ADR-0026). */
export function TabBarFrame({
  beside = false,
  children
}: {
  /** A start button sits to the right. */
  beside?: boolean;
  children: ReactNode;
}) {
  const insets = useSafeAreaInsets();
  return (
    <FloatingSurface
      accessibilityRole="tablist"
      corner={radius.pill}
      style={{ ...tabBarPosition(insets, beside), flexDirection: 'row', padding: space.xs }}
    >
      {children}
    </FloatingSurface>
  );
}
