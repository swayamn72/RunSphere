import type { ReactNode } from 'react';
import { SafeAreaView, type Edge } from 'react-native-safe-area-context';
import { SurfaceScope, useAppTheme } from '../theme/theme';
import { GlowBackdrop } from './GlowBackdrop';

/**
 * A whole screen in the glass look (ADR-0026): the glows fill it, status bar
 * included, and everything inside draws in glass. `glass={false}` keeps the
 * same tree in solid, for screens that are mostly a map.
 */
export function GlassScreen({
  edges,
  glass = true,
  children
}: {
  edges?: readonly Edge[];
  glass?: boolean;
  children?: ReactNode;
}) {
  const { tokens } = useAppTheme();
  return (
    <SafeAreaView
      {...(edges ? { edges } : {})}
      style={{ backgroundColor: tokens.background.canvas, flex: 1 }}
    >
      {glass && <GlowBackdrop />}
      <SurfaceScope glass={glass}>{children}</SurfaceScope>
    </SafeAreaView>
  );
}
