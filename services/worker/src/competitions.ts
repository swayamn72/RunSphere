import { withTransaction, type Database } from '@runsphere/db';
import { ACTIVITY_SCORING_TIME } from '@runsphere/application/progression';
import {
  challengeModeScore,
  challengeWindow,
  competitionRanking,
  competitionStatusDue,
  kolkataDateStart,
  parseChallengeRule,
  type ChallengeMode,
  type ChallengeRule,
  type CompetitionStatus,
  type ScoredActivity
} from '@runsphere/domain';

/**
 * Scheduled competition lifecycle (Phase 3, milestone 3.6).
 *
 * The clock, not a person, moves a competition through its states: an
 * announced event opens when its window starts, closes when the window ends,
 * and stops being provisional when the stated dispute period has elapsed. Each
 * transition is decided by a pure predicate in `@runsphere/domain`, so the
 * worker never invents a rule the tests do not also see.
 *
 * Scoring happens exactly once, in the transaction that marks the competition
 * closed, from server-derived validated activity only. The row lock and the
 * status read under it are the idempotence: a failed pass leaves the
 * competition open and the next sweep tries again, and a scored competition is
 * never scored twice.
 */

/** The pool, or one transaction's client. */
type Queryable = Pick<Database, 'query'>;

/**
 * The dates are read as text: the driver turns a `date` into local midnight,
 * which is the day before on a host east of UTC.
 */
const DUE_COLUMNS = `id, mode, status, period_start::text AS period_start,
  period_end::text AS period_end, dispute_period_hours, rule_version, closed_at`;

/**
 * When the clock next moves a competition: the SQL twin of
 * `competitionStatusDue`, so the two must change together. It is null, and so
 * never due, for a closed row with no `closed_at`, as in the domain.
 */
const NEXT_TRANSITION_AT = `CASE status
    WHEN 'published' THEN period_start::timestamp AT TIME ZONE 'Asia/Kolkata'
    WHEN 'open' THEN period_end::timestamp AT TIME ZONE 'Asia/Kolkata'
    WHEN 'closed' THEN closed_at + dispute_period_hours * interval '1 hour'
  END`;

interface DueCompetitionRow {
  id: string;
  mode: ChallengeMode;
  status: CompetitionStatus;
  period_start: string;
  period_end: string;
  dispute_period_hours: number;
  rule_version: number;
  closed_at: Date | null;
}

interface ActivityRow {
  account_id: string;
  active_duration_seconds: number;
  scored_at: Date;
}

const windowDays = (row: DueCompetitionRow): number =>
  Math.round(
    (kolkataDateStart(row.period_end).getTime() - kolkataDateStart(row.period_start).getTime()) /
      86_400_000
  );

const statusDue = (row: DueCompetitionRow, now: Date): CompetitionStatus | undefined =>
  competitionStatusDue(
    {
      status: row.status,
      opensAt: kolkataDateStart(row.period_start),
      closesAt: kolkataDateStart(row.period_end),
      disputePeriodHours: row.dispute_period_hours,
      closedAt: row.closed_at ?? undefined
    },
    now
  );

/**
 * The rule version recorded on the competition, not the newest one. An event
 * is always scored under the rules it was announced with, even if a newer rule
 * has been published since.
 */
const loadRule = async (db: Queryable, version: number): Promise<ChallengeRule | undefined> => {
  const result = await db.query<{ definition: unknown }>(
    `SELECT definition FROM rule_versions WHERE kind = 'competition' AND version = $1`,
    [version]
  );
  const row = result.rows[0];
  return row ? parseChallengeRule(row.definition) : undefined;
};

/**
 * Score every enrolled participant and close the competition.
 *
 * Only accounts that are *still enrolled and still live* are scored:
 * withdrawing ends the claim to a place in the result, which is the same rule
 * every other contest follows.
 *
 * The API's enrollment route locks the same row, so the entrants read here are
 * final: a withdrawal it accepted is already visible, and a later one is
 * refused (B129). Only the id is taken from the caller; the rest is read again
 * under the lock, because the sweep's copy may be out of date.
 *
 * Returns whether this call closed it.
 */
export const closeCompetition = (
  db: Database,
  { id }: Pick<DueCompetitionRow, 'id'>,
  now: Date = new Date()
): Promise<boolean> => withTransaction(db, (client) => closeLocked(client, id, now));

const closeLocked = async (client: Queryable, id: string, now: Date): Promise<boolean> => {
  const locked = await client.query<DueCompetitionRow>(
    `SELECT ${DUE_COLUMNS} FROM competitions WHERE id = $1 FOR UPDATE`,
    [id]
  );
  const competition = locked.rows[0];
  // Gone, cancelled, or closed by another sweep, which owns the result rows.
  if (!competition || statusDue(competition, now) !== 'closed') return false;

  const rule = await loadRule(client, competition.rule_version);
  // A rule that can no longer be read is left for a human: the competition
  // stays open rather than closing with invented scores.
  if (!rule) return false;
  if (!rule.modes.includes(competition.mode)) return false;

  const claimed = await client.query<{ id: string }>(
    `UPDATE competitions SET status = 'closed', closed_at = now()
     WHERE id = $1 AND status IN ('published', 'open') RETURNING id`,
    [competition.id]
  );
  if (!claimed.rows[0]) return false;

  const window = challengeWindow(competition.period_start, windowDays(competition));
  const participants = await client.query<{ account_id: string }>(
    `SELECT enrollment.account_id
     FROM competition_enrollments enrollment
     JOIN accounts account ON account.id = enrollment.account_id AND account.deleted_at IS NULL
     WHERE enrollment.competition_id = $1 AND enrollment.withdrawn_at IS NULL
     ORDER BY enrollment.account_id`,
    [competition.id]
  );
  const accountIds = participants.rows.map((row) => row.account_id);

  const activities = accountIds.length
    ? await client.query<ActivityRow>(
        `SELECT submission.account_id, output.active_duration_seconds, ${ACTIVITY_SCORING_TIME} AS scored_at
         FROM activity_submissions submission
         JOIN activity_validation_outputs output ON output.activity_id = submission.id
         WHERE submission.account_id = ANY($1::uuid[])
           AND submission.status = 'derived'
           AND submission.deleted_at IS NULL
           AND ${ACTIVITY_SCORING_TIME} >= $2
           AND ${ACTIVITY_SCORING_TIME} < $3
         ORDER BY submission.account_id, scored_at`,
        [accountIds, window.periodStart, window.periodEnd]
      )
    : { rows: [] as ActivityRow[] };

  const byAccount = new Map<string, ScoredActivity[]>();
  for (const row of activities.rows) {
    const bucket = byAccount.get(row.account_id) ?? [];
    bucket.push({
      activeDurationSeconds: row.active_duration_seconds,
      endedAt: row.scored_at
    });
    byAccount.set(row.account_id, bucket);
  }

  const scored = accountIds
    .map((accountId) => ({
      accountId,
      score: challengeModeScore(
        competition.mode,
        window,
        byAccount.get(accountId) ?? [],
        // No quest completion is recorded anywhere, which is why no rule
        // enables that mode and this list is never the scoring input.
        [],
        rule.dailyCapMinutes,
        rule.minMinutesPerActiveDay
      )
    }))
    .sort(
      (left, right) => right.score - left.score || left.accountId.localeCompare(right.accountId)
    );
  const ranks = competitionRanking(scored.map((entry) => entry.score));

  if (!scored.length) return true;

  // One statement each, however many entered: the row lock is held until commit,
  // so a round trip per entrant would keep enrollment requests waiting.
  const rankedIds = scored.map((entry) => entry.accountId);
  await client.query(
    `INSERT INTO competition_results (competition_id, account_id, score, rank)
     SELECT $1::uuid, account_id, score, place
     FROM unnest($2::uuid[], $3::int[], $4::int[]) AS entries(account_id, score, place)
     ON CONFLICT (competition_id, account_id) DO NOTHING`,
    [competition.id, rankedIds, scored.map((entry) => entry.score), ranks]
  );
  // The 014 inbox trigger fans each row out to `notification.created`. The
  // body carries no score and no rank, and it says the result is provisional
  // because at this moment it is: the dispute period has just started.
  await client.query(
    `INSERT INTO notification_inbox (account_id, kind, title, body, deep_link)
     SELECT account_id, 'competition', 'Competition closed',
       'The competition has finished. Results are provisional until the dispute period ends.',
       $2::text
     FROM unnest($1::uuid[]) AS entrants(account_id)`,
    [rankedIds, `runsphere://competitions/${competition.id}`]
  );
  return true;
};

/**
 * Advance every competition the clock has moved past.
 *
 * Opening and finalizing are status changes only — no scores are involved —
 * so they are single guarded updates. Closing is the one that scores, and it
 * runs through `closeCompetition`.
 */
export const processCompetitions = async (
  db: Database,
  now: Date = new Date()
): Promise<number> => {
  // Filtered before the limit: otherwise 100 rows still waiting, such as closed
  // events in a long dispute period, would keep a due one out of every sweep.
  const due = await db.query<DueCompetitionRow>(
    `SELECT ${DUE_COLUMNS}
     FROM competitions
     WHERE status IN ('published', 'open', 'closed')
       AND ${NEXT_TRANSITION_AT} <= $1
     ORDER BY ${NEXT_TRANSITION_AT}, id
     LIMIT 100`,
    [now]
  );

  let advanced = 0;
  for (const competition of due.rows) {
    const next = statusDue(competition, now);
    if (!next) continue;

    if (next === 'open') {
      const opened = await db.query<{ id: string }>(
        `UPDATE competitions SET status = 'open'
         WHERE id = $1 AND status = 'published' RETURNING id`,
        [competition.id]
      );
      if (opened.rows[0]) advanced += 1;
      continue;
    }
    if (next === 'closed') {
      if (await closeCompetition(db, competition, now)) advanced += 1;
      continue;
    }
    if (next === 'finalized') {
      // The dispute period has elapsed. Nothing is rescored: this records that
      // the stated span passed and the result is no longer provisional.
      const finalized = await db.query<{ id: string }>(
        `UPDATE competitions SET status = 'finalized', finalized_at = now()
         WHERE id = $1 AND status = 'closed' RETURNING id`,
        [competition.id]
      );
      if (finalized.rows[0]) advanced += 1;
    }
  }
  return advanced;
};
