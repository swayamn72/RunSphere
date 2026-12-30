import Svg, { Defs, LinearGradient, Path, Rect, Stop } from 'react-native-svg';
import { colourThemeSpecs } from '../theme/colour-themes';
import { heroInk } from '../theme/glass';
import { TURFR_MARK_PATH } from './turfr-mark-path';

/** The app's logo as a small tile. Always in the Grape colours, like the icon on the phone. */
export function TurfrMark({ size = 28 }: { size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" accessible={false}>
      <Defs>
        <LinearGradient id="turfr-mark" x1="0" y1="0" x2="1" y2="1">
          {colourThemeSpecs.grape.hero.map((color, index) => (
            <Stop key={color} offset={index / 2} stopColor={color} />
          ))}
        </LinearGradient>
      </Defs>
      <Rect width={24} height={24} rx={5.4} fill="url(#turfr-mark)" />
      <Path d={TURFR_MARK_PATH} fill={heroInk.ink} />
    </Svg>
  );
}
