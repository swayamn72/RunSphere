import { MAX_RUN_FILE_BYTES } from '@runsphere/domain';
import type { Database } from '@runsphere/db';
import { WearableProviderIdSchema, type WearableProviderId } from '@runsphere/contracts';
import { storeImportedRun } from '../run-import/imported-run.js';
import { readRunFile } from '../run-import/run-file.js';
import { configuredWearableSetup } from './configured.js';
import {
  ACCESS_LOST,
  ProviderHttpError,
  tokensContext,
  type ProviderTokens,
  type WearableSetup
} from './providers.js';
import { unseal } from './token-seal.js';

export { WEARABLE_IMPORT_TOPIC } from './polar-webhook-routes.js';
export { configuredWearableSetup };
export type { WearableSetup };
export {
  WEARABLE_REVOKE_TOPIC,
  queueBrandRevokes,
  revokeErasedConnection
} from './wearable-revoke.js';

/**
 * The worker's `wearable.import` job (ADR-0020 step 5b): a brand said a
 * connected runner has a new run, so fetch its file with that runner's token
 * and store it as a run from that brand, through the same path as a file
 * import. A run the runner deleted stays deleted.
 *
 * Settled without a run (the job is done, nothing to retry): the runner has
 * disconnected, the brand no longer has the run, the file isn't a run TURFR
 * takes (not running, no route), or the brand has stopped taking TURFR's
 * access, which is recorded so the app can ask the runner to connect again.
 * Thrown, so the job is tried again later: the brand busy or down, the
 * network, or the worker not set up for this brand.
 *
 * Logs carry kinds only: never a token, a brand's answer, or the file.
 */

export type WearableImportOutcome = 'stored' | 'already' | 'refused' | 'gone' | 'access_lost';

interface ImportPayload {
  readonly provider: WearableProviderId;
  readonly connectionId: string;
  readonly accountId: string;
  readonly runId: string;
}

const PROVIDERS = new Set<string>(WearableProviderIdSchema.anyOf.map((literal) => literal.const));

const payloadFrom = (payload: unknown): ImportPayload | undefined => {
  const value = payload as Partial<Record<keyof ImportPayload, unknown>> | null;
  return value &&
    typeof value.provider === 'string' &&
    PROVIDERS.has(value.provider) &&
    typeof value.connectionId === 'string' &&
    typeof value.accountId === 'string' &&
    typeof value.runId === 'string'
    ? (value as ImportPayload)
    : undefined;
};

export const importWearableRun = async (
  db: Database,
  payload: unknown,
  setup: WearableSetup | undefined
): Promise<WearableImportOutcome> => {
  const job = payloadFrom(payload);
  if (!job) return 'refused';
  const brand = setup?.providers.get(job.provider);
  if (!setup || !brand) throw new Error(`worker isn't set up for ${job.provider}`);

  const connection = await db.query<{ tokens: Buffer }>(
    `SELECT tokens FROM wearable_connections
     WHERE id = $1 AND account_id = $2 AND provider = $3`,
    [job.connectionId, job.accountId, job.provider]
  );
  const found = connection.rows[0];
  if (!found) return 'gone';
  const tokens = unseal(
    setup.tokenKey,
    tokensContext(job.provider, job.accountId),
    found.tokens
  ) as ProviderTokens;

  let file: Buffer;
  try {
    file = await brand.fetchRunFile(tokens, job.runId);
  } catch (error) {
    if (error instanceof ProviderHttpError) {
      if (error.status === 404) return 'gone';
      if (error.status === 401 || error.status === 403) {
        await db.query('UPDATE wearable_connections SET last_error = $2 WHERE id = $1', [
          job.connectionId,
          ACCESS_LOST
        ]);
        return 'access_lost';
      }
    }
    throw error;
  }
  if (file.length === 0 || file.length > MAX_RUN_FILE_BYTES) return 'refused';

  const run = await readRunFile(file);
  if ('refusal' in run) return 'refused';
  const stored = await storeImportedRun(db, {
    accountId: job.accountId,
    source: job.provider,
    sourceActivityId: job.runId,
    points: run.points,
    deletedStaysDeleted: true,
    ...(run.device ? { device: run.device } : {})
  });
  await db.query(
    'UPDATE wearable_connections SET last_synced_at = now(), last_error = NULL WHERE id = $1',
    [job.connectionId]
  );
  return stored.stored ? 'stored' : 'already';
};
