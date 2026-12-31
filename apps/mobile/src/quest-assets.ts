import type { ImageSourcePropType } from 'react-native';
import garden from '../assets/quests/backdrop-garden.jpg';
import ocean from '../assets/quests/backdrop-ocean.jpg';
import sunset from '../assets/quests/backdrop-sunset.jpg';
import violet from '../assets/quests/backdrop-violet.jpg';
import type { QuestBackdrop } from './screens/quest-list-model';

/** For quests without a picture of their own. Kept dark at the right, where the mascot stands. */
export const questBackdropArt: Readonly<Record<QuestBackdrop, ImageSourcePropType>> = {
  violet,
  ocean,
  sunset,
  garden
};
