import { glassFor, type GlassPalette } from './glass';
import { useAppTheme } from './theme';

/** Its own file so `glass.ts` stays importable from plain Node tests. */
export const useGlass = (): GlassPalette => {
  const { colorScheme, colourTheme } = useAppTheme();
  return glassFor(colorScheme, colourTheme);
};
