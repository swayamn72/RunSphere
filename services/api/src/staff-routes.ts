import type { FastifyInstance } from 'fastify';
import {
  ErrorResponseSchema,
  StaffReviewAuthorizationHeadersSchema,
  StaffReviewQueueResponseSchema
} from '@runsphere/contracts';
import type { Database } from '@runsphere/db';
import { requireAccount } from './auth-routes.js';
import { validationErrors, type ActivityState } from './activity-routes.js';

export interface StaffRouteDeps {
  routes: FastifyInstance;
  database: Database | undefined;
  authSecret: string;
  config: { staffReviewAccountIds: readonly string[] };
}

export const registerStaffRoutes = ({ routes, database, authSecret, config }: StaffRouteDeps) => {
  routes.get(
    '/v1/staff/activity-review-queue',
    {
      schema: {
        tags: ['staff'],
        headers: StaffReviewAuthorizationHeadersSchema,
        response: {
          200: StaffReviewQueueResponseSchema,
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
      if (!config.staffReviewAccountIds.includes(accountId))
        return reply.code(403).send({ message: 'Staff access required' });
      const queue = await database.query<{
        id: string;
        status: Exclude<ActivityState, 'deleted'> | 'flagged';
        created_at: Date;
        rejection_reason: string | null;
        validation_errors: unknown;
      }>(
        `SELECT submission.id, submission.created_at, submission.rejection_reason,
            CASE WHEN submission.status = 'derived' THEN 'flagged' ELSE submission.status::text END AS status,
            CASE WHEN submission.status = 'derived' THEN to_jsonb(flag.findings)
                 ELSE submission.validation_errors END AS validation_errors
         FROM activity_submissions submission
         LEFT JOIN run_integrity_flags flag ON flag.activity_id = submission.id AND flag.reviewed_at IS NULL
         WHERE submission.deleted_at IS NULL AND (
           submission.status IN ('received', 'validating', 'rejected')
           OR (submission.status = 'derived' AND flag.id IS NOT NULL))
         ORDER BY submission.created_at DESC, submission.id LIMIT 100`
      );
      await database.query(
        `INSERT INTO staff_audit_events (staff_account_id, action, target_type, target_count)
         VALUES ($1, $2, $3, $4)`,
        [accountId, 'staff.activity_review_queue.read', 'activity_submission', queue.rows.length]
      );
      return {
        data: queue.rows.map((item) => ({
          id: item.id,
          status: item.status,
          submittedAt: item.created_at.toISOString(),
          ...(item.rejection_reason ? { rejectionReason: item.rejection_reason } : {}),
          validationErrors: validationErrors(item.validation_errors)
        }))
      };
    }
  );
};
