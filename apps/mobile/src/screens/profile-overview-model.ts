import type { TerritoryClaimSummary } from '@runsphere/contracts';
import { formatTurfPoints } from '@runsphere/domain';

export const profileTurfPoints = (turf: TerritoryClaimSummary | undefined): string | undefined =>
  turf ? formatTurfPoints(turf.totalAreaSqm) : undefined;

/** "3 of 4 earned", or a nudge before the first one. Unknown never reads as none. */
export const achievementCount = (earned: number | undefined, total?: number): string => {
  if (earned === undefined) return 'See what you can earn.';
  if (!earned) return 'Your runs earn them as you go.';
  return total ? `${Math.min(earned, total)} of ${total} earned` : `${earned} earned`;
};

export const XP_INFO_COPY = 'XP raises your profile level.';

export const FAIR_PLAY_PRIVACY = [
  'We check the GPS and pace of a run before it can claim a loop.',
  'Before a run, your phone may ask for your fingerprint, face or passcode. We never see them.',
  'Friends can see your runs unless you change that. A loop you claim shows on the Turf map unless you turn that off. Your hidden places never show.'
] as const;
