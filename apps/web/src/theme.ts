import { buildThemeCss, darkTokens, toCssVariables } from '@runsphere/ui';

/** The app's light theme for the page, and its dark roles for the night panels (`.night`). */
export const themeCss = `${buildThemeCss()}\n.night{${Object.entries(toCssVariables(darkTokens))
  .map(([name, value]) => `${name}:${value}`)
  .join(';')};color-scheme:dark}`;
