import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  ActivityAuthorizationHeadersSchema,
  ErrorResponseSchema,
  ProgressionSummarySchema,
  ProgressionSyncResponseSchema,
  type AchievementAward,
  type ProgressionSummary,
  type ProgressionSyncResponse,
  type WeeklyConsistency
} from '@runsphere/contracts';
import type { Database } from '@runsphere/db';
import { weeklyPeriodStart, xpLevel } from '@runsphere/domain';
import { questsCompletedCount } from './quest-core.js';
import { verifyAccessToken } from './auth.js';
import {
  ACTIVITY_SCORING_TIME,
  currentWeek,
  derivedActivitiesInWindow,
  finalizeProgressionWeek,
  loadActiveProgressionRule,
  persistedXpExcludingCurrentActivity,
  projectedWeekXp,
  weeklyConsistencyFor
} from './progression-core.js';

/**
 * Cosmetic progression XP (ADR-0005). XP is finalized per Asia/Kolkata week
 * from server-derived activity and never affects eligibility, matchmaking, or
 * territory value. `GET` returns a live projection for the current week plus
 * previously persisted weeks; `POST /sync` idempotently finalizes closed weeks.
 */
export interface ProgressionRouteDeps {
  routes: FastifyInstance;
  database: Database | undefined;
  authSecret: string;
}

interface AwardRow {
  id: string;
  achievement_key: string;
  rule_version: string;
  awarded_at: Date;
}

const accountIdFrom = (request: FastifyRequest, secret: string): string | undefined => {
  const value = request.headers.authorization;
  return value?.startsWith('Bearer ') ? verifyAccessToken(value.slice(7), secret) : undefined;
};

const requireAccount = (
  request: FastifyRequest,
  reply: FastifyReply,
  secret: string
): string | undefined => {
  const accountId = accountIdFrom(request, secret);
  if (!accountId) void reply.code(401).send({ message: 'Unauthorized' });
  return accountId;
};

const awardsFrom = (rows: readonly AwardRow[]): AchievementAward[] =>
  rows.map((row) => ({
    id: row.id,
    achievementKey: row.achievement_key,
    ruleVersion: row.rule_version,
    awardedAt: row.awarded_at.toISOString()
  }));

export const registerProgressionRoutes = ({
  routes,
  database,
  authSecret
}: ProgressionRouteDeps): void => {
  routes.get(
    '/v1/progression',
    {
      schema: {
        tags: ['progression'],
        headers: ActivityAuthorizationHeadersSchema,
        response: {
          200: ProgressionSummarySchema,
          401: ErrorResponseSchema,
          503: ErrorResponseSchema
        }
      }
    },
    async (request, reply) => {
      if (!database) return reply.code(503).send({ message: 'Service unavailable' });
      const accountId = requireAccount(request, reply, authSecret);
      if (!accountId) return;

      const loaded = await loadActiveProgressionRule(database);
      const now = new Date();
      const { weekStart, weekEnd, periodStart } = currentWeek(now);

      const persisted = await persistedXpExcludingCurrentActivity(database, accountId, periodStart);

      let totalXp = persisted;
      let consistency: WeeklyConsistency | undefined;
      if (loaded) {
        const activities = await derivedActivitiesInWindow(database, accountId, weekStart, weekEnd);
        totalXp = persisted + projectedWeekXp(activities, loaded.rule, weekStart);
        consistency = weeklyConsistencyFor(activities, loaded.rule, now, weekStart);
      }

      const awards = await database.query<AwardRow>(
        `SELECT id, achievement_key, rule_version, awarded_at
         FROM achievement_awards WHERE account_id = $1 ORDER BY awarded_at DESC`,
        [accountId]
      );

      const summary: ProgressionSummary = {
        totalXp,
        questsCompleted: await questsCompletedCount(database, accountId),
        achievements: awardsFrom(awards.rows),
        ...(consistency ? { weeklyConsistency: consistency } : {})
      };
      if (loaded) {
        summary.level = xpLevel(totalXp, loaded.rule.levels);
      }
      return summary;
    }
  );

  routes.post(
    '/v1/progression/sync',
    {
      schema: {
        tags: ['progression'],
        headers: ActivityAuthorizationHeadersSchema,
        response: {
          200: ProgressionSyncResponseSchema,
          401: ErrorResponseSchema,
          503: ErrorResponseSchema
        }
      }
    },
    async (request, reply) => {
      if (!database) return reply.code(503).send({ message: 'Service unavailable' });
      const accountId = requireAccount(request, reply, authSecret);
      if (!accountId) return;

      const loaded = await loadActiveProgressionRule(database);
      if (!loaded) return reply.code(503).send({ message: 'Progression rule unavailable' });

      // The open week stays a live projection. Closed weeks can also receive
      // a supplemental grant when a run from that week is imported late.
      const currentStart = weeklyPeriodStart(new Date());
      const rows = await database.query<{ scored_at: Date }>(
        `SELECT ${ACTIVITY_SCORING_TIME} AS scored_at
         FROM activity_submissions submission
         JOIN activity_validation_outputs output ON output.activity_id = submission.id
         WHERE submission.account_id = $1
           AND submission.status = 'derived'
           AND submission.deleted_at IS NULL
           AND ${ACTIVITY_SCORING_TIME} < $2
         ORDER BY scored_at`,
        [accountId, currentStart]
      );

      const weeks = new Set<number>();
      for (const row of rows.rows) weeks.add(weeklyPeriodStart(row.scored_at).getTime());
      for (const weekStart of weeks) {
        await finalizeProgressionWeek(database, accountId, new Date(weekStart), loaded);
      }

      const response: ProgressionSyncResponse = {
        status: 'synced',
        finalizedWeeks: weeks.size
      };
      return response;
    }
  );
};
