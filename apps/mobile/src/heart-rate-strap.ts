import type { StrapSource, StrapStore } from './heart-rate-strap-model';

/**
 * Off everywhere but an Android build (`heart-rate-strap.native.ts`): tests,
 * web and iOS find no strap.
 */
export const strapSupported = false;

export const heartRateStrap: StrapSource = {
  bluetooth: async () => 'unavailable',
  requestAccess: async () => false,
  scan: () => ({ done: Promise.resolve(), stop: () => undefined }),
  connect: async () => {
    throw new Error('No Bluetooth on this phone.');
  }
};

/** Nothing is kept where there is no strap. */
export const strapStore: StrapStore = {
  getItemAsync: async () => null,
  setItemAsync: async () => undefined,
  deleteItemAsync: async () => undefined
};
