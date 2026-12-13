/**
 * Set DATABASE_URL to a freshly migrated, disposable local runsphere_test.
 * pnpm --filter @runsphere/worker exec tsx scripts/benchmark-turf.ts 500
 * Copy this script to the baseline and run on the same machine and schema.
 * Windows, Node 22.20, Docker PostGIS 3.6 / PG 18. Median of seven after
 * two warmups, 500 synthetic runners, df6bb09 vs batches. Timings vary with
 * host load. Counts include transaction commands, exclude setup and assertions.
 * Season warning 1240.40 -> 444.23 ms (504 -> 5 queries).
 * Weekly ranks 4196.39 -> 991.98 ms (2024 -> 28 queries).
 * Season reset 4286.89 -> 905.50 ms (2527 -> 32 queries).
 * With snapshot batching alone, weekly was 1170.34 ms and reset 2376.92 ms.
 */
import { processTerritorySeasonEnding } from '../src/territory-season-ending-job.js';
import { takeWeeklyRanks } from '../src/territory-rank-job.js';
import { resetSeason, openCurrentSeason } from '../src/territory-season-reset-job.js';
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { createDatabase, type Database } from '@runsphere/db';

const url = new URL(process.env.DATABASE_URL ?? '');
assert(
  ['127.0.0.1', 'localhost'].includes(url.hostname) && url.pathname === '/runsphere_test',
  'Use an isolated local runsphere_test'
);
const n = Number(process.argv[2] ?? 500);
assert(Number.isSafeInteger(n) && n > 0 && n <= 10000);
const pool = createDatabase(url.href);
const client = await pool.connect();
let queries = 0;
// Run the job on one real connection. Nest its transaction inside the benchmark's
// transaction so every iteration starts with the same fixtures, even on failure.
const query = async (sql: string, values?: unknown[]) => {
  queries++;
  if (sql === 'BEGIN') return client.query('SAVEPOINT job');
  if (sql === 'COMMIT') return client.query('RELEASE SAVEPOINT job');
  if (sql === 'ROLLBACK') return client.query('ROLLBACK TO SAVEPOINT job');
  return client.query(sql, values);
};
const db = { query, connect: async () => ({ query, release() {} }) } as unknown as Database;

async function measure(name: string, job: () => Promise<number>, verify: () => Promise<void>) {
  const times: number[] = [];
  const calls: number[] = [];
  for (let i = 0; i < 9; i++) {
    await client.query('SAVEPOINT sample');
    queries = 0;
    const start = performance.now();
    const count = await job();
    const elapsed = performance.now() - start;
    assert.equal(count, n);
    await verify();
    await client.query('ROLLBACK TO SAVEPOINT sample');
    await client.query('RELEASE SAVEPOINT sample');
    if (i >= 2) {
      times.push(elapsed);
      calls.push(queries);
    }
  }
  times.sort((a, b) => a - b);
  console.log({
    name,
    runners: n,
    medianMs: Number(times[3]!.toFixed(2)),
    queries: calls[0],
    rangeMs: [times[0], times[6]].map((t) => Number(t!.toFixed(2)))
  });
}

try {
  await client.query('BEGIN');
  assert.equal(
    (await client.query('SELECT 1 FROM accounts LIMIT 1')).rowCount,
    0,
    'Use a freshly migrated database'
  );
  await client.query(
    `INSERT INTO accounts (id,email,password_hash,age_asserted_at,age_policy_version)
 SELECT md5(i::text)::uuid, 'benchmark-'||i||'@example.test','x',now(),'2026-01' FROM generate_series(1,$1::int) i`,
    [n]
  );

  const now = new Date('2026-09-07T02:00:00Z');
  await openCurrentSeason(db, now);
  await client.query(
    `INSERT INTO territory_claims
    (account_id,boundary,centroid,area_sqm,distance_metres,duration_seconds,capture_count,lineage_id,season_month,city_tag,country_tag,continent_tag,claimed_at)
 SELECT id, shape, ST_Centroid(shape), 50000 + row_number() OVER(ORDER BY id), 1200,600,1,gen_random_uuid(),'2026-09','Test City','IN','Asia',$1
 FROM accounts CROSS JOIN (SELECT ST_MakeEnvelope(0,0,0.001,0.001,4326) AS shape) synthetic`,
    [now]
  );
  const verify = async () => {
    assert.equal(
      (await client.query('SELECT count(*)::int AS n FROM territory_claim_season_snapshots'))
        .rows[0].n,
      n * 3
    );
    assert.equal(
      (
        await client.query(
          "SELECT count(*)::int AS n FROM notification_inbox WHERE kind='territory_season'"
        )
      ).rows[0].n,
      n
    );
    assert.equal(
      (
        await client.query(
          `SELECT 1 FROM (SELECT account_id,rank, row_number() OVER(PARTITION BY scope ORDER BY total_area_sqm DESC) AS expected FROM territory_claim_season_snapshots) ranked WHERE rank<>expected`
        )
      ).rowCount,
      0
    );
  };
  await measure(
    'warning',
    async () =>
      (await processTerritorySeasonEnding({ db }, new Date('2026-09-29T02:00:00Z')))!
        .notificationsQueued,
    async () => {
      assert.equal(
        (
          await client.query(
            "SELECT count(*)::int AS n FROM notification_inbox WHERE kind='territory_season'"
          )
        ).rows[0].n,
        n
      );
    }
  );
  await measure('weekly', async () => (await takeWeeklyRanks(db, now)).notificationsQueued, verify);
  await measure(
    'reset',
    async () =>
      (await resetSeason(db, '2026-09', new Date('2026-10-01T02:00:00Z'))).notificationsQueued,
    verify
  );
} finally {
  await client.query('ROLLBACK');
  client.release();
  await pool.end();
}
