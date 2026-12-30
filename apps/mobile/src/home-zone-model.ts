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
