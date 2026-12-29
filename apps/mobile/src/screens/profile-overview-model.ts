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
  'TURFR checks GPS and pace before you can claim a loop.',
  'Your phone checks your identity. Biometrics and passcodes stay on your device.',
  'Runs start private. Claiming turf shares your loop on the map with privacy zones hidden.'
] as const;
