import type { StyleSpecification } from '@maplibre/maplibre-react-native';
import type { TerritoryClaim } from '@runsphere/contracts';
import { claimFeatures } from '../screens/territory-claim-model';

type Position = readonly [number, number];
export type Bounds = readonly [west: number, south: number, east: number, north: number];

/** Where a still map looks. Sizes are in points, as the phone's snapshotter takes them. */
export interface SnapshotCamera {
  readonly center: [number, number];
  readonly zoom: number;
  readonly pitch: number;
  readonly width: number;
  readonly height: number;
}

/** MapLibre's world is 512 points wide at zoom 0. */
const WORLD = 512;
const mercatorY = (latitude: number) => {
  const sin = Math.sin((latitude * Math.PI) / 180);
  return 0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI);
};
const latitudeAt = (y: number) => (Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) * 180) / Math.PI;

export const boundsOf = (points: readonly Position[]): Bounds | undefined => {
  if (points.length === 0) return undefined;
  const east = points.map(([longitude]) => longitude);
  const north = points.map(([, latitude]) => latitude);
  return [Math.min(...east), Math.min(...north), Math.max(...east), Math.max(...north)];
};

/** Close enough to see blocks, far enough to know the place. */
const MAX_ZOOM = 15.6;
const MIN_ZOOM = 10;

/**
 * Fits `bounds` into the part of the picture given by `focus` (fractions of its
 * size), so the ground on Home's Turf card sits beside the score, not under it.
 */
export const cameraFor = (
  bounds: Bounds,
  size: { width: number; height: number },
  focus: { x: number; y: number; width: number; height: number },
  pitch = 0
): SnapshotCamera => {
  const [west, south, east, north] = bounds;
  const top = mercatorY(north);
  const bottom = mercatorY(south);
  const spanX = Math.max((east - west) / 360, 1e-9);
  const spanY = Math.max(bottom - top, 1e-9);
  const fit = Math.log2(
    Math.min(
      (size.width * focus.width) / (spanX * WORLD),
      (size.height * focus.height) / (spanY * WORLD)
    )
  );
  const zoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, fit));
  const scale = WORLD * 2 ** zoom;
  // Move the middle of the picture away from the ground by the same distance.
  const x = (west + east) / 720 + 0.5 - ((focus.x - 0.5) * size.width) / scale;
  // A tilted map squeezes distances up the screen.
  const lean = Math.cos((pitch * Math.PI) / 180);
  const y = (top + bottom) / 2 - ((focus.y - 0.5) * size.height) / (scale * lean);
  return { center: [(x - 0.5) * 360, latitudeAt(y)], zoom, pitch, ...size };
};

/** The map's own style with the runner's ground drawn in, for the snapshotter. */
export const styleWithGround = (
  style: StyleSpecification,
  claims: readonly TerritoryClaim[],
  colour: string
): StyleSpecification => {
  if (claims.length === 0) return style;
  // Under the names, over everything else.
  const firstLabel = style.layers.findIndex((layer) => layer.type === 'symbol');
  const at = firstLabel < 0 ? style.layers.length : firstLabel;
  return {
    ...style,
    sources: { ...style.sources, ground: { type: 'geojson', data: claimFeatures(claims) } },
    layers: [
      ...style.layers.slice(0, at),
      {
        id: 'ground-fill',
        type: 'fill',
        source: 'ground',
        paint: { 'fill-color': colour, 'fill-opacity': 0.4 }
      },
      {
        id: 'ground-line',
        type: 'line',
        source: 'ground',
        paint: { 'line-color': colour, 'line-width': 2.5 }
      },
      ...style.layers.slice(at)
    ]
  };
};
