import type { ReactNode } from 'react';
import { View, type StyleProp, type ViewStyle } from 'react-native';
import { SurfaceScope } from '../theme/theme';
import { GlowBackdrop } from './GlowBackdrop';

/**
 * A panel with its own glow, for screens that are otherwise a map (ADR-0026).
 * What is inside draws in glass; the map beside it stays solid. Components
 * that read the theme themselves must be children, not the caller, so they
 * see the glass tokens.
 */
export function GlowPanel({
  style,
  children
}: {
  style?: StyleProp<ViewStyle>;
  children: ReactNode;
}) {
  return (
    <View style={[{ overflow: 'hidden' }, style]}>
      <GlowBackdrop />
      <SurfaceScope glass>{children}</SurfaceScope>
    </View>
  );
}
