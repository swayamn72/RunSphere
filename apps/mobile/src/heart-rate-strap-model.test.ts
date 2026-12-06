import { describe, expect, it, vi } from 'vitest';
import {
  STRAP_RETRY_MS,
  bytesFromBase64,
  forgetStrap,
  heartRateAt,
  heartRateFromMeasurement,
  loadSavedStrap,
  prepareStrapSearch,
  recentReadings,
  saveStrap,
  startStrapLink,
  type StrapSource,
  type StrapStore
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

  it('keeps the picked strap per account, and reads a damaged entry as none', async () => {
    const items = new Map<string, string>();
    const store: StrapStore = {
      getItemAsync: async (key) => items.get(key) ?? null,
      setItemAsync: async (key, value) => void items.set(key, value),
      deleteItemAsync: async (key) => void items.delete(key)
    };
    await saveStrap(store, 'a', { id: 'AA:BB', name: 'Polar H10' });
    expect(await loadSavedStrap(store, 'a')).toEqual({ id: 'AA:BB', name: 'Polar H10' });
    expect(await loadSavedStrap(store, 'b')).toBeUndefined();
    items.set('turfr.hr-strap.v1.b', '{not json');
    expect(await loadSavedStrap(store, 'b')).toBeUndefined();
    items.set('turfr.hr-strap.v1.b', JSON.stringify({ id: 7 }));
    expect(await loadSavedStrap(store, 'b')).toBeUndefined();
    await forgetStrap(store, 'a');
    expect(await loadSavedStrap(store, 'a')).toBeUndefined();
  });

  it('asks for access only where Bluetooth exists, then checks it is on', async () => {
    const source = (states: ('on' | 'off' | 'unavailable')[], allowed = true) => {
      const queue = [...states];
      return {
        bluetooth: vi.fn(async () => queue.shift() ?? 'on'),
        requestAccess: vi.fn(async () => allowed)
      };
    };
    const none = source(['unavailable']);
    expect(await prepareStrapSearch(none)).toBe('unavailable');
    expect(none.requestAccess).not.toHaveBeenCalled();
    expect(await prepareStrapSearch(source(['on'], false))).toBe('not-allowed');
    expect(await prepareStrapSearch(source(['off', 'off']))).toBe('off');
    expect(await prepareStrapSearch(source(['off', 'on']))).toBe('ready');
  });
});

/** A strap that connects when told to, and can drop or send a reading on cue. */
const fakeStrap = () => {
  const attempts: {
    resolve: (connection: { close(): void }) => void;
    reject: (error: Error) => void;
    onBpm: (bpm: number) => void;
    onLost: () => void;
    close: ReturnType<typeof vi.fn>;
  }[] = [];
  const source: Pick<StrapSource, 'connect'> = {
    connect: (_id, onBpm, onLost) =>
      new Promise((resolve, reject) => {
        const close = vi.fn();
        attempts.push({ resolve: () => resolve({ close }), reject, onBpm, onLost, close });
      })
  };
  return { source, attempts };
};

const fakeTimers = () => {
  const pending = new Map<number, () => void>();
  let next = 0;
  return {
    pending,
    timers: {
      setTimeout: (run: () => void) => {
        next += 1;
        pending.set(next, run);
        return next;
      },
      clearTimeout: (handle: never) => void pending.delete(handle as unknown as number)
    },
    fire: () => {
      const runs = [...pending.values()];
      pending.clear();
      for (const run of runs) run();
    }
  };
};

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('the strap during a run (ADR-0020 plan 6b)', () => {
  it('puts readings on points and says when it is live', async () => {
    const { source, attempts } = fakeStrap();
    let clock = 10_000;
    const statuses: string[] = [];
    const link = startStrapLink({
      source,
      strapId: 'AA:BB',
      now: () => clock,
      onStatus: (status) => statuses.push(status)
    });
    attempts[0]!.resolve({ close: vi.fn() });
    await settle();
    expect(link.bpmAt(clock)).toBeUndefined();
    attempts[0]!.onBpm(150);
    clock = 11_000;
    attempts[0]!.onBpm(152);
    expect(link.bpmAt(10_500)).toBe(150);
    expect(link.bpmAt(12_000)).toBe(152);
    expect(link.bpmAt(30_000)).toBeUndefined();
    expect(statuses).toEqual(['connecting', 'live']);
  });

  it('tries again after a drop or a failed connect, once per drop', async () => {
    const { source, attempts } = fakeStrap();
    const { timers, pending, fire } = fakeTimers();
    const statuses: string[] = [];
    startStrapLink({
      source,
      strapId: 'AA:BB',
      timers,
      onStatus: (status) => statuses.push(status)
    });
    attempts[0]!.reject(new Error('out of range'));
    await settle();
    expect(statuses).toEqual(['connecting', 'lost']);
    expect(pending.size).toBe(1);
    fire();
    expect(attempts).toHaveLength(2);
    attempts[1]!.resolve({ close: vi.fn() });
    await settle();
    attempts[1]!.onBpm(140);
    // The strap reports the drop twice; it is one drop.
    attempts[1]!.onLost();
    attempts[1]!.onLost();
    // A late reading from the dropped connection is ignored.
    attempts[1]!.onBpm(199);
    expect(pending.size).toBe(1);
    expect(statuses).toEqual(['connecting', 'lost', 'connecting', 'live', 'lost']);
    expect(STRAP_RETRY_MS).toBe(10_000);
  });

  it('lets go of the strap when the run stops, even mid-connect', async () => {
    const { source, attempts } = fakeStrap();
    const { timers, pending } = fakeTimers();
    const first = startStrapLink({ source, strapId: 'AA:BB', timers });
    attempts[0]!.resolve({ close: vi.fn() });
    await settle();
    first.stop();
    expect(attempts[0]!.close).toHaveBeenCalledTimes(1);

    const second = startStrapLink({ source, strapId: 'AA:BB', timers });
    second.stop();
    attempts[1]!.resolve({ close: vi.fn() });
    await settle();
    expect(attempts[1]!.close).toHaveBeenCalledTimes(1);

    const third = startStrapLink({ source, strapId: 'AA:BB', timers });
    attempts[2]!.reject(new Error('no strap'));
    await settle();
    expect(pending.size).toBe(1);
    third.stop();
    expect(pending.size).toBe(0);
  });
});
