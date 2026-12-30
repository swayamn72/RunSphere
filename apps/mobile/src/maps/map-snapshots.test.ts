import type { StyleSpecification } from '@maplibre/maplibre-react-native';
import type { TerritoryClaim } from '@runsphere/contracts';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const createImage = vi.hoisted(() => vi.fn<(options: object) => Promise<string>>());
vi.mock('@maplibre/maplibre-react-native', () => ({ StaticMapImageManager: { createImage } }));

const { cachedSnapshot, clearSnapshots, resetSnapshots, SNAPSHOT_CACHE_BYTES, takeSnapshot } =
  await import('./map-snapshots.js');
const { boundsOf, cameraFor, styleWithGround } = await import('./map-snapshot-model.js');

const style = {
  version: 8,
  sources: {},
  layers: [
    { id: 'road', type: 'line' },
    { id: 'name', type: 'symbol' }
  ]
} as unknown as StyleSpecification;
const camera = { center: [0, 0] as [number, number], zoom: 12, pitch: 0, width: 60, height: 60 };
const png = (data: string) => `data:image/png;base64,${data}`;

describe('the camera for a still map', () => {
  const size = { width: 300, height: 200 };
  const middle = { x: 0.5, y: 0.5, width: 1, height: 1 };

  it('centres the ground, and slides it into the clear part of the card', () => {
    const bounds = boundsOf([
      [10, 10],
      [10.01, 10.01]
    ])!;
    const centred = cameraFor(bounds, size, middle);
    expect(centred.center[0]).toBeCloseTo(10.005);
    expect(centred.center[1]).toBeCloseTo(10.005);
    // Ground on the right and high up means looking left of it and below it.
    const beside = cameraFor(bounds, size, { x: 0.75, y: 0.3, width: 0.4, height: 0.4 }, 45);
    expect(beside.center[0]).toBeLessThan(10.005);
    expect(beside.center[1]).toBeLessThan(10.005);
    expect(beside.zoom).toBeLessThan(centred.zoom);
  });

  it('stays between street and city level', () => {
    expect(cameraFor([10, 10, 10, 10], size, middle).zoom).toBeLessThanOrEqual(16);
    expect(cameraFor([0, 0, 90, 60], size, middle).zoom).toBe(10);
  });
});

describe('ground on a still map', () => {
  it('goes over the streets and under the names, and leaves the shared style alone', () => {
    const claims = [
      {
        id: 'a',
        owner: { isSelf: true },
        boundary: [
          [0, 0],
          [1, 0],
          [1, 1]
        ]
      }
    ] as unknown as TerritoryClaim[];
    const drawn = styleWithGround(style, claims, 'red');
    expect(drawn.layers.map(({ id }) => id)).toEqual([
      'road',
      'ground-fill',
      'ground-line',
      'name'
    ]);
    expect(style.layers).toHaveLength(2);
    expect(styleWithGround(style, [], 'red')).toBe(style);
  });
});

describe('taking the picture', () => {
  beforeEach(() => {
    resetSnapshots();
    createImage.mockReset();
  });

  it('takes one at a time and keeps what it took', async () => {
    const done: ((uri: string) => void)[] = [];
    createImage.mockImplementation(() => new Promise((resolve) => done.push(resolve)));
    const first = takeSnapshot('a', style, camera);
    const second = takeSnapshot('b', style, camera);
    await vi.waitFor(() => expect(createImage).toHaveBeenCalledTimes(1));
    done[0]!(png('a'));
    expect(await first).toBe(png('a'));
    await vi.waitFor(() => expect(createImage).toHaveBeenCalledTimes(2));
    done[1]!(png('b'));
    await second;
    expect(cachedSnapshot('a')).toBe(png('a'));
    expect(await takeSnapshot('a', style, camera)).toBe(png('a'));
    expect(createImage).toHaveBeenCalledTimes(2);
  });

  it('asks for base64, and makes bare base64 something an image can show', async () => {
    createImage.mockResolvedValueOnce('abc');
    expect(await takeSnapshot('a', style, camera)).toBe(png('abc'));
    expect(createImage).toHaveBeenCalledWith(expect.objectContaining({ output: 'base64' }));
  });

  it('moves on to the next after one fails', async () => {
    createImage.mockRejectedValueOnce(new Error('no renderer'));
    createImage.mockResolvedValueOnce(png('b'));
    const results = ['a', 'b'].map((key) => takeSnapshot(key, style, camera));
    expect(await Promise.all(results)).toEqual([undefined, png('b')]);
  });

  it('never overlaps one that timed out, and recovers once it ends', async () => {
    let finish!: (uri: string) => void;
    createImage.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)));
    createImage.mockResolvedValue(png('new'));
    const first = takeSnapshot('a', style, camera, 5);
    // A long timeout: these must not wait for one of their own.
    const others = ['b', 'c'].map((key) => takeSnapshot(key, style, camera, 60_000));
    expect(await Promise.all([first, ...others])).toEqual([undefined, undefined, undefined]);
    expect(createImage).toHaveBeenCalledTimes(1);

    finish(png('late'));
    await vi.waitFor(async () => expect(await takeSnapshot('b', style, camera)).toBe(png('new')));
    expect(cachedSnapshot('a')).toBeUndefined();
    expect(createImage).toHaveBeenCalledTimes(2);
  });

  it('skips one whose card has gone before its turn', async () => {
    let finish!: (uri: string) => void;
    createImage.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)));
    createImage.mockResolvedValueOnce(png('c'));
    let mounted = true;
    const first = takeSnapshot('a', style, camera);
    const gone = takeSnapshot('b', style, camera, undefined, () => mounted);
    const last = takeSnapshot('c', style, camera);
    await vi.waitFor(() => expect(createImage).toHaveBeenCalledTimes(1));
    mounted = false;
    finish(png('a'));
    expect(await Promise.all([first, gone, last])).toEqual([png('a'), undefined, png('c')]);
    expect(createImage).toHaveBeenCalledTimes(2);
  });

  it('drops kept, running and queued pictures on a clear, without overlapping', async () => {
    createImage.mockResolvedValueOnce(png('kept'));
    await takeSnapshot('kept', style, camera);
    let finish!: (uri: string) => void;
    createImage.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)));
    createImage.mockResolvedValueOnce(png('after'));
    const running = takeSnapshot('a', style, camera);
    const queued = takeSnapshot('b', style, camera);
    await vi.waitFor(() => expect(createImage).toHaveBeenCalledTimes(2));

    clearSnapshots();
    expect(cachedSnapshot('kept')).toBeUndefined();
    const after = takeSnapshot('a', style, camera);
    await Promise.resolve();
    expect(createImage).toHaveBeenCalledTimes(2);
    finish(png('before'));
    expect(await Promise.all([running, queued, after])).toEqual([
      undefined,
      undefined,
      png('after')
    ]);
    expect(cachedSnapshot('a')).toBe(png('after'));
    expect(createImage).toHaveBeenCalledTimes(3);
  });

  it('keeps to its memory limit, dropping the oldest first', async () => {
    const big = png('x'.repeat(Math.floor(SNAPSHOT_CACHE_BYTES * 0.4)));
    createImage.mockResolvedValue(big);
    for (const key of ['a', 'b', 'c']) await takeSnapshot(key, style, camera);
    expect(['a', 'b', 'c'].map((key) => Boolean(cachedSnapshot(key)))).toEqual([false, true, true]);

    // Too big to keep is still shown, and costs the others nothing.
    const huge = png('x'.repeat(SNAPSHOT_CACHE_BYTES));
    createImage.mockResolvedValue(huge);
    expect((await takeSnapshot('d', style, camera))?.length).toBe(huge.length);
    expect(cachedSnapshot('d')).toBeUndefined();
    expect(cachedSnapshot('c')).toBeDefined();
  });

  it('keeps 24 pictures at most', async () => {
    createImage.mockResolvedValue(png('small'));
    for (let index = 0; index < 25; index += 1) await takeSnapshot(`${index}`, style, camera);
    expect(cachedSnapshot('0')).toBeUndefined();
    expect(cachedSnapshot('1')).toBeDefined();
    expect(cachedSnapshot('24')).toBeDefined();
  });
});
