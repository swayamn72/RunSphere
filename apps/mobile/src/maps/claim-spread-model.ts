import type { MultiPolygon, Polygon } from 'geojson';
import { motion } from '@runsphere/ui';

/** The colour takes this long to reach the edge, then settles to its usual strength. */
export const SPREAD_MS = motion.slow * 2.75;
export const SPREAD_SETTLE_MS = motion.slow;
/** 25 redraws a second of one small shape; the rest of the map isn't touched. */
export const SPREAD_STEP_MS = 40;

/** Quick at the centre, gentle at the edge. */
export const spreadProgress = (elapsedMs: number): number => {
  const time = Math.min(1, Math.max(0, elapsedMs / SPREAD_MS));
  return 1 - (1 - time) ** 3;
};

/** The ground drawn at `progress` of its size around its centre; 1 is the ground itself. */
export const spreadGeometry = <T extends Polygon | MultiPolygon>(
  geometry: T,
  centre: readonly [number, number],
  progress: number
): T => {
  if (progress >= 1) return geometry;
  const ring = (points: readonly (readonly number[])[]) =>
    points.map((point) => [
      centre[0] + (point[0]! - centre[0]) * progress,
      centre[1] + (point[1]! - centre[1]) * progress
    ]);
  return {
    ...geometry,
    coordinates:
      geometry.type === 'Polygon'
        ? geometry.coordinates.map(ring)
        : geometry.coordinates.map((polygon) => polygon.map(ring))
  };
};
