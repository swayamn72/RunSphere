import { space } from '@runsphere/ui';
import type { StyleProp, TextStyle } from 'react-native';
import { Text } from '../components/Text';
import { useAppTheme } from '../theme/theme';
import { resolveMapRenderPlan } from './map-config';
import { attributionFontSize } from './map-model';

/**
 * The map data's credit. OpenStreetMap's licence requires it wherever its map
 * is drawn; `MapSurface` shows its own, and screens that draw a map directly
 * use this.
 */
export function MapCredit({ style }: { style?: StyleProp<TextStyle> }) {
  const { tokens } = useAppTheme();
  const plan = resolveMapRenderPlan();
  if (plan.kind !== 'provider') return null;
  const { attribution } = plan.provider;
  return (
    <Text
      accessibilityLabel={`Map attribution: ${attribution}`}
      style={[
        {
          alignSelf: 'flex-start',
          backgroundColor: tokens.map.scrim,
          color: tokens.map.controlText,
          fontSize: attributionFontSize,
          paddingHorizontal: space.xs,
          paddingVertical: space.xxs
        },
        style
      ]}
    >
      {attribution}
    </Text>
  );
}
