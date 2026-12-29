import { semanticTokens, type SemanticTokens } from '@runsphere/ui';
import type { AppColorScheme } from './theme-state';

/**
 * The colour themes a runner can pick (ADR-0026). Each one is a small set of
 * colours laid over the shared roles, so no screen knows which is showing.
 * Light and dark are a separate choice: every colour works in both.
 */
export type ColourTheme = 'grape' | 'lime' | 'ocean' | 'mint' | 'sunset' | 'gold';

export const colourThemes: readonly ColourTheme[] = [
  'grape',
  'lime',
  'ocean',
  'mint',
  'sunset',
  'gold'
];

export const defaultColourTheme: ColourTheme = 'grape';

export const isColourTheme = (value: unknown): value is ColourTheme =>
  typeof value === 'string' && (colourThemes as readonly string[]).includes(value);

export interface ColourThemeSpec {
  /** Fills: selected, yours, progress. Always carries dark ink. */
  readonly accent: string;
  readonly accentPressed: string;
  /** The same hue deep enough to be text, lines and routes on light ground. */
  readonly deep: string;
  readonly glow: {
    readonly dark: readonly [string, string];
    readonly light: readonly [string, string];
  };
  readonly hero: readonly [string, string, string];
  /** Near-black ground with a hint of the hue. */
  readonly dark: {
    readonly canvas: string;
    readonly surface: string;
    readonly raised: string;
    readonly inset: string;
    readonly border: string;
  };
  /** Only where the usual rose and amber would look like your own turf. */
  readonly zones?: { readonly rival: string; readonly contested: string };
  /** The way back to the start on a live run, when amber is too close to the trail. */
  readonly returning?: { readonly dark: string; readonly light: string };
}

export const colourThemeSpecs: Readonly<Record<ColourTheme, ColourThemeSpec>> = {
  grape: {
    accent: '#C0A3FF',
    accentPressed: '#A987F2',
    deep: '#5B34B0',
    glow: { dark: ['#50309A', '#85306A'], light: ['#D9C8FF', '#FFCFEA'] },
    hero: ['#B9A0FF', '#F0A3E4', '#FFC6A3'],
    dark: {
      canvas: '#0F0D13',
      surface: '#1C1923',
      raised: '#282431',
      inset: '#15121B',
      border: '#443F50'
    }
  },
  lime: {
    accent: '#C9F44A',
    accentPressed: '#B4DA38',
    deep: '#3F5A00',
    glow: { dark: ['#566E10', '#5B3A8C'], light: ['#D5F58A', '#DCC4FF'] },
    hero: ['#CFF53F', '#A4F5D0', '#DDA6FF'],
    dark: {
      canvas: '#101010',
      surface: '#1B1B1B',
      raised: '#252525',
      inset: '#151515',
      border: '#404040'
    }
  },
  ocean: {
    accent: '#4FE0E6',
    accentPressed: '#35C6CC',
    deep: '#005E6B',
    glow: { dark: ['#0F5F6B', '#2B3C94'], light: ['#B5F0EE', '#C9D3FF'] },
    hero: ['#6FF0D8', '#6CD3FF', '#A3B4FF'],
    dark: {
      canvas: '#0C1012',
      surface: '#161D20',
      raised: '#20292D',
      inset: '#11171A',
      border: '#3A464B'
    }
  },
  mint: {
    accent: '#5CF0A8',
    accentPressed: '#41D68F',
    deep: '#00623C',
    glow: { dark: ['#0F6B47', '#14566E'], light: ['#BDF5D2', '#BFE9F5'] },
    hero: ['#8EF5A0', '#5FECC4', '#8ADCF5'],
    dark: {
      canvas: '#0C110F',
      surface: '#17201C',
      raised: '#212C27',
      inset: '#111816',
      border: '#3B4843'
    }
  },
  sunset: {
    accent: '#FF8A5C',
    accentPressed: '#EE7544',
    deep: '#9A3710',
    glow: { dark: ['#743017', '#7A2350'], light: ['#FFD3B8', '#FFCBDD'] },
    hero: ['#FFB35C', '#FF8A72', '#FF8FBE'],
    dark: {
      canvas: '#120E0D',
      surface: '#201917',
      raised: '#2C2421',
      inset: '#181312',
      border: '#4A403C'
    },
    zones: { rival: '#5CC8FF', contested: '#F2F07A' },
    returning: { dark: '#FFFFFF', light: '#1B1B1B' }
  },
  gold: {
    accent: '#FFCB47',
    accentPressed: '#E8B42F',
    deep: '#6F4B00',
    glow: { dark: ['#76520C', '#6B2F1A'], light: ['#FFE7A3', '#FFD2BD'] },
    hero: ['#FFE066', '#FFC05C', '#FF9C80'],
    dark: {
      canvas: '#11100D',
      surface: '#1F1C16',
      raised: '#2A2720',
      inset: '#171510',
      border: '#474236'
    },
    zones: { rival: '#6DB7FF', contested: '#FF8FB8' },
    returning: { dark: '#FFFFFF', light: '#1B1B1B' }
  }
};

const FILL = '2E';

const buildTokens = (scheme: AppColorScheme, theme: ColourTheme): SemanticTokens => {
  const base = semanticTokens[scheme];
  // Lime is what the shared package already ships.
  if (theme === 'lime') return base;
  const { accent, accentPressed, deep, dark, zones } = colourThemeSpecs[theme];
  const rival = zones?.rival ?? base.zone.rival;
  const neutral = zones?.contested ?? base.zone.neutral;
  const drawn = {
    brand: { lime: accent },
    zone: {
      owned: accent,
      ownedFill: accent + FILL,
      rival,
      rivalFill: rival + FILL,
      neutral,
      neutralFill: neutral + FILL
    },
    route: { ...base.route, line: accent, fill: accent + '33' },
    checkpoint: { ...base.checkpoint, fill: accent },
    mascot: { ...base.mascot, orbit: accent, pointer: accent, beacon: accent }
  };
  if (scheme === 'light')
    return {
      ...base,
      ...drawn,
      text: { ...base.text, accent: deep },
      border: { ...base.border, focus: deep },
      action: { ...base.action, selected: accent }
    };
  return {
    ...base,
    ...drawn,
    background: {
      ...base.background,
      canvas: dark.canvas,
      surface: dark.surface,
      surfaceRaised: dark.raised,
      surfaceInset: dark.inset
    },
    text: { ...base.text, accent },
    border: { ...base.border, subtle: dark.border, focus: accent },
    action: {
      ...base.action,
      primary: accent,
      primaryPressed: accentPressed,
      secondary: dark.raised,
      selected: accent
    },
    map: { ...base.map, control: dark.surface, scrim: dark.canvas + 'E8' }
  };
};

/**
 * The same roles over `GlowBackdrop`: containers become tints, so every card
 * turns to glass without its screen knowing. Text is a step stronger, because
 * the glow shows through. Sheets and anything over a map keep the solid roles.
 */
const buildGlassTokens = (scheme: AppColorScheme, solid: SemanticTokens): SemanticTokens =>
  scheme === 'dark'
    ? {
        ...solid,
        background: {
          ...solid.background,
          canvas: 'transparent',
          surface: '#FFFFFF14',
          surfaceRaised: '#FFFFFF1F',
          surfaceInset: '#00000047'
        },
        text: { ...solid.text, secondary: '#D9D7D1', tertiary: '#CFCCC5', disabled: '#A3A099' },
        border: { ...solid.border, subtle: '#FFFFFF29' },
        action: { ...solid.action, disabled: '#FFFFFF1F' }
      }
    : {
        ...solid,
        background: {
          ...solid.background,
          canvas: 'transparent',
          surface: '#FFFFFFB8',
          surfaceRaised: '#FFFFFFD9',
          surfaceInset: '#1414140F'
        },
        text: { ...solid.text, tertiary: solid.text.secondary, disabled: '#7D7972' },
        border: { ...solid.border, subtle: '#1414141F' },
        action: { ...solid.action, disabled: '#1414141A' }
      };

interface Variant {
  readonly solid: SemanticTokens;
  readonly glass: SemanticTokens;
}
// Built once each: screens key their style sheets on the token object.
const built = new Map<string, Variant>();

export const themeTokens = (scheme: AppColorScheme, theme: ColourTheme): Variant => {
  const key = `${scheme}|${theme}`;
  const known = built.get(key);
  if (known) return known;
  const solid = buildTokens(scheme, theme);
  const variant = { solid, glass: buildGlassTokens(scheme, solid) };
  built.set(key, variant);
  return variant;
};

/**
 * Turf data carries the shared package's zone colours, because it is built away
 * from any screen. These two turn them into the colours of the theme showing.
 */
export const themedZoneColour = (colour: string, zone: SemanticTokens['zone']): string => {
  const base = semanticTokens.dark.zone;
  if (colour === base.owned) return zone.owned;
  if (colour === base.rival) return zone.rival;
  if (colour === base.neutral) return zone.neutral;
  return colour;
};

/** The same swap as a MapLibre expression over a feature's `colour`. */
export const zoneColourExpression = (zone: SemanticTokens['zone'], owned = zone.owned) => {
  const base = semanticTokens.dark.zone;
  return [
    'match',
    ['get', 'colour'],
    base.owned,
    owned,
    base.rival,
    zone.rival,
    base.neutral,
    zone.neutral,
    ['get', 'colour']
  ] as const;
};
