import type { Database } from '@runsphere/db';

/**
 * How the reader stands with other runners, for deciding whose name they see.
 *
 * A block has to reach every place a name appears (App Review guideline 1.2),
 * including the Turf map and its boards, where runners who aren't friends are
 * otherwise named. It works both ways: neither side sees the other.
 */
export interface Relations {
  readonly friends: ReadonlySet<string>;
  readonly blocked: ReadonlySet<string>;
}

export const NO_RELATIONS: Relations = { friends: new Set(), blocked: new Set() };

/** What a runner whose name is hidden is shown as. */
export const ANONYMOUS_HOLDER = 'Runner';
// Shared placeholder preserves the UUID wire format without exposing a join key.
export const ANONYMOUS_HOLDER_ID = '00000000-0000-4000-8000-000000000000';

export const canNameHolder = (id: string, named: boolean, readerId: string, relations: Relations) =>
  id === readerId || (!relations.blocked.has(id) && (named || relations.friends.has(id)));

type Queryable = Pick<Database, 'query'>;

/** Everyone with a live block between them and the reader, either way round. */
export const blockedIdsOf = async (
  database: Queryable,
  readerId: string
): Promise<ReadonlySet<string>> =>
  new Set(
    (
      await database.query<{ other_account_id: string }>(
        `SELECT CASE WHEN block.blocker_account_id = $1 THEN block.blocked_account_id
                     ELSE block.blocker_account_id END AS other_account_id
         FROM blocks block
         WHERE block.revoked_at IS NULL
           AND (block.blocker_account_id = $1 OR block.blocked_account_id = $1)`,
        [readerId]
      )
    ).rows.map((row) => row.other_account_id)
  );

export const relationsOf = async (database: Queryable, readerId: string): Promise<Relations> => {
  const [friends, blocked] = await Promise.all([
    database.query<{ friend_account_id: string }>(
      'SELECT friend_account_id FROM friendships WHERE account_id = $1',
      [readerId]
    ),
    blockedIdsOf(database, readerId)
  ]);
  return { friends: new Set(friends.rows.map((row) => row.friend_account_id)), blocked };
};
