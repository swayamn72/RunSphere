/**
 * The line over the map after picking Ghost Race. It tells the runner what to
 * tap, or why there's nothing to tap yet, using only what the map has loaded:
 * the hourly limit from the claim summary, and the rival ground in view that
 * allows races.
 */
export const ghostRaceHint = (
  claims: readonly {
    readonly owner: { readonly isSelf: boolean };
    readonly ghostAvailable?: boolean;
  }[],
  racesLeft: number | undefined
): string => {
  if (racesLeft === 0) return 'No ghost races left this hour. Try again soon.';
  if (!claims.some((claim) => !claim.owner.isSelf && claim.ghostAvailable === true))
    return 'No rival ground to race here. Move the map to find some.';
  return 'Tap a rival’s ground to race it.';
};
