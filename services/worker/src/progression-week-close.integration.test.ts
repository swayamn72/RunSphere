import { randomUUID } from 'node:crypto';
import {
  createDatabase,
  defaultDatabaseUrl,
  migrate,
  postgisIntegrationEnabled,
  requirePostgisInCi
} from '@runsphere/db';
import {
  MILLIS_PER_DAY,
  kolkataDate,
  kolkataDateStart,
  weeklyPeriodStart,
  type RunSource
} from '@runsphere/domain';
import { buildApp } from '@runsphere/api';
import { syncAchievements } from '@runsphere/api/achievements';
import {
  LATE_IMPORT_PROGRESSION_TOPIC,
  finalizeProgressionWeek,
  loadActiveProgressionRule,
  persistedXpForAchievements
} from '@runsphere/api/progression';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { processProgressionWeekClose } from './progression-week-close.js';
import { processNextDelivery } from './worker.js';

/**
 * B2 against real PostgreSQL: a closed week's activity XP is persisted by the
 * worker, so it survives the Monday rollover, and finalizing twice writes
 * nothing new.
 */

const enabled = postgisIntegrationEnabled();
const describePostgis = enabled ? describe : describe.skip;
const db = createDatabase(defaultDatabaseUrl(process.env));
const app = buildApp({ db, authSecret: 'progression-week-close-integration-secret' });

beforeAll(async () => {
  if (enabled) await migrate(db);
});
afterAll(async () => {
  await app.close();
  await db.end();
});

const register = async () => {
  const response = await app.inject({
    method: 'POST',
    url: '/v1/auth/register',
    remoteAddress: `192.0.2.${Math.floor(Math.random() * 250) + 1}`,
    payload: {
      email: `xp-${randomUUID()}@example.test`,
      password: 'a-safe-pilot-password',
      dateOfBirth: '1990-01-01',
      policyVersion: 'm2'
    }
  });
  expect(response.statusCode).toBe(201);
  const { accessToken } = response.json() as { accessToken: string };
  return {
    accessToken,
    accountId: JSON.parse(Buffer.from(accessToken.split('.')[0]!, 'base64url').toString())
      .sub as string
  };
};

/** A derived run of `seconds` active time, processed at `processedAt`. */
const derivedRun = async (
  accountId: string,
  processedAt: Date,
  seconds: number,
  source: RunSource = 'phone',
  startedAt?: Date
) => {
  const inserted = await db.query<{ id: string }>(
    `INSERT INTO activity_submissions (account_id, idempotency_key, movement_type, request_fingerprint,
       status, processed_at, finalized_at, source, run_started_at)
     VALUES ($1, $2, 'run', 'fixture', 'derived', $3, $3, $4, $5) RETURNING id`,
    [accountId, randomUUID(), processedAt, source, startedAt ?? null]
  );
  const activityId = inserted.rows[0]!.id;
  await db.query(
    `INSERT INTO activity_validation_outputs (activity_id, active_duration_seconds, distance_meters,
       accepted_point_count, rejected_point_count, rejected_gap_count, validation_algorithm_version,
       created_at)
     VALUES ($1, $2, 1000, 50, 0, 0, 'fixture', $3)`,
    [activityId, seconds, processedAt]
  );
  return activityId;
};

const xpFor = async (accountId: string, periodStart: string) =>
  (
    await db.query<{ source: string; amount: number }>(
      `SELECT source, amount FROM xp_entries WHERE account_id = $1 AND period_start = $2::date
       ORDER BY source, created_at`,
      [accountId, periodStart]
    )
  ).rows;

const legacyXp = async (accountId: string, period: string, createdAt: Date) => {
  await db.query(
    `INSERT INTO xp_entries (account_id, source, amount, rule_version, dedupe_key, period_start, created_at)
     VALUES ($1, 'active_minutes', 240, '1', $3, $2::date, $4),
            ($1, 'active_day_consistency', 20, '1', $5, $2::date, $4)`,
    [accountId, period, `active_minutes:${period}`, createdAt, `active_day_consistency:${period}`]
  );
};

describePostgis('progression week close (B2)', () => {
  it('persists last week’s XP and does not double it on a second pass', async () => {
    const me = await register();
    const now = new Date();
    const thisWeek = weeklyPeriodStart(now);
    // Mid-morning on the Tuesday of last week, Kolkata time.
    const lastWeek = new Date(thisWeek.getTime() - 7 * 86_400_000);
    const lastWeekId = kolkataDate(lastWeek);
    await derivedRun(
      me.accountId,
      new Date(lastWeek.getTime() + 86_400_000 + 4 * 3_600_000),
      30 * 60
    );

    // In production a run is always processed in the open week, so a week has
    // never been finalized before its runs exist. This fixture writes into a
    // past week, and a persistent test database may already have closed it in
    // an earlier run, so reopen it (and anything later) to match reality.
    await db.query(
      'UPDATE weekly_periods SET progression_finalized_at = NULL WHERE period_start >= $1::date',
      [lastWeekId]
    );

    // The job takes one week per sweep, oldest first, and the test database
    // may hold other unfinalized weeks; sweep until ours is done.
    for (let sweep = 0; sweep < 25; sweep += 1) {
      const outcome = await processProgressionWeekClose({ db }, now);
      if (outcome.week === lastWeekId || outcome.week === undefined) break;
    }

    // Rule v1: 1 XP per active minute and 20 per active day.
    expect(await xpFor(me.accountId, lastWeekId)).toEqual([
      { source: 'active_day_consistency', amount: 20 },
      { source: 'active_minutes', amount: 30 }
    ]);
    const period = await db.query<{ finalized: boolean }>(
      `SELECT progression_finalized_at IS NOT NULL AS finalized FROM weekly_periods
       WHERE period_start = $1::date`,
      [lastWeekId]
    );
    expect(period.rows[0]?.finalized).toBe(true);

    // A second pass writes nothing new.
    await processProgressionWeekClose({ db }, now);
    expect(await xpFor(me.accountId, lastWeekId)).toHaveLength(2);

    // And it now counts in the lifetime total the app reads.
    const summary = await app.inject({
      method: 'GET',
      url: '/v1/progression',
      headers: { authorization: `Bearer ${me.accessToken}` }
    });
    expect(summary.json()).toMatchObject({ totalXp: 50 });
  });

  it('never finalizes the current, still-open week', async () => {
    const me = await register();
    const now = new Date();
    await derivedRun(me.accountId, new Date(now.getTime() - 60_000), 10 * 60);

    for (let sweep = 0; sweep < 25; sweep += 1) {
      if ((await processProgressionWeekClose({ db }, now)).week === undefined) break;
    }

    expect(await xpFor(me.accountId, kolkataDate(weeklyPeriodStart(now)))).toEqual([]);
  });

  it('adds only previously unawarded XP when a watch run arrives after week close', async () => {
    const { accountId } = await register();
    const now = new Date();
    const thisWeek = weeklyPeriodStart(now);
    const previousWeek = new Date(thisWeek.getTime() - 7 * MILLIS_PER_DAY);
    const previousPeriod = kolkataDate(previousWeek);
    const originalDay = new Date(previousWeek.getTime() + 4 * 3_600_000);
    await derivedRun(accountId, originalDay, 230 * 60);
    const loaded = (await loadActiveProgressionRule(db))!;
    await finalizeProgressionWeek(db, accountId, previousWeek, loaded);
    await db.query(
      'UPDATE weekly_periods SET progression_finalized_at = now() WHERE period_start = $1::date',
      [previousPeriod]
    );

    const lateRun = await derivedRun(accountId, now, 30 * 60, 'health_connect', originalDay);
    await db.query(
      "INSERT INTO outbox_events (topic, aggregate_id, payload) VALUES ($1, $2, '{}'::jsonb)",
      [LATE_IMPORT_PROGRESSION_TOPIC, lateRun]
    );
    expect(await processNextDelivery(db, undefined, lateRun)).toBe(true);

    const finalized = [
      { source: 'active_day_consistency', amount: 20 },
      { source: 'active_minutes', amount: 230 },
      { source: 'active_minutes', amount: 10 }
    ];
    expect(await xpFor(accountId, previousPeriod)).toEqual(finalized);
    const currentGrants = await xpFor(accountId, kolkataDate(thisWeek));
    expect(currentGrants.filter(({ source }) => source !== 'achievement')).toEqual([]);
    expect(await processNextDelivery(db, undefined, lateRun)).toBe(false);
    expect(
      await Promise.all([
        finalizeProgressionWeek(db, accountId, previousWeek, loaded),
        finalizeProgressionWeek(db, accountId, previousWeek, loaded)
      ])
    ).toEqual([0, 0]);
    expect(await xpFor(accountId, previousPeriod)).toEqual(finalized);
  });

  it('keeps closed-week file XP out of Level Three while accepting a trusted run at the cap', async () => {
    const { accountId, accessToken } = await register();
    const now = new Date();
    const thisWeek = weeklyPeriodStart(now);
    const previousWeek = new Date(thisWeek.getTime() - 7 * MILLIS_PER_DAY);
    const fileStart = new Date(previousWeek.getTime() + 4 * 3_600_000);
    await derivedRun(accountId, now, 240 * 60, 'file', fileStart);
    const loaded = (await loadActiveProgressionRule(db))!;
    await finalizeProgressionWeek(db, accountId, previousWeek, loaded);
    await finalizeProgressionWeek(db, accountId, previousWeek, loaded);

    const summary = await app.inject({
      method: 'GET',
      url: '/v1/progression',
      headers: { authorization: `Bearer ${accessToken}` }
    });
    expect(summary.json()).toMatchObject({ totalXp: 260, level: { level: 3 } });
    expect(await syncAchievements(db, accountId, now)).toEqual({
      status: 'synced',
      newlyAwarded: 0
    });

    const watchStart = new Date(fileStart.getTime() + 5 * 3_600_000);
    const watch = await derivedRun(accountId, now, 240 * 60, 'health_connect', watchStart);
    await db.query(
      "INSERT INTO outbox_events (topic, aggregate_id, payload) VALUES ($1, $2, '{}'::jsonb)",
      [LATE_IMPORT_PROGRESSION_TOPIC, watch]
    );
    expect(await processNextDelivery(db, undefined, watch)).toBe(true);
    const awards = await db.query<{ achievement_key: string }>(
      'SELECT achievement_key FROM achievement_awards WHERE account_id = $1 ORDER BY achievement_key',
      [accountId]
    );
    expect(awards.rows.map((award) => award.achievement_key)).toEqual([
      'first_steps',
      'level_three'
    ]);
    expect((await xpFor(accountId, kolkataDate(previousWeek))).map(({ amount }) => amount)).toEqual(
      [20, 240]
    );
  });

  it('keeps historical XP eligible when files could not have counted toward the grant', async () => {
    const { accountId } = await register();
    const currentWeek = weeklyPeriodStart(new Date());
    const previousWeek = new Date(currentWeek.getTime() - 7 * MILLIS_PER_DAY);
    const period = kolkataDate(previousWeek);
    const currentPeriod = kolkataDate(currentWeek);
    const startedAt = new Date(previousWeek.getTime() + MILLIS_PER_DAY);
    const processedAt = new Date(startedAt.getTime() + 5 * 3_600_000);
    const grantCreatedAt = new Date(currentWeek.getTime() + 3_600_000);
    // Pending and never-derived rejected files both lack validation outputs.
    await db.query(
      `INSERT INTO activity_submissions (account_id, idempotency_key, movement_type, request_fingerprint,
         status, source, created_at, run_started_at, processed_at)
       VALUES ($1, $2, 'run', 'fixture', 'validating', 'file', $4, $4, NULL),
              ($1, $3, 'run', 'fixture', 'rejected', 'file', $4, $4, $5)`,
      [accountId, randomUUID(), randomUUID(), startedAt, processedAt]
    );
    const deletedBefore = await derivedRun(accountId, processedAt, 240 * 60, 'file', startedAt);
    const processedNextWeek = await derivedRun(accountId, currentWeek, 240 * 60, 'file', startedAt);
    await db.query(
      "UPDATE activity_submissions SET status = 'deleted', deleted_at = $2 WHERE id = $1",
      [deletedBefore, currentWeek]
    );
    await db.query(
      "UPDATE activity_submissions SET status = 'deleted', deleted_at = $2 WHERE id = $1",
      [processedNextWeek, new Date(grantCreatedAt.getTime() + 3_600_000)]
    );
    await legacyXp(accountId, period, grantCreatedAt);

    expect(await persistedXpForAchievements(db, accountId, currentPeriod)).toBe(260);
    await finalizeProgressionWeek(
      db,
      accountId,
      previousWeek,
      (await loadActiveProgressionRule(db))!
    );
    expect(await persistedXpForAchievements(db, accountId, currentPeriod)).toBe(260);
  });

  it('excludes legacy XP possibly earned by a validated file that was deleted after the grant', async () => {
    const { accountId } = await register();
    const currentWeek = weeklyPeriodStart(new Date());
    const previousWeek = new Date(currentWeek.getTime() - 7 * MILLIS_PER_DAY);
    const period = kolkataDate(previousWeek);
    const currentPeriod = kolkataDate(currentWeek);
    const startedAt = new Date(previousWeek.getTime() + MILLIS_PER_DAY);
    const processedAt = new Date(startedAt.getTime() + 5 * 3_600_000);
    const grantCreatedAt = new Date(currentWeek.getTime() + 3_600_000);
    const file = await derivedRun(accountId, processedAt, 240 * 60, 'file', startedAt);
    // A better copy replaced it after XP was granted. The submission no
    // longer carries the original processing time after replacement.
    await db.query(
      "UPDATE activity_submissions SET status = 'rejected', processed_at = $2, rejection_reason = 'duplicate' WHERE id = $1",
      [file, new Date(grantCreatedAt.getTime() + 3_600_000)]
    );
    await db.query(
      "UPDATE activity_submissions SET status = 'deleted', deleted_at = $2, rejection_reason = NULL WHERE id = $1",
      [file, new Date(grantCreatedAt.getTime() + 2 * 3_600_000)]
    );
    await legacyXp(accountId, period, grantCreatedAt);

    expect(await persistedXpForAchievements(db, accountId, currentPeriod)).toBe(0);
    await finalizeProgressionWeek(
      db,
      accountId,
      previousWeek,
      (await loadActiveProgressionRule(db))!
    );
    expect(await persistedXpForAchievements(db, accountId, currentPeriod)).toBe(0);
  });

  it('pins the historical rule for an empty week and uses it for later importers', async () => {
    const vacant = await db.query<{ period_start: string }>(
      `SELECT candidate.day::date::text AS period_start
       FROM generate_series('2000-01-03'::date, '2010-01-01'::date, '7 days') candidate(day)
       WHERE NOT EXISTS (
         SELECT 1 FROM weekly_periods period WHERE period.period_start = candidate.day::date
       )
       ORDER BY candidate.day LIMIT 1`
    );
    const period = vacant.rows[0]!.period_start;
    const weekStart = kolkataDateStart(period);
    const startedAt = new Date(weekStart.getTime() + MILLIS_PER_DAY);
    const current = (await loadActiveProgressionRule(db))!;
    const newer = {
      version: current.version + 1,
      rule: { ...current.rule, xpPerActiveMinute: 5, xpPerActiveDay: 40 }
    };
    for (let copy = 0; copy < 2; copy += 1) {
      const { accountId } = await register();
      await derivedRun(accountId, new Date(), 30 * 60, 'health_connect', startedAt);
      await finalizeProgressionWeek(db, accountId, weekStart, newer);
      expect(await xpFor(accountId, period)).toEqual([
        { source: 'active_day_consistency', amount: 20 },
        { source: 'active_minutes', amount: 30 }
      ]);
    }
    const pinned = await db.query<{ progression_rule_version: number }>(
      'SELECT progression_rule_version FROM weekly_periods WHERE period_start = $1::date',
      [period]
    );
    expect(pinned.rows[0]?.progression_rule_version).toBe(current.version);
  });
});

describe('progression week close integration gate', () => {
  it('is open in CI', () => {
    expect(() => requirePostgisInCi()).not.toThrow();
  });
});
