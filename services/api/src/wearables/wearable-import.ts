import { MAX_RUN_FILE_BYTES } from '@runsphere/domain';
import { withTransaction, type Database } from '@runsphere/db';
import { WearableProviderIdSchema, type WearableProviderId } from '@runsphere/contracts';
import { ImportConsentWithdrawn, storeImportedRun } from '../run-import/imported-run.js';
import { readRunFile } from '../run-import/run-file.js';
import { configuredWearableSetup } from './configured.js';
import {
  ACCESS_LOST,
  needsRefresh,
  ProviderHttpError,
  tokensContext,
  type ProviderTokens,
  type WearableProvider,
  type WearableSetup
} from './providers.js';
import { seal, unseal } from './token-seal.js';

export { WEARABLE_IMPORT_TOPIC } from './polar-webhook-routes.js';
export { configuredWearableSetup };
export type { WearableSetup };
export {
  WEARABLE_REVOKE_TOPIC,
  queueBrandRevokes,
  queueExpiredCompletionRevokes,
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

/**
 * Pre-081 events cannot be bound to a consent generation safely. Letting the
 * generic delivery retry retain this payload is intentional: operators must
 * drain them with the pre-migration worker, never attach today's grant.
 */
export class LegacyWearableImportPayloadError extends Error {
  constructor() {
    super('legacy wearable.import payload has no grantId; drain with the pre-081 worker');
    this.name = 'LegacyWearableImportPayloadError';
  }
}

interface ImportPayload {
  readonly provider: WearableProviderId;
  readonly connectionId: string;
  readonly grantId: string;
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
    typeof value.grantId === 'string' &&
    typeof value.accountId === 'string' &&
    typeof value.runId === 'string'
    ? (value as ImportPayload)
    : undefined;
};

const isLegacyPayload = (payload: unknown): boolean => {
  const value = payload as Partial<Record<keyof ImportPayload, unknown>> | null;
  return (
    !!value &&
    typeof value.provider === 'string' &&
    PROVIDERS.has(value.provider) &&
    typeof value.connectionId === 'string' &&
    typeof value.accountId === 'string' &&
    typeof value.runId === 'string' &&
    value.grantId === undefined
  );
};

/** The brand won't swap the refresh token: the runner has to connect again. */
class RefreshRefused extends Error {}

/**
 * Refreshes a connection's tokens with its row locked, and stores them before
 * anyone uses them: Wahoo ends the old pair once the new access token is
 * used, so two jobs refreshing at once would leave one holding dead tokens.
 * A job that waited on the lock finds them fresh and uses them as they are.
 * Undefined when the runner disconnected meanwhile.
 */
const refreshStored = async (
  db: Database,
  setup: WearableSetup,
  brand: WearableProvider,
  connectionId: string,
  grantId: string,
  context: string
): Promise<ProviderTokens | undefined> =>
  withTransaction(db, async (client) => {
    const locked = await client.query<{ tokens: Buffer }>(
      'SELECT tokens FROM wearable_connections WHERE id = $1 AND grant_id = $2 FOR UPDATE',
      [connectionId, grantId]
    );
    const row = locked.rows[0];
    if (!row) return undefined;
    const current = unseal(setup.tokenKey, context, row.tokens) as ProviderTokens;
    if (!needsRefresh(brand, current) || !brand.refresh) return current;
    let fresh: ProviderTokens;
    try {
      fresh = await brand.refresh(current);
    } catch (error) {
      // 400/401 from the token endpoint: the refresh token is spent or revoked.
      if (error instanceof ProviderHttpError && (error.status === 400 || error.status === 401))
        throw new RefreshRefused('refresh refused');
      throw error;
    }
    await client.query(
      'UPDATE wearable_connections SET tokens = $2 WHERE id = $1 AND grant_id = $3',
      [connectionId, seal(setup.tokenKey, context, fresh), grantId]
    );
    return fresh;
  });

export const importWearableRun = async (
  db: Database,
  payload: unknown,
  setup: WearableSetup | undefined
): Promise<WearableImportOutcome> => {
  const job = payloadFrom(payload);
  if (!job && isLegacyPayload(payload)) throw new LegacyWearableImportPayloadError();
  if (!job) return 'refused';
  const brand = setup?.providers.get(job.provider);
  if (!setup || !brand) throw new Error(`worker isn't set up for ${job.provider}`);

  const connection = await db.query<{ tokens: Buffer }>(
    `SELECT tokens FROM wearable_connections
     WHERE id = $1 AND grant_id = $2 AND account_id = $3 AND provider = $4`,
    [job.connectionId, job.grantId, job.accountId, job.provider]
  );
  const found = connection.rows[0];
  if (!found) return 'gone';
  const context = tokensContext(job.provider, job.accountId);
  let tokens = unseal(setup.tokenKey, context, found.tokens) as ProviderTokens;
  const accessLost = async (): Promise<'access_lost'> => {
    await db.query(
      'UPDATE wearable_connections SET last_error = $2 WHERE id = $1 AND grant_id = $3',
      [job.connectionId, ACCESS_LOST, job.grantId]
    );
    return 'access_lost';
  };

  let file: Buffer;
  try {
    if (needsRefresh(brand, tokens)) {
      const fresh = await refreshStored(db, setup, brand, job.connectionId, job.grantId, context);
      if (!fresh) return 'gone';
      tokens = fresh;
    }
    file = await brand.fetchRunFile(tokens, job.runId);
  } catch (error) {
    if (error instanceof ProviderHttpError) {
      if (error.status === 404) return 'gone';
      if (error.status === 401 || error.status === 403) return accessLost();
    }
    if (error instanceof RefreshRefused) return accessLost();
    throw error;
  }
  if (file.length === 0 || file.length > MAX_RUN_FILE_BYTES) return 'refused';

  const run = await readRunFile(file);
  if ('refusal' in run) return 'refused';
  let stored;
  try {
    stored = await storeImportedRun(db, {
      accountId: job.accountId,
      source: job.provider,
      sourceActivityId: job.runId,
      points: run.points,
      deletedStaysDeleted: true,
      connection: { id: job.connectionId, grantId: job.grantId },
      ...(run.device ? { device: run.device } : {})
    });
  } catch (error) {
    if (error instanceof ImportConsentWithdrawn) return 'gone';
    throw error;
  }
  await db.query(
    'UPDATE wearable_connections SET last_synced_at = now(), last_error = NULL WHERE id = $1 AND grant_id = $2',
    [job.connectionId, job.grantId]
  );
  return stored.stored ? 'stored' : 'already';
};
