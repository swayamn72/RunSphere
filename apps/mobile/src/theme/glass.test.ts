import { describe, expect, it } from 'vitest';
import { contrastRatio } from '@runsphere/ui';
import {
  colourThemes,
  colourThemeSpecs,
  defaultColourTheme,
  isColourTheme,
  themedZoneColour,
  themeTokens,
  zoneColourExpression
} from './colour-themes.js';
import { gameWorldFor } from './game-world.js';
import { glassFor } from './glass.js';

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

const cases = colourThemes.flatMap((theme) =>
  (['dark', 'light'] as const).map((scheme) => ({ theme, scheme }))
);
const AA = 4.5;

describe.each(cases)('$theme, $scheme (ADR-0026)', ({ theme, scheme }) => {
  const palette = glassFor(scheme, theme);
  const { solid, glass } = themeTokens(scheme, theme);

  it('keeps text readable on glass over the brightest part of either glow', () => {
    for (const glow of [palette.glow.start, palette.glow.end]) {
      const behind = over(glow, palette.glow.opacity, solid.background.canvas);
      const card = over(palette.card.fill, alphaOf(palette.card.fill), behind);
      expect(contrastRatio(solid.text.primary, card)).toBeGreaterThanOrEqual(AA);
      expect(contrastRatio(palette.card.textMuted, card)).toBeGreaterThanOrEqual(AA);
      const today = over(palette.card.selected, alphaOf(palette.card.selected), card);
      expect(contrastRatio(solid.text.primary, today)).toBeGreaterThanOrEqual(AA);
      expect(contrastRatio(palette.card.textMuted, behind)).toBeGreaterThanOrEqual(AA);
      for (const colour of Object.values(palette.measure))
        expect(contrastRatio(colour, card), colour).toBeGreaterThanOrEqual(3);
      const { surface, surfaceInset } = glass.background;
      const container = over(surface, alphaOf(surface), behind);
      for (const ground of [
        behind,
        container,
        over(surfaceInset, alphaOf(surfaceInset), container)
      ])
        for (const role of ['primary', 'secondary', 'tertiary'] as const)
          expect(contrastRatio(glass.text[role], ground), role).toBeGreaterThanOrEqual(AA);
      expect(contrastRatio(glass.text.accent, container)).toBeGreaterThanOrEqual(AA);
    }
  });

  it('keeps ink readable across the gradient, and on every button', () => {
    for (const stop of palette.hero.stops) {
      expect(contrastRatio(palette.hero.ink, stop)).toBeGreaterThanOrEqual(AA);
      expect(contrastRatio(palette.hero.inkMuted, stop)).toBeGreaterThanOrEqual(AA);
    }
    expect(contrastRatio(palette.hero.onInk, palette.hero.ink)).toBeGreaterThanOrEqual(AA);
    expect(contrastRatio(palette.button.ink, palette.button.fill)).toBeGreaterThanOrEqual(AA);
    expect(contrastRatio(solid.text.onAccent, solid.action.primary)).toBeGreaterThanOrEqual(AA);
    expect(contrastRatio(solid.text.onSelected, solid.brand.lime)).toBeGreaterThanOrEqual(AA);
  });

  it('keeps accent text readable on every solid surface', () => {
    const { canvas, surface, surfaceRaised, surfaceInset } = solid.background;
    for (const ground of [canvas, surface, surfaceRaised, surfaceInset])
      for (const role of ['primary', 'secondary', 'tertiary', 'accent', 'danger'] as const)
        expect(contrastRatio(solid.text[role], ground), role).toBeGreaterThanOrEqual(AA);
  });

  it('draws routes clearly on the map', () => {
    const { map, route, loop } = gameWorldFor(scheme, theme);
    for (const colour of [route.quick, route.easy, loop.ready, loop.returning])
      expect(contrastRatio(colour, map.night), colour).toBeGreaterThanOrEqual(3);
  });

  it('never gives your turf the colour of a rival or contested one', () => {
    const { owned, rival, neutral } = solid.zone;
    const gap = (a: string, b: string) => {
      const [x, y] = [channels(a), channels(b)];
      return Math.hypot(...x.map((value, i) => value - y[i]!));
    };
    expect(gap(owned, rival)).toBeGreaterThan(100);
    expect(gap(owned, neutral)).toBeGreaterThan(100);
    expect(gap(rival, neutral)).toBeGreaterThan(100);
  });
});

describe('colour themes', () => {
  it('starts in Grape and knows only its own names', () => {
    expect(defaultColourTheme).toBe('grape');
    expect(colourThemes).toHaveLength(Object.keys(colourThemeSpecs).length);
    expect(isColourTheme('ocean')).toBe(true);
    expect(isColourTheme('beige')).toBe(false);
    expect(isColourTheme(null)).toBe(false);
  });

  it('hands screens the same object each time, so they rebuild no styles', () => {
    expect(themeTokens('dark', 'grape')).toBe(themeTokens('dark', 'grape'));
    expect(glassFor('dark', 'grape')).toBe(glassFor('dark', 'grape'));
    expect(gameWorldFor('dark', 'grape')).toBe(gameWorldFor('dark', 'grape'));
  });

  it('redraws stored turf colours in the theme showing, and leaves others alone', () => {
    const base = themeTokens('dark', 'lime').solid.zone;
    const { zone } = themeTokens('dark', 'sunset').solid;
    expect(themedZoneColour(base.owned, zone)).toBe(zone.owned);
    expect(themedZoneColour(base.rival, zone)).toBe(zone.rival);
    expect(themedZoneColour(base.neutral, zone)).toBe(zone.neutral);
    expect(themedZoneColour('#123456', zone)).toBe('#123456');
    expect(zoneColourExpression(zone)).toEqual([
      'match',
      ['get', 'colour'],
      base.owned,
      zone.owned,
      base.rival,
      zone.rival,
      base.neutral,
      zone.neutral,
      ['get', 'colour']
    ]);
  });
});
