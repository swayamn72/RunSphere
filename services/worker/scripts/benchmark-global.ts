/**
 * Set DATABASE_URL to a freshly migrated, disposable local runsphere_test.
 * pnpm --filter @runsphere/worker exec tsx scripts/benchmark-global.ts 500
 * Copy this script to the baseline and run on the same machine and schema.
 * Windows, Node 22.20, Docker PostGIS 3.6 / PG 18. Median of seven after
 * two warmups, 500 synthetic runners, df6bb09 vs batches. Timings vary with
 * host load. Counts include transaction commands, exclude setup and assertions.
 * Board refresh 1058.72 -> 145.39 ms (507 -> 8 queries).
 */
import { recomputeGlobalBoard } from '../src/global-boards.js';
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

  await client.query(
    "INSERT INTO leaderboard_opt_ins (account_id,scope) SELECT id,'global' FROM accounts"
  );
  await client.query(`WITH inserted AS (
  INSERT INTO activity_submissions (account_id,idempotency_key,movement_type,request_fingerprint,status,processed_at,finalized_at,source)
  SELECT id,gen_random_uuid(),'run','fixture','derived','2026-09-07T05:00:00Z','2026-09-07T05:00:00Z','phone' FROM accounts RETURNING id,account_id
 ) INSERT INTO activity_validation_outputs (activity_id,active_duration_seconds,distance_meters,accepted_point_count,rejected_point_count,rejected_gap_count,validation_algorithm_version)
 SELECT id,60*(1+row_number() OVER(ORDER BY account_id)%90),1000,50,0,0,'fixture' FROM inserted`);
  const published = {
    version: 1,
    rule: { dailyCapMinutes: 240, pageSize: 50, minScore: 1, divisions: [{ key: 'open' }] }
  };
  await measure(
    'global',
    () => recomputeGlobalBoard(db, '2026-09-07', published),
    async () => {
      assert.equal(
        (await client.query('SELECT count(*)::int AS n FROM global_board_entries')).rows[0].n,
        n
      );
      assert.equal(
        (
          await client.query(
            `SELECT 1 FROM (SELECT rank,rank() OVER(ORDER BY score DESC) AS expected FROM global_board_entries) ranked WHERE rank<>expected`
          )
        ).rowCount,
        0
      );
    }
  );
} finally {
  await client.query('ROLLBACK');
  client.release();
  await pool.end();
}
