import type { AppColorScheme } from './theme-state';

/**
 * The glass look (ADR-0026): soft colour glows behind translucent cards, one
 * bright gradient card per screen, and the floating tab bar. Mobile only, so it
 * sits beside the shared roles like `game-world.ts` does. Alpha is part of each
 * colour: cards are tinted, never blurred live, which keeps scrolling smooth on
 * cheaper Android phones.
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
    /** Muted text on a card. Lighter than `text.secondary`: the glow shows through. */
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
}

const hero: GlassPalette['hero'] = {
  stops: ['#CFF53F', '#A4F5D0', '#DDA6FF'],
  ink: '#101010',
  inkMuted: '#2B3022',
  onInk: '#FFFFFF',
  line: '#10101033'
};

export const glassPalettes: Readonly<Record<AppColorScheme, GlassPalette>> = {
  dark: {
    glow: { start: '#566E10', end: '#5B3A8C', opacity: 0.6 },
    card: {
      fill: '#FFFFFF14',
      border: '#FFFFFF29',
      divider: '#FFFFFF24',
      selected: '#FFFFFF24',
      textMuted: '#D9D7D1',
      track: '#FFFFFF24'
    },
    hero,
    bar: { fill: '#1A1C1FF2', border: '#FFFFFF29', selected: '#FFFFFF33', icon: '#FFFFFF' },
    button: { fill: '#FFFFFF', ink: '#141414' }
  },
  light: {
    glow: { start: '#D5F58A', end: '#DCC4FF', opacity: 0.85 },
    card: {
      fill: '#FFFFFFB8',
      border: '#FFFFFF',
      divider: '#1414141F',
      selected: '#1414141A',
      textMuted: '#4A4843',
      track: '#1414141A'
    },
    hero,
    bar: { fill: '#FFFFFFF2', border: '#1414141A', selected: '#1414141A', icon: '#141414' },
    button: { fill: '#141414', ink: '#FFFFFF' }
  }
};
