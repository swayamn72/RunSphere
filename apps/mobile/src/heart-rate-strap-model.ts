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
