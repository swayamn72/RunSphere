import type { Database } from '@runsphere/db';

/**
 * Take an account out of view the moment its erasure is asked for (B62).
 *
 * Asking set `accounts.profile_visibility`, but profiles, search, friend
 * requests and the run log read `privacy_settings`, so a public profile and
 * its runs stayed visible until the worker finished erasing. Its ground goes
 * with it: a failed erasure is retried for hours, and the name would stay on
 * the Turf map and boards, and its ghost raceable, all that time. Both deletion
 * paths (signed in and the public form) call this in their transaction.
 */
export const hideAccountPendingErasure = async (
  client: Pick<Database, 'query'>,
  accountId: string
): Promise<void> => {
  await client.query(
    `INSERT INTO privacy_settings (account_id, profile_visibility, searchable,
       friend_requests_from, runs_visibility, name_on_ground, draw_ground, ghost_races)
     VALUES ($1, 'only_me', false, 'nobody', 'only_me', false, false, false)
     ON CONFLICT (account_id) DO UPDATE SET profile_visibility = 'only_me', searchable = false,
       friend_requests_from = 'nobody', runs_visibility = 'only_me',
       name_on_ground = false, draw_ground = false, ghost_races = false`,
    [accountId]
  );
};

/**
 * Spend every reset link still out for an account (B61). A link mailed to an
 * address the account no longer uses, or a second link after one was used,
 * could otherwise still set the password until it expired.
 */
export const spendPasswordResetLinks = async (
  client: Pick<Database, 'query'>,
  accountId: string
): Promise<void> => {
  await client.query(
    `UPDATE password_reset_tokens SET consumed_at = now()
     WHERE account_id = $1 AND consumed_at IS NULL`,
    [accountId]
  );
};
