import type { HealthConnectAvailability } from '../health-connect-model';
import type { PhoneHealthSource } from '@runsphere/contracts';
import type { ConnectOutcome, SyncSummary } from '../health-connect-sync';

/**
 * Words for "Watches and devices" (ADR-0020 step 4c), held back behind
 * `WEARABLES_ENABLED`. The voice guide keeps "sync" off screens, so runs
 * "come in" and the runner "gets new runs".
 */
export const WATCHES_TITLE = 'Devices & connections';
// Shared disclosure before either sign-in, including Polar (agreement 3.1.2).
export const WATCHES_HERO = 'Add runs from your watch';
export const WATCHES_INTRO =
  'TURFR imports your watch runs, routes and heart rate. Only you can see your heart rate. Disconnect anytime.';
export const WATCHES_TURF = 'Add a watch run within 3 days to claim its loop.';
/** What this phone calls its store of runs. */
export const storeName = (kind: PhoneHealthSource | undefined): string =>
  kind === 'apple_health' ? 'Apple Health' : 'Health Connect';
export const connectLabel = (kind: PhoneHealthSource | undefined): string =>
  `Connect to ${storeName(kind)}`;
export const CONNECT_LABEL = 'Connect';
export const connectHint = (kind: PhoneHealthSource | undefined): string =>
  kind === 'apple_health' ? 'Add runs from your Apple Watch' : 'Add runs from your other apps';
export const GET_RUNS_LABEL = 'Get new runs';
export const GETTING_RUNS_LABEL = 'Getting runs…';
export const DISCONNECT_LABEL = 'Disconnect';
// Disconnecting asks what happens to the runs already added (ADR-0020 decision 7).
export const disconnectQuestion = (name: string): string => `Keep runs from ${name}?`;
export const DISCONNECT_DELETE_HINT =
  'Deleting these runs removes their ground. If another device recorded the same run, its copy won’t replace the one you delete. Connecting again won’t bring it back.';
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
export const GET_RUNS_FAILED = 'Couldn’t get your runs. Try again.';

const PHONE_HAS_NO_HEALTH_CONNECT = 'Install Health Connect to add your runs.';
const HEALTH_CONNECT_NEEDS_UPDATE = 'Update Health Connect to add your runs.';
const NOT_ALLOWED = 'Allow exercise access in Health Connect to add your runs.';
const NOT_ALLOWED_APPLE = 'Allow workout access in Apple Health to add your runs.';
const NO_APPLE_HEALTH = 'Apple Health isn’t on this device.';
/** Apple never says when access was refused, so an empty result says where to look. */
const CHECK_APPLE_HEALTH =
  'Missing a run? In the Health app, let TURFR read workouts, workout routes and heart rate.';

/** Why the runner can't connect on this phone yet, or nothing if they can. */
export const availabilityNotice = (
  availability: HealthConnectAvailability,
  kind?: PhoneHealthSource
): string | undefined =>
  availability === 'unavailable'
    ? kind === 'apple_health'
      ? NO_APPLE_HEALTH
      : PHONE_HAS_NO_HEALTH_CONNECT
    : availability === 'needs-update'
      ? HEALTH_CONNECT_NEEDS_UPDATE
      : undefined;

export const connectNotice = (
  outcome: ConnectOutcome,
  kind?: PhoneHealthSource
): string | undefined =>
  outcome === 'connected'
    ? undefined
    : outcome === 'not-allowed'
      ? kind === 'apple_health'
        ? NOT_ALLOWED_APPLE
        : NOT_ALLOWED
      : availabilityNotice(outcome, kind);

const runs = (count: number) => `${count} run${count === 1 ? '' : 's'}`;

/** What came of getting runs, one short line per thing worth saying. */
export const resultLines = (summary: SyncSummary, kind?: PhoneHealthSource): string[] => {
  if (summary.stopped === 'no-access' && kind === 'apple_health') return [NOT_ALLOWED_APPLE];
  if (summary.stopped === 'no-access')
    return ['Health Connect access is off. Allow access in Android settings.'];
  const lines: string[] = [];
  if (summary.added > 0) lines.push(`Added ${runs(summary.added)}.`);
  if (summary.needRoute.length > 0)
    lines.push(`Tap ${GET_RUNS_LABEL} and allow the route for ${runs(summary.needRoute.length)}.`);
  if (summary.skipped > 0) lines.push(`Skipped ${runs(summary.skipped)} without a route.`);
  if (summary.stopped === 'offline') lines.push('Offline. Try again when connected.');
  if (lines.length === 0) lines.push('No new runs.');
  if (kind === 'apple_health' && summary.added === 0 && !summary.stopped)
    lines.push(CHECK_APPLE_HEALTH);
  return lines;
};

/** Under the name once connected, as the watch brands say it. */
export const connectedDetail = (at: string | undefined, now: Date = new Date()): string =>
  `Connected · ${lastCheckedLabel(at, now)}`;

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
