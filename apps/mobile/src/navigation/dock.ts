import { space } from '@runsphere/ui';

/** Room for the floating tabs, their lower margin and a gap above them. */
export const dockClearance = (bottomInset: number) => bottomInset + space.xs + 64 + space.md;

/** Where the capsule floats, the same on both phones. */
export const tabBarPosition = (insets: { bottom: number; left: number; right: number }) =>
  ({
    position: 'absolute',
    bottom: insets.bottom + space.xs,
    left: Math.max(insets.left, space.xl),
    right: Math.max(insets.right, space.xl)
  }) as const;
