import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  ActivityAuthorizationHeadersSchema,
  ChallengeCreateRequestSchema,
  ChallengeListResponseSchema,
  ChallengeParamsSchema,
  ChallengeRespondRequestSchema,
  ChallengeResultSchema,
  ChallengeSummarySchema,
  ErrorResponseSchema,
  type ChallengeCreateRequest,
  type ChallengeListResponse,
  type ChallengeMode,
  type ChallengeParams,
  type ChallengeRespondRequest,
  type ChallengeResult,
  type ChallengeRole,
  type ChallengeSummary,
  type Profile
} from '@runsphere/contracts';
import { withTransaction, type Database } from '@runsphere/db';
import {
  CHALLENGE_MODE_LABEL,
  challengeLengthEnabled,
  challengeModeEnabled,
  challengeReceived,
  kolkataDate,
  kolkataDayStart,
  parseChallengeRule,
  type ChallengeRule
} from '@runsphere/domain';
import { verifyAccessToken } from './auth.js';
import { requireSharingAllowed } from './sanction-guard.js';

/**
 * Asynchronous 1v1 friend challenges (ADR-0005, ADR-0007). A challenge needs a
 * mutual friendship, exposes only the opponent's `Profile`, and its result is
 * two pace-neutral integers. No route here reads or returns pace, speed,
 * distance, route geometry, or location.
 *
 * Scoring is never done here: the worker computes it from server-derived
 * activity once the window closes. `finished` therefore always has a stored
 * result, and a closed-but-unscored challenge answers `409` instead of
 * inventing a total.
 */
export interface ChallengeRouteDeps {
  routes: FastifyInstance;
  database: Database | undefined;
  authSecret: string;
}

const INVITE_TTL_DAYS = 7;
const DEFAULT_COSMETIC: Profile['cosmetic'] = { avatarKey: 'default' };

interface ChallengeRow {
  id: string;
  mode: ChallengeMode;
  length_days: number;
  status: ChallengeSummary['status'];
  role: ChallengeRole;
  period_start: string;
  period_end: string;
  rule_version: string;
  created_at: Date;
  opponent_id: string;
  opponent_display_name: string | null;
  opponent_cosmetic: unknown;
  opponent_visibility: 'private' | 'followers';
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

const loadActiveChallengeRule = async (
  database: Database
): Promise<{ version: number; rule: ChallengeRule } | undefined> => {
  const result = await database.query<{ version: number; definition: unknown }>(
    `SELECT version, definition FROM rule_versions
     WHERE kind = 'challenge' AND superseded_at IS NULL
     ORDER BY version DESC LIMIT 1`
  );
  const row = result.rows[0];
  return row ? { version: row.version, rule: parseChallengeRule(row.definition) } : undefined;
};

/**
 * An account without a profile has no shareable identity, so the opponent is
 * presented by a neutral placeholder rather than an email or account id.
 */
const opponentProfile = (row: ChallengeRow): Profile => ({
  id: row.opponent_id,
  displayName: row.opponent_display_name ?? 'RunSphere member',
  cosmetic: (row.opponent_cosmetic as Profile['cosmetic']) ?? DEFAULT_COSMETIC,
  activityVisibility: row.opponent_visibility
});

const summaryFrom = (row: ChallengeRow): ChallengeSummary =>
  ({
    id: row.id,
    mode: row.mode,
    lengthDays: row.length_days,
    status: row.status,
    role: row.role,
    periodStart: row.period_start,
    periodEnd: row.period_end,
    opponent: opponentProfile(row),
    ruleVersion: row.rule_version,
    createdAt: row.created_at.toISOString()
  }) as ChallengeSummary;

/**
 * True while either of the two accounts blocks the other (B55). A block
 * cancels what is open between them, but a finished challenge stays, and none
 * of it should keep showing one runner to the other.
 */
const blockedBetween = (first: string, second: string) => `EXISTS (
    SELECT 1 FROM blocks block WHERE block.revoked_at IS NULL
      AND ((block.blocker_account_id = ${first} AND block.blocked_account_id = ${second})
        OR (block.blocker_account_id = ${second} AND block.blocked_account_id = ${first})))`;

/**
 * Selects one challenge as seen by `$1`, projecting the *other* participant as
 * the opponent whichever side invited. Nothing with a blocked runner shows.
 * Format calendar dates in SQL so pg cannot interpret them as local midnight.
 */
const CHALLENGE_SELECT = `
  SELECT challenge.id, challenge.mode, challenge.length_days, challenge.status,
         CASE WHEN challenge.challenger_account_id = $1 THEN 'challenger' ELSE 'opponent' END AS role,
         to_char(challenge.period_start::timestamp, 'YYYY-MM-DD') AS period_start,
         to_char(challenge.period_end::timestamp, 'YYYY-MM-DD') AS period_end,
         challenge.rule_version, challenge.created_at,
         opponent.id AS opponent_id, profile.display_name AS opponent_display_name,
         profile.cosmetic AS opponent_cosmetic, opponent.profile_visibility AS opponent_visibility
  FROM challenges challenge
  JOIN accounts opponent ON opponent.id = CASE
    WHEN challenge.challenger_account_id = $1 THEN challenge.opponent_account_id
    ELSE challenge.challenger_account_id END
  LEFT JOIN profiles profile ON profile.account_id = opponent.id
  WHERE (challenge.challenger_account_id = $1 OR challenge.opponent_account_id = $1)
    AND opponent.deleted_at IS NULL
    AND NOT ${blockedBetween('$1', 'opponent.id')}`;

export const registerChallengeRoutes = ({
  routes,
  database,
  authSecret
}: ChallengeRouteDeps): void => {
  routes.post<{ Body: ChallengeCreateRequest }>(
    '/v1/challenges',
    {
      schema: {
        tags: ['challenges'],
        headers: ActivityAuthorizationHeadersSchema,
        body: ChallengeCreateRequestSchema,
        response: {
          201: ChallengeSummarySchema,
          401: ErrorResponseSchema,
          403: ErrorResponseSchema,
          404: ErrorResponseSchema,
          409: ErrorResponseSchema,
          422: ErrorResponseSchema,
          503: ErrorResponseSchema
        }
      }
    },
    async (request, reply) => {
      if (!database) return reply.code(503).send({ message: 'Service unavailable' });
      const accountId = requireAccount(request, reply, authSecret);
      if (!accountId) return;

      // Inviting somebody into a contest is putting yourself in front of
      // them, so a paused account cannot open one. Answering an invite it
      // already has is untouched.
      if (!(await requireSharingAllowed(database, reply, accountId))) return;

      const active = await loadActiveChallengeRule(database);
      if (!active) return reply.code(503).send({ message: 'Challenge rule unavailable' });
      // A mode the server cannot derive would score every pair 0-0, so it is
      // refused with a reason instead of silently producing a fabricated tie.
      if (!challengeModeEnabled(active.rule, request.body.mode))
        return reply
          .code(422)
          .send({ message: `Challenge mode '${request.body.mode}' is not available yet` });
      if (!challengeLengthEnabled(active.rule, request.body.lengthDays))
        return reply
          .code(422)
          .send({ message: `Challenge length ${request.body.lengthDays} days is not available` });

      // Mutual friendship is the authorization boundary; a block on either side
      // removes it. The pair is locked first, in the order a block takes it, so
      // one committed meanwhile can't be followed by an open invite.
      const opened = await withTransaction(database, async (client) => {
        await client.query('SELECT id FROM accounts WHERE id IN ($1, $2) ORDER BY id FOR UPDATE', [
          accountId,
          request.body.friendAccountId
        ]);
        const eligible = await client.query<{ friends: boolean; blocked: boolean }>(
          `SELECT
           EXISTS (SELECT 1 FROM friendships forward
             WHERE forward.account_id = $1 AND forward.friend_account_id = $2)
           AND EXISTS (SELECT 1 FROM friendships back
             WHERE back.account_id = $2 AND back.friend_account_id = $1) AS friends,
           EXISTS (SELECT 1 FROM blocks block WHERE block.revoked_at IS NULL
             AND ((block.blocker_account_id = $1 AND block.blocked_account_id = $2)
               OR (block.blocker_account_id = $2 AND block.blocked_account_id = $1))) AS blocked
         FROM accounts friend WHERE friend.id = $2 AND friend.deleted_at IS NULL`,
          [accountId, request.body.friendAccountId]
        );
        const row = eligible.rows[0];
        if (!row || !row.friends || row.blocked) return 'not_friends' as const;

        const now = new Date();
        const periodStart = kolkataDate(kolkataDayStart(now));
        const inviteExpiresAt = new Date(now.getTime() + INVITE_TTL_DAYS * 86_400_000);

        const created = await client.query<{ id: string }>(
          `INSERT INTO challenges (
           mode, length_days, challenger_account_id, opponent_account_id, rule_version,
           period_start, period_end, invite_expires_at
         )
         SELECT $1, $2::integer, $3, $4, $5, $6::date, $6::date + $2::integer, $7
         WHERE NOT EXISTS (
           SELECT 1 FROM challenges open
           WHERE open.status IN ('invited', 'accepted', 'active')
             AND least(open.challenger_account_id, open.opponent_account_id)
               = least($3::uuid, $4::uuid)
             AND greatest(open.challenger_account_id, open.opponent_account_id)
               = greatest($3::uuid, $4::uuid)
         )
         -- The lock above already makes the second of two invites see the
         -- first. The unique index backs it up, as a 409 rather than an error.
         ON CONFLICT DO NOTHING
         RETURNING id`,
          [
            request.body.mode,
            request.body.lengthDays,
            accountId,
            request.body.friendAccountId,
            String(active.version),
            periodStart,
            inviteExpiresAt
          ]
        );
        if (!created.rows[0]) return 'already_open' as const;

        // `CHALLENGE_RECEIVED` (`screens.md`): names the challenger, the length,
        // and what it is scored on, because those are the three things somebody
        // needs before they answer. The block check above already ran, and the
        // two are friends, so naming is not a disclosure.
        const inviter = await client.query<{ display_name: string | null }>(
          'SELECT display_name FROM profiles WHERE account_id = $1',
          [accountId]
        );
        const invite = challengeReceived({
          challengeId: created.rows[0].id,
          runnerName: inviter.rows[0]?.display_name ?? undefined,
          days: request.body.lengthDays,
          modeLabel: CHALLENGE_MODE_LABEL[request.body.mode] ?? 'Active minutes'
        });
        await client.query(
          `INSERT INTO notification_inbox (account_id, kind, title, body, deep_link, dedupe_key)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (account_id, dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING`,
          [
            request.body.friendAccountId,
            invite.kind,
            invite.title,
            invite.body,
            invite.deepLink,
            `challenge-invite:${created.rows[0].id}`
          ]
        );
        return { id: created.rows[0].id };
      });
      if (opened === 'not_friends') return reply.code(404).send({ message: 'Friend not found' });
      if (opened === 'already_open')
        return reply.code(409).send({ message: 'A challenge with this friend is already open' });

      const summary = await database.query<ChallengeRow>(
        `${CHALLENGE_SELECT} AND challenge.id = $2`,
        [accountId, opened.id]
      );
      if (!summary.rows[0]) return reply.code(404).send({ message: 'Challenge not found' });
      return reply.code(201).send(summaryFrom(summary.rows[0]));
    }
  );

  routes.get(
    '/v1/challenges',
    {
      schema: {
        tags: ['challenges'],
        headers: ActivityAuthorizationHeadersSchema,
        response: {
          200: ChallengeListResponseSchema,
          401: ErrorResponseSchema,
          503: ErrorResponseSchema
        }
      }
    },
    async (request, reply) => {
      if (!database) return reply.code(503).send({ message: 'Service unavailable' });
      const accountId = requireAccount(request, reply, authSecret);
      if (!accountId) return;
      const result = await database.query<ChallengeRow>(
        `${CHALLENGE_SELECT} ORDER BY challenge.created_at DESC LIMIT 200`,
        [accountId]
      );
      const response: ChallengeListResponse = { data: result.rows.map(summaryFrom) };
      return response;
    }
  );

  routes.patch<{ Params: ChallengeParams; Body: ChallengeRespondRequest }>(
    '/v1/challenges/:challengeId',
    {
      schema: {
        tags: ['challenges'],
        headers: ActivityAuthorizationHeadersSchema,
        params: ChallengeParamsSchema,
        body: ChallengeRespondRequestSchema,
        response: {
          200: ChallengeSummarySchema,
          401: ErrorResponseSchema,
          404: ErrorResponseSchema,
          409: ErrorResponseSchema,
          503: ErrorResponseSchema
        }
      }
    },
    async (request, reply) => {
      if (!database) return reply.code(503).send({ message: 'Service unavailable' });
      const accountId = requireAccount(request, reply, authSecret);
      if (!accountId) return;

      // Only the invited account answers, and only while the invite is open.
      // Accepting restarts the window on the day of agreement so a slow reply
      // never costs the invitee scoring days.
      const responded = await withTransaction(database, async (client) => {
        const locked = await client.query<{ id: string; challenger_account_id: string }>(
          // A block since the invite closes it: answering would tell the
          // runner who blocked (or was blocked) that this one is here.
          `SELECT id, challenger_account_id FROM challenges
           WHERE id = $1 AND opponent_account_id = $2 AND status = 'invited'
             AND invite_expires_at > now()
             AND NOT ${blockedBetween('$2', 'challenger_account_id')}
           FOR UPDATE`,
          [request.params.challengeId, accountId]
        );
        const challenge = locked.rows[0];
        if (!challenge) return undefined;
        if (!request.body.accept) {
          await client.query(
            `UPDATE challenges SET status = 'declined', responded_at = now() WHERE id = $1`,
            [challenge.id]
          );
          return { id: challenge.id, challengerAccountId: challenge.challenger_account_id };
        }
        await client.query(
          `UPDATE challenges SET status = 'active', responded_at = now(),
             period_start = $2::date, period_end = $2::date + length_days
           WHERE id = $1 AND status = 'invited'`,
          [challenge.id, kolkataDate(kolkataDayStart(new Date()))]
        );
        return { id: challenge.id, challengerAccountId: challenge.challenger_account_id };
      });
      if (!responded)
        return reply.code(409).send({ message: 'This challenge invite is no longer open' });

      await database.query(
        `INSERT INTO notification_inbox (account_id, kind, title, body, deep_link)
         VALUES ($1, 'challenge_invite', $2, $3, $4)`,
        [
          responded.challengerAccountId,
          request.body.accept ? 'Challenge accepted' : 'Challenge declined',
          request.body.accept
            ? 'Your friend accepted the challenge.'
            : 'Your friend declined the challenge.',
          `runsphere://challenges/${responded.id}`
        ]
      );

      const summary = await database.query<ChallengeRow>(
        `${CHALLENGE_SELECT} AND challenge.id = $2`,
        [accountId, responded.id]
      );
      if (!summary.rows[0]) return reply.code(404).send({ message: 'Challenge not found' });
      return summaryFrom(summary.rows[0]);
    }
  );

  routes.get<{ Params: ChallengeParams }>(
    '/v1/challenges/:challengeId/result',
    {
      schema: {
        tags: ['challenges'],
        headers: ActivityAuthorizationHeadersSchema,
        params: ChallengeParamsSchema,
        response: {
          200: ChallengeResultSchema,
          401: ErrorResponseSchema,
          404: ErrorResponseSchema,
          409: ErrorResponseSchema,
          503: ErrorResponseSchema
        }
      }
    },
    async (request, reply) => {
      if (!database) return reply.code(503).send({ message: 'Service unavailable' });
      const accountId = requireAccount(request, reply, authSecret);
      if (!accountId) return;

      const challenge = await database.query<{
        id: string;
        mode: ChallengeMode;
        period_start: string;
        period_end: string;
        status: ChallengeSummary['status'];
      }>(
        `SELECT id, mode, to_char(period_start::timestamp, 'YYYY-MM-DD') AS period_start,
           to_char(period_end::timestamp, 'YYYY-MM-DD') AS period_end, status
         FROM challenges
         WHERE id = $1 AND (challenger_account_id = $2 OR opponent_account_id = $2)
           AND NOT ${blockedBetween('challenger_account_id', 'opponent_account_id')}`,
        [request.params.challengeId, accountId]
      );
      const row = challenge.rows[0];
      if (!row) return reply.code(404).send({ message: 'Challenge not found' });

      const stored = await database.query<{
        rule_version: string;
        winner_account_id: string | null;
      }>(`SELECT rule_version, winner_account_id FROM challenge_results WHERE challenge_id = $1`, [
        row.id
      ]);
      const result = stored.rows[0];
      // A window can close before the worker has scored it. Saying so is
      // truthful; presenting a zeroed or partial result would not be.
      if (!result) return reply.code(409).send({ message: 'This result is not ready yet' });

      const participants = await database.query<{ account_id: string; score: number }>(
        `SELECT account_id, score FROM challenge_participant_results
         WHERE challenge_id = $1 ORDER BY score DESC, account_id`,
        [row.id]
      );
      if (participants.rows.length !== 2)
        return reply.code(409).send({ message: 'This result is not ready yet' });

      const response: ChallengeResult = {
        id: row.id,
        mode: row.mode,
        periodStart: row.period_start,
        periodEnd: row.period_end,
        participants: participants.rows.map((participant) => ({
          accountId: participant.account_id,
          score: participant.score
        })) as ChallengeResult['participants'],
        ...(result.winner_account_id ? { winnerAccountId: result.winner_account_id } : {}),
        ruleVersion: result.rule_version
      };
      return response;
    }
  );
};
