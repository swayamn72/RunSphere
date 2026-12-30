import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { Circle, Path } from 'react-native-svg';
import { radius } from '@runsphere/ui';
import { StreetSketch } from '../maps/StreetSketch';
import { useAppTheme } from '../theme/theme';
import { useGameWorld } from '../theme/use-game-world';

// Clear of the bottom right corner, where step 2's label sits.
const ROUTE = 'M46 92 L51 62 L48 35 L98 26 L214 40 L255 29 L252 62';
// The same line, cut at both ends.
const MIDDLE = 'M49 46 L48 35 L98 26 L214 40 L240 33';
const ENDS = ['M46 92 L51 62 L49 46', 'M240 33 L255 29 L252 62'];

/** Sign-up's small street map: the whole route, without its ends, or none. */
export function PreviewMap({
  route,
  children
}: {
  route: 'whole' | 'trimmed' | 'none';
  children?: ReactNode;
}) {
  const { tokens } = useAppTheme();
  const world = useGameWorld();
  const line = {
    strokeWidth: 5,
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
    fill: 'none'
  } as const;
  return (
    <View style={[styles.map, { borderColor: tokens.border.subtle }]}>
      <StreetSketch>
        {route === 'trimmed' &&
          ENDS.map((end) => (
            <Path
              key={end}
              {...line}
              d={end}
              stroke={tokens.text.secondary}
              strokeWidth={3}
              strokeDasharray="1 7"
            />
          ))}
        {route !== 'none' && (
          <Path {...line} d={route === 'whole' ? ROUTE : MIDDLE} stroke={world.route.quick} />
        )}
        {route === 'whole' && (
          <>
            <Circle cx={46} cy={92} r={6} fill={world.route.quick} />
            <Circle cx={252} cy={62} r={6} fill={world.route.quick} />
          </>
        )}
      </StreetSketch>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  map: { borderRadius: radius.card, borderWidth: 1, height: 132, overflow: 'hidden' }
});
