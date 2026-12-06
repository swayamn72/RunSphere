import type { StrapLinkStatus, StrapSearchReadiness } from '../heart-rate-strap-model';

/**
 * Words for a Bluetooth heart rate strap (ADR-0020 plan 6b), held back
 * behind `WEARABLES_ENABLED`: the section in "Watches and devices" and the
 * line under the stats during a run.
 */
export const STRAP_GROUP_TITLE = 'Heart rate strap';
export const STRAP_INTRO =
  'Wear a chest strap, an armband or a watch that shares heart rate on phone runs, and see your heart rate on the run page. Put it on (on a watch, turn on heart rate sharing), then tap Add.';
export const ADD_STRAP_LABEL = 'Add heart rate strap';
export const LOOKING_LABEL = 'Looking for straps…';
export const PICK_STRAP = 'Tap yours to add it.';
export const NO_STRAP_FOUND =
  'Nothing found. Put your strap on or turn on heart rate sharing on your watch, keep it close to your phone and try again.';
export const REMOVE_STRAP_LABEL = 'Remove strap';
export const STRAP_REMOVED = 'Strap removed.';
export const STRAP_FAILED = 'Couldn’t add your strap. Try again in a moment.';

/** Why the search for straps can't start, or nothing when it can. */
export const searchNotice = (readiness: StrapSearchReadiness): string | undefined =>
  readiness === 'not-allowed'
    ? 'Nothing was added. Allow nearby devices when Android asks, to find your strap.'
    : readiness === 'off'
      ? 'Bluetooth is off. Turn it on, then try again.'
      : readiness === 'unavailable'
        ? 'This phone can’t use a heart rate strap.'
        : undefined;

export const strapAdded = (name: string) => `${name} added. It joins your next run.`;

/** The line under distance, time and pace while a strap is set, or nothing when none is. */
export const liveStrapLine = (
  status: StrapLinkStatus | undefined,
  bpm: number | undefined
): string | undefined =>
  status === 'live' && bpm !== undefined
    ? `Heart rate ${bpm} bpm`
    : status === 'connecting'
      ? 'Finding your strap…'
      : status === 'lost'
        ? 'Strap out of reach. Trying again…'
        : undefined;
