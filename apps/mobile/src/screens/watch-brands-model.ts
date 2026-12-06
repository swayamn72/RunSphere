import type { WearableFinishResponse, WearableProviderId } from '@runsphere/contracts';

/**
 * Words for watch brands in "Watches and devices" (ADR-0020 step 5c): a
 * brand's own sign-in, then its runs come in by themselves. Same voice as the
 * Health Connect part (`watches-model.ts`): runs "come in", no "sync".
 */
export const BRAND_NAMES: Record<WearableProviderId, string> = {
  garmin: 'Garmin',
  polar: 'Polar',
  coros: 'COROS',
  suunto: 'Suunto',
  wahoo: 'Wahoo'
};

export const BRANDS_TITLE = 'Watch accounts';
export const BRANDS_INTRO =
  'Sign in to your watch’s own account, and new runs from it come in by themselves.';
// Said before connecting, as brands' terms ask (Polar's API agreement 3.1.2).
export const BRANDS_READS =
  'TURFR reads your runs, their routes and your heart rate from it. Nothing else. Disconnect any time.';

export const connectLabel = (provider: WearableProviderId) => `Connect ${BRAND_NAMES[provider]}`;
export const CONNECT_AGAIN_LABEL = 'Connect again';
export const CONNECTING_LABEL = 'Opening sign-in…';
export const FINISHING_LABEL = 'Finishing sign-in…';

/** Said once under the brand, where it matters: what comes in and what doesn't. */
export const brandNote = (provider: WearableProviderId): string | undefined =>
  provider === 'polar' ? 'Only runs you finish after connecting come in.' : undefined;

export const accessLostNote = (provider: WearableProviderId) =>
  `${BRAND_NAMES[provider]} stopped sharing your runs. Connect again to keep them coming.`;

export const brandDisconnectQuestion = (provider: WearableProviderId) =>
  `Keep the runs ${BRAND_NAMES[provider]} added?`;

export const connectFailed = (provider: WearableProviderId) =>
  `Couldn’t open ${BRAND_NAMES[provider]}’s sign-in. Try again in a moment.`;

export const DISCONNECT_FAILED = 'Couldn’t disconnect. Try again in a moment.';

/** What the runner sees once a sign-in comes back, one line. */
export const finishNotice = (
  provider: WearableProviderId,
  result: WearableFinishResponse['result']
): string => {
  const name = BRAND_NAMES[provider];
  switch (result) {
    case 'connected':
      return `${name} is connected. Your next run from it comes in by itself.`;
    case 'denied':
      return `Nothing was connected. Allow access on ${name}’s page to add your runs.`;
    case 'taken':
      return `That ${name} account is connected to another TURFR account. Disconnect it there first.`;
    case 'expired':
      return `That sign-in took too long. Tap ${connectLabel(provider)} again.`;
    case 'consent':
      return provider === 'polar'
        ? 'Polar needs your OK to share your training. Accept it at account.polar.com, then connect again.'
        : `${name} needs your OK to share your training. Accept it in your ${name} account, then connect again.`;
    case 'failed':
      return `Couldn’t connect ${name}. Try again in a moment.`;
  }
};

/** "Last run added 07:42", "Last run added 3 Dec", or none yet. */
export const lastRunLabel = (at: string | undefined, now: Date = new Date()): string => {
  const when = at ? new Date(at) : undefined;
  if (!when || Number.isNaN(when.getTime())) return 'No runs yet';
  const sameDay = when.toDateString() === now.toDateString();
  return `Last run added ${
    sameDay
      ? when.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: false })
      : when.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })
  }`;
};
