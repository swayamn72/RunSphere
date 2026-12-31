/**
 * Colours drawn over a quest's picture (ADR-0037). The same in both themes and
 * every colour, because the picture under them is. `quest-picture.test.ts`
 * checks that the text stays readable on a pure white picture.
 */
export const questPictureColours = {
  /** Shown until the picture arrives. */
  base: '#1E1A29',
  text: '#FFFFFF',
  pill: '#0E0C14C2',
  done: '#8AF0C8',
  shade: '#0B0910'
} as const;

/**
 * How dark the shade behind the words is, from its top to its bottom. The words
 * start about a quarter of the way down it.
 */
export const questPictureShade = [
  { offset: 0, opacity: 0 },
  { offset: 0.24, opacity: 0.56 },
  { offset: 1, opacity: 0.82 }
] as const;
