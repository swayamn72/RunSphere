import { glassPalettes, type GlassPalette } from './glass';
import { useAppTheme } from './theme';

/** Its own file so `glass.ts` stays importable from plain Node tests. */
export const useGlass = (): GlassPalette => glassPalettes[useAppTheme().colorScheme];
