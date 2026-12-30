import { randomUUID } from 'node:crypto';
import {
  createDatabase,
  defaultDatabaseUrl,
  migrate,
  postgisIntegrationEnabled,
  requirePostgisInCi
} from '@runsphere/db';
import type { GlobalBoardRule } from '@runsphere/domain';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { recomputeGlobalBoard } from './global-boards.js';

/**
 * Recomputing the same board against real PostgreSQL. `xmin` changes whenever
 * a row is rewritten, so it catches a rewrite that leaves the values alone.
 */

const enabled = postgisIntegrationEnabled();
const describePostgis = enabled ? describe : describe.skip;
const db = createDatabase(defaultDatabaseUrl(process.env));

// A Monday long before any real or fixture run: a recompute owns its whole week.
const WEEK = '1995-01-02';
const RUN_AT = new Date('1995-01-03T05:00:00.000Z');
const rule: GlobalBoardRule = {
  dailyCapMinutes: 240,
  pageSize: 50,
  minScore: 1,
  divisions: [{ key: 'newcomer', maxPriorActiveWeeks: 0 }, { key: 'established' }]
};
const recompute = (version = 1) => recomputeGlobalBoard(db, WEEK, { version, rule });

const accounts: string[] = [];

beforeAll(async () => {
  if (enabled) await migrate(db);
});
afterEach(async () => {
  // Runs, opt-ins and board rows go with the account.
  if (accounts.length)
    await db.query('DELETE FROM accounts WHERE id = ANY($1::uuid[])', [accounts.splice(0)]);
});
afterAll(async () => {
  await db.end();
});

/** An opted-in account with one derived run of `minutes` in the test week. */
const runner = async (minutes: number) => {
  const account = await db.query<{ id: string }>(
    `INSERT INTO accounts (email, password_hash, age_asserted_at, age_policy_version)
     VALUES ($1, 'x', now(), '2026-01') RETURNING id`,
    [`global-board-${randomUUID()}@example.test`]
  );
  const accountId = account.rows[0]!.id;
  accounts.push(accountId);
  await db.query("INSERT INTO leaderboard_opt_ins (account_id, scope) VALUES ($1, 'global')", [
    accountId
  ]);
  const activity = await db.query<{ id: string }>(
    `INSERT INTO activity_submissions (account_id, idempotency_key, movement_type,
       request_fingerprint, status, processed_at, finalized_at)
     VALUES ($1, $2, 'run', 'fixture', 'derived', $3, $3) RETURNING id`,
    [accountId, randomUUID(), RUN_AT]
  );
  const activityId = activity.rows[0]!.id;
  await db.query(
    `INSERT INTO activity_validation_outputs (activity_id, active_duration_seconds, distance_meters,
       accepted_point_count, rejected_point_count, rejected_gap_count, validation_algorithm_version)
     VALUES ($1, $2, 1000, 50, 0, 0, 'fixture')`,
    [activityId, minutes * 60]
  );
  return { accountId, activityId };
};

/** Timestamps as text: a JS Date would drop the microseconds. */
const entry = async (accountId: string) =>
  (
    await db.query<{
      division: string;
      score: number;
      rank: number;
      rule_version: number;
      computed_at: string;
      xmin: string;
    }>(
      `SELECT division, score, rank, rule_version, computed_at::text AS computed_at,
         xmin::text AS xmin
       FROM global_board_entries WHERE period_start = $1::date AND account_id = $2`,
      [WEEK, accountId]
    )
  ).rows[0];

describePostgis('recomputing a global board', () => {
  it('leaves an unchanged row alone, then rewrites it when only the rule version changes', async () => {
    const { accountId } = await runner(30);

    await recompute();
    const first = await entry(accountId);
    expect(first).toMatchObject({ division: 'newcomer', score: 30, rank: 1, rule_version: 1 });

    await recompute();
    expect(await entry(accountId)).toEqual(first);

    await recompute(2);
    const updated = await entry(accountId);
    expect(updated).toMatchObject({ division: 'newcomer', score: 30, rank: 1, rule_version: 2 });
    expect(updated?.computed_at).not.toBe(first?.computed_at);
    expect(updated?.xmin).not.toBe(first?.xmin);
  });

  it.each([
    {
      change: 'the opt-in is revoked',
      sql: `UPDATE leaderboard_opt_ins SET revoked_at = now()
            WHERE account_id = $1 AND scope = 'global'`,
      target: 'accountId' as const
    },
    {
      change: 'the run is deleted',
      sql: `UPDATE activity_submissions SET status = 'deleted', deleted_at = now() WHERE id = $1`,
      target: 'activityId' as const
    }
  ])('removes only the affected row when $change', async ({ sql, target }) => {
    const staying = await runner(60);
    const leaving = await runner(30);
    await recompute();
    const before = await entry(staying.accountId);
    expect(before).toMatchObject({ score: 60, rank: 1 });
    expect(await entry(leaving.accountId)).toMatchObject({ score: 30, rank: 2 });

    await db.query(sql, [leaving[target]]);
    await recompute();

    expect(await entry(leaving.accountId)).toBeUndefined();
    expect(await entry(staying.accountId)).toEqual(before);
  });
});

describe('global board integration gate', () => {
  it('is open in CI', () => {
    expect(() => requirePostgisInCi()).not.toThrow();
  });
});
