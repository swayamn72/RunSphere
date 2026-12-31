import { contrastRatio } from '@runsphere/ui';
import { describe, expect, it } from 'vitest';
import { questPictureColours, questPictureShade } from './quest-picture';

const channel = (hex: string, at: number) => parseInt(hex.slice(at, at + 2), 16);
/** `over` at this opacity, on a pure white picture. */
const onWhite = (over: string, opacity: number): string =>
  `#${[1, 3, 5]
    .map((at) => Math.round(channel(over, at) * opacity + 255 * (1 - opacity)))
    .map((value) => value.toString(16).padStart(2, '0'))
    .join('')}`;

describe('words over a quest’s picture', () => {
  it('stay readable on the brightest picture, from where they start', () => {
    const [, start, end] = questPictureShade;
    for (const { opacity } of [start, end])
      expect(
        contrastRatio(questPictureColours.text, onWhite(questPictureColours.shade, opacity))
      ).toBeGreaterThanOrEqual(4.5);
  });

  it('stay readable in the badge', () => {
    const pill = questPictureColours.pill;
    const behind = onWhite(pill.slice(0, 7), channel(pill, 7) / 255);
    for (const colour of [questPictureColours.text, questPictureColours.done])
      expect(contrastRatio(colour, behind)).toBeGreaterThanOrEqual(4.5);
  });
});
