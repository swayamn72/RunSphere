import type { PrivacySettings, PrivacySettingsUpdate } from '@runsphere/contracts';
import { ApiFailure } from '../api-client';
import { failureMessage } from '../failure-copy';

/**
 * The Privacy & visibility screen (ADR-0014, SI.5). Every label and line of
 * help lives here so the copy is tested and the screen stays layout only.
 */
export type Audience = PrivacySettings['profileVisibility'];
export type RequestsFrom = PrivacySettings['friendRequestsFrom'];

export const AUDIENCE_OPTIONS: readonly { value: Audience; label: string }[] = [
  { value: 'everyone', label: 'Everyone' },
  { value: 'friends', label: 'Friends' },
  { value: 'only_me', label: 'Only me' }
];

export const REQUESTS_FROM_OPTIONS: readonly { value: RequestsFrom; label: string }[] = [
  { value: 'everyone', label: 'Everyone' },
  { value: 'friends_of_friends', label: 'Friends of friends' },
  { value: 'nobody', label: 'Nobody' }
];

export type ToggleKey = Exclude<
  keyof PrivacySettingsUpdate,
  'profileVisibility' | 'runsVisibility' | 'friendRequestsFrom'
>;

export interface ToggleCopy {
  readonly key: ToggleKey;
  readonly label: string;
  readonly help: string;
}

export const TOGGLES: Readonly<
  Record<'discovery' | 'runs' | 'turf' | 'boards', readonly ToggleCopy[]>
> = {
  discovery: [
    {
      key: 'searchable',
      label: 'Show me in search',
      help: 'Off: people can still add you with your invite link.'
    }
  ],
  runs: [
    {
      key: 'showRouteMaps',
      label: 'Show my routes',
      help: 'Off: others see your run without its map.'
    },
    {
      key: 'showStartTimes',
      label: 'Show start times',
      help: 'Off: others see "Morning run" instead of the time.'
    },
    {
      key: 'trimStartFinish',
      label: 'Hide start and finish',
      help: 'On: others don’t see the first and last 200 m of your routes.'
    }
  ],
  turf: [
    {
      key: 'nameOnGround',
      label: 'Show my name on my ground',
      help: 'Off: strangers see "Runner". Friends still see your name.'
    },
    {
      key: 'drawGround',
      label: 'Show my ground on the map',
      help: 'Off: others can’t see your ground. You keep it, and your points.'
    },
    {
      key: 'ghostRaces',
      label: 'Let others race my loops',
      help: 'They run your loop against your time. They never see where you started.'
    }
  ],
  boards: [
    {
      key: 'friendBoard',
      label: 'Friends leaderboard',
      help: 'Off: you leave it, and you won’t see it either.'
    }
  ]
};

export const PROFILE_HELP: Readonly<Record<Audience, string>> = {
  everyone: 'Anyone can see your name, @username, picture and area.',
  friends: 'Only friends can open your profile.',
  only_me: 'Your profile is private. Leaderboards you join still show your username.'
};

/**
 * Who sees your runs, per choice (ADR-0015). Viewers see runs that count, with
 * the route including start and finish unless "Hide start and finish" is on.
 */
export const RUNS_HELP: Readonly<Record<Audience, string>> = {
  everyone: 'Anyone can see your runs: day, distance, time, pace and route.',
  friends: 'Friends can see your runs: day, distance, time, pace and route.',
  only_me: 'Only you see your runs.'
};

const NARROWEST: readonly Audience[] = ['only_me', 'friends', 'everyone'];

/**
 * Who really sees the runs. They sit on the profile, so the API never shows
 * them to someone who can't open it (`canSeeProfile`, then `runLogViewFor`).
 */
export const runsReach = (profile: Audience, runs: Audience): Audience =>
  NARROWEST[Math.min(NARROWEST.indexOf(profile), NARROWEST.indexOf(runs))]!;

/** Shown when the profile choice hides more than the runs choice asks for. */
export const runsCappedNote = (profile: Audience, runs: Audience): string | undefined =>
  runsReach(profile, runs) === runs
    ? undefined
    : profile === 'only_me'
      ? 'Your profile is private, so only you see your runs.'
      : 'Only friends can open your profile, so only they see your runs.';

/** Shown under the runs choice: what is cut whatever the choice. */
export const RUNS_ALWAYS_CUT = 'Your hidden places never show.';

export const NEVER_SHARED =
  'Your profile never shows where you are right now, your hidden places, your date of birth or your email.';

/** What sign-up no longer explains: how long the detailed points are kept. */
export const LOCATION_KEPT =
  'We keep the exact GPS points of a run for 30 days, then delete them. The route on your map stays.';

/** Apply a change locally before the server confirms, so switches feel instant. */
export const applyChange = (
  settings: PrivacySettings,
  change: PrivacySettingsUpdate
): PrivacySettings => ({ ...settings, ...change });

export const saveFailureMessage = (error: unknown): string =>
  error instanceof ApiFailure && error.status === 429
    ? 'Lots of changes just now. Wait a minute, then try again.'
    : failureMessage(error, "Couldn't save that. Nothing has changed.");

/** Username field help while typing, before asking the server. */
export const usernameHint = (typed: string): string | undefined => {
  const name = typed.trim().replace(/^@/, '').toLowerCase();
  if (name.length === 0) return undefined;
  if (!/^[a-z]/.test(name)) return 'Start with a letter.';
  if (!/^[a-z0-9_]*$/.test(name)) return 'Use letters, numbers and _ only.';
  if (name.length < 3) return 'At least 3 characters.';
  if (name.length > 20) return '20 characters at most.';
  return undefined;
};
