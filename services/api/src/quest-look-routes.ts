import { createHash } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  ActivityAuthorizationHeadersSchema,
  ErrorResponseSchema,
  QuestParamsSchema,
  QuestPictureParamsSchema,
  StaffQuestMascotRequestSchema,
  StaffQuestSchema,
  type QuestParams,
  type QuestPictureParams,
  type StaffQuestMascotRequest
} from '@runsphere/contracts';
import { canOperateCompetitions } from '@runsphere/domain';
import { withTransaction, type Database } from '@runsphere/db';
import { requireAccount } from './auth-routes.js';
import { cleanJpeg } from './jpeg.js';
import { readStaffQuest } from './staff-quests.js';
import { staffRoles } from './staff-roles.js';

/** The same limit as the table's own check (migration 090). */
export const MAX_QUEST_PICTURE_BYTES = 512 * 1024;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** What staff change about a quest's look: its picture, its mascot, or neither. */
type LookChange =
  | { readonly picture: { bytes: Buffer; sha256: string } | null }
  | { readonly mascot: StaffQuestMascotRequest['mascot'] };

/**
 * How a quest looks (ADR-0037). Staff add a picture and choose the crew member
 * on its card; anyone can read a picture, since the quests themselves are public.
 */
export const registerQuestLookRoutes = ({
  routes,
  database,
  authSecret
}: {
  routes: FastifyInstance;
  database: Database | undefined;
  authSecret: string;
}) => {
  routes.get<{ Params: QuestPictureParams }>(
    '/v1/quests/:questId/picture/:sha256',
    {
      schema: {
        tags: ['quests'],
        params: QuestPictureParamsSchema,
        response: { 404: ErrorResponseSchema, 503: ErrorResponseSchema }
      }
    },
    async (request, reply) => {
      if (!database) return reply.code(503).send({ message: 'Service unavailable' });
      const { questId, sha256 } = request.params;
      const found = UUID.test(questId)
        ? await database.query<{ picture: Buffer }>(
            `SELECT look.picture FROM quest_versions quest
             JOIN quest_looks look ON look.quest_key = quest.quest_key
             WHERE quest.id = $1 AND look.picture_sha256 = $2`,
            [questId, sha256]
          )
        : undefined;
      const picture = found?.rows[0]?.picture;
      if (!picture) return reply.code(404).send({ message: 'Picture not found' });
      return reply
        .type('image/jpeg')
        .header('cache-control', 'public, max-age=31536000, immutable')
        .header('x-content-type-options', 'nosniff')
        .send(picture);
    }
  );

  /** Shared by the three staff changes: who may, which quest, the change and its audit row. */
  const change = async (
    request: FastifyRequest<{ Params: QuestParams }>,
    reply: FastifyReply,
    action: string,
    read: () => LookChange | undefined
  ) => {
    if (!database) return reply.code(503).send({ message: 'Service unavailable' });
    const accountId = requireAccount(request, reply, authSecret);
    if (!accountId) return;
    if (!canOperateCompetitions(await staffRoles(database, accountId)))
      return reply.code(403).send({ message: 'Managing quests needs a staff role' });
    const { questId } = request.params;
    if (!UUID.test(questId)) return reply.code(404).send({ message: 'Quest not found' });
    const next = read();
    if (!next)
      return reply
        .code(422)
        .send({ message: 'That picture can’t be used. Use a JPEG up to 2048 pixels a side.' });
    const changed = await withTransaction(database, async (client) => {
      const saved =
        'picture' in next
          ? await client.query(
              `INSERT INTO quest_looks (quest_key, picture, picture_sha256)
               SELECT quest_key, $2, $3 FROM quest_versions WHERE id = $1
               ON CONFLICT (quest_key) DO UPDATE SET picture = EXCLUDED.picture,
                 picture_sha256 = EXCLUDED.picture_sha256, updated_at = now()
               RETURNING quest_key`,
              [questId, next.picture?.bytes ?? null, next.picture?.sha256 ?? null]
            )
          : await client.query(
              `INSERT INTO quest_looks (quest_key, mascot)
               SELECT quest_key, $2 FROM quest_versions WHERE id = $1
               ON CONFLICT (quest_key) DO UPDATE SET mascot = EXCLUDED.mascot, updated_at = now()
               RETURNING quest_key`,
              [questId, next.mascot]
            );
      if (!saved.rows[0]) return false;
      await client.query(
        `INSERT INTO staff_audit_events (staff_account_id, action, target_type, target_count)
         VALUES ($1, $2, 'quest', 1)`,
        [accountId, action]
      );
      return true;
    });
    const quest = changed ? await readStaffQuest(database, questId) : undefined;
    return quest ?? reply.code(404).send({ message: 'Quest not found' });
  };

  const schema = {
    tags: ['staff'],
    headers: ActivityAuthorizationHeadersSchema,
    params: QuestParamsSchema,
    response: {
      200: StaffQuestSchema,
      401: ErrorResponseSchema,
      403: ErrorResponseSchema,
      404: ErrorResponseSchema,
      413: ErrorResponseSchema,
      415: ErrorResponseSchema,
      422: ErrorResponseSchema,
      503: ErrorResponseSchema
    }
  };

  // Its own scope, so the raw-bytes parser applies to this route alone.
  void routes.register(async (scope) => {
    scope.addContentTypeParser(
      'image/jpeg',
      { parseAs: 'buffer', bodyLimit: MAX_QUEST_PICTURE_BYTES },
      (_request, body, done) => done(null, body)
    );
    scope.put<{ Params: QuestParams; Body: unknown }>(
      '/v1/staff/quests/:questId/picture',
      { bodyLimit: MAX_QUEST_PICTURE_BYTES, schema },
      (request, reply) =>
        change(request, reply, 'quest.picture_set', () => {
          const clean = Buffer.isBuffer(request.body) ? cleanJpeg(request.body) : undefined;
          return (
            clean && {
              picture: {
                bytes: clean.bytes,
                sha256: createHash('sha256').update(clean.bytes).digest('hex')
              }
            }
          );
        })
    );
  });

  routes.delete<{ Params: QuestParams }>(
    '/v1/staff/quests/:questId/picture',
    { schema },
    (request, reply) => change(request, reply, 'quest.picture_removed', () => ({ picture: null }))
  );

  routes.put<{ Params: QuestParams; Body: StaffQuestMascotRequest }>(
    '/v1/staff/quests/:questId/mascot',
    { schema: { ...schema, body: StaffQuestMascotRequestSchema } },
    (request, reply) =>
      change(request, reply, 'quest.mascot_set', () => ({ mascot: request.body.mascot }))
  );
};
