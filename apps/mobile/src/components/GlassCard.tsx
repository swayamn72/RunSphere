import { View, type ViewProps } from 'react-native';
import { radius } from '@runsphere/ui';
import { useGlass } from '../theme/use-glass';

/** A translucent card over `GlowBackdrop` (ADR-0026). */
export function GlassCard({ style, children, ...view }: ViewProps) {
  const { card } = useGlass();
  return (
    <View
      {...view}
      style={[
        {
          backgroundColor: card.fill,
          borderColor: card.border,
          borderRadius: radius.sheet,
          borderWidth: 1
        },
        style
      ]}
    >
      {children}
    </View>
  );
}
