import type { HealthConnectAvailability } from '../health-connect-model';
import type { ConnectOutcome, SyncSummary } from '../health-connect-sync';

/**
 * Words for "Watches and devices" (ADR-0020 step 4c), held back behind
 * `WEARABLES_ENABLED`. The voice guide keeps "sync" off screens, so runs
 * "come in" and the runner "gets new runs".
 */
export const WATCHES_TITLE = 'Devices & connections';
// Shared disclosure before either sign-in, including Polar (agreement 3.1.2).
export const WATCHES_INTRO =
  'TURFR imports your watch runs, routes and heart rate. Only you can see your heart rate. Disconnect anytime.';
export const WATCHES_TURF = 'Import watch runs within 3 days to claim turf.';
export const CONNECT_LABEL = 'Connect to Health Connect';
export const GET_RUNS_LABEL = 'Get new runs';
export const GETTING_RUNS_LABEL = 'Getting runs…';
export const DISCONNECT_LABEL = 'Disconnect';
// Disconnecting asks what happens to the runs already added (ADR-0020 decision 7).
export const DISCONNECT_QUESTION = 'Keep runs from Health Connect?';
export const DISCONNECT_DELETE_HINT =
  'Deleting runs releases their turf. Reconnecting won’t restore them.';
export const KEEP_RUNS_LABEL = 'Keep runs and disconnect';
export const DELETE_RUNS_LABEL = 'Delete runs and disconnect';
export const DELETING_RUNS_LABEL = 'Deleting runs…';
export const CANCEL_LABEL = 'Cancel';
export const DELETE_RUNS_FAILED = 'Still connected. Couldn’t delete runs. Try again.';

/** What the runner sees once disconnected: kept, or how many runs went. */
export const disconnectedNote = (deleted: number | 'kept'): string =>
  deleted === 'kept'
    ? 'Disconnected. Runs kept.'
    : deleted === 0
      ? 'Disconnected. There were no runs to delete.'
      : `Disconnected. Deleted ${runs(deleted)}.`;
export const OPEN_PLAY_STORE = 'Open the Play Store';
export const HEALTH_CONNECT_PLAY_URL = 'market://details?id=com.google.android.apps.healthdata';
export const GET_RUNS_FAILED = 'Couldn’t import runs. Try again.';

const PHONE_HAS_NO_HEALTH_CONNECT = 'Install Health Connect to import runs.';
const HEALTH_CONNECT_NEEDS_UPDATE = 'Update Health Connect to import runs.';
const NOT_ALLOWED = 'Allow exercise access in Health Connect to import runs.';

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
    return ['Health Connect access is off. Allow access in Android settings.'];
  const lines: string[] = [];
  if (summary.added > 0) lines.push(`Added ${runs(summary.added)}.`);
  if (summary.needRoute.length > 0)
    lines.push(
      `Tap ${GET_RUNS_LABEL} to allow route access for ${runs(summary.needRoute.length)}.`
    );
  if (summary.skipped > 0) lines.push(`Skipped ${runs(summary.skipped)} without a route.`);
  if (summary.stopped === 'offline') lines.push('Offline. Try again when connected.');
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
