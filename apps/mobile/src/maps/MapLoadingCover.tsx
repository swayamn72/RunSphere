import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

/**
 * Covers a map until its style has drawn.
 *
 * MapLibre's native view clears to its own light colour before the first
 * frame, so a dark map opens with a white flash. A colour on the view behind
 * it can't show through a native surface; this sits on top instead, in the
 * map's own ground colour, and goes once the style is in.
 */
export function MapLoadingCover({ colour }: { colour: string }) {
  return (
    <View
      importantForAccessibility="no-hide-descendants"
      pointerEvents="none"
      style={[StyleSheet.absoluteFill, { backgroundColor: colour }]}
      testID="map-loading-cover"
    />
  );
}

/**
 * Whether the map keyed `mapKey` still needs covering. A map remounted under
 * a new key (theme, 3D, a fresh instance) is covered again until it draws.
 */
export const useMapLoadingCover = (mapKey: string) => {
  const [drawn, setDrawn] = useState<string>();
  return { covered: drawn !== mapKey, markDrawn: () => setDrawn(mapKey) };
};
