import { space } from '@runsphere/ui';

/** Room for the floating tabs, their lower margin and a gap above them. */
export const dockClearance = (bottomInset: number) => bottomInset + space.xs + 64 + space.md;

/** The capsule and the round start button beside it. */
export const DOCK_HEIGHT = 62;

/**
 * Where the capsule floats, the same on both phones. `beside` leaves room for
 * the start button at its right (ADR-0030).
 */
export const tabBarPosition = (
  insets: { bottom: number; left: number; right: number },
  beside = false
) =>
  ({
    position: 'absolute',
    bottom: insets.bottom + space.xs,
    left: Math.max(insets.left, space.xl),
    right: Math.max(insets.right, space.xl) + (beside ? DOCK_HEIGHT + space.sm : 0),
    height: DOCK_HEIGHT
  }) as const;
