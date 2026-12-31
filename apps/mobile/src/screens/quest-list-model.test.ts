import type { MyQuest, QuestSummary } from '@runsphere/contracts';
import { describe, expect, it } from 'vitest';
import { questBadge, questCards, questFacts, questLooks } from './quest-list-model';

const quest = (id: string, extra: Partial<QuestSummary> = {}): QuestSummary => ({
  id,
  title: `Quest ${id}`,
  distanceMeters: 2000,
  estimatedActiveMinutes: 14,
  accessibility: 'step-free',
  openHours: { timezone: 'Asia/Kolkata', schedule: 'Daily', status: 'open' },
  checkpointCount: 3,
  ...extra
});
const hours = (status: 'open' | 'limited' | 'closed') => ({
  openHours: { timezone: 'Asia/Kolkata', schedule: 'Daily', status }
});
const mine = (questId: string, status: MyQuest['status']): MyQuest => ({
  questId,
  title: questId,
  status,
  acceptedAt: '2027-01-01T00:00:00.000Z'
});

describe('quest looks', () => {
  const catalog = Array.from({ length: 9 }, (_, index) => quest(`q${index}`));

  it('gives neighbours different mascots and backdrops', () => {
    const looks = questLooks(catalog);
    for (let index = 1; index < catalog.length; index += 1) {
      const [above, below] = [catalog[index - 1]!, catalog[index]!].map(({ id }) => looks.get(id)!);
      expect(above!.mascot).not.toBe(below!.mascot);
      expect(above!.backdrop).not.toBe(below!.backdrop);
    }
  });

  it('keeps every look when a new quest is published', () => {
    const before = questLooks(catalog);
    const after = questLooks([quest('new'), ...catalog]);
    for (const { id } of catalog) expect(after.get(id)).toEqual(before.get(id));
  });

  it('uses staff’s mascot, avoids repeating it next door, and ignores one it doesn’t know', () => {
    const looks = questLooks([
      quest('c', { mascot: 'someone-new' as never }),
      quest('b'),
      quest('a', { mascot: 'rho' })
    ]);
    expect(looks.get('a')!.mascot).toBe('rho');
    expect(looks.get('b')!.mascot).toBe('mira');
    expect(looks.get('c')!.mascot).toBe('coda');
  });
});

describe('quest cards', () => {
  it('shows one badge: your progress first, then what limits the quest', () => {
    const timed = quest('t', { timeLimitMinutes: 30, ...hours('closed') });
    expect(questBadge(timed, 'taken')).toEqual({ label: 'You’re on it' });
    expect(questBadge(timed, 'done')).toEqual({ label: 'Done', icon: 'check' });
    expect(questBadge(timed, 'not-taken')).toEqual({ label: 'Closed now' });
    expect(questBadge(quest('t', { timeLimitMinutes: 30 }), 'not-taken')).toEqual({
      label: 'Finish in 30 min',
      icon: 'timer'
    });
    expect(questBadge(quest('l', hours('limited')), 'not-taken')).toEqual({
      label: 'Limited hours'
    });
    expect(questBadge(quest('o'), 'not-taken')).toBeUndefined();
  });

  it('says how far and how many stops', () => {
    expect(questFacts(quest('a'))).toBe('2.0 km · 3 stops');
    expect(questFacts(quest('a', { checkpointCount: 1 }))).toBe('2.0 km · 1 stop');
  });

  it('puts the quest you’re on first and finished ones last', () => {
    const shown = [
      quest('done'),
      quest('shut', hours('closed')),
      quest('x'),
      quest('on'),
      quest('y')
    ];
    const cards = questCards(shown, questLooks(shown), [
      mine('on', 'accepted'),
      mine('done', 'completed')
    ]);
    expect(cards.map((card) => card.quest.id)).toEqual(['on', 'x', 'y', 'shut', 'done']);
    expect(cards[0]!.accessibilityLabel).toBe('Quest on, 2.0 km, 3 stops, You’re on it');
    expect(cards[1]!.accessibilityLabel).toBe('Quest x, 2.0 km, 3 stops');
  });
});
