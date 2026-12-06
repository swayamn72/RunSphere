import type { GoogleTokenSource } from './google-sign-in-model';

/**
 * Off everywhere but a native build (`google-sign-in.native.ts`): tests and
 * web have no Google SDK, so the button never shows there.
 */
export const googleTokens: GoogleTokenSource = {
  available: () => false,
  requestIdToken: async () => ({ kind: 'unavailable' })
};
