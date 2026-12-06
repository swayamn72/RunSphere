import { createHash } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import {
  ActivityAuthorizationHeadersSchema,
  ActivityImportResponseSchema,
  ErrorResponseSchema
} from '@runsphere/contracts';
import { MAX_RUN_FILE_BYTES } from '@runsphere/domain';
import type { Database } from '@runsphere/db';
import { requireAccount } from '../auth-routes.js';
import { storeImportedRun, type StoredRun } from './imported-run.js';
import { importRefusalMessage, readRunFile } from './run-file.js';

export interface RunImportRouteDeps {
  routes: FastifyInstance;
  database: Database | undefined;
  authSecret: string;
}

/**
 * `POST /v1/activities/import`: add a run from a GPX, TCX or FIT file
 * (ADR-0020). The body is the file itself (`application/octet-stream`).
 *
 * The file is read into the same chunks a phone upload makes and handed to
 * the worker as a finalized run, so validation, privacy trimming and
 * everything after are the ones every run gets. The run is marked
 * `source = 'file'`, which keeps it off the shared map (`runSourceRules`).
 * The file itself is never kept, and neither its contents nor its points are
 * logged.
 *
 * Importing the same file twice gives back the first run (its SHA-256 is the
 * run's `source_activity_id`), unless that run was deleted.
 *
 * Registered only when run imports are switched on (`WEARABLES_ENABLED`);
 * otherwise the path doesn't exist.
 */
export const registerRunImportRoutes = ({ routes, database, authSecret }: RunImportRouteDeps) => {
  // Its own scope, so the raw-bytes parser applies to this route alone.
  void routes.register(async (scope) => {
    scope.addContentTypeParser(
      'application/octet-stream',
      { parseAs: 'buffer', bodyLimit: MAX_RUN_FILE_BYTES },
      (_request, body, done) => done(null, body)
    );

    scope.post<{ Body: Buffer }>(
      '/v1/activities/import',
      {
        bodyLimit: MAX_RUN_FILE_BYTES,
        schema: {
          headers: ActivityAuthorizationHeadersSchema,
          response: {
            201: ActivityImportResponseSchema,
            200: ActivityImportResponseSchema,
            400: ErrorResponseSchema,
            401: ErrorResponseSchema,
            415: ErrorResponseSchema,
            422: ErrorResponseSchema,
            503: ErrorResponseSchema
          }
        }
      },
      async (request, reply) => {
        if (!database) return reply.code(503).send({ message: 'Service unavailable' });
        const accountId = requireAccount(request, reply, authSecret);
        if (!accountId) return;
        if (!Buffer.isBuffer(request.body))
          return reply
            .code(415)
            .send({ message: 'Send the run file as application/octet-stream.' });
        if (request.body.length === 0)
          return reply.code(400).send({ message: 'That file is empty.' });

        const fileId = createHash('sha256').update(request.body).digest('hex');
        const existing = await existingImport(database, accountId, fileId);
        if (existing) return reply.code(200).send(existing);

        const run = await readRunFile(request.body);
        if ('refusal' in run)
          return reply.code(422).send({ message: importRefusalMessage[run.refusal] });

        // A file the runner deleted can be added again: they chose it.
        const stored = await storeImportedRun(database, {
          accountId,
          source: 'file',
          sourceActivityId: fileId,
          points: run.points,
          deletedStaysDeleted: false,
          ...(run.device ? { device: run.device } : {})
        });
        return reply.code(stored.stored ? 201 : 200).send({
          id: stored.id,
          status: stored.status as Exclude<StoredRun['status'], 'deleted'>,
          imported: stored.stored,
          source: 'file',
          ...(stored.sourceDevice ? { sourceDevice: stored.sourceDevice } : {})
        });
      }
    );
  });
};

const existingImport = async (database: Database, accountId: string, fileId: string) => {
  const found = await database.query<{
    id: string;
    status: 'received' | 'validating' | 'accepted' | 'rejected' | 'derived';
    source_device: string | null;
  }>(
    `SELECT id, status, source_device FROM activity_submissions
     WHERE account_id = $1 AND source = 'file' AND source_activity_id = $2 AND deleted_at IS NULL`,
    [accountId, fileId]
  );
  const row = found.rows[0];
  if (!row) return undefined;
  return {
    id: row.id,
    status: row.status,
    imported: false,
    source: 'file' as const,
    ...(row.source_device ? { sourceDevice: row.source_device } : {})
  };
};
