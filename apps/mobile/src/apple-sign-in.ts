import type { AppleTokenSource } from './apple-sign-in-model';

/** Off everywhere but an iPhone build (`apple-sign-in.ios.ts`). */
export const appleTokens: AppleTokenSource = {
  available: () => false,
  requestCredential: async () => ({ kind: 'unavailable' })
};
