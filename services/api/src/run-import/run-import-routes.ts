import { createHash, randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import {
  ActivityAuthorizationHeadersSchema,
  ActivityImportResponseSchema,
  ErrorResponseSchema,
  activityFinalizeChecksumInput,
  type ActivityChunkRequest
} from '@runsphere/contracts';
import { sha256, withTransaction, type Database } from '@runsphere/db';
import { requireAccount } from '../auth-routes.js';
import { chunkHash } from '../activity.js';
import { importRefusalMessage, readRunFile, type ImportedPoint } from './run-file.js';

/** One run file. A FIT file of a 16-hour run at one point a second is about 2 MiB; GPX is wordier. */
export const MAX_RUN_FILE_BYTES = 10 * 1_048_576;
/** Points per stored chunk, as the app uploads them. */
const POINTS_PER_CHUNK = 500;
const rawTraceRetentionInterval = '30 days';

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

        const chunks: ActivityChunkRequest[] = [];
        for (let start = 0; start < run.points.length; start += POINTS_PER_CHUNK)
          chunks.push({
            sequence: chunks.length,
            points: run.points.slice(start, start + POINTS_PER_CHUNK) as ImportedPoint[]
          });
        const hashes = chunks.map((chunk) => chunkHash(chunk));
        const checksum = sha256(
          activityFinalizeChecksumInput(
            hashes.map((hash, sequence) => ({ sequence, checksum: hash }))
          )
        );

        const created = await withTransaction(database, async (client) => {
          const inserted = await client.query<{ id: string; status: 'validating' }>(
            `INSERT INTO activity_submissions (account_id, idempotency_key, movement_type, request_fingerprint,
               status, source, source_activity_id, source_device, source_checksum, finalized_checksum,
               raw_trace_checksum, expected_chunk_count, finalized_at, raw_trace_retention_until)
             VALUES ($1, $2, 'run', $3, 'validating', 'file', $3, $4, $5, $5, $5, $6, now(),
               now() + $7::interval)
             ON CONFLICT (account_id, source, source_activity_id)
               WHERE source_activity_id IS NOT NULL AND deleted_at IS NULL
             DO NOTHING
             RETURNING id, status`,
            [
              accountId,
              `import:${randomUUID()}`,
              fileId,
              run.device ?? null,
              checksum,
              chunks.length,
              rawTraceRetentionInterval
            ]
          );
          const row = inserted.rows[0];
          // The same file, imported at the same moment by another request.
          if (!row) return undefined;
          for (const [index, chunk] of chunks.entries()) {
            const payload = JSON.stringify(chunk);
            const bytes = Buffer.byteLength(payload);
            await client.query(
              `INSERT INTO activity_chunks (activity_id, sequence, payload, payload_hash, encoding, compressed_bytes, uncompressed_bytes)
               VALUES ($1, $2, $3, $4, 'identity', $5, $5)`,
              [row.id, chunk.sequence, payload, hashes[index], bytes]
            );
          }
          await client.query(
            `INSERT INTO outbox_events (topic, aggregate_id, payload) VALUES ('activity.finalized', $1, $2)
             ON CONFLICT (topic, aggregate_id) WHERE topic = 'activity.finalized' DO NOTHING`,
            [row.id, JSON.stringify({ activityId: row.id })]
          );
          return row;
        });
        if (!created) {
          const raced = await existingImport(database, accountId, fileId);
          if (raced) return reply.code(200).send(raced);
          return reply.code(503).send({ message: 'Service unavailable' });
        }
        return reply.code(201).send({
          id: created.id,
          status: created.status,
          imported: true,
          source: 'file',
          ...(run.device ? { sourceDevice: run.device } : {})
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
