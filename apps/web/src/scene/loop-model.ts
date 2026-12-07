/**
 * The geometry behind the hero: a hex neighbourhood, one running loop, and which cells it
 * encloses. Shared by the WebGL scene and the still poster, so both show the same claim.
 * Invented ground, never a real runner's route.
 */
export interface Point {
  readonly x: number;
  readonly z: number;
}

export interface Cell extends Point {
  readonly key: string;
  readonly inside: boolean;
  /** 0–1: how far round the claim ripple reaches before this cell moves. */
  readonly delay: number;
  /** Resting block height, so unclaimed ground reads as a neighbourhood. */
  readonly height: number;
}

export const HEX_RADIUS = 1;
export const GRID_RINGS = 8;
const LOOP_RADIUS = 6.2;
/** Share of the story spent running, before the loop closes. */
export const CLOSE_AT = 0.58;
const CLAIM_FROM = 0.7;

export const loopPoint = (t: number): Point => {
  const angle = t * Math.PI * 2 - Math.PI / 2;
  const radius = LOOP_RADIUS * (1 + 0.13 * Math.sin(3 * angle) + 0.07 * Math.cos(5 * angle));
  return { x: Math.cos(angle) * radius * 1.08, z: Math.sin(angle) * radius * 0.92 };
};

export const loopPoints = (count = 160): Point[] =>
  Array.from({ length: count }, (_, i) => loopPoint(i / count));

export const insidePolygon = (point: Point, polygon: readonly Point[]): boolean => {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[i]!;
    const b = polygon[j]!;
    if (
      a.z > point.z !== b.z > point.z &&
      point.x < ((b.x - a.x) * (point.z - a.z)) / (b.z - a.z) + a.x
    )
      inside = !inside;
  }
  return inside;
};

/** Stable noise, so the neighbourhood looks the same on every visit. */
const noise = (q: number, r: number): number => {
  const value = Math.sin(q * 127.1 + r * 311.7) * 43758.5453;
  return value - Math.floor(value);
};

export const buildCells = (): Cell[] => {
  const loop = loopPoints();
  const start = loopPoint(0);
  const cells: Cell[] = [];
  for (let q = -GRID_RINGS; q <= GRID_RINGS; q += 1)
    for (let r = -GRID_RINGS; r <= GRID_RINGS; r += 1) {
      if (Math.abs(q + r) > GRID_RINGS) continue;
      const x = HEX_RADIUS * 1.5 * q;
      const z = HEX_RADIUS * Math.sqrt(3) * (r + q / 2);
      const inside = insidePolygon({ x, z }, loop);
      const roll = noise(q, r);
      // Blocks beside the route stay low, or they would hide the runner from the camera.
      const clear = Math.min(...loop.map((point) => Math.hypot(point.x - x, point.z - z))) > 2.6;
      cells.push({
        key: `${q}:${r}`,
        x,
        z,
        inside,
        delay: Math.min(1, Math.hypot(x - start.x, z - start.z) / (LOOP_RADIUS * 2.2)),
        height: inside ? 0.28 : 0.2 + (clear && roll > 0.8 ? roll * 1.2 : roll * 0.3)
      });
    }
  return cells;
};

const clamp = (value: number): number => Math.min(1, Math.max(0, value));
const smooth = (value: number): number => {
  const t = clamp(value);
  return t * t * (3 - 2 * t);
};

export interface Story {
  /** 0–1 of the loop run so far. */
  readonly drawn: number;
  readonly closed: boolean;
  /** 0–1 of the claim ripple. */
  readonly claim: number;
}

export const storyAt = (progress: number): Story => ({
  drawn: clamp(progress / CLOSE_AT),
  closed: progress >= CLOSE_AT,
  claim: clamp((progress - CLAIM_FROM) / (1 - CLAIM_FROM))
});

export const cellLift = (claim: number, delay: number): number => smooth((claim - delay * 0.5) * 2);

export type StepName = 'run' | 'close' | 'claim';

export const stepAt = (progress: number): StepName =>
  progress < CLOSE_AT - 0.12 ? 'run' : progress < CLAIM_FROM + 0.04 ? 'close' : 'claim';

/** The hero plays on its own: six seconds of story, then a pause on the claimed ground. */
export const autoProgress = (seconds: number): number => clamp((seconds % 9) / 6);
