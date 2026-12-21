import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  ActivityAuthorizationHeadersSchema,
  ErrorResponseSchema,
  StaffMlModelListResponseSchema,
  StaffMlModelParamsSchema,
  StaffMlModelPromoteRequestSchema,
  StaffMlModelSchema,
  type StaffMlModel,
  type StaffMlModelListResponse,
  type StaffMlModelParams,
  type StaffMlModelPromoteRequest
} from '@runsphere/contracts';
import { withTransaction, type Database } from '@runsphere/db';
import { verifyAccessToken } from './auth.js';
import { staffRoles } from './staff-roles.js';

/**
 * The model registry for staff (`ml.md` key constraint 4). Promoting is the
 * only way a model starts scoring runs, so it needs the `admin` role, a reason,
 * and leaves the name of whoever did it. A promoted model still only advises.
 */
export interface MlModelRouteDeps {
  routes: FastifyInstance;
  database: Database | undefined;
  authSecret: string;
}

interface MlModelRow {
  id: string;
  kind: StaffMlModel['kind'];
  version: string;
  trained_on_runs: number;
  flag_rate: number | null;
  baseline_flag_rate: number | null;
  metrics: Record<string, unknown>;
  promotion_note: string | null;
  proposed_at: Date;
  promoted_at: Date | null;
  retired_at: Date | null;
}

const MODEL_COLUMNS = `id, kind, version, trained_on_runs, flag_rate, baseline_flag_rate, metrics,
  promotion_note, proposed_at, promoted_at, retired_at`;

const isLive = (row: MlModelRow): boolean => row.promoted_at !== null && row.retired_at === null;

/** Without the file's hash the service can't check what it loads, and refuses it. */
const hasArtifactHash = (row: MlModelRow): boolean =>
  typeof row.metrics.artifact_sha256 === 'string' &&
  /^[0-9a-f]{64}$/.test(row.metrics.artifact_sha256);

const modelFrom = (row: MlModelRow): StaffMlModel => ({
  id: row.id,
  kind: row.kind,
  version: row.version,
  live: isLive(row),
  trainedOnRuns: row.trained_on_runs,
  ...(row.flag_rate === null ? {} : { flagRate: row.flag_rate }),
  ...(row.baseline_flag_rate === null ? {} : { baselineFlagRate: row.baseline_flag_rate }),
  metrics: row.metrics,
  ...(row.promotion_note === null ? {} : { note: row.promotion_note }),
  proposedAt: row.proposed_at.toISOString(),
  ...(row.promoted_at ? { promotedAt: row.promoted_at.toISOString() } : {}),
  ...(row.retired_at ? { retiredAt: row.retired_at.toISOString() } : {})
});

const requireAccount = (
  request: FastifyRequest,
  reply: FastifyReply,
  secret: string
): string | undefined => {
  const value = request.headers.authorization;
  const accountId = value?.startsWith('Bearer ')
    ? verifyAccessToken(value.slice(7), secret)
    : undefined;
  if (!accountId) void reply.code(401).send({ message: 'Unauthorized' });
  return accountId;
};

const staffAudit = (
  database: Pick<Database, 'query'>,
  accountId: string,
  action: string
): Promise<unknown> =>
  database.query(
    `INSERT INTO staff_audit_events (staff_account_id, action, target_type, target_count)
     VALUES ($1, $2, 'ml_model', 1)`,
    [accountId, action]
  );

export const registerMlModelRoutes = ({ routes, database, authSecret }: MlModelRouteDeps): void => {
  routes.get(
    '/v1/staff/ml/models',
    {
      schema: {
        tags: ['staff'],
        headers: ActivityAuthorizationHeadersSchema,
        response: {
          200: StaffMlModelListResponseSchema,
          401: ErrorResponseSchema,
          403: ErrorResponseSchema,
          503: ErrorResponseSchema
        }
      }
    },
    async (request, reply) => {
      if (!database) return reply.code(503).send({ message: 'Service unavailable' });
      const accountId = requireAccount(request, reply, authSecret);
      if (!accountId) return;
      if (!(await staffRoles(database, accountId)).includes('admin'))
        return reply.code(403).send({ message: 'ML models need the admin role' });

      const models = await database.query<MlModelRow>(
        `SELECT ${MODEL_COLUMNS} FROM ml_models ORDER BY proposed_at DESC, id LIMIT 100`
      );
      await staffAudit(database, accountId, 'ml.models.read');
      const response: StaffMlModelListResponse = { data: models.rows.map(modelFrom) };
      return response;
    }
  );

  /**
   * Put a model live, retiring the one of its kind that was. Promoting a
   * retired model again is how a bad promotion is rolled back.
   */
  routes.post<{ Params: StaffMlModelParams; Body: StaffMlModelPromoteRequest }>(
    '/v1/staff/ml/models/:modelId/promote',
    {
      schema: {
        tags: ['staff'],
        headers: ActivityAuthorizationHeadersSchema,
        params: StaffMlModelParamsSchema,
        body: StaffMlModelPromoteRequestSchema,
        response: {
          200: StaffMlModelSchema,
          401: ErrorResponseSchema,
          403: ErrorResponseSchema,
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
      if (!(await staffRoles(database, accountId)).includes('admin'))
        return reply.code(403).send({ message: 'Promoting a model needs the admin role' });

      const outcome = await withTransaction(database, async (client) => {
        // One promotion at a time. Row locks alone would let two different
        // models each retire the old one and then collide on the live index.
        await client.query(
          "SELECT pg_advisory_xact_lock(hashtextextended('ml-model-promotion', 0))"
        );
        const found = await client.query<MlModelRow>(
          `SELECT ${MODEL_COLUMNS} FROM ml_models WHERE id = $1 FOR UPDATE`,
          [request.params.modelId]
        );
        const model = found.rows[0];
        if (!model) return 'not_found' as const;
        if (isLive(model)) return 'already_live' as const;
        if (!hasArtifactHash(model)) return 'no_artifact_hash' as const;

        // `clock_timestamp()`: `now()` is when the transaction began, which for
        // one that waited its turn is before the promotion it is replacing.
        await client.query(
          `UPDATE ml_models SET retired_at = clock_timestamp()
           WHERE kind = $1 AND promoted_at IS NOT NULL AND retired_at IS NULL`,
          [model.kind]
        );
        const promoted = await client.query<MlModelRow>(
          `UPDATE ml_models SET promoted_at = clock_timestamp(), promoted_by_account_id = $2,
             promotion_note = $3, retired_at = NULL
           WHERE id = $1 RETURNING ${MODEL_COLUMNS}`,
          [model.id, accountId, request.body.note.trim()]
        );
        await staffAudit(client, accountId, 'ml.model.promoted');
        return promoted.rows[0]!;
      });

      if (outcome === 'not_found') return reply.code(404).send({ message: 'Model not found' });
      if (outcome === 'already_live')
        return reply.code(409).send({ message: 'That model is already live' });
      if (outcome === 'no_artifact_hash')
        return reply
          .code(409)
          .send({ message: 'That model has no file hash, so the ML service would refuse it' });
      return modelFrom(outcome);
    }
  );
};
