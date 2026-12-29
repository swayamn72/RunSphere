import type { WearableProviderId } from '@runsphere/contracts';

/**
 * A watch-brand sign-in coming back to the app (ADR-0020 step 5c). The app
 * opens the brand's sign-in in the phone's browser; the brand sends the
 * runner to the API's callback, which hands its answer on as
 * `runsphere://wearables/<brand>?state=…&code=…` (or `&error=…` when the
 * runner said no). The app then finishes the sign-in with its own login, so
 * only the account that started it can finish it.
 *
 * The link can arrive while "Watches and devices" is open, or start the app
 * cold; it waits here until that screen takes it.
 */

/** Mobile may import only types from contracts, so the brand list is spelled out here. */
export const WATCH_BRANDS = [
  'garmin',
  'polar',
  'coros',
  'suunto',
  'wahoo'
] as const satisfies readonly WearableProviderId[];

export interface BrandReturn {
  readonly provider: WearableProviderId;
  readonly state: string;
  readonly code?: string;
  readonly error?: string;
}

const isBrand = (value: string): value is WearableProviderId =>
  (WATCH_BRANDS as readonly string[]).includes(value);

const decoded = (value: string): string | undefined => {
  try {
    return decodeURIComponent(value.replace(/\+/g, ' '));
  } catch {
    return undefined;
  }
};

/** The brand's answer in a `runsphere://wearables/<brand>?…` link, or nothing for any other link. */
export const brandReturnFromUrl = (url: string | null | undefined): BrandReturn | undefined => {
  const match = /^runsphere:\/\/wearables\/([a-z]+)\/?\?(.*)$/.exec(url?.trim() ?? '');
  if (!match || !isBrand(match[1]!)) return undefined;
  const query = new Map<string, string>();
  for (const pair of match[2]!.split('&')) {
    const at = pair.indexOf('=');
    if (at <= 0) continue;
    const value = decoded(pair.slice(at + 1));
    if (value !== undefined) query.set(pair.slice(0, at), value);
  }
  const state = query.get('state');
  if (!state || state.length > 256) return undefined;
  const code = query.get('code');
  const error = query.get('error');
  return {
    provider: match[1],
    state,
    ...(code && code.length <= 2048 ? { code } : {}),
    ...(error !== undefined ? { error: error.slice(0, 256) } : {})
  };
};

export interface BrandReturnInbox {
  put(answer: BrandReturn): void;
  /** The waiting answer, once: taking it empties the inbox. */
  take(): BrandReturn | undefined;
  subscribe(listener: () => void): () => void;
}

export const createBrandReturnInbox = (): BrandReturnInbox => {
  let waiting: BrandReturn | undefined;
  const listeners = new Set<() => void>();
  return {
    put(answer) {
      waiting = answer;
      for (const listener of listeners) listener();
    },
    take() {
      const answer = waiting;
      waiting = undefined;
      return answer;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    }
  };
};

/** The app's one inbox: `App.tsx` puts links in, "Watches and devices" takes them. */
export const brandReturns = createBrandReturnInbox();
