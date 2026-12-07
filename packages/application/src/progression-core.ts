import { withTransaction, type Database } from '@runsphere/db';
import type { ProgressionRule, WeeklyConsistency } from '@runsphere/contracts';
import {
  MILLIS_PER_DAY,
  kolkataDate,
  parseProgressionRule,
  weeklyConsistency,
  weeklyPeriodStart,
  weeklyXpGrants,
  type RunSource,
  type ScoredActivity,
  type XpGrant
} from '@runsphere/domain';

/**
 * Shared progression bookkeeping for the progression and achievement routes.
 * All scoring reads server-derived activity only (ADR-0006).
 */
export interface ActiveProgressionRule {
  version: number;
  rule: ProgressionRule;
}

interface RuleRow {
  version: number;
  definition: unknown;
}

interface ActivityRow {
  active_duration_seconds: number;
  scored_at: Date;
}

interface SourcedActivityRow extends ActivityRow {
  source: RunSource;
}

type Queryable = Pick<Database, 'query'>;

/** SQL for the scoring instant on an activity_submissions row aliased as submission. */
export const ACTIVITY_SCORING_TIME =
  "(CASE WHEN submission.source = 'phone' THEN submission.processed_at ELSE submission.run_started_at END)";

export const LATE_IMPORT_PROGRESSION_TOPIC = 'progression.late_import';

export const loadActiveProgressionRule = async (
  database: Database
): Promise<ActiveProgressionRule | undefined> => {
  const result = await database.query<RuleRow>(
    `SELECT version, definition
     FROM rule_versions
     WHERE kind = 'progression' AND superseded_at IS NULL
     ORDER BY version DESC
     LIMIT 1`
  );
  const row = result.rows[0];
  if (!row) return undefined;
  return { version: row.version, rule: parseProgressionRule(row.definition) };
};

const scoredActivities = (rows: readonly ActivityRow[]): ScoredActivity[] =>
  rows.map((row) => ({
    activeDurationSeconds: row.active_duration_seconds,
    endedAt: row.scored_at
  }));

/**
 * Derived validated activities within `[start, end)`.
 *
 * A phone run counts in the week it was processed, as it always has: it's
 * uploaded as it finishes. An imported or synced run counts only in the week it
 * was actually run (`runSourceRules(...).xpOnlyInItsOwnWeek`, ADR-0020), so a
 * file of last year's runs can't fill this week's XP.
 */
const activityRowsInWindow = async (
  database: Queryable,
  accountId: string,
  start: Date,
  end: Date
): Promise<SourcedActivityRow[]> => {
  const result = await database.query<SourcedActivityRow>(
    `SELECT output.active_duration_seconds, ${ACTIVITY_SCORING_TIME} AS scored_at, submission.source
     FROM activity_submissions submission
     JOIN activity_validation_outputs output ON output.activity_id = submission.id
     WHERE submission.account_id = $1
       AND submission.status = 'derived'
       AND submission.deleted_at IS NULL
       AND ${ACTIVITY_SCORING_TIME} >= $2
       AND ${ACTIVITY_SCORING_TIME} < $3
     ORDER BY scored_at`,
    [accountId, start, end]
  );
  return result.rows;
};

export const derivedActivitiesInWindow = async (
  database: Queryable,
  accountId: string,
  start: Date,
  end: Date
): Promise<ScoredActivity[]> =>
  scoredActivities(await activityRowsInWindow(database, accountId, start, end));

/**
 * The account's full derived activity history (for lifetime achievements).
 * Runs read from a file don't count (`runSourceRules('file').countsForAchievements`,
 * ADR-0020): anyone can write one.
 */
export const allDerivedActivities = async (
  database: Database,
  accountId: string
): Promise<ScoredActivity[]> => {
  const result = await database.query<ActivityRow>(
    `SELECT output.active_duration_seconds, ${ACTIVITY_SCORING_TIME} AS scored_at
     FROM activity_submissions submission
     JOIN activity_validation_outputs output ON output.activity_id = submission.id
     WHERE submission.account_id = $1
       AND submission.status = 'derived'
       AND submission.deleted_at IS NULL
       AND submission.source <> 'file'
       AND ${ACTIVITY_SCORING_TIME} IS NOT NULL
     ORDER BY scored_at`,
    [accountId]
  );
  return scoredActivities(result.rows);
};

/** The Asia/Kolkata week containing `now` plus its stable date-string identity. */
export const currentWeek = (now: Date): { weekStart: Date; weekEnd: Date; periodStart: string } => {
  const weekStart = weeklyPeriodStart(now);
  return {
    weekStart,
    weekEnd: new Date(weekStart.getTime() + 7 * MILLIS_PER_DAY),
    periodStart: kolkataDate(weekStart)
  };
};

/** Projected XP for the open current week (never persisted). */
export const projectedWeekXp = (
  activities: readonly ScoredActivity[],
  rule: ProgressionRule,
  weekStart: Date
): number =>
  weeklyXpGrants(activities, rule, weekStart).reduce((total, grant) => total + grant.amount, 0);

/**
 * Persisted XP excluding any open-week activity grants. Achievements and quest
 * rewards count immediately regardless of period; activity grants are projected
 * for the current week and only become persisted once the week closes.
 */
export const persistedXpExcludingCurrentActivity = async (
  database: Database,
  accountId: string,
  currentPeriodStart: string
): Promise<number> => {
  const result = await database.query<{ total_xp: string }>(
    `SELECT coalesce(sum(amount), 0)::bigint::text AS total_xp
     FROM xp_entries
     WHERE account_id = $1
       AND NOT (source IN ('active_minutes', 'active_day_consistency') AND period_start >= $2::date)`,
    [accountId, currentPeriodStart]
  );
  return Number(result.rows[0]?.total_xp ?? 0);
};

// Older grants could include a file only if its recorded and processed dates
// were in the scored week. Validation output keeps the original processing
// timestamp even after duplicate replacement rewrites submission.processed_at.
const GRANT_CAN_INCLUDE_FILE = `EXISTS (
  SELECT 1 FROM activity_submissions file
  JOIN activity_validation_outputs validation ON validation.activity_id = file.id
  WHERE file.account_id = entry.account_id AND file.source = 'file'
    AND file.status IN ('derived', 'rejected', 'deleted')
    AND validation.active_duration_seconds >= 60
    AND validation.created_at <= entry.created_at
    AND file.run_started_at >= (entry.period_start::timestamp AT TIME ZONE 'Asia/Kolkata')
    AND file.run_started_at < ((entry.period_start + 7)::timestamp AT TIME ZONE 'Asia/Kolkata')
    AND validation.created_at >= (entry.period_start::timestamp AT TIME ZONE 'Asia/Kolkata')
    AND validation.created_at < ((entry.period_start + 7)::timestamp AT TIME ZONE 'Asia/Kolkata')
    AND (file.deleted_at IS NULL OR file.deleted_at > entry.created_at)
    AND (file.processed_at = validation.created_at OR file.processed_at > entry.created_at)
)`;

export const persistedXpForAchievements = async (
  database: Database,
  accountId: string,
  currentPeriodStart: string
): Promise<number> => {
  const result = await database.query<{ total_xp: string }>(
    `SELECT coalesce(sum(amount), 0)::text AS total_xp FROM (
       SELECT entry.amount
       FROM xp_entries entry
       WHERE entry.account_id = $1
         AND (entry.source NOT IN ('active_minutes', 'active_day_consistency')
           OR (entry.period_start < $2::date AND NOT ${GRANT_CAN_INCLUDE_FILE}
             AND NOT EXISTS (
               SELECT 1 FROM progression_achievement_weeks saved
               WHERE saved.account_id = entry.account_id AND saved.period_start = entry.period_start
             )))
       UNION ALL
       SELECT amount FROM progression_achievement_weeks
       WHERE account_id = $1 AND period_start < $2::date
     ) eligible`,
    [accountId, currentPeriodStart]
  );
  return Number(result.rows[0]?.total_xp ?? 0);
};

export const weeklyConsistencyFor = (
  activities: readonly ScoredActivity[],
  rule: ProgressionRule,
  now: Date,
  weekStart: Date
): WeeklyConsistency =>
  weeklyConsistency(activities, {
    now,
    periodStart: weekStart,
    dailyCapMinutes: rule.dailyCapMinutes,
    minMinutesPerActiveDay: rule.minMinutesPerActiveDay,
    goalActiveDays: rule.goalActiveDays
  });

/** Write one XP grant. Idempotent on (account, dedupe key). */
export const insertXpGrant = async (
  database: Queryable,
  accountId: string,
  version: number,
  grant: XpGrant
): Promise<void> => {
  await database.query(
    `INSERT INTO xp_entries (account_id, source, amount, rule_version, dedupe_key, period_start)
     VALUES ($1, $2, $3, $4, $5, $6::date)
     ON CONFLICT (account_id, dedupe_key) DO NOTHING`,
    [accountId, grant.source, grant.amount, String(version), grant.dedupeKey, grant.periodStart]
  );
};

/** Pin the rule once for accounts that do not already have a grant for the week. */
const progressionPeriodRuleVersion = async (
  database: Queryable,
  periodStart: string,
  weekEnd: Date,
  previousVersion: string | undefined
): Promise<number> => {
  const current = await database.query<{ progression_rule_version: number | null }>(
    'SELECT progression_rule_version FROM weekly_periods WHERE period_start = $1::date',
    [periodStart]
  );
  const pinned = current.rows[0]?.progression_rule_version;
  if (pinned != null) return pinned;
  const inserted = await database.query<{ progression_rule_version: number }>(
    `INSERT INTO weekly_periods (period_start, period_end, progression_rule_version)
     VALUES ($1::date, $1::date + 7, coalesce($3::integer,
       (SELECT version FROM rule_versions WHERE kind = 'progression' AND effective_at < $2
        ORDER BY effective_at DESC, version DESC LIMIT 1),
       (SELECT version FROM rule_versions WHERE kind = 'progression'
        ORDER BY effective_at, version LIMIT 1)))
     ON CONFLICT (period_start) DO UPDATE
     SET progression_rule_version = coalesce(weekly_periods.progression_rule_version, EXCLUDED.progression_rule_version)
     RETURNING progression_rule_version`,
    [periodStart, weekEnd, previousVersion ?? null]
  );
  return inserted.rows[0]!.progression_rule_version;
};

/**
 * Persist one account's activity XP for one closed Asia/Kolkata week.
 *
 * A late import can raise a closed week's capped score. Add the difference to
 * the ledger under the original rule without rewriting grants already awarded.
 * Serialize the comparison and inserts with the week-close and sync callers.
 */
export const finalizeProgressionWeek = async (
  database: Database,
  accountId: string,
  weekStart: Date,
  loaded: ActiveProgressionRule
): Promise<number> =>
  withTransaction(database, async (client) => {
    const periodStart = kolkataDate(weekStart);
    const weekEnd = new Date(weekStart.getTime() + 7 * MILLIS_PER_DAY);
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [
      `progression:${accountId}:${periodStart}`
    ]);
    const previous = await client.query<{
      source: XpGrant['source'];
      amount: string;
      rule_version: string;
      eligible_amount: string;
    }>(
      `SELECT entry.source, sum(entry.amount)::text AS amount,
         (array_agg(entry.rule_version ORDER BY entry.created_at, entry.id))[1] AS rule_version,
         coalesce(sum(entry.amount) FILTER (WHERE NOT ${GRANT_CAN_INCLUDE_FILE}
           AND NOT EXISTS (
             SELECT 1 FROM progression_achievement_weeks saved
             WHERE saved.account_id = entry.account_id AND saved.period_start = entry.period_start
           )), 0)::text AS eligible_amount
       FROM xp_entries entry
       WHERE entry.account_id = $1 AND entry.period_start = $2::date
         AND entry.source IN ('active_minutes', 'active_day_consistency')
       GROUP BY entry.source
       ORDER BY min(entry.created_at), entry.source`,
      [accountId, periodStart]
    );
    const previousVersion = previous.rows[0]?.rule_version;
    const periodVersion = await progressionPeriodRuleVersion(
      client,
      periodStart,
      weekEnd,
      previousVersion
    );
    const version = Number(previousVersion ?? periodVersion);
    let rule = loaded.rule;
    if (version !== loaded.version) {
      const prior = await client.query<RuleRow>(
        "SELECT version, definition FROM rule_versions WHERE kind = 'progression' AND version = $1",
        [version]
      );
      if (!prior.rows[0]) throw new Error(`Progression rule version ${version} is unavailable`);
      rule = parseProgressionRule(prior.rows[0].definition);
    }
    const rows = await activityRowsInWindow(client, accountId, weekStart, weekEnd);
    const grants = weeklyXpGrants(scoredActivities(rows), rule, weekStart);
    const eligible = projectedWeekXp(
      scoredActivities(rows.filter((row) => row.source !== 'file')),
      rule,
      weekStart
    );
    const eligibleLegacy = previous.rows.reduce((sum, row) => sum + Number(row.eligible_amount), 0);
    await client.query(
      `INSERT INTO progression_achievement_weeks (account_id, period_start, amount)
       VALUES ($1, $2::date, $3)
       ON CONFLICT (account_id, period_start) DO UPDATE SET amount = EXCLUDED.amount
       WHERE progression_achievement_weeks.amount < EXCLUDED.amount`,
      [accountId, periodStart, Math.max(eligible, eligibleLegacy)]
    );
    let written = 0;
    for (const grant of grants) {
      const awarded = Number(previous.rows.find((row) => row.source === grant.source)?.amount ?? 0);
      if (grant.amount <= awarded) continue;
      await insertXpGrant(client, accountId, version, {
        ...grant,
        amount: grant.amount - awarded,
        dedupeKey: awarded === 0 ? grant.dedupeKey : `${grant.dedupeKey}:${grant.amount}`
      });
      written += 1;
    }
    return written;
  });

/** A late import can arrive after the regular week-close cursor passed its week. */
export const finalizeProgressionForLateImport = async (
  database: Database,
  activityId: string,
  now: Date = new Date()
): Promise<number | undefined> => {
  const result = await database.query<{ account_id: string; run_started_at: Date }>(
    `SELECT account_id, run_started_at
     FROM activity_submissions
     WHERE id = $1 AND status = 'derived' AND deleted_at IS NULL
       AND source <> 'phone' AND run_started_at < $2`,
    [activityId, weeklyPeriodStart(now)]
  );
  const run = result.rows[0];
  if (!run) return undefined;
  const loaded = await loadActiveProgressionRule(database);
  if (!loaded) throw new Error('Progression rule is unavailable');
  return finalizeProgressionWeek(
    database,
    run.account_id,
    weeklyPeriodStart(run.run_started_at),
    loaded
  );
};
