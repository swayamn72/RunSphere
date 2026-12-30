import { withTransaction, type Database } from '@runsphere/db';
import { ACTIVITY_SCORING_TIME } from '@runsphere/application/progression';
import {
  SHARING_SUSPENDED_KINDS,
  cappedWeeklyActiveMinutes,
  competitionRanking,
  divisionFor,
  kolkataDate,
  kolkataDateStart,
  parseGlobalBoardRule,
  rankedOnGlobalBoard,
  weeklyPeriodStart,
  type GlobalBoardRule,
  type ScoredActivity
} from '@runsphere/domain';

/**
 * Global board materialization (Phase 3, milestone 3.5).
 *
 * Every score on the board is derived here from server-derived validated
 * activity — the client never reports a total and the API never computes one.
 * The job is a recompute rather than an increment, which makes it idempotent
 * (safe on every poll) and self-healing: a late validation, a corrected
 * activity, or a withdrawn opt-in all land correctly on the next pass.
 *
 * Only the open week and the week just closed are recomputed. Validation is
 * asynchronous, so a Sunday-evening walk can be validated on Monday and
 * belongs to the week it happened in; older weeks are history and are never
 * rewritten (ADR-0006).
 */

interface ActivityRow {
  account_id: string;
  active_duration_seconds: number;
  scored_at: Date;
}

const WEEK_MILLIS = 7 * 86_400_000;

/**
 * The published rule, or `undefined` when the global board is not enabled on
 * this deployment — in which case nothing is computed rather than computed
 * under a guess.
 */
export const loadGlobalBoardRule = async (
  db: Database
): Promise<{ version: number; rule: GlobalBoardRule } | undefined> => {
  const result = await db.query<{ version: number; definition: unknown }>(
    `SELECT version, definition FROM rule_versions
     WHERE kind = 'global_board' AND superseded_at IS NULL
     ORDER BY version DESC LIMIT 1`
  );
  const row = result.rows[0];
  if (!row) return undefined;
  return { version: row.version, rule: parseGlobalBoardRule(row.definition) };
};

/**
 * Recompute one week of the board from scratch.
 *
 * Membership of the board is the live opt-in and nothing else: an account that
 * revoked it is gone from the next recompute, which is what "separately
 * revocable" has to mean in practice (ADR-0007). An account with no qualifying
 * score is simply absent rather than listed against a zero.
 */
export const recomputeGlobalBoard = async (
  db: Database,
  periodStart: string,
  published: { version: number; rule: GlobalBoardRule }
): Promise<number> => {
  const weekStart = kolkataDateStart(periodStart);
  const weekEnd = new Date(weekStart.getTime() + WEEK_MILLIS);

  // A sharing suspension takes an account off the board it had already
  // joined, not merely off the ones it has not. Recomputing from scratch is
  // what makes that possible: the next pass simply leaves them out.
  const optedIn = await db.query<{ account_id: string }>(
    `SELECT optin.account_id
     FROM leaderboard_opt_ins optin
     JOIN accounts account ON account.id = optin.account_id AND account.deleted_at IS NULL
     WHERE optin.scope = 'global' AND optin.revoked_at IS NULL
       AND NOT EXISTS (SELECT 1 FROM sanctions suspension
         WHERE suspension.account_id = optin.account_id
           AND suspension.kind = ANY($1::text[])
           AND suspension.revoked_at IS NULL
           AND (suspension.expires_at IS NULL OR suspension.expires_at > now()))
     ORDER BY optin.account_id`,
    [[...SHARING_SUSPENDED_KINDS]]
  );
  const accountIds = optedIn.rows.map((row) => row.account_id);
  if (!accountIds.length) {
    await db.query('DELETE FROM global_board_entries WHERE period_start = $1::date', [periodStart]);
    return 0;
  }

  const activities = await db.query<ActivityRow>(
    `SELECT submission.account_id, output.active_duration_seconds, ${ACTIVITY_SCORING_TIME} AS scored_at
     FROM activity_submissions submission
     JOIN activity_validation_outputs output ON output.activity_id = submission.id
     WHERE submission.account_id = ANY($1::uuid[])
       AND submission.status = 'derived'
       AND submission.deleted_at IS NULL
       AND ${ACTIVITY_SCORING_TIME} >= $2
       AND ${ACTIVITY_SCORING_TIME} < $3`,
    [accountIds, weekStart, weekEnd]
  );
  const byAccount = new Map<string, ScoredActivity[]>();
  for (const row of activities.rows) {
    const bucket = byAccount.get(row.account_id) ?? [];
    bucket.push({
      activeDurationSeconds: row.active_duration_seconds,
      endedAt: row.scored_at
    });
    byAccount.set(row.account_id, bucket);
  }

  // The published minimum score is at least 1, so an account with no activity
  // this week cannot be ranked and its full history is never worth reading.
  const activeIds = accountIds.filter((accountId) => byAccount.has(accountId));

  // How many earlier Kolkata weeks each account was active in. This is the
  // whole input to the division band: a count of weeks, never a score, a pace,
  // or a place.
  const history = await db.query<{ account_id: string; prior_weeks: string }>(
    `SELECT submission.account_id,
       count(DISTINCT date_trunc('week', ${ACTIVITY_SCORING_TIME} AT TIME ZONE 'Asia/Kolkata'))::text
         AS prior_weeks
     FROM activity_submissions submission
     WHERE submission.account_id = ANY($1::uuid[])
       AND submission.status = 'derived'
       AND submission.deleted_at IS NULL
       AND ${ACTIVITY_SCORING_TIME} < $2
     GROUP BY submission.account_id`,
    [activeIds, weekStart]
  );
  const priorWeeks = new Map(
    history.rows.map((row) => [row.account_id, Number(row.prior_weeks)] as const)
  );

  const qualified = activeIds
    .map((accountId) => ({
      accountId,
      score: cappedWeeklyActiveMinutes(
        byAccount.get(accountId) ?? [],
        weekStart,
        published.rule.dailyCapMinutes
      ),
      division: divisionFor(priorWeeks.get(accountId) ?? 0, published.rule)
    }))
    .filter((entry) => rankedOnGlobalBoard(entry.score, published.rule));

  // Ranked within the division, so a newcomer's week is never measured against
  // an established account's. Equal scores share a rank; the account id only
  // orders the list, and is never a tiebreak anyone is shown.
  const byDivision = new Map<string, typeof qualified>();
  for (const entry of qualified) {
    const bucket = byDivision.get(entry.division) ?? [];
    bucket.push(entry);
    byDivision.set(entry.division, bucket);
  }
  const ranked: { accountId: string; division: string; score: number; rank: number }[] = [];
  for (const [division, bucket] of byDivision) {
    const ordered = [...bucket].sort(
      (left, right) => right.score - left.score || left.accountId.localeCompare(right.accountId)
    );
    const ranks = competitionRanking(ordered.map((entry) => entry.score));
    ordered.forEach((entry, index) => {
      ranked.push({
        accountId: entry.accountId,
        division,
        score: entry.score,
        rank: ranks[index]!
      });
    });
  }

  await withTransaction(db, async (client) => {
    // The opt-ins were read before this transaction. One revoked since then
    // is dropped here, and one being revoked now waits for this commit, after
    // which the opt-out's own delete removes the row: either way, nobody who
    // left is written back onto the board.
    const stillIn = await client.query<{ account_id: string }>(
      `SELECT account_id FROM leaderboard_opt_ins
       WHERE scope = 'global' AND revoked_at IS NULL AND account_id = ANY($1::uuid[])
       FOR SHARE`,
      [ranked.map((entry) => entry.accountId)]
    );
    const live = new Set(stillIn.rows.map((row) => row.account_id));
    // Keep only accounts both ranked and still opted in, so a revoked opt-in, a
    // suspension, or a deleted activity cannot leave a stale row on the board.
    // With nobody left the array is empty and this clears the whole week.
    await client.query(
      `DELETE FROM global_board_entries
       WHERE period_start = $1::date AND account_id <> ALL($2::uuid[])`,
      [periodStart, [...live]]
    );
    // Bound each write while keeping the opt-in locks and the entire update in
    // this transaction. Never renumber after the live recheck. Unchanged rows
    // are not rewritten, so `computed_at` is when a standing last changed.
    const batchSize = 1000;
    for (let start = 0; start < ranked.length; start += batchSize) {
      const rows = ranked
        .slice(start, start + batchSize)
        .filter((entry) => live.has(entry.accountId));
      if (!rows.length) continue;
      await client.query(
        `INSERT INTO global_board_entries (period_start, account_id, division, score, rank,
           rule_version)
         SELECT $1::date, account_id, division, score, position, $6
         FROM unnest($2::uuid[], $3::text[], $4::int[], $5::int[])
           AS entries(account_id, division, score, position)
         ON CONFLICT (period_start, account_id) DO UPDATE
         SET division = EXCLUDED.division, score = EXCLUDED.score, rank = EXCLUDED.rank,
           rule_version = EXCLUDED.rule_version, computed_at = now()
         WHERE (global_board_entries.division, global_board_entries.score,
             global_board_entries.rank, global_board_entries.rule_version)
           IS DISTINCT FROM
             (EXCLUDED.division, EXCLUDED.score, EXCLUDED.rank, EXCLUDED.rule_version)`,
        [
          periodStart,
          rows.map((r) => r.accountId),
          rows.map((r) => r.division),
          rows.map((r) => r.score),
          rows.map((r) => r.rank),
          published.version
        ]
      );
    }
  });
  return ranked.length;
};

/** Recompute the open week and the week just closed. */
export const processGlobalBoards = async (
  db: Database,
  now: Date = new Date()
): Promise<number> => {
  const published = await loadGlobalBoardRule(db);
  if (!published) return 0;
  const openWeek = weeklyPeriodStart(now);
  const previousWeek = new Date(openWeek.getTime() - WEEK_MILLIS);

  let written = 0;
  for (const week of [openWeek, previousWeek]) {
    written += await recomputeGlobalBoard(db, kolkataDate(week), published);
  }
  return written;
};
