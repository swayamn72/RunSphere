import type { MyQuest, QuestSummary } from '@runsphere/contracts';
import { crewCharacters, type CrewCharacter } from '../crew';
import { progressFor, type QuestProgress } from './quest-progress-model';

/** The app's own pictures, for quests staff haven't given one (ADR-0037). */
export const questBackdrops = ['violet', 'ocean', 'sunset', 'garden'] as const;
export type QuestBackdrop = (typeof questBackdrops)[number];

export interface QuestLook {
  readonly mascot: CrewCharacter;
  readonly backdrop: QuestBackdrop;
}

/**
 * Who stands on each card, and the backdrop for a quest without a picture.
 *
 * Staff's choice of mascot wins. The rest take turns, so neighbours differ. It
 * is worked out for the whole catalogue, oldest quest first: filtering the list
 * or publishing a new quest never changes the look of the others. A mascot from
 * a newer version of TURFR counts as not chosen.
 */
export const questLooks = (catalog: readonly QuestSummary[]): ReadonlyMap<string, QuestLook> => {
  const looks = new Map<string, QuestLook>();
  let turn = 0;
  let previous: CrewCharacter | undefined;
  // The catalogue arrives newest first.
  [...catalog].reverse().forEach((quest, index) => {
    const chosen = crewCharacters.find((character) => character === quest.mascot);
    if (!chosen && crewCharacters[turn % crewCharacters.length] === previous) turn += 1;
    const mascot = chosen ?? crewCharacters[turn++ % crewCharacters.length]!;
    looks.set(quest.id, { mascot, backdrop: questBackdrops[index % questBackdrops.length]! });
    previous = mascot;
  });
  return looks;
};

export interface QuestBadge {
  readonly label: string;
  readonly icon?: 'check' | 'timer';
}

/** The one thing worth knowing before opening a quest. */
export const questBadge = (
  quest: QuestSummary,
  progress: QuestProgress
): QuestBadge | undefined => {
  if (progress === 'taken') return { label: 'You’re on it' };
  if (progress === 'done') return { label: 'Done', icon: 'check' };
  if (quest.openHours.status === 'closed') return { label: 'Closed now' };
  if (quest.timeLimitMinutes)
    return { label: `Finish in ${quest.timeLimitMinutes} min`, icon: 'timer' };
  if (quest.openHours.status === 'limited') return { label: 'Limited hours' };
  return undefined;
};

export const questFacts = (quest: QuestSummary): string =>
  `${(quest.distanceMeters / 1000).toFixed(1)} km · ${quest.checkpointCount} ${
    quest.checkpointCount === 1 ? 'stop' : 'stops'
  }`;

export interface QuestCard extends QuestLook {
  readonly quest: QuestSummary;
  readonly progress: QuestProgress;
  readonly badge: QuestBadge | undefined;
  readonly facts: string;
  readonly accessibilityLabel: string;
}

const rank = (card: QuestCard): number =>
  card.progress === 'taken'
    ? 0
    : card.progress === 'done'
      ? 3
      : card.quest.openHours.status === 'closed'
        ? 2
        : 1;

/** The quest you're on first, then ones you can run, then closed ones, then finished ones. */
export const questCards = (
  shown: readonly QuestSummary[],
  looks: ReadonlyMap<string, QuestLook>,
  mine: readonly MyQuest[]
): readonly QuestCard[] =>
  shown
    .map((quest) => {
      const progress = progressFor(quest.id, mine);
      const badge = questBadge(quest, progress);
      const facts = questFacts(quest);
      return {
        ...(looks.get(quest.id) ?? { mascot: 'rho', backdrop: 'violet' }),
        quest,
        progress,
        badge,
        facts,
        accessibilityLabel: [quest.title, facts.replace(' · ', ', '), badge?.label]
          .filter(Boolean)
          .join(', ')
      } satisfies QuestCard;
    })
    // `sort` keeps the catalogue's order within each group.
    .sort((a, b) => rank(a) - rank(b));
