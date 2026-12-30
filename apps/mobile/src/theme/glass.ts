import { colourThemeSpecs, defaultColourTheme, type ColourTheme } from './colour-themes';
import type { AppColorScheme } from './theme-state';

/**
 * The parts of the glass look (ADR-0026) that are not shared roles: the glows,
 * the one gradient card, the floating tab bar and the main button. Alpha is
 * part of each colour: cards are tinted, never blurred live, which keeps
 * scrolling smooth on cheaper Android phones.
 */
export interface GlassPalette {
  /** Two glows at the top of the screen, drawn over the canvas. */
  readonly glow: { readonly start: string; readonly end: string; readonly opacity: number };
  readonly card: {
    readonly fill: string;
    readonly border: string;
    readonly divider: string;
    /** Behind today, and anything else picked out inside a card. */
    readonly selected: string;
    readonly textMuted: string;
    readonly track: string;
  };
  /** The one gradient card. Its ink is the same in both themes. */
  readonly hero: {
    readonly stops: readonly [string, string, string];
    readonly ink: string;
    readonly inkMuted: string;
    readonly onInk: string;
    readonly line: string;
  };
  readonly bar: {
    readonly fill: string;
    readonly border: string;
    readonly selected: string;
    readonly icon: string;
  };
  readonly button: { readonly fill: string; readonly ink: string };
  /** One colour per weekly measure, the same in every theme (ADR-0030). */
  readonly measure: {
    readonly time: string;
    readonly distance: string;
    readonly days: string;
    /** Under each day of the week that had a run. */
    readonly ran: string;
  };
}

export const heroInk = {
  ink: '#101010',
  inkMuted: '#2B2B2B',
  onInk: '#FFFFFF',
  line: '#10101033'
};

const build = (scheme: AppColorScheme, theme: ColourTheme): GlassPalette => {
  const { glow, hero } = colourThemeSpecs[theme];
  const [start, end] = glow[scheme];
  return scheme === 'dark'
    ? {
        glow: { start, end, opacity: 0.6 },
        card: {
          fill: '#FFFFFF14',
          border: '#FFFFFF29',
          divider: '#FFFFFF24',
          selected: '#FFFFFF24',
          textMuted: '#D9D7D1',
          track: '#FFFFFF24'
        },
        hero: { stops: hero, ...heroInk },
        bar: { fill: '#1A1C1FF2', border: '#FFFFFF29', selected: '#FFFFFF33', icon: '#FFFFFF' },
        button: { fill: '#FFFFFF', ink: '#141414' },
        measure: { time: '#FFB27A', distance: '#7CC8FF', days: '#A8E84F', ran: '#7FE8BE' }
      }
    : {
        glow: { start, end, opacity: 0.85 },
        card: {
          fill: '#FFFFFFB8',
          border: '#FFFFFF',
          divider: '#1414141F',
          selected: '#1414141A',
          textMuted: '#4A4843',
          track: '#1414141A'
        },
        hero: { stops: hero, ...heroInk },
        bar: { fill: '#FFFFFFF2', border: '#1414141A', selected: '#1414141A', icon: '#141414' },
        button: { fill: '#141414', ink: '#FFFFFF' },
        measure: { time: '#B84F14', distance: '#1B6FBE', days: '#47780C', ran: '#0B7F56' }
      };
};

const built = new Map<string, GlassPalette>();

export const glassFor = (
  scheme: AppColorScheme,
  theme: ColourTheme = defaultColourTheme
): GlassPalette => {
  const key = `${scheme}|${theme}`;
  const palette = built.get(key) ?? build(scheme, theme);
  built.set(key, palette);
  return palette;
};
