/**
 * Heart rate from a Bluetooth strap or armband during a phone run (ADR-0020
 * plan phase 5), the pure part: reading the standard Heart Rate Measurement
 * and pairing readings with recorded points. The Bluetooth connection itself
 * lives in a native module, added only once it is known to build with this
 * app (the plan's "Pick up here" says which).
 *
 * The runner's own heart rate, like a watch's: shown only to them, never
 * touching XP, claims or scores.
 */

/** Bluetooth's Heart Rate service and its measurement characteristic (GATT 0x180D, 0x2A37). */
export const HEART_RATE_SERVICE = '0000180d-0000-1000-8000-00805f9b34fb';
export const HEART_RATE_MEASUREMENT = '00002a37-0000-1000-8000-00805f9b34fb';

/** The server's range for `heartRateBpm` (contracts); outside it a reading is noise. */
const MIN_BPM = 25;
const MAX_BPM = 250;

/**
 * Beats per minute from one Heart Rate Measurement notification, or
 * undefined when it carries none worth keeping. Byte 0 is flags: bit 0 says
 * the value is 16-bit (little endian) rather than 8-bit; bits 1–2 are sensor
 * contact, and a strap that supports contact and says it has none is off
 * the skin, so its number is dropped. Energy and RR intervals are ignored.
 */
export const heartRateFromMeasurement = (bytes: Uint8Array): number | undefined => {
  if (bytes.length < 2) return undefined;
  const flags = bytes[0]!;
  const sixteenBit = (flags & 0x01) !== 0;
  const contactSupported = (flags & 0x04) !== 0;
  const contactDetected = (flags & 0x02) !== 0;
  if (contactSupported && !contactDetected) return undefined;
  if (sixteenBit && bytes.length < 3) return undefined;
  const bpm = sixteenBit ? bytes[1]! | (bytes[2]! << 8) : bytes[1]!;
  return bpm >= MIN_BPM && bpm <= MAX_BPM ? bpm : undefined;
};

/** Bytes from the base64 a Bluetooth library hands over, or undefined if it isn't base64. */
export const bytesFromBase64 = (value: string): Uint8Array | undefined => {
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(value) || value.length % 4 !== 0) return undefined;
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const clean = value.replace(/=+$/, '');
  const out: number[] = [];
  let buffer = 0;
  let bits = 0;
  for (const char of clean) {
    buffer = (buffer << 6) | alphabet.indexOf(char);
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out.push((buffer >> bits) & 0xff);
    }
  }
  return Uint8Array.from(out);
};

export interface StrapReading {
  /** Epoch milliseconds the phone received it. */
  readonly at: number;
  readonly bpm: number;
}

/** A strap sends about once a second; a point further than this from any reading gets none. */
export const STRAP_MATCH_MS = 5_000;

/**
 * The latest reading at or before `at`, if it is recent enough: what the
 * recorder stores on a GPS point. `readings` are in arrival order.
 */
export const heartRateAt = (
  readings: readonly StrapReading[],
  at: number,
  maxAgeMs: number = STRAP_MATCH_MS
): number | undefined => {
  for (let index = readings.length - 1; index >= 0; index -= 1) {
    const reading = readings[index]!;
    if (reading.at > at) continue;
    return at - reading.at <= maxAgeMs ? reading.bpm : undefined;
  }
  return undefined;
};

/** Keeps only the last few seconds of readings, so a long run holds a handful at a time. */
export const recentReadings = (
  readings: readonly StrapReading[],
  now: number,
  keepMs: number = STRAP_MATCH_MS * 2
): StrapReading[] => readings.filter((reading) => now - reading.at <= keepMs);

/** A strap found nearby, or the one the runner picked. `id` is Android's address for it. */
export interface FoundStrap {
  readonly id: string;
  readonly name: string;
}

export type BluetoothState = 'on' | 'off' | 'unavailable';

/** A search for straps; `done` settles when time is up or `stop` is called. */
export interface StrapScan {
  readonly done: Promise<void>;
  stop(): void;
}

/**
 * The Bluetooth side, native on Android (`heart-rate-strap.native.ts`) and a
 * stub everywhere else. Kept this small so the steps above it are testable
 * without a phone.
 */
export interface StrapSource {
  bluetooth(): Promise<BluetoothState>;
  /** Android's "Nearby devices" sheet (location below Android 12); true once allowed. */
  requestAccess(): Promise<boolean>;
  /** Looks for straps for `ms`, telling `onFound` once about each. */
  scan(onFound: (strap: FoundStrap) => void, ms: number): StrapScan;
  /**
   * Connects and passes on each reading until `close`, or until the strap
   * drops, which calls `onLost` once. Rejects if it can't connect.
   */
  connect(id: string, onBpm: (bpm: number) => void, onLost: () => void): Promise<{ close(): void }>;
}

/** Where the picked strap is kept, per account, so the next account on a shared phone has none. */
export interface StrapStore {
  getItemAsync(key: string): Promise<string | null>;
  setItemAsync(key: string, value: string): Promise<void>;
  deleteItemAsync(key: string): Promise<void>;
}

const strapKey = (accountId: string) => `turfr.hr-strap.v1.${accountId}`;

export const loadSavedStrap = async (
  store: StrapStore,
  accountId: string
): Promise<FoundStrap | undefined> => {
  try {
    const raw = await store.getItemAsync(strapKey(accountId));
    const value: unknown = raw ? JSON.parse(raw) : undefined;
    if (
      value &&
      typeof value === 'object' &&
      typeof (value as FoundStrap).id === 'string' &&
      typeof (value as FoundStrap).name === 'string'
    )
      return { id: (value as FoundStrap).id, name: (value as FoundStrap).name };
  } catch {
    // A damaged entry reads as no strap; picking one again writes a good one.
  }
  return undefined;
};

export const saveStrap = (store: StrapStore, accountId: string, strap: FoundStrap) =>
  store.setItemAsync(strapKey(accountId), JSON.stringify({ id: strap.id, name: strap.name }));

export const forgetStrap = (store: StrapStore, accountId: string) =>
  store.deleteItemAsync(strapKey(accountId));

/** A strap that drops mid-run (out of range, a flat battery) is tried again this often. */
export const STRAP_RETRY_MS = 10_000;
/**
 * Readings kept for matching. Android can hand over GPS points late and in a
 * batch with the screen locked, so this is longer than the 5 s match itself.
 */
export const STRAP_KEEP_MS = 120_000;

export type StrapLinkStatus = 'connecting' | 'live' | 'lost';

export interface StrapLink {
  /** Heart rate for a GPS point recorded at `at` (epoch ms), if a reading is close enough. */
  bpmAt(at: number): number | undefined;
  stop(): void;
}

/**
 * The strap during one run: connect, keep recent readings, and when it drops
 * keep trying until the run stops. Nothing here can stop or slow the run; a
 * strap that never answers just leaves the points without heart rate.
 */
export const startStrapLink = ({
  source,
  strapId,
  onStatus,
  onBpm,
  now = Date.now,
  retryMs = STRAP_RETRY_MS,
  timers = { setTimeout, clearTimeout }
}: {
  source: Pick<StrapSource, 'connect'>;
  strapId: string;
  onStatus?: (status: StrapLinkStatus) => void;
  onBpm?: (bpm: number) => void;
  now?: () => number;
  retryMs?: number;
  timers?: {
    setTimeout: (run: () => void, ms: number) => unknown;
    clearTimeout: (handle: never) => void;
  };
}): StrapLink => {
  let readings: StrapReading[] = [];
  let stopped = false;
  let attempt = 0;
  let connection: { close(): void } | undefined;
  let retry: unknown;
  let live = false;

  const lost = (which: number) => {
    if (stopped || which !== attempt) return;
    // One attempt ends once: a drop and a failed connect can both report it.
    attempt += 1;
    connection = undefined;
    live = false;
    onStatus?.('lost');
    retry = timers.setTimeout(() => {
      retry = undefined;
      connect();
    }, retryMs);
  };

  const connect = () => {
    if (stopped) return;
    const which = attempt;
    onStatus?.('connecting');
    source
      .connect(
        strapId,
        (bpm) => {
          if (stopped || which !== attempt) return;
          const at = now();
          readings = recentReadings([...readings, { at, bpm }], at, STRAP_KEEP_MS);
          if (!live) {
            live = true;
            onStatus?.('live');
          }
          onBpm?.(bpm);
        },
        () => lost(which)
      )
      .then(
        (opened) => {
          if (stopped || which !== attempt) opened.close();
          else connection = opened;
        },
        () => lost(which)
      );
  };

  connect();
  return {
    bpmAt: (at) => heartRateAt(readings, at),
    stop: () => {
      if (stopped) return;
      stopped = true;
      if (retry !== undefined) timers.clearTimeout(retry as never);
      connection?.close();
      connection = undefined;
    }
  };
};

export type StrapSearchReadiness = 'ready' | 'not-allowed' | 'off' | 'unavailable';

/**
 * Before a search: Android's permission first (only ever from the runner's
 * tap on Add), since reading Bluetooth's state may itself need it on
 * Android 12 and later; then whether Bluetooth is there and on.
 */
export const prepareStrapSearch = async (
  source: Pick<StrapSource, 'requestAccess' | 'bluetooth'>
): Promise<StrapSearchReadiness> => {
  if (!(await source.requestAccess())) return 'not-allowed';
  const state = await source.bluetooth();
  return state === 'on' ? 'ready' : state;
};

/** How long a search for straps runs before saying none was found. */
export const STRAP_SEARCH_MS = 15_000;
