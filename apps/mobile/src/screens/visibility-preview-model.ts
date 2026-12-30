import type { Audience } from './privacy-settings-model';

const NARROWEST: readonly Audience[] = ['only_me', 'friends', 'everyone'];

/**
 * Who really sees the runs. They sit on the profile, so the API never shows
 * them to someone who can't open it (`canSeeProfile`, then `runLogViewFor`).
 */
export const runsReach = (profile: Audience, runs: Audience): Audience =>
  NARROWEST[Math.min(NARROWEST.indexOf(profile), NARROWEST.indexOf(runs))]!;

export const REACH_LABEL: Readonly<Record<Audience, string>> = {
  everyone: 'Everyone',
  friends: 'Friends only',
  only_me: 'Only you'
};

/** Shown when the profile choice hides more than the runs choice asks for. */
export const runsCappedNote = (profile: Audience, runs: Audience): string | undefined =>
  runsReach(profile, runs) === runs
    ? undefined
    : profile === 'only_me'
      ? 'Your profile is private, so only you see your runs.'
      : 'Only friends can open your profile, so only they see your runs.';
