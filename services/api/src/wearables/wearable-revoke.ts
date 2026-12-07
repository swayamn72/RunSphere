import { randomUUID } from 'node:crypto';
import type { Database } from '@runsphere/db';
import { WearableProviderIdSchema, type WearableProviderId } from '@runsphere/contracts';
import {
  tokensContext,
  usableTokens,
  type ProviderTokens,
  type WearableSetup
} from './providers.js';
import { unseal } from './token-seal.js';

/**
 * Telling watch brands an erased account is gone (ADR-0020; ADR-0012;
 * Polar's API agreement 3.3: when a runner leaves, revoke the token and
 * delete it).
 *
 * Erasure must finish within minutes and can't wait on a brand being up, so
 * in the erasure transaction each brand connection becomes a
 * `wearable.revoke` job carrying what revoking needs: the brand, its user id,
 * and the login still sealed. The connection itself goes with the account.
 * The worker then asks the brand to revoke, retrying for about a day, and
 * blanks the job's copy of the login once done. That copy is the only thing
 * left of the account meanwhile, and it can't be read without
 * `WEARABLE_TOKEN_KEY`.
 */

export const WEARABLE_REVOKE_TOPIC = 'wearable.revoke';

interface Queryable {
  query(text: string, values?: readonly unknown[]): Promise<unknown>;
}

/** Keep an old grant sealed until the worker has successfully revoked it. */
export const queueBrandRevoke = async (
  client: Queryable,
  connection: {
    readonly provider: WearableProviderId;
    readonly accountId: string;
    readonly providerUserId: string;
    readonly tokens: Buffer;
  }
): Promise<void> => {
  await client.query(
    `INSERT INTO outbox_events (topic, aggregate_id, payload)
     VALUES ($1, $2, jsonb_build_object(
       'provider', $3, 'accountId', $4, 'providerUserId', $5,
       'tokens', encode($6, 'base64'))))`,
    [
      WEARABLE_REVOKE_TOPIC,
      randomUUID(),
      connection.provider,
      connection.accountId,
      connection.providerUserId,
      connection.tokens
    ]
  );
};

/** In the erasure transaction, before the account row goes. */
export const queueBrandRevokes = async (client: Queryable, accountId: string): Promise<void> => {
  await client.query(
    `INSERT INTO outbox_events (topic, aggregate_id, payload)
     SELECT $2, id, jsonb_build_object(
       'provider', provider,
       'accountId', account_id,
       'providerUserId', provider_user_id,
       'tokens', encode(tokens, 'base64'))
     FROM wearable_connections WHERE account_id = $1`,
    [accountId, WEARABLE_REVOKE_TOPIC]
  );
  // Imports not done yet would only find the connection gone; their payloads
  // name the account, so they go now rather than wait for the outbox prune.
  await client.query(
    `DELETE FROM outbox_events
     WHERE topic = 'wearable.import' AND processed_at IS NULL AND payload->>'accountId' = $1`,
    [accountId]
  );
};

interface RevokePayload {
  readonly provider: WearableProviderId;
  readonly accountId: string;
  readonly providerUserId: string;
  readonly tokens: string;
}

const PROVIDERS = new Set<string>(WearableProviderIdSchema.anyOf.map((literal) => literal.const));

const payloadFrom = (payload: unknown): RevokePayload | undefined => {
  const value = payload as Partial<Record<keyof RevokePayload, unknown>> | null;
  return value &&
    typeof value.provider === 'string' &&
    PROVIDERS.has(value.provider) &&
    typeof value.accountId === 'string' &&
    typeof value.providerUserId === 'string' &&
    typeof value.tokens === 'string'
    ? (value as RevokePayload)
    : undefined;
};

/**
 * The worker's `wearable.revoke` job. 'done' when there is nothing (left) to
 * revoke; throws to try again later, including while the worker isn't set up
 * for the brand.
 */
export const revokeErasedConnection = async (
  db: Database,
  connectionId: string,
  payload: unknown,
  setup: WearableSetup | undefined
): Promise<'revoked' | 'done'> => {
  const job = payloadFrom(payload);
  if (!job) return 'done';
  const brand = setup?.providers.get(job.provider);
  if (!setup || !brand) throw new Error(`worker isn't set up for ${job.provider}`);
  const tokens = unseal(
    setup.tokenKey,
    tokensContext(job.provider, job.accountId),
    Buffer.from(job.tokens, 'base64')
  ) as ProviderTokens;
  // An erased account's tokens may have run out by now (Wahoo's last two hours).
  await brand.revoke({
    providerUserId: job.providerUserId,
    tokens: await usableTokens(brand, tokens)
  });
  await db.query(
    `UPDATE outbox_events SET payload = jsonb_build_object('provider', payload->>'provider')
     WHERE topic = $1 AND aggregate_id = $2`,
    [WEARABLE_REVOKE_TOPIC, connectionId]
  );
  return 'revoked';
};
