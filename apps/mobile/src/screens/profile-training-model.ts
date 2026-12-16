import type { ProfileTrainingResponse } from '@runsphere/contracts';
import { durationLabel, paceLabel } from './run-log-model';

export type TrainingWindow = 4 | 8 | 12;
export interface ProfileTrainingView {
  readonly distance: string;
  readonly runs: string;
  readonly pace: string;
  readonly best5k: string;
  /** No runs in the window: the card shrinks to one inviting line. */
  readonly empty: boolean;
  readonly weeks: readonly {
    readonly label: string;
    readonly km: number;
    readonly value: string;
  }[];
}

const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** Keep the incomplete current week on the right. Average pace uses total
 * active time over total distance, so a short run doesn't outweigh a long one. */
export function profileTrainingView(
  response: ProfileTrainingResponse,
  windowWeeks: TrainingWindow
): ProfileTrainingView {
  const selected = response.weeks.slice(-windowWeeks);
  const metres = selected.reduce((total, w) => total + w.distanceMeters, 0);
  const seconds = selected.reduce((total, w) => total + w.activeSeconds, 0);
  const count = selected.reduce((total, w) => total + w.runCount, 0);
  const pace = paceLabel(metres > 0 ? (seconds * 1000) / metres : null);
  return {
    distance: metres > 0 && metres < 50 ? '<0.1 km' : `${(metres / 1000).toFixed(1)} km`,
    runs: `${count} ${count === 1 ? 'run' : 'runs'}`,
    pace: pace === '—' ? pace : `${pace} avg`,
    best5k: response.best5kSeconds === null ? '—' : durationLabel(response.best5kSeconds),
    empty: count === 0,
    weeks: selected.map((week) => {
      const date = new Date(week.startsOn + 'T00:00:00Z');
      const km = week.distanceMeters / 1000;
      return {
        label: `${months[date.getUTCMonth()]} ${date.getUTCDate()}`,
        km,
        value: km > 0 && km < 0.05 ? '<0.1' : String(Number(km.toFixed(1)))
      };
    })
  };
}
