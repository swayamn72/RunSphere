import type { ProgressionSummary, QuestSummary, WeeklyGoalResponse } from '@runsphere/contracts';
import { AuthFailure } from '../auth-failure';

export type HomeRemoteState =
  'loading' | 'ready' | 'empty' | 'offline' | 'error' | 'configuration' | 'session-expired';

export interface WeeklyGoalMetric {
  readonly label: 'Active minutes' | 'Distance';
  readonly actual: string;
  readonly goal: string;
  readonly progress: number;
}

const goalProgress = (actual: number, goal: number): number =>
  Math.min(100, Math.round((actual / goal) * 100));

/** One column under the week's total. No `progress` means the runner set no goal for it. */
export interface WeekMeasure {
  readonly key: 'time' | 'distance' | 'days';
  readonly label: string;
  readonly value: string;
  /** "/120 min" with a goal, " min" without. */
  readonly rest: string;
  readonly progress?: number;
  readonly accessibilityLabel: string;
}

const kilometres = (metres: number) => (metres / 1000).toFixed(1).replace(/\.0$/, '');

const measure = (
  key: WeekMeasure['key'],
  label: string,
  unit: string,
  actual: number,
  goal: number | undefined,
  format: (value: number) => string = String
): WeekMeasure => ({
  key,
  label,
  value: format(actual),
  rest: goal ? `/${format(goal)}${unit && ` ${unit}`}` : unit && ` ${unit}`,
  ...(goal ? { progress: goalProgress(actual, goal) } : {}),
  accessibilityLabel: goal
    ? `${label}, ${format(actual)} of ${format(goal)} ${unit}`.trim()
    : `${label}, ${format(actual)} ${unit}`.trim()
});

/** Time, distance and days this week, each only once its number is known. */
export const weekMeasures = (
  goal: WeeklyGoalResponse | undefined,
  consistency: ProgressionSummary['weeklyConsistency']
): readonly WeekMeasure[] => [
  ...(goal
    ? [
        measure('time', 'Time', 'min', goal.activeMinutes.actual, goal.activeMinutes.goal),
        measure(
          'distance',
          'Distance',
          'km',
          goal.distanceMeters.actual,
          goal.distanceMeters.goal,
          kilometres
        )
      ]
    : []),
  ...(consistency
    ? [measure('days', 'Days', '', consistency.activeDays, consistency.goalActiveDays)]
    : [])
];

/** Nothing run yet this week, once the server has said so. */
export const isQuietWeek = (
  goal: WeeklyGoalResponse | undefined,
  consistency: ProgressionSummary['weeklyConsistency']
): boolean =>
  Boolean(goal) &&
  !goal!.activeMinutes.actual &&
  !goal!.distanceMeters.actual &&
  !consistency?.activeDays;

export interface EmptyCopy {
  readonly title: string;
  readonly detail: string;
}

/** What the week card says in place of a row of zeros (ADR-0030). */
export const quietWeekCopy = (firstRun: boolean, goalLeft: string | undefined): EmptyCopy =>
  firstRun
    ? {
        title: 'Your first run starts here',
        detail: 'Any distance counts. Your time, distance and days show up here.'
      }
    : {
        title: 'A fresh week',
        detail: goalLeft ? `${goalLeft}. Any run counts.` : 'Any run counts, even a short one.'
      };

/** What the Turf card says to a runner holding no ground. */
export const noGroundCopy = (state: {
  firstRun: boolean;
  lost: boolean;
  loopWaiting: boolean;
}): EmptyCopy => {
  if (state.loopWaiting)
    return { title: 'Your loop is ready', detail: 'Claim it to put it on the map.' };
  if (state.firstRun)
    return {
      title: 'Claim your first loop',
      detail: 'Finish where you started, and the ground inside is yours.'
    };
  return state.lost
    ? { title: 'No ground right now', detail: 'Run a loop to win some back.' }
    : { title: 'No ground yet this month', detail: 'Run a loop to claim some.' };
};

/** "42 min to your goal", for the goal the ring shows. */
export const goalLeftLabel = (goal: WeeklyGoalResponse | undefined): string | undefined => {
  if (!goal) return undefined;
  const { activeMinutes, distanceMeters } = goal;
  const left = activeMinutes.goal
    ? activeMinutes.goal - activeMinutes.actual
    : distanceMeters.goal
      ? distanceMeters.goal - distanceMeters.actual
      : undefined;
  if (left === undefined) return undefined;
  if (left <= 0) return 'Goal reached';
  // Never "0 km to go": round what is left up.
  return activeMinutes.goal
    ? `${Math.ceil(left)} min to your goal`
    : `${kilometres(Math.ceil(left / 100) * 100)} km to your goal`;
};

/** Only configured server goals produce Home metrics; queued local activity is never an input. */
export const weeklyGoalMetrics = (goal: WeeklyGoalResponse): readonly WeeklyGoalMetric[] => {
  const metrics: WeeklyGoalMetric[] = [];
  if (goal.activeMinutes.goal)
    metrics.push({
      label: 'Active minutes',
      actual: `${goal.activeMinutes.actual} min`,
      goal: `${goal.activeMinutes.goal} min`,
      progress: goalProgress(goal.activeMinutes.actual, goal.activeMinutes.goal)
    });
  if (goal.distanceMeters.goal)
    metrics.push({
      label: 'Distance',
      actual: `${(goal.distanceMeters.actual / 1000).toFixed(1)} km`,
      goal: `${(goal.distanceMeters.goal / 1000).toFixed(1)} km`,
      progress: goalProgress(goal.distanceMeters.actual, goal.distanceMeters.goal)
    });
  return metrics;
};

export const weeklyGoalState = (goal: WeeklyGoalResponse): HomeRemoteState =>
  weeklyGoalMetrics(goal).length ? 'ready' : 'empty';

export const questListState = (quests: readonly QuestSummary[]): HomeRemoteState =>
  quests.length ? 'ready' : 'empty';

export const homeErrorState = (error: unknown): HomeRemoteState => {
  if (!(error instanceof AuthFailure)) return 'error';
  if (error.kind === 'configuration') return 'configuration';
  if (error.kind === 'invalid-credentials') return 'session-expired';
  if (error.kind === 'network' || error.kind === 'tls') return 'offline';
  return 'error';
};

export const questDistanceLabel = (distanceMeters: number): string =>
  distanceMeters < 100
    ? `${Math.round(distanceMeters)} m route`
    : `${(distanceMeters / 1000).toFixed(1)} km route`;

/**
 * Home keeps one live region, so secondary content passes an already-derived
 * message and only speaks when the weekly goal and quest list are both fine.
 */
export const homeStatusMessage = (
  goalState: HomeRemoteState,
  questState: HomeRemoteState,
  secondaryMessage = ''
): string => {
  if (goalState === 'configuration' || questState === 'configuration')
    return "Your home stats aren't available right now. Try again later.";
  if (goalState === 'loading' || questState === 'loading') return 'Refreshing Home data.';
  if (goalState === 'offline' || questState === 'offline')
    return 'Some Home data is unavailable offline.';
  if (goalState === 'error' || questState === 'error') return 'Some Home data is unavailable.';
  return secondaryMessage;
};
