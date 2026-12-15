import type { StrapLinkStatus, StrapSearchReadiness } from '../heart-rate-strap-model';

/**
 * Words for a Bluetooth heart rate strap (ADR-0020 plan 6b), held back
 * behind `WEARABLES_ENABLED`: the section in "Watches and devices" and the
 * line under the stats during a run.
 */
export const STRAP_GROUP_TITLE = 'Heart rate strap';
export const STRAP_INTRO =
  'Wear your strap or armband, or turn on heart rate sharing on your watch.';
export const ADD_STRAP_LABEL = 'Add heart rate strap';
export const LOOKING_LABEL = 'Looking for straps…';
export const PICK_STRAP = 'Select a device.';
export const NO_STRAP_FOUND = 'No devices found. Move closer and try again.';
export const REMOVE_STRAP_LABEL = 'Remove strap';
export const STRAP_REMOVED = 'Strap removed.';
export const STRAP_FAILED = 'Couldn’t add your strap. Try again in a moment.';

/** Why the search for straps can't start, or nothing when it can. */
export const searchNotice = (readiness: StrapSearchReadiness): string | undefined =>
  readiness === 'not-allowed'
    ? 'Allow Nearby devices access to find your strap.'
    : readiness === 'off'
      ? 'Bluetooth is off. Turn it on, then try again.'
      : readiness === 'unavailable'
        ? 'This phone can’t use a heart rate strap.'
        : undefined;

export const strapAdded = (name: string) => `${name} added.`;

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
