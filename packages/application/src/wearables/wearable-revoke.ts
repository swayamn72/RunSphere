import { randomUUID } from 'node:crypto';
import { withTransaction, type Database } from '@runsphere/db';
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
  query<T extends Record<string, unknown> = Record<string, unknown>>(
    text: string,
    values?: readonly unknown[]
  ): Promise<{ rows: T[] }>;
}

/**
 * Brands revoke by provider user (or whole permission), not by TURFR token.
 * Keep a provider's callback registration, reconnect and revoke mutually
 * exclusive so an old job cannot end a newly issued brand authorisation.
 */
export const lockProviderAuthorization = async (
  client: Queryable,
  provider: WearableProviderId
): Promise<void> => {
  await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
    `wearable-provider:${provider}`
  ]);
};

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
     VALUES ($1::text, $2::uuid, jsonb_build_object(
       'provider', $3::text, 'accountId', $4::text, 'providerUserId', $5::text,
       'tokens', encode($6::bytea, 'base64')))`,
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
  // A callback may have registered a provider user but not reached /finish.
  // Its sealed token must outlive account erasure long enough to revoke too.
  // A live connection for the same user already queued the equivalent revoke.
  await client.query(
    `INSERT INTO outbox_events (topic, aggregate_id, payload)
     SELECT $2, gen_random_uuid(), jsonb_build_object(
       'provider', completion.provider,
       'accountId', completion.account_id,
       'providerUserId', completion.provider_user_id,
       'tokens', encode(completion.tokens, 'base64'))
     FROM wearable_connect_completions completion
     WHERE completion.account_id = $1 AND completion.result = 'connected'
       AND NOT EXISTS (
         SELECT 1 FROM wearable_connections connection
         WHERE connection.account_id = completion.account_id
           AND connection.provider = completion.provider
           AND connection.provider_user_id = completion.provider_user_id
       )`,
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

/**
 * Called by maintenance instead of deleting expired completions directly.
 * Expired grants are made durable before their sealed token is removed.
 */
export const queueExpiredCompletionRevokes = async (client: Queryable): Promise<number> => {
  const removed = await client.query<{ handle_hash: string }>(
    `WITH expired AS (
       SELECT handle_hash, account_id, provider, provider_user_id, tokens
       FROM wearable_connect_completions
       WHERE expires_at < now()
       ORDER BY expires_at
       LIMIT 500
       FOR UPDATE SKIP LOCKED
     ), queued AS (
       INSERT INTO outbox_events (topic, aggregate_id, payload)
       SELECT $1, gen_random_uuid(), jsonb_build_object(
         'provider', expired.provider,
         'accountId', expired.account_id,
         'providerUserId', expired.provider_user_id,
         'tokens', encode(expired.tokens, 'base64'))
       FROM expired
       WHERE expired.provider_user_id IS NOT NULL AND expired.tokens IS NOT NULL
         AND NOT EXISTS (
           SELECT 1 FROM wearable_connections connection
           WHERE connection.provider = expired.provider
             AND connection.provider_user_id = expired.provider_user_id
         )
     )
     DELETE FROM wearable_connect_completions completion
     USING expired
     WHERE completion.handle_hash = expired.handle_hash
     RETURNING completion.handle_hash`,
    [WEARABLE_REVOKE_TOPIC]
  );
  return removed.rows.length;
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
  return withTransaction(db, async (client) => {
    await lockProviderAuthorization(client, job.provider);
    // A callback may have exchanged/registerd this provider user but not yet
    // reached /finish. Treat its sealed completion as live authorisation too.
    const live = await client.query(
      `SELECT 1
       WHERE EXISTS (SELECT 1 FROM wearable_connections WHERE provider = $1 AND provider_user_id = $2)
          OR EXISTS (SELECT 1 FROM wearable_connect_completions
                     WHERE provider = $1 AND provider_user_id = $2
                       AND result = 'connected' AND expires_at > now())`,
      [job.provider, job.providerUserId]
    );
    if (live.rows[0]) {
      await client.query(
        `UPDATE outbox_events SET payload = jsonb_build_object('provider', payload->>'provider')
         WHERE topic = $1 AND aggregate_id = $2`,
        [WEARABLE_REVOKE_TOPIC, connectionId]
      );
      return 'done';
    }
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
    await client.query(
      `UPDATE outbox_events SET payload = jsonb_build_object('provider', payload->>'provider')
       WHERE topic = $1 AND aggregate_id = $2`,
      [WEARABLE_REVOKE_TOPIC, connectionId]
    );
    return 'revoked';
  });
};
