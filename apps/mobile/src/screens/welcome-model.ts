import type { CrewCharacter } from '../crew';

/**
 * The two welcome steps before sign-up: pick a runner, then close a practice
 * loop and see it claimed. Nothing here is sent anywhere until the account
 * exists, and the practice loop is a drawing, not a claim.
 */
export interface WelcomeState {
  readonly step: 'runner' | 'loop';
  /** The practice loop has been closed. */
  readonly claimed: boolean;
  /** Set once the runner confirms a pick. */
  readonly crew?: CrewCharacter;
}

export const initialWelcomeState: WelcomeState = { step: 'runner', claimed: false };

export const WELCOME_COPY = {
  runner: { title: 'Pick your runner', bubble: 'Hey, I’m\nRho!' },
  loop: {
    title: 'Try your first claim',
    bubble: 'Now close\nthe loop.',
    caption: 'Drag the dot to the start'
  },
  claimed: {
    title: 'That’s how you claim',
    bubble: 'Nice one!',
    caption: 'Next time, run it for real.'
  }
} as const;

export interface Point {
  readonly x: number;
  readonly y: number;
}

/** The practice map, in drawing units. */
export const LOOP_MAP = { width: 320, height: 230 } as const;
export const LOOP_START: Point = { x: 112, y: 48 };
export const LOOP_END: Point = { x: 216, y: 42 };
/** The run so far, from the start round to where the dot waits. */
export const LOOP_POINTS: readonly Point[] = [
  LOOP_START,
  { x: 78, y: 58 },
  { x: 42, y: 156 },
  { x: 82, y: 196 },
  { x: 248, y: 198 },
  { x: 272, y: 164 },
  { x: 262, y: 82 },
  LOOP_END
];
export const LOOP_STREETS =
  'M-10 90L330 20M-10 170L330 120M-10 222L330 196M60 -10L20 240M150 -10L128 240M232 -10L246 240M300 -10L314 240M128 100L246 80';

export const pathThrough = (points: readonly Point[]): string =>
  points.map(({ x, y }, index) => `${index ? 'L' : 'M'}${x} ${y}`).join(' ');

/** How close to the start counts as closed: about a fingertip. */
const CLOSE_WITHIN = 28;
/** Less movement than this is a tap, which also closes the loop. */
const TAP_WITHIN = 6;

const clamp = (value: number, max: number) => Math.max(0, Math.min(max, value));

/** Where the dot is after a drag of `dx`, `dy` screen points at this scale. */
export const dragDot = (dx: number, dy: number, scale: number): Point => ({
  x: clamp(LOOP_END.x + dx / scale, LOOP_MAP.width),
  y: clamp(LOOP_END.y + dy / scale, LOOP_MAP.height)
});

export const closesLoop = (dot: Point): boolean =>
  Math.hypot(dot.x - LOOP_START.x, dot.y - LOOP_START.y) <= CLOSE_WITHIN;

/** A tap closes the loop too, for anyone who can't or doesn't want to drag. */
export const isTap = (dx: number, dy: number): boolean => Math.hypot(dx, dy) < TAP_WITHIN;

const inside = ({ x, y }: Point): boolean => {
  let odd = false;
  LOOP_POINTS.forEach((a, index) => {
    const b = LOOP_POINTS[(index + 1) % LOOP_POINTS.length]!;
    if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) odd = !odd;
  });
  return odd;
};

const HEX = 15;

/** Outlines of the hexagons that fit whole inside the closed loop. */
export const claimedCells = (): string[] => {
  const half = (Math.sqrt(3) * HEX) / 2;
  const corners = [0, 60, 120, 180, 240, 300].map((degrees) => {
    const angle = (degrees * Math.PI) / 180;
    return { x: Math.cos(angle) * HEX, y: Math.sin(angle) * HEX };
  });
  const cells: string[] = [];
  for (let column = 0; column * HEX * 1.5 <= LOOP_MAP.width; column += 1)
    for (let row = 0; row * half * 2 <= LOOP_MAP.height; row += 1) {
      const centre = { x: column * HEX * 1.5, y: row * half * 2 + (column % 2) * half };
      const points = corners.map((corner) => ({
        x: Math.round((centre.x + corner.x) * 10) / 10,
        y: Math.round((centre.y + corner.y) * 10) / 10
      }));
      if (points.every(inside)) cells.push(`${pathThrough(points)}Z`);
    }
  return cells;
};
