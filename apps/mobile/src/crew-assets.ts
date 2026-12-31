import type { ImageSourcePropType } from 'react-native';
import bram from '../assets/mascot/crew/bram.png';
import coda from '../assets/mascot/crew/coda.png';
import kavi from '../assets/mascot/crew/kavi.png';
import mira from '../assets/mascot/crew/mira.png';
import rho from '../assets/mascot/crew/rho.png';
import zuri from '../assets/mascot/crew/zuri.png';
import firstRun from '../assets/mascot/scenes/first-run.png';
import friends from '../assets/mascot/scenes/friends.png';
import nearby from '../assets/mascot/scenes/nearby.png';
import podium from '../assets/mascot/scenes/podium.png';
import rhoSitting from '../assets/mascot/scenes/rho-sitting.png';
import type { CrewCharacter } from './crew';

export interface CrewArt {
  readonly source: ImageSourcePropType;
  /** Middle of the face, as a fraction of the square picture, for round crops. */
  readonly face: { readonly x: number; readonly y: number };
}

/** One transparent square picture per mascot, used in both themes. */
export const crewArt: Readonly<Record<CrewCharacter, CrewArt>> = {
  rho: { source: rho, face: { x: 0.46, y: 0.38 } },
  mira: { source: mira, face: { x: 0.5, y: 0.38 } },
  coda: { source: coda, face: { x: 0.47, y: 0.42 } },
  bram: { source: bram, face: { x: 0.44, y: 0.45 } },
  zuri: { source: zuri, face: { x: 0.46, y: 0.4 } },
  kavi: { source: kavi, face: { x: 0.48, y: 0.41 } }
};

/** Wider pictures of the crew doing something, for empty places and invitations. */
export const crewScenes = {
  firstRun,
  friends,
  nearby,
  podium
} satisfies Record<string, ImageSourcePropType>;
export type CrewScene = keyof typeof crewScenes;

/**
 * Rho sitting on an edge that isn't in the picture. `seat` is how far down the
 * square that edge is: put it on the top of a card and the legs hang over.
 */
export const seatedRho = { source: rhoSitting, seat: 0.754 } as const;
