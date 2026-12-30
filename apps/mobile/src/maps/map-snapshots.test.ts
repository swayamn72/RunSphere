import type { StyleSpecification } from '@maplibre/maplibre-react-native';
import type { TerritoryClaim } from '@runsphere/contracts';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const createImage = vi.hoisted(() => vi.fn<(options: object) => Promise<string>>());
vi.mock('@maplibre/maplibre-react-native', () => ({ StaticMapImageManager: { createImage } }));

const { cachedSnapshot, resetSnapshots, takeSnapshot } = await import('./map-snapshots.js');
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
    done[0]!('file://a');
    expect(await first).toBe('file://a');
    await vi.waitFor(() => expect(createImage).toHaveBeenCalledTimes(2));
    done[1]!('file://b');
    await second;
    expect(cachedSnapshot('a')).toBe('file://a');
    expect(await takeSnapshot('a', style, camera)).toBe('file://a');
    expect(createImage).toHaveBeenCalledTimes(2);
  });

  it('gives up on one that never answers, so the next still gets its turn', async () => {
    createImage.mockImplementationOnce(() => new Promise(() => undefined));
    createImage.mockRejectedValueOnce(new Error('no renderer'));
    createImage.mockResolvedValueOnce('file://c');
    const results = ['a', 'b', 'c'].map((key) => takeSnapshot(key, style, camera, 5));
    expect(await Promise.all(results)).toEqual([undefined, undefined, 'file://c']);
    expect(cachedSnapshot('a')).toBeUndefined();
  });
});
