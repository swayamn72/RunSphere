import Svg, { Path } from 'react-native-svg';
import { pixelLabel } from './pixel-glyphs';

/**
 * A small dot-matrix heading for the gradient card (ADR-0026). A drawing, not
 * text, so Inter stays the only typeface; the card around it says the words.
 */
export function PixelLabel({
  text,
  color,
  height = 14
}: {
  text: string;
  color: string;
  height?: number;
}) {
  const { path, width } = pixelLabel(text);
  return (
    <Svg width={(height / 7) * width} height={height} viewBox={`0 0 ${width} 7`} accessible={false}>
      <Path d={path} fill={color} />
    </Svg>
  );
}
