import { describe, expect, it } from 'vitest';
import { contrastRatio, semanticTokens } from '@runsphere/ui';
import { glassPalettes } from './glass.js';

const channels = (hex: string) => [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16));
const alphaOf = (hex: string) => (hex.length === 9 ? Number.parseInt(hex.slice(7), 16) / 255 : 1);
/** What the eye sees when `top` is laid over an opaque colour. */
const over = (top: string, alpha: number, under: string) => {
  const below = channels(under);
  return `#${channels(top)
    .map((value, i) => Math.round(value * alpha + below[i]! * (1 - alpha)))
    .map((value) => value.toString(16).padStart(2, '0'))
    .join('')}`;
};

describe.each(['dark', 'light'] as const)('glass palette, %s (ADR-0026)', (scheme) => {
  const palette = glassPalettes[scheme];
  const tokens = semanticTokens[scheme];

  it('keeps text readable on a card over the brightest part of either glow', () => {
    for (const glow of [palette.glow.start, palette.glow.end]) {
      const behind = over(glow, palette.glow.opacity, tokens.background.canvas);
      const card = over(palette.card.fill, alphaOf(palette.card.fill), behind);
      expect(contrastRatio(tokens.text.primary, card)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(palette.card.textMuted, card)).toBeGreaterThanOrEqual(4.5);
      const today = over(palette.card.selected, alphaOf(palette.card.selected), card);
      expect(contrastRatio(tokens.text.primary, today)).toBeGreaterThanOrEqual(4.5);
      // The date and greeting sit on the glow itself.
      expect(contrastRatio(palette.card.textMuted, behind)).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('keeps ink readable across the whole gradient card, and on buttons', () => {
    for (const stop of palette.hero.stops) {
      expect(contrastRatio(palette.hero.ink, stop)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(palette.hero.inkMuted, stop)).toBeGreaterThanOrEqual(4.5);
    }
    expect(contrastRatio(palette.hero.onInk, palette.hero.ink)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(palette.button.ink, palette.button.fill)).toBeGreaterThanOrEqual(4.5);
  });
});
