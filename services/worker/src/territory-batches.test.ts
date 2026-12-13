import { expect, it, vi } from 'vitest';
import type { Database } from '@runsphere/db';
import { seasonEnding } from '@runsphere/domain';
import { writeSeasonSnapshots } from './territory-claim-snapshots.js';
import { queueTerritoryNotices } from './territory-notices.js';

const seasonMonth = '2026-09';
const holdings = Array.from({ length: 1001 }, (_, i) => ({
  account_id: 'runner-' + i,
  total_area: String(1001 - i),
  claim_count: '1',
  largest_claim: String(1001 - i),
  longest_held_days: '2'
}));

it.each(['weekly', 'final'] as const)(
  'keeps %s ranks and prior peaks aligned across batches',
  async (kind) => {
    const query = vi.fn(async (sql: string, _values: unknown[]) => {
      if (sql.includes('FROM territory_claims claim')) return { rows: holdings };
      if (sql.includes('max(peak_area_sqm)'))
        return { rows: [{ account_id: 'runner-1000', peak: '3000' }] };
      return { rows: [] };
    });
    const db = { query } as unknown as Database;
    const result = await writeSeasonSnapshots(db, {
      seasonMonth,
      kind,
      ...(kind === 'weekly' ? { weekStart: '2026-09-07' } : {}),
      now: new Date('2026-09-07T05:00:00Z')
    });
    const writes = query.mock.calls.filter(([sql]) =>
      sql.includes('INSERT INTO territory_claim_season_snapshots')
    );
    expect(writes).toHaveLength(2);
    expect(result.rowsWritten).toBe(1001);
    expect(writes[0]![1][0]).toHaveLength(1000);
    expect(writes[1]![1]).toEqual([
      ['runner-1000'],
      seasonMonth,
      'global',
      'GLOBAL',
      kind === 'weekly' ? '2026-09-07' : null,
      [1],
      [3000],
      [1],
      [1001],
      [2]
    ]);
  }
);

it('preserves notice recipients and counts only new inserts across batch boundaries', async () => {
  const standings = holdings
    .slice(0, 501)
    .map((row, i) => ({
      accountId: row.account_id,
      rank: i + 1,
      totalAreaSqm: Number(row.total_area),
      claimCount: 1,
      largestClaimSqm: Number(row.total_area),
      longestHeldDays: 2
    }));
  const query = vi.fn(async (_sql: string, values: unknown[]) => ({
    rows: (values[0] as string[]).filter((id) => id !== 'runner-499').map((id) => ({ id }))
  }));
  const copy = (s: (typeof standings)[number]) =>
    seasonEnding({ seasonMonth, rank: s.rank, totalAreaSqm: s.totalAreaSqm, daysRemaining: 2 });
  const count = await queueTerritoryNotices(
    { query } as unknown as Database,
    standings,
    'ending',
    copy
  );
  expect(count).toBe(500);
  expect(query).toHaveBeenCalledTimes(2);
  const last = copy(standings[500]!);
  expect(query.mock.calls[1]![1]).toEqual([
    ['runner-500'],
    [last.kind],
    [last.title],
    [last.body],
    [last.deepLink],
    'ending'
  ]);
});
