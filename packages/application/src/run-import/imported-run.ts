import { randomUUID } from 'node:crypto';
import {
  activityFinalizeChecksumInput,
  type ActivityChunkRequest,
  type ActivitySource
} from '@runsphere/contracts';
import { sha256, withTransaction, type Database } from '@runsphere/db';
// The request fingerprint of an imported run is the source's id for it, as
// file imports have always stored.
import { chunkHash } from '../activity.js';
import type { ImportedPoint } from './run-file.js';

/** Points per stored chunk, as the app uploads them. */
const POINTS_PER_CHUNK = 500;
const rawTraceRetentionInterval = '30 days';

export interface StoredRun {
  readonly id: string;
  readonly status: 'received' | 'validating' | 'accepted' | 'rejected' | 'derived' | 'deleted';
  readonly sourceDevice?: string;
  /** False when the source had given this run before; `id` is that copy. */
  readonly stored: boolean;
}

export interface ImportedRunInput {
  readonly accountId: string;
  readonly source: Exclude<ActivitySource, 'phone'>;
  /** The source's own id for the run: a file's SHA-256, a brand's exercise id. */
  readonly sourceActivityId: string;
  readonly device?: string;
  readonly points: readonly ImportedPoint[];
  /**
   * A copy the runner deleted is answered as deleted rather than stored again.
   * True for runs a source sends by itself (a brand's cloud), so a repeated
   * notice can't bring back a run the runner removed (ADR-0020 decision 4);
   * false for a file the runner chose to add again.
   */
  readonly deletedStaysDeleted: boolean;
  /** A cloud import may write only while this exact consent grant remains live. */
  readonly connection?: { readonly id: string; readonly grantId: string };
}

/** The runner disconnected or replaced their brand grant during a download. */
export class ImportConsentWithdrawn extends Error {
  constructor() {
    super('wearable import consent was withdrawn');
    this.name = 'ImportConsentWithdrawn';
  }
}

/**
 * Stores a run read from a file as a finalized submission (ADR-0020): the
 * same chunks a phone upload makes, handed to the worker through
 * `activity.finalized`, so validation, privacy trimming and everything after
 * are the ones every run gets. Shared by file import and brands' clouds.
 * Nothing of the file is kept but its points, and nothing is logged.
 */
export const storeImportedRun = async (
  database: Database,
  input: ImportedRunInput
): Promise<StoredRun> => {
  // Cloud imports recheck only after their consent lock is held. A source-run
  // deletion that won the race is then observed as a tombstone, rather than
  // being recreated from a stale pre-lock read.
  const earlier = input.connection ? undefined : await existingCopy(database, input);
  if (earlier) return earlier;

  const chunks: ActivityChunkRequest[] = [];
  for (let start = 0; start < input.points.length; start += POINTS_PER_CHUNK)
    chunks.push({
      sequence: chunks.length,
      points: input.points.slice(start, start + POINTS_PER_CHUNK) as ImportedPoint[]
    });
  const hashes = chunks.map((chunk) => chunkHash(chunk));
  const checksum = sha256(
    activityFinalizeChecksumInput(hashes.map((hash, sequence) => ({ sequence, checksum: hash })))
  );

  const created = await withTransaction(database, async (client) => {
    if (input.connection) {
      const account = await client.query(
        `SELECT 1 FROM accounts
         WHERE id = $1 AND deleted_at IS NULL AND deletion_requested_at IS NULL
         FOR SHARE`,
        [input.accountId]
      );
      if (!account.rows[0]) return false;
      const authorised = await client.query(
        `SELECT 1 FROM wearable_connections
         WHERE id = $1 AND grant_id = $2 AND account_id = $3 AND provider = $4
         FOR SHARE`,
        [input.connection.id, input.connection.grantId, input.accountId, input.source]
      );
      if (!authorised.rows[0]) return false;
      const deleted = await existingCopy(client, input);
      if (deleted) return deleted;
    }
    const inserted = await client.query<{ id: string; status: 'validating' }>(
      `INSERT INTO activity_submissions (account_id, idempotency_key, movement_type, request_fingerprint,
         status, source, source_activity_id, source_device, source_checksum, finalized_checksum,
         raw_trace_checksum, expected_chunk_count, finalized_at, raw_trace_retention_until)
       VALUES ($1, $2, 'run', $4, 'validating', $3, $4, $5, $6, $6, $6, $7, now(),
         now() + $8::interval)
       ON CONFLICT (account_id, source, source_activity_id)
         WHERE source_activity_id IS NOT NULL AND deleted_at IS NULL
       DO NOTHING
       RETURNING id, status`,
      [
        input.accountId,
        `import:${randomUUID()}`,
        input.source,
        input.sourceActivityId,
        input.device ?? null,
        checksum,
        chunks.length,
        rawTraceRetentionInterval
      ]
    );
    const row = inserted.rows[0];
    // The same run, stored at the same moment by another request.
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
  if (created === false) throw new ImportConsentWithdrawn();
  if (created && 'stored' in created) return created;
  if (created)
    return {
      id: created.id,
      status: created.status,
      stored: true,
      ...(input.device ? { sourceDevice: input.device } : {})
    };
  const raced = await existingCopy(database, input);
  if (raced) return raced;
  throw new Error('imported run was neither stored nor found');
};

/** The copy the source gave before, if any: a live one, or a deleted one when deletion sticks. */
const existingCopy = async (
  database: Pick<Database, 'query'>,
  input: ImportedRunInput
): Promise<StoredRun | undefined> => {
  const found = await database.query<{
    id: string;
    status: StoredRun['status'];
    source_device: string | null;
    deleted: boolean;
  }>(
    `SELECT id, status, source_device, deleted_at IS NOT NULL AS deleted FROM activity_submissions
     WHERE account_id = $1 AND source = $2 AND source_activity_id = $3
       AND ($4 OR deleted_at IS NULL)
     ORDER BY (deleted_at IS NULL) DESC, created_at DESC LIMIT 1`,
    [input.accountId, input.source, input.sourceActivityId, input.deletedStaysDeleted]
  );
  const row = found.rows[0];
  if (!row) return undefined;
  return {
    id: row.id,
    status: row.deleted ? 'deleted' : row.status,
    stored: false,
    ...(row.source_device ? { sourceDevice: row.source_device } : {})
  };
};
