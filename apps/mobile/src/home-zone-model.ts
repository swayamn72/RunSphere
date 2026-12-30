import type { MobileApiClient } from './api-client';

/** After this many "Not now", the question stops. Settings still has it. */
export const HOME_ZONE_MAX_ASKS = 3;
/** A slow connection must not hold up a run. */
export const HOME_ZONE_CHECK_MS = 2_500;

export const HOME_ZONE_TITLE = 'Starting from home?';
export const HOME_ZONE_LEAD = 'We can keep the 200 m around here off the routes others see.';
/** The claim route refuses loops near a zone, so say it before they choose. */
export const HOME_ZONE_TURF = "Loops that pass through it can't claim ground.";
export const HOME_ZONE_YES = 'Yes, hide it';
export const HOME_ZONE_NO = 'Not now';
export const HOME_ZONE_IMPRECISE =
  'TURFR needs precise location to hide the right spot. You can start without it.';
export const HOME_ZONE_FAILED = "Couldn't hide it. Try again, or start without it.";
export const HOME_ZONE_WEAK_FIX =
  "Couldn't pin down this spot. Try again in the open, or start without it.";
/** The same two problems in Settings, where there's no run to start. */
export const ZONE_IMPRECISE =
  'TURFR needs precise location to hide the right spot. Turn it on, then try again.';
export const ZONE_WEAK_FIX = "Couldn't pin down this spot. Try again in the open.";

/** A zone hides 200 m, so a looser fix could leave the real place showing. */
const ZONE_MAX_ACCURACY_M = 50;
/** Phones can hand back the last known place, which may be somewhere else. */
const ZONE_MAX_AGE_MS = 30_000;

interface ZoneFix {
  coords: { latitude: number; longitude: number; accuracy: number | null };
  timestamp: number;
}

/** The centre to save, latitude and longitude only, or null if the fix can't be trusted. */
export const zoneCenterFrom = (
  { coords, timestamp }: ZoneFix,
  now = Date.now()
): { latitude: number; longitude: number } | null => {
  const { latitude, longitude, accuracy } = coords;
  // Comparisons with NaN are false, so each check states what must hold.
  const usable =
    accuracy !== null &&
    accuracy >= 0 &&
    accuracy <= ZONE_MAX_ACCURACY_M &&
    Math.abs(latitude) <= 90 &&
    Math.abs(longitude) <= 180 &&
    // Either way: a time well ahead of the phone's clock proves nothing.
    Math.abs(now - timestamp) <= ZONE_MAX_AGE_MS;
  return usable ? { latitude, longitude } : null;
};

interface KeyValueStore {
  getItemAsync(key: string): Promise<string | null>;
  setItemAsync(key: string, value: string): Promise<void>;
}

export interface HomeZoneStore {
  /** How often the runner said "Not now"; the maximum once it's settled. */
  answered(accountId: string): Promise<number>;
  save(accountId: string, count: number): Promise<void>;
}

const keyFor = (accountId: string) =>
  `runsphere.homezone.${accountId.replace(/[^a-zA-Z0-9._-]/g, '')}`;

/** Per account, on this phone. Holds a count, never a place. */
export const createHomeZoneStore = (store: KeyValueStore): HomeZoneStore => ({
  async answered(accountId) {
    try {
      const count = Number(await store.getItemAsync(keyFor(accountId)));
      return Number.isInteger(count) && count > 0 ? count : 0;
    } catch {
      return 0;
    }
  },
  async save(accountId, count) {
    try {
      await store.setItemAsync(keyFor(accountId), String(count));
    } catch {
      // Being asked twice is better than a run that can't start.
    }
  }
});

type Api = Pick<MobileApiClient, 'listPrivacyZones'>;

/**
 * Whether to ask before this run. Not when it's settled, not when they already
 * have a zone, and not without a connection: the zone couldn't be saved.
 */
export const shouldAskHomeZone = async (
  api: Api,
  store: HomeZoneStore,
  accountId: string,
  timeoutMs = HOME_ZONE_CHECK_MS
): Promise<boolean> => {
  if ((await store.answered(accountId)) >= HOME_ZONE_MAX_ASKS) return false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const zones = await Promise.race([
      api.listPrivacyZones(),
      new Promise<undefined>((resolve) => {
        timer = setTimeout(() => resolve(undefined), timeoutMs);
      })
    ]);
    if (!zones) return false;
    if (zones.length === 0) return true;
    await store.save(accountId, HOME_ZONE_MAX_ASKS);
    return false;
  } catch {
    return false;
  } finally {
    if (timer) clearTimeout(timer);
  }
};
