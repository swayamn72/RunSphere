import { describe, expect, it } from 'vitest';
import {
  bytesFromBase64,
  heartRateAt,
  heartRateFromMeasurement,
  recentReadings
} from './heart-rate-strap-model';

describe('Bluetooth heart rate strap (ADR-0020 phase 5)', () => {
  it('reads 8-bit and 16-bit heart rates', () => {
    expect(heartRateFromMeasurement(Uint8Array.from([0x00, 142]))).toBe(142);
    // 16-bit little endian: 0x00A0 = 160.
    expect(heartRateFromMeasurement(Uint8Array.from([0x01, 0xa0, 0x00]))).toBe(160);
    // Energy expended and RR intervals after the value change nothing.
    expect(heartRateFromMeasurement(Uint8Array.from([0x18, 150, 0x10, 0x00, 0x20, 0x03]))).toBe(
      150
    );
  });

  it('drops a strap that says it is off the skin, short messages and noise', () => {
    // Contact supported (bit 2) but not detected (bit 1).
    expect(heartRateFromMeasurement(Uint8Array.from([0x04, 140]))).toBeUndefined();
    // Supported and detected.
    expect(heartRateFromMeasurement(Uint8Array.from([0x06, 140]))).toBe(140);
    expect(heartRateFromMeasurement(Uint8Array.from([0x00]))).toBeUndefined();
    expect(heartRateFromMeasurement(Uint8Array.from([0x01, 0xa0]))).toBeUndefined();
    expect(heartRateFromMeasurement(Uint8Array.from([0x00, 0]))).toBeUndefined();
    expect(heartRateFromMeasurement(Uint8Array.from([0x01, 0x2c, 0x01]))).toBeUndefined();
  });

  it('decodes the base64 a Bluetooth library hands over', () => {
    expect(Array.from(bytesFromBase64('AI4=')!)).toEqual([0x00, 142]);
    expect(Array.from(bytesFromBase64('AaAA')!)).toEqual([0x01, 0xa0, 0x00]);
    expect(bytesFromBase64('not base64!')).toBeUndefined();
    expect(heartRateFromMeasurement(bytesFromBase64('AI4=')!)).toBe(142);
  });

  it('puts the latest recent reading on a point, and none after a gap', () => {
    const readings = [
      { at: 1_000, bpm: 140 },
      { at: 2_000, bpm: 141 },
      { at: 3_000, bpm: 143 }
    ];
    expect(heartRateAt(readings, 3_500)).toBe(143);
    expect(heartRateAt(readings, 2_500)).toBe(141);
    expect(heartRateAt(readings, 500)).toBeUndefined();
    expect(heartRateAt(readings, 9_000)).toBeUndefined();
    expect(recentReadings(readings, 12_500)).toEqual([{ at: 3_000, bpm: 143 }]);
  });
});
