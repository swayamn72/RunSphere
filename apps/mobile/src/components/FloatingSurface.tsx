import type { ViewProps } from 'react-native';
import { View } from 'react-native';
import { radius } from '@runsphere/ui';
import { useAppTheme } from '../theme/theme';

export type FloatingSurfaceProps = ViewProps & {
  /** Corner radius; a platform's own button shape unless given. */
  corner?: number;
};

/** Material map buttons are rounded squares; iPhone's are circles (ADR-0025). */
export const floatingCorner: number = radius.sheet;

/** Android: a solid raised surface over a map. */
export function FloatingSurface({
  corner = floatingCorner,
  style,
  children,
  ...view
}: FloatingSurfaceProps) {
  const { tokens } = useAppTheme();
  return (
    <View
      {...view}
      style={[
        {
          backgroundColor: tokens.background.surfaceRaised,
          borderRadius: corner,
          elevation: 3,
          overflow: 'hidden'
        },
        style
      ]}
    >
      {children}
    </View>
  );
}
