/** Run after pnpm build and pnpm migrate on an isolated local runsphere_test.
 * pnpm --filter @runsphere/api exec tsx scripts/benchmark-activity-list.ts
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { createDatabase, type Database } from '@runsphere/db';
import { buildApp } from '../src/app.js';
import { createAccessToken } from '../src/auth.js';

const url = new URL(process.env.DATABASE_URL ?? '');
assert(
  ['postgresql:', 'postgres:'].includes(url.protocol) &&
    ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) &&
    url.pathname === '/runsphere_test' &&
    !url.search,
  'Set DATABASE_URL to an isolated local runsphere_test without query parameters.'
);
const db = createDatabase(url.href);
const authSecret = randomUUID();
let queries = 0;
let listQuery: { text: string; values: readonly unknown[] | undefined } | undefined;
const metered: Database = {
  connect: () => db.connect(),
  end: () => db.end(),
  query(text, values) {
    queries++;
    if (text.includes('AS territory_claimed')) listQuery = { text, values };
    return db.query(text, values);
  }
};
process.env.LOG_LEVEL = 'silent';
const app = buildApp({ db: metered, authSecret, rateLimits: false, sessionChecks: false });

const measure = async (derived: number, received: number, expectedChunks = 3) => {
  const id = randomUUID();
  await db.query(
    `INSERT INTO accounts (id,email,password_hash,age_asserted_at,age_policy_version)
     VALUES ($1,$2,'x',now(),'benchmark')`,
    [id, `${id}@example.test`]
  );
  try {
    // Full-size first chunks exercise decompression. The missing middle chunk
    // on partial uploads exercises the same lookup used after failed finalize.
    await db.query(
      `WITH runs AS (
         INSERT INTO activity_submissions (account_id, idempotency_key, request_fingerprint,
           movement_type, status, created_at, expected_chunk_count, run_started_at, run_ended_at)
         SELECT $1, n::text, 'benchmark', 'run',
           CASE WHEN n <= $2 THEN 'derived' ELSE 'received' END,
           now() - n * interval '1 millisecond', CASE WHEN n <= $2 THEN 1 ELSE $4::int END,
           CASE WHEN n <= $2 THEN now() - interval '499 seconds' END,
           CASE WHEN n <= $2 THEN now() END
         FROM generate_series(1,$3::int) n RETURNING id, status
       ), sample AS (
         SELECT jsonb_agg(jsonb_build_object(
           'recordedAt', now() - (499-i)*interval '1 second',
           'latitude', i * 0.00001, 'longitude', sin(i)*0.00001, 'accuracyMeters',5
         ) ORDER BY i) AS points FROM generate_series(0,499) i
       )
       INSERT INTO activity_chunks (activity_id, sequence, payload, payload_hash)
       SELECT runs.id, seq, jsonb_build_object('sequence',seq,'points',sample.points), repeat('0',64)
       FROM runs CROSS JOIN sample CROSS JOIN (VALUES(0),(2)) AS chunks(seq)
       WHERE seq=0 OR runs.status='received'`,
      [id, derived, derived + received, expectedChunks]
    );
    const headers = { authorization: `Bearer ${createAccessToken(id, authSecret)}` };
    const missing = Array.from({ length: expectedChunks }, (_, i) => i).filter(
      (i) => i !== 0 && i !== 2
    );
    const times: number[] = [];
    for (let i = -8; i < 41; i++) {
      queries = 0;
      const start = performance.now();
      const response = await app.inject({ method: 'GET', url: '/v1/activities', headers });
      const elapsed = performance.now() - start;
      assert.equal(response.statusCode, 200);
      const { data } = response.json();
      assert.equal(data.length, derived + received);
      for (const [index, row] of data.entries()) {
        assert.equal(row.status, index < derived ? 'derived' : 'received');
        assert.deepEqual(row.missingSequences, index < derived ? undefined : missing);
        assert.equal(row.territoryClaimed, false);
      }
      if (i >= 0) times.push(elapsed);
    }
    assert(listQuery);
    const plan = await db.query(
      `EXPLAIN (ANALYZE,BUFFERS,FORMAT JSON) ${listQuery.text}`,
      listQuery.values
    );
    const report = plan.rows[0]!['QUERY PLAN'][0];
    times.sort((a, b) => a - b);
    console.log(
      JSON.stringify({
        derived,
        received,
        expectedChunks: received ? expectedChunks : 1,
        queries,
        p50Ms: +times[20]!.toFixed(3),
        p95Ms: +times[38]!.toFixed(3),
        listSqlMs: report['Execution Time'],
        listBufferHits: report.Plan['Shared Hit Blocks']
      })
    );
  } finally {
    await db.query('DELETE FROM accounts WHERE id=$1', [id]);
  }
};

try {
  await app.ready();
  for (const [derived, received] of [
    [20, 0],
    [100, 0],
    [0, 20],
    [0, 100],
    [90, 10]
  ] as const) {
    await measure(derived, received);
  }
  // A client can declare 10,000 chunks, even with only two uploaded.
  await measure(0, 20, 10_000);
} finally {
  await app.close();
  await db.end();
}
