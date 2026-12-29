import { describe, expect, it } from 'vitest';
import type { ProgressionSummary, WeeklyGoalResponse } from '@runsphere/contracts';
import {
  activeDaysPresentation,
  dashboardTiles,
  homeDateLabel,
  homeGreeting
} from './home-dashboard-model.js';

const goal: WeeklyGoalResponse = {
  weekStartsOn: '2026-09-07',
  activeMinutes: { goal: 150, actual: 1_240 },
  distanceMeters: { goal: 20_000, actual: 56_300 }
};

const progression = (overrides: Partial<ProgressionSummary> = {}): ProgressionSummary => ({
  totalXp: 1_240,
  questsCompleted: 0,
  achievements: [],
  ...overrides
});

describe('active days', () => {
  const week = (days: number, activeDates?: string[]) =>
    progression({
      weeklyConsistency: {
        periodStart: '2026-09-07',
        activeDays: days,
        ...(activeDates ? { activeDates } : {}),
        cappedActiveMinutes: 90,
        current: true
      }
    });
  // 01:00 on Friday 11 September in Kolkata, still Thursday in UTC.
  const friday = new Date('2026-09-10T19:30:00.000Z');

  it('marks the days that were active, and today, by their letter', () => {
    const card = activeDaysPresentation(week(2, ['2026-09-07', '2026-09-10']), friday)!;
    expect(card.label).toBe('2 active days');
    expect(card.days.map((day) => day.letter).join('')).toBe('MTWTFSS');
    expect(card.days.filter((day) => day.active).map((day) => day.index)).toEqual([0, 3]);
    expect(card.days.filter((day) => day.today).map((day) => day.index)).toEqual([4]);
    expect(card.days.map((day) => day.date)).toEqual([7, 8, 9, 10, 11, 12, 13]);
    expect(card.accessibilityLabel).toBe('2 of 7 days active this week: Monday, Thursday.');
  });

  it('names no day when an older server sends only a count', () => {
    const card = activeDaysPresentation(week(3), friday)!;
    expect(card.days.filter((day) => day.active)).toHaveLength(3);
    expect(card.days.every((day) => day.letter === undefined && !day.today)).toBe(true);
    expect(card.accessibilityLabel).toBe('3 of 7 days active this week.');
  });

  it('reads well for no days and for one, and clamps a count outside the week', () => {
    expect(activeDaysPresentation(week(0, []), friday)).toMatchObject({
      label: '0 active days',
      accessibilityLabel: '0 of 7 days active this week.'
    });
    expect(activeDaysPresentation(week(1), friday)?.label).toBe('1 active day');
    expect(activeDaysPresentation(week(99), friday)?.label).toBe('7 active days');
  });

  it('shows nothing when the server sent no weekly card', () => {
    expect(activeDaysPresentation(progression(), friday)).toBeUndefined();
    expect(activeDaysPresentation(undefined, friday)).toBeUndefined();
  });
});

describe('dashboard tiles', () => {
  it('reports the server figures with grouped thousands', () => {
    const tiles = dashboardTiles(goal);
    expect(tiles.map((tile) => tile.key)).toEqual(['distance', 'active-minutes']);
    expect(tiles.find((tile) => tile.key === 'distance')?.value).toBe('56.3');
    expect(tiles.find((tile) => tile.key === 'active-minutes')?.value).toBe('1,240');
  });

  it('omits a tile rather than reporting zero for a source that has not loaded', () => {
    expect(dashboardTiles(undefined)).toEqual([]);
    expect(dashboardTiles(goal).map((tile) => tile.key)).toEqual(['distance', 'active-minutes']);
  });

  it('never presents a figure the product does not measure', () => {
    const labels = dashboardTiles(goal).map((tile) => tile.label);
    for (const absent of ['CALORIES', 'KCAL', 'STREAK', 'ZONES CAPTURED', 'RUNS'])
      expect(labels).not.toContain(absent);
  });
});

describe('Home header', () => {
  it('names the India day, even when it is still yesterday in UTC', () => {
    expect(homeDateLabel(new Date('2026-12-28T19:00:00Z'))).toBe('Tuesday, 29 December');
  });

  it('greets by first name only, and makes none up', () => {
    expect(homeGreeting('  Maya  Chen ')).toBe('Hi, Maya');
    expect(homeGreeting(undefined)).toBe('Hi');
    expect(homeGreeting('  ')).toBe('Hi');
  });
});
