import type { HealthConnectAvailability } from '../health-connect-model';
import type { ConnectOutcome, SyncSummary } from '../health-connect-sync';

/**
 * Words for "Watches and devices" (ADR-0020 step 4c), held back behind
 * `WEARABLES_ENABLED`. The voice guide keeps "sync" off screens, so runs
 * "come in" and the runner "gets new runs".
 */
export const WATCHES_TITLE = 'Watches and devices';
export const WATCHES_INTRO =
  'Runs from your watch come in through Health Connect. TURFR reads your runs, their routes and your heart rate. Nothing else.';
export const WATCHES_HEART_RATE =
  'Your heart rate is only for you. It never changes your score, XP or turf.';
export const WATCHES_TURF = 'A watch run can claim turf if it reaches TURFR within 3 days.';
/** For Android's "background" switch in the same sheet (ADR-0020 4d). */
export const WATCHES_BACKGROUND =
  'Allow background access too and your runs come in even while TURFR is closed.';
export const CONNECT_LABEL = 'Connect Health Connect';
export const GET_RUNS_LABEL = 'Get new runs';
export const GETTING_RUNS_LABEL = 'Getting runs…';
export const DISCONNECT_LABEL = 'Disconnect';
// Disconnecting asks what happens to the runs already added (ADR-0020 decision 7).
export const DISCONNECT_QUESTION = 'Keep the runs Health Connect added?';
export const DISCONNECT_DELETE_HINT =
  'Deleted runs let go of any turf they hold, and won’t come back if you connect again.';
export const KEEP_RUNS_LABEL = 'Keep them and disconnect';
export const DELETE_RUNS_LABEL = 'Delete them and disconnect';
export const DELETING_RUNS_LABEL = 'Deleting runs…';
export const CANCEL_LABEL = 'Cancel';
export const DELETE_RUNS_FAILED =
  'Couldn’t delete your runs, so you’re still connected. Try again in a moment.';

/** What the runner sees once disconnected: kept, or how many runs went. */
export const disconnectedNote = (deleted: number | 'kept'): string =>
  deleted === 'kept'
    ? 'Disconnected. Your runs stay; delete any from its page.'
    : deleted === 0
      ? 'Disconnected. There were no runs to delete.'
      : `Disconnected. Deleted ${runs(deleted)}.`;
export const OPEN_PLAY_STORE = 'Open the Play Store';
export const HEALTH_CONNECT_PLAY_URL = 'market://details?id=com.google.android.apps.healthdata';
export const GET_RUNS_FAILED = 'Couldn’t get your runs. Try again in a moment; nothing was lost.';

const PHONE_HAS_NO_HEALTH_CONNECT =
  'Health Connect isn’t on this phone. Get it from the Play Store, then come back here.';
const HEALTH_CONNECT_NEEDS_UPDATE =
  'Health Connect needs an update. Update it from the Play Store, then come back here.';
const NOT_ALLOWED = 'Nothing was connected. Allow runs when Android asks, to add your watch runs.';

/** Why the runner can't connect on this phone yet, or nothing if they can. */
export const availabilityNotice = (availability: HealthConnectAvailability): string | undefined =>
  availability === 'unavailable'
    ? PHONE_HAS_NO_HEALTH_CONNECT
    : availability === 'needs-update'
      ? HEALTH_CONNECT_NEEDS_UPDATE
      : undefined;

export const connectNotice = (outcome: ConnectOutcome): string | undefined =>
  outcome === 'connected'
    ? undefined
    : outcome === 'not-allowed'
      ? NOT_ALLOWED
      : availabilityNotice(outcome);

const runs = (count: number) => `${count} run${count === 1 ? '' : 's'}`;

/** What came of getting runs, one short line per thing worth saying. */
export const resultLines = (summary: SyncSummary): string[] => {
  if (summary.stopped === 'no-access')
    return [
      'Health Connect access is off. Turn it on in Android settings, or disconnect and connect again.'
    ];
  const lines: string[] = [];
  if (summary.added > 0) lines.push(`Added ${runs(summary.added)}.`);
  if (summary.needRoute.length > 0)
    lines.push(
      `${runs(summary.needRoute.length)} ${summary.needRoute.length === 1 ? 'needs' : 'need'} your OK for the route. Tap ${GET_RUNS_LABEL} and allow each one.`
    );
  if (summary.skipped > 0)
    lines.push(`Left out ${runs(summary.skipped)} with no route, like treadmill runs.`);
  if (summary.stopped === 'offline')
    lines.push('No connection. The rest come in next time; nothing was lost.');
  return lines.length ? lines : ['No new runs.'];
};

/** "Last checked 07:42", "Last checked 3 Dec", or not yet. */
export const lastCheckedLabel = (at: string | undefined, now: Date = new Date()): string => {
  if (!at) return 'Not checked yet';
  const when = new Date(at);
  if (Number.isNaN(when.getTime())) return 'Not checked yet';
  const sameDay = when.toDateString() === now.toDateString();
  return `Last checked ${
    sameDay
      ? when.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: false })
      : when.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })
  }`;
};
