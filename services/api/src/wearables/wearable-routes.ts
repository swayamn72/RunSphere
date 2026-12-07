import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import {
  ActivityAuthorizationHeadersSchema,
  ErrorResponseSchema,
  WearableCallbackQuerySchema,
  WearableConnectionListResponseSchema,
  WearableConnectResponseSchema,
  WearableDisconnectQuerySchema,
  WearableDisconnectResponseSchema,
  WearableFinishRequestSchema,
  WearableFinishResponseSchema,
  WearableProviderIdSchema,
  WearableProviderParamsSchema,
  type WearableCallbackQuery,
  type WearableConnection,
  type WearableDisconnectQuery,
  type WearableFinishRequest,
  type WearableFinishResponse,
  type WearableProviderId
} from '@runsphere/contracts';
import { withTransaction, type Database } from '@runsphere/db';
import { deleteSourceRuns } from '../activity-routes.js';
import { requireAccount } from '../auth-routes.js';
import {
  ACCESS_LOST,
  APP_RETURN_URL,
  callbackUrl,
  newConnectState,
  newPkcePair,
  SignInRefused,
  stateHash,
  tokensContext,
  type WearableSetup
} from './providers.js';
import { seal, unseal } from './token-seal.js';
import {
  lockProviderAuthorization,
  queueBrandRevoke,
  queueExpiredCompletionRevokes
} from './wearable-revoke.js';

/**
 * Connecting watch brands' clouds (ADR-0020, plan phases 3 and 4), shared by
 * every brand. Registered only while `WEARABLES_ENABLED`; with no brand set
 * up (`setup` undefined) the list is empty and nothing can be connected.
 *
 * Sign-in goes through the system browser: the app asks `connect` for the
 * brand's sign-in address, the brand sends the runner to `callback` here,
 * `callback` hands the brand's answer back to the app, and the app sends it
 * to `finish` with its own login. The brand's tokens are sealed before they
 * touch the database and never logged.
 */

export interface WearableRouteDeps {
  routes: FastifyInstance;
  database: Database | undefined;
  authSecret: string;
  setup: WearableSetup | undefined;
}

/** How long a runner has to finish signing in to the brand. */
const CONNECT_WINDOW = '10 minutes';

type ConnectResult = WearableFinishResponse['result'];

const PROVIDERS = WearableProviderIdSchema.anyOf.map(
  (literal) => literal.const
) as readonly WearableProviderId[];

const verifierContext = (provider: WearableProviderId, accountId: string) =>
  `pkce:${provider}:${accountId}`;

/** A failure's kind, never its message: a brand's error text can carry tokens or codes. */
const failureKind = (error: unknown) => (error instanceof Error ? error.name : typeof error);

export const registerWearableRoutes = ({
  routes,
  database,
  authSecret,
  setup
}: WearableRouteDeps) => {
  routes.get(
    '/v1/wearables',
    {
      schema: {
        headers: ActivityAuthorizationHeadersSchema,
        response: {
          200: WearableConnectionListResponseSchema,
          401: ErrorResponseSchema,
          503: ErrorResponseSchema
        }
      }
    },
    async (request, reply) => {
      if (!database) return reply.code(503).send({ message: 'Service unavailable' });
      const accountId = requireAccount(request, reply, authSecret);
      if (!accountId) return;
      const rows = await database.query<{
        provider: WearableProviderId;
        connected_at: Date;
        last_synced_at: Date | null;
        needs_reconnect: boolean;
      }>(
        `SELECT provider, connected_at, last_synced_at,
           last_error IS NOT DISTINCT FROM $2 AS needs_reconnect FROM wearable_connections
         WHERE account_id = $1`,
        [accountId, ACCESS_LOST]
      );
      const connected = new Map(rows.rows.map((row) => [row.provider, row]));
      const connections: WearableConnection[] = PROVIDERS.flatMap((provider) => {
        const available = setup?.providers.has(provider) ?? false;
        const row = connected.get(provider);
        if (!available && !row) return [];
        return [
          {
            provider,
            connected: Boolean(row),
            available,
            ...(row ? { connectedAt: row.connected_at.toISOString() } : {}),
            ...(row?.last_synced_at ? { lastSyncedAt: row.last_synced_at.toISOString() } : {}),
            ...(row?.needs_reconnect ? { needsReconnect: true } : {})
          }
        ];
      });
      return { connections };
    }
  );

  routes.post<{ Params: { provider: WearableProviderId } }>(
    '/v1/wearables/:provider/connect',
    {
      schema: {
        params: WearableProviderParamsSchema,
        headers: ActivityAuthorizationHeadersSchema,
        response: {
          200: WearableConnectResponseSchema,
          401: ErrorResponseSchema,
          404: ErrorResponseSchema,
          503: ErrorResponseSchema
        }
      }
    },
    async (request, reply) => {
      if (!database) return reply.code(503).send({ message: 'Service unavailable' });
      const accountId = requireAccount(request, reply, authSecret);
      if (!accountId) return;
      const { provider } = request.params;
      const brand = setup?.providers.get(provider);
      if (!setup || !brand)
        return reply.code(404).send({ message: 'This watch can’t be connected yet.' });
      const state = newConnectState();
      const pkce = brand.usesPkce ? newPkcePair() : undefined;
      const started = await withTransaction(database, async (client) => {
        // Account is the first lock for imports, source deletion, callback
        // completion handling, and erasure. It must precede child cleanup.
        const account = await client.query(
          `SELECT 1 FROM accounts
           WHERE id = $1 AND deleted_at IS NULL AND deletion_requested_at IS NULL
           FOR UPDATE`,
          [accountId]
        );
        if (!account.rows[0]) return false;
        // Old states and completed-but-unclaimed sealed grants are cleared on
        // the next connect attempt. A worker maintenance prune is still needed
        // for an otherwise idle deployment (tracked for the worker owner).
        await client.query('DELETE FROM wearable_connect_states WHERE expires_at < now()');
        await queueExpiredCompletionRevokes(client);
        await client.query(
          `INSERT INTO wearable_connect_states (state_hash, account_id, provider, code_verifier, expires_at)
           VALUES ($1, $2, $3, $4, now() + $5::interval)`,
          [
            stateHash(state),
            accountId,
            provider,
            pkce ? seal(setup.tokenKey, verifierContext(provider, accountId), pkce.verifier) : null,
            CONNECT_WINDOW
          ]
        );
        return true;
      });
      if (!started) return reply.code(401).send({ message: 'Unauthorized' });
      return {
        authorizeUrl: brand.authorizeUrl({
          state,
          redirectUri: callbackUrl(setup.baseUrl, provider),
          ...(pkce ? { codeChallenge: pkce.challenge } : {})
        })
      };
    }
  );

  // Exchange the provider code here, where its state is still bound to the
  // connect attempt. The app receives only a one-use opaque completion handle,
  // then proves the initiating TURFR account at `finish` before anything links.
  routes.get<{ Params: { provider: WearableProviderId }; Querystring: WearableCallbackQuery }>(
    '/v1/wearables/:provider/callback',
    { schema: { params: WearableProviderParamsSchema, querystring: WearableCallbackQuerySchema } },
    async (request, reply) => {
      const { code, state, error } = request.query;
      const returnToApp = (answer: Record<string, string>) =>
        reply.redirect(
          `${APP_RETURN_URL}/${request.params.provider}?${new URLSearchParams(answer).toString()}`,
          302
        );
      const brand = setup?.providers.get(request.params.provider);
      if (!database || !setup || !brand || !state) return returnToApp({ error: 'failed' });

      const started = await database.query<{
        account_id: string;
        code_verifier: Buffer | null;
        live: boolean;
      }>(
        `DELETE FROM wearable_connect_states WHERE state_hash = $1 AND provider = $2
         RETURNING account_id, code_verifier, expires_at > now() AS live`,
        [stateHash(state), request.params.provider]
      );
      const attempt = started.rows[0];
      if (!attempt) return returnToApp({ state, error: 'failed' });

      let result: Extract<
        ConnectResult,
        'connected' | 'denied' | 'consent' | 'expired' | 'failed'
      > = attempt.live ? 'denied' : 'expired';
      let providerUserId: string | undefined;
      let tokens: Buffer | undefined;
      let scopes: readonly string[] = [];
      const handle = newConnectState();
      let completionSaved = false;
      await withTransaction(database, async (client) => {
        // Keep the parent -> provider -> child lock hierarchy while a brand
        // registration is in flight. Providers revoke by user/permission, so
        // a queued old revoke cannot cross this pending completion.
        const account = await client.query(
          `SELECT 1 FROM accounts
           WHERE id = $1 AND deleted_at IS NULL AND deletion_requested_at IS NULL
           FOR UPDATE`,
          [attempt.account_id]
        );
        if (!account.rows[0]) return;
        else {
          await lockProviderAuthorization(client, request.params.provider);
          if (attempt.live && !error && code) {
            try {
              const codeVerifier = attempt.code_verifier
                ? (unseal(
                    setup.tokenKey,
                    verifierContext(request.params.provider, attempt.account_id),
                    attempt.code_verifier
                  ) as string)
                : undefined;
              const signIn = await brand.finishSignIn({
                code,
                redirectUri: callbackUrl(setup.baseUrl, request.params.provider),
                memberId: randomUUID(),
                ...(codeVerifier ? { codeVerifier } : {})
              });
              result = 'connected';
              providerUserId = signIn.providerUserId;
              tokens = seal(
                setup.tokenKey,
                tokensContext(request.params.provider, attempt.account_id),
                signIn.tokens
              );
              scopes = signIn.scopes;
            } catch (caught) {
              result = caught instanceof SignInRefused ? caught.reason : 'failed';
              if (result === 'failed')
                request.log.warn(
                  { provider: request.params.provider, kind: failureKind(caught) },
                  'wearable.sign_in_failed'
                );
            }
          }
        }
        await client.query(
          `INSERT INTO wearable_connect_completions
           (handle_hash, account_id, provider, result, provider_user_id, tokens, scopes, expires_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, now() + $8::interval)`,
          [
            stateHash(handle),
            attempt.account_id,
            request.params.provider,
            result,
            providerUserId ?? null,
            tokens ?? null,
            [...scopes],
            CONNECT_WINDOW
          ]
        );
        completionSaved = true;
      });
      if (!completionSaved) return returnToApp({ state, error: 'failed' });
      // `code` is now the opaque completion handle, never the provider code.
      return returnToApp({ state, code: handle });
    }
  );

  // The app proves its account before consuming the callback's opaque result.
  routes.post<{ Params: { provider: WearableProviderId }; Body: WearableFinishRequest }>(
    '/v1/wearables/:provider/finish',
    {
      schema: {
        params: WearableProviderParamsSchema,
        headers: ActivityAuthorizationHeadersSchema,
        body: WearableFinishRequestSchema,
        response: {
          200: WearableFinishResponseSchema,
          401: ErrorResponseSchema,
          503: ErrorResponseSchema
        }
      }
    },
    async (request, reply) => {
      if (!database) return reply.code(503).send({ message: 'Service unavailable' });
      const accountId = requireAccount(request, reply, authSecret);
      if (!accountId) return;
      const { provider } = request.params;
      const send = (result: ConnectResult) => ({ result });
      if (!setup || !request.body.code) return send(request.body.error ? 'denied' : 'failed');
      try {
        const result = await withTransaction(database, async (client) => {
          // Take the parent first. Account erasure deletes its callback
          // completions by FK cascade, so deleting a completion before this
          // lock could deadlock against that cascade.
          const account = await client.query(
            `SELECT 1 FROM accounts
             WHERE id = $1 AND deleted_at IS NULL AND deletion_requested_at IS NULL
             FOR UPDATE`,
            [accountId]
          );
          if (!account.rows[0]) return 'failed' as const;
          await lockProviderAuthorization(client, provider);
          const completed = await client.query<{
            result: ConnectResult;
            provider_user_id: string | null;
            tokens: Buffer | null;
            scopes: string[];
            live: boolean;
          }>(
            `DELETE FROM wearable_connect_completions
             WHERE handle_hash = $1 AND account_id = $2 AND provider = $3
             RETURNING result, provider_user_id, tokens, scopes, expires_at > now() AS live`,
            [stateHash(request.body.code!), accountId, provider]
          );
          const completion = completed.rows[0];
          if (!completion) return 'failed' as const;
          if (!completion.live) {
            // The provider code already succeeded, so expiry must not discard
            // its only sealed grant. Delivery rechecks current connections and
            // pending completions under this provider lock before revoking.
            if (
              completion.result === 'connected' &&
              completion.provider_user_id !== null &&
              completion.tokens !== null
            )
              await queueBrandRevoke(client, {
                provider,
                accountId,
                providerUserId: completion.provider_user_id,
                tokens: completion.tokens
              });
            return 'expired' as const;
          }
          if (completion.result !== 'connected') return completion.result;

          const ownedElsewhere = await client.query<{ account_id: string }>(
            `SELECT account_id FROM wearable_connections
             WHERE provider = $1 AND provider_user_id = $2 AND account_id <> $3 FOR KEY SHARE`,
            [provider, completion.provider_user_id, accountId]
          );
          if (ownedElsewhere.rows[0]) return 'taken' as const;
          const before = await client.query<{ provider_user_id: string; tokens: Buffer }>(
            `SELECT provider_user_id, tokens FROM wearable_connections
             WHERE account_id = $1 AND provider = $2 FOR UPDATE`,
            [accountId, provider]
          );
          const replaced = before.rows[0];
          if (replaced && replaced.provider_user_id !== completion.provider_user_id)
            await queueBrandRevoke(client, {
              provider,
              accountId,
              providerUserId: replaced.provider_user_id,
              tokens: replaced.tokens
            });
          await client.query(
            `INSERT INTO wearable_connections (account_id, provider, provider_user_id, tokens, scopes)
             VALUES ($1, $2, $3, $4, $5)
             ON CONFLICT (account_id, provider) DO UPDATE SET
               provider_user_id = EXCLUDED.provider_user_id, tokens = EXCLUDED.tokens,
               scopes = EXCLUDED.scopes, grant_id = gen_random_uuid(), connected_at = now(), last_error = NULL`,
            [accountId, provider, completion.provider_user_id, completion.tokens, completion.scopes]
          );
          return 'connected' as const;
        });
        return send(result);
      } catch (error) {
        if ((error as { code?: string }).code === '23505') return send('taken');
        throw error;
      }
    }
  );

  routes.delete<{ Params: { provider: WearableProviderId }; Querystring: WearableDisconnectQuery }>(
    '/v1/wearables/:provider',
    {
      schema: {
        params: WearableProviderParamsSchema,
        querystring: WearableDisconnectQuerySchema,
        headers: ActivityAuthorizationHeadersSchema,
        response: {
          200: WearableDisconnectResponseSchema,
          401: ErrorResponseSchema,
          404: ErrorResponseSchema,
          503: ErrorResponseSchema
        }
      }
    },
    async (request, reply) => {
      if (!database) return reply.code(503).send({ message: 'Service unavailable' });
      const accountId = requireAccount(request, reply, authSecret);
      if (!accountId) return;
      const { provider } = request.params;
      // A sealed revoke job commits with deletion, so a transient provider
      // failure cannot discard the only copy of the old grant.
      const outcome = await withTransaction(database, async (client) => {
        // Match imports, source deletion, reconnects, and account erasure:
        // parent account before its connection and source-run children.
        const account = await client.query(
          'SELECT 1 FROM accounts WHERE id = $1 AND deleted_at IS NULL FOR UPDATE',
          [accountId]
        );
        if (!account.rows[0]) return undefined;
        const removed = await client.query<{ provider_user_id: string; tokens: Buffer }>(
          `DELETE FROM wearable_connections WHERE account_id = $1 AND provider = $2
           RETURNING provider_user_id, tokens`,
          [accountId, provider]
        );
        const connection = removed.rows[0];
        if (!connection) return undefined;
        await queueBrandRevoke(client, {
          provider,
          accountId,
          providerUserId: connection.provider_user_id,
          tokens: connection.tokens
        });
        const deleted =
          request.query.runs === 'delete' ? await deleteSourceRuns(client, accountId, provider) : 0;
        return { connection, deleted };
      });
      if (!outcome) return reply.code(404).send({ message: 'That watch isn’t connected.' });

      return { provider, deleted: outcome.deleted };
    }
  );
};
