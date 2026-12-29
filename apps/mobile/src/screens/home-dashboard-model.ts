import type { ProgressionSummary, WeeklyGoalResponse } from '@runsphere/contracts';
import { guidanceDay } from '../loop-guidance';

/**
 * Presentation for the Home dashboard: the week's active days and the weekly
 * summary tiles.
 *
 * Every number here is copied from a server response. Two absences are
 * deliberate rather than oversights:
 *
 * - **No day streak.** There is no consecutive-day count anywhere in the API,
 *   and a "12 day streak" would be invented, so the card shows this week's
 *   active days instead.
 * - **No calories.** Nothing in the product measures energy, and a figure
 *   derived from distance would be a guess presented as a measurement.
 *
 * `questsCompleted` is also kept out, for the reason `home-progression-model`
 * gives: `/v1/progression` still answers a hardcoded `0`.
 */
/** Grouped thousands without Intl, so Hermes builds format identically to tests. */
const grouped = (value: number): string =>
  Math.trunc(Math.max(0, value))
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ',');

export interface ActiveDay {
  readonly index: number;
  readonly active: boolean;
  /** Monday's "M". Absent when the server only sent a count. */
  readonly letter?: string;
  readonly today?: boolean;
  /** Day of the month, for the week strip. Absent with the letter. */
  readonly date?: number;
}

export interface ActiveDaysPresentation {
  readonly count: number;
  /** "3 active days" */
  readonly label: string;
  readonly days: readonly ActiveDay[];
  readonly accessibilityLabel: string;
}

const WEEK = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December'
];

/** "Tuesday, 29 December", on the same India day the week strip marks. */
export const homeDateLabel = (now: Date): string => {
  const date = new Date(`${guidanceDay(now)}T00:00:00.000Z`);
  return `${WEEK[(date.getUTCDay() + 6) % 7]}, ${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]}`;
};

/** "Hi, Maya". Just "Hi" until the profile loads, never a made-up name. */
export const homeGreeting = (displayName: string | undefined): string => {
  const first = displayName?.trim().split(/\s+/)[0];
  return first ? `Hi, ${first}` : 'Hi';
};

const dayAfter = (date: string, days: number): string =>
  new Date(Date.parse(`${date}T00:00:00.000Z`) + days * 86_400_000).toISOString().slice(0, 10);

/**
 * This week's days, Monday first (ADR-0006). Older servers send only a count;
 * then the first days fill up without letters, since nobody knows which.
 */
export const activeDaysPresentation = (
  summary: ProgressionSummary | undefined,
  now: Date
): ActiveDaysPresentation | undefined => {
  const consistency = summary?.weeklyConsistency;
  if (!consistency) return undefined;
  const count = Math.max(0, Math.min(WEEK.length, consistency.activeDays));
  const label = `${count} ${count === 1 ? 'active day' : 'active days'}`;
  const spoken = `${count} of ${WEEK.length} days active this week`;
  const { activeDates, periodStart } = consistency;
  if (!activeDates)
    return {
      count,
      label,
      days: WEEK.map((_, index) => ({ index, active: index < count })),
      accessibilityLabel: `${spoken}.`
    };
  const today = guidanceDay(now);
  const days = WEEK.map((name, index) => {
    const date = dayAfter(periodStart, index);
    return {
      index,
      letter: name.slice(0, 1),
      active: activeDates.includes(date),
      today: date === today,
      date: Number(date.slice(8))
    };
  });
  const names = days.filter((day) => day.active).map((day) => WEEK[day.index]);
  return {
    count,
    label,
    days,
    accessibilityLabel: names.length ? `${spoken}: ${names.join(', ')}.` : `${spoken}.`
  };
};

/** A tile in the weekly summary grid. */
export interface DashboardTile {
  readonly key: 'distance' | 'active-minutes';
  readonly label: string;
  readonly value: string;
  readonly suffix?: string;
}

/**
 * The tiles whose values are known. A tile is omitted rather than zeroed when
 * its source has not loaded, so the grid never reports 0 km for "still
 * loading".
 */
export const dashboardTiles = (goal: WeeklyGoalResponse | undefined): readonly DashboardTile[] => {
  const tiles: DashboardTile[] = [];
  if (goal)
    tiles.push(
      {
        key: 'distance',
        label: 'Distance',
        value: (goal.distanceMeters.actual / 1000).toFixed(1),
        suffix: 'km'
      },
      {
        key: 'active-minutes',
        label: 'Active time',
        value: grouped(goal.activeMinutes.actual),
        suffix: 'min'
      }
    );
  return tiles;
};
