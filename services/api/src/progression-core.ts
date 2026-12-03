import type { Database } from '@runsphere/db';
import type { ProgressionRule, WeeklyConsistency } from '@runsphere/contracts';
import {
  MILLIS_PER_DAY,
  kolkataDate,
  parseProgressionRule,
  weeklyConsistency,
  weeklyPeriodStart,
  weeklyXpGrants,
  type ScoredActivity,
  type XpGrant
} from '@runsphere/domain';

/**
 * Shared progression bookkeeping shared by the progression and achievement
 * routes so XP accounting (persisted + live projection) has a single source of
 * truth. All scoring reads server-derived activity only; `processed_at` is the
 * authoritative end instant (ADR-0006).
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
  processed_at: Date;
}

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
    endedAt: row.processed_at
  }));

/**
 * Derived validated activities within `[start, end)`.
 *
 * A phone run counts in the week it was processed, as it always has: it's
 * uploaded as it finishes. An imported or synced run counts only in the week it
 * was actually run (`runSourceRules(...).xpOnlyInItsOwnWeek`, ADR-0020), so a
 * file of last year's runs can't fill this week's XP.
 */
export const derivedActivitiesInWindow = async (
  database: Database,
  accountId: string,
  start: Date,
  end: Date
): Promise<ScoredActivity[]> => {
  const result = await database.query<ActivityRow>(
    `SELECT output.active_duration_seconds, submission.processed_at
     FROM activity_submissions submission
     JOIN activity_validation_outputs output ON output.activity_id = submission.id
     WHERE submission.account_id = $1
       AND submission.status = 'derived'
       AND submission.deleted_at IS NULL
       AND CASE WHEN submission.source = 'phone'
         THEN submission.processed_at >= $2 AND submission.processed_at < $3
         ELSE submission.run_started_at >= $2 AND submission.run_started_at < $3
       END
     ORDER BY submission.processed_at`,
    [accountId, start, end]
  );
  return scoredActivities(result.rows);
};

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
    `SELECT output.active_duration_seconds, submission.processed_at
     FROM activity_submissions submission
     JOIN activity_validation_outputs output ON output.activity_id = submission.id
     WHERE submission.account_id = $1
       AND submission.status = 'derived'
       AND submission.deleted_at IS NULL
       AND submission.source <> 'file'
     ORDER BY submission.processed_at`,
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

type Queryable = Pick<Database, 'query'>;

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

/** Ensure the immutable weekly period record exists for a week being closed. */
export const ensureWeeklyPeriod = async (
  database: Queryable,
  periodStart: string
): Promise<void> => {
  await database.query(
    `INSERT INTO weekly_periods (period_start, period_end)
     VALUES ($1::date, $1::date + 7)
     ON CONFLICT (period_start) DO NOTHING`,
    [periodStart]
  );
};

/**
 * Persist one account's activity XP for one closed Asia/Kolkata week.
 *
 * The single implementation behind both `POST /v1/progression/sync` and the
 * worker's week-close job. Idempotent: grants carry dedupe keys, so running it
 * twice, or from both places, writes each grant once. Returns the number of
 * grants computed for the week.
 */
export const finalizeProgressionWeek = async (
  database: Database,
  accountId: string,
  weekStart: Date,
  loaded: ActiveProgressionRule
): Promise<number> => {
  const weekEnd = new Date(weekStart.getTime() + 7 * MILLIS_PER_DAY);
  const activities = await derivedActivitiesInWindow(database, accountId, weekStart, weekEnd);
  const grants = weeklyXpGrants(activities, loaded.rule, weekStart);
  await ensureWeeklyPeriod(database, kolkataDate(weekStart));
  for (const grant of grants) await insertXpGrant(database, accountId, loaded.version, grant);
  return grants.length;
};
