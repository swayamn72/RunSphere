import type { ReactNode } from 'react';
import Svg, { Path, Rect } from 'react-native-svg';
import { useGameWorld } from '../theme/use-game-world';

/** Made-up streets: a real place would look like somebody's. */
const STREETS = [
  'M-10 44 L96 26 L214 40 L330 14',
  'M-10 104 L88 88 L196 108 L330 82',
  'M34 -10 L52 60 L40 150',
  'M112 -10 L104 64 L128 150',
  'M186 -10 L200 74 L188 150',
  'M262 -10 L252 58 L276 150'
];

/** A small drawn map, for before there is a real one to show. */
export function StreetSketch({ children }: { children?: ReactNode }) {
  const world = useGameWorld();
  return (
    <Svg
      width="100%"
      height="100%"
      viewBox="0 0 320 132"
      preserveAspectRatio="xMidYMid slice"
      accessible={false}
    >
      <Rect width={320} height={132} fill={world.map.night} />
      {STREETS.map((street) => (
        <Path key={street} d={street} stroke={world.map.road} strokeWidth={5} fill="none" />
      ))}
      {children}
    </Svg>
  );
}
