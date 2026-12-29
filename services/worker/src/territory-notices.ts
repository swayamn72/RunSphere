import type { Database } from '@runsphere/db';
import type { NotificationCopy, TurfStanding } from '@runsphere/domain';

/** Keep each message together through the insert, with a bounded payload.
 * The inbox partial index remains authoritative across concurrent sweeps.
 */
export const queueTerritoryNotices = async (
  db: Pick<Database, 'query'>,
  standings: readonly TurfStanding[],
  key: string,
  copyFor: (standing: TurfStanding) => NotificationCopy
): Promise<number> => {
  let inserted = 0;
  const batchSize = 500;
  for (let start = 0; start < standings.length; start += batchSize) {
    const batch = standings.slice(start, start + batchSize);
    const copies = batch.map(copyFor);
    const written = await db.query<{ id: string }>(
      `INSERT INTO notification_inbox (account_id, kind, title, body, deep_link, dedupe_key)
       SELECT account_id, kind, title, body, deep_link, $6
       FROM unnest($1::uuid[], $2::text[], $3::text[], $4::text[], $5::text[])
         AS notices(account_id, kind, title, body, deep_link)
       ON CONFLICT (account_id, dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING
       RETURNING id`,
      [
        batch.map((s) => s.accountId),
        copies.map((c) => c.kind),
        copies.map((c) => c.title),
        copies.map((c) => c.body),
        copies.map((c) => c.deepLink),
        key
      ]
    );
    inserted += written.rows.length;
  }
  return inserted;
};
