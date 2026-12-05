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
  usableTokens,
  type ProviderTokens,
  type WearableSetup
} from './providers.js';
import { seal, unseal } from './token-seal.js';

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
      await withTransaction(database, async (client) => {
        // Old sign-ins nobody finished go as new ones start, so the table
        // stays small without a job of its own.
        await client.query('DELETE FROM wearable_connect_states WHERE expires_at < now()');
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
      });
      return {
        authorizeUrl: brand.authorizeUrl({
          state,
          redirectUri: callbackUrl(setup.baseUrl, provider),
          ...(pkce ? { codeChallenge: pkce.challenge } : {})
        })
      };
    }
  );

  // The brand sends the runner's browser here. Nothing is decided here: the
  // brand's answer is handed to the app, which finishes the sign-in with its
  // own login (`finish`). Finishing here instead would link whichever brand
  // account signed in to whoever started the sign-in, so a link started on
  // one account and opened by someone else would send their runs to it.
  routes.get<{ Params: { provider: WearableProviderId }; Querystring: WearableCallbackQuery }>(
    '/v1/wearables/:provider/callback',
    { schema: { params: WearableProviderParamsSchema, querystring: WearableCallbackQuerySchema } },
    async (request, reply) => {
      const { code, state, error } = request.query;
      const answer = new URLSearchParams({
        ...(state ? { state } : {}),
        ...(code && !error ? { code } : {}),
        ...(error || !code ? { error: 'denied' } : {})
      });
      return reply.redirect(
        `${APP_RETURN_URL}/${request.params.provider}?${answer.toString()}`,
        302
      );
    }
  );

  // The app hands back what the brand answered. The sign-in must be one this
  // runner started: a state from another account is never used.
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
      const brand = setup?.providers.get(provider);
      if (!setup || !brand) return send('failed');

      const pending = await database.query<{ code_verifier: Buffer | null; live: boolean }>(
        `DELETE FROM wearable_connect_states
         WHERE state_hash = $1 AND account_id = $2 AND provider = $3
         RETURNING code_verifier, expires_at > now() AS live`,
        [stateHash(request.body.state), accountId, provider]
      );
      const started = pending.rows[0];
      if (!started) return send('failed');
      if (!started.live) return send('expired');
      if (request.body.error || !request.body.code) return send('denied');

      let signIn;
      try {
        const codeVerifier = started.code_verifier
          ? (unseal(
              setup.tokenKey,
              verifierContext(provider, accountId),
              started.code_verifier
            ) as string)
          : undefined;
        signIn = await brand.finishSignIn({
          code: request.body.code,
          redirectUri: callbackUrl(setup.baseUrl, provider),
          // Random, so the brand learns nothing of TURFR's own ids.
          memberId: randomUUID(),
          ...(codeVerifier ? { codeVerifier } : {})
        });
      } catch (error) {
        if (error instanceof SignInRefused) return send(error.reason);
        request.log.warn({ provider, kind: failureKind(error) }, 'wearable.sign_in_failed');
        return send('failed');
      }

      const before = await database.query<{ provider_user_id: string; tokens: Buffer }>(
        'SELECT provider_user_id, tokens FROM wearable_connections WHERE account_id = $1 AND provider = $2',
        [accountId, provider]
      );
      try {
        await database.query(
          `INSERT INTO wearable_connections (account_id, provider, provider_user_id, tokens, scopes)
           VALUES ($1, $2, $3, $4, $5)
           ON CONFLICT (account_id, provider) DO UPDATE SET
             provider_user_id = EXCLUDED.provider_user_id, tokens = EXCLUDED.tokens,
             scopes = EXCLUDED.scopes, connected_at = now(), last_error = NULL`,
          [
            accountId,
            provider,
            signIn.providerUserId,
            seal(setup.tokenKey, tokensContext(provider, accountId), signIn.tokens),
            [...signIn.scopes]
          ]
        );
      } catch (error) {
        // That brand account is already connected to another TURFR account.
        // This sign-in's access is not handed back: for some brands that
        // ends TURFR's access for the brand account as a whole, which would
        // silently cut off the runner already connected.
        if ((error as { code?: string }).code === '23505') return send('taken');
        throw error;
      }
      // Connected again with a different brand account: the old account's
      // grant is no longer stored anywhere, so hand it back (Polar's
      // agreement 3.3). The same account's is left alone: for Polar that
      // would end the grant just made.
      const replaced = before.rows[0];
      if (replaced && replaced.provider_user_id !== signIn.providerUserId) {
        try {
          const old = unseal(
            setup.tokenKey,
            tokensContext(provider, accountId),
            replaced.tokens
          ) as ProviderTokens;
          await brand.revoke({
            providerUserId: replaced.provider_user_id,
            tokens: await usableTokens(brand, old)
          });
        } catch (error) {
          request.log.warn({ provider, kind: failureKind(error) }, 'wearable.revoke_failed');
        }
      }
      return send('connected');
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
      // The tokens leave the database with the runs, in one go; only then
      // is the brand asked to forget TURFR (decision 7).
      const outcome = await withTransaction(database, async (client) => {
        const removed = await client.query<{ provider_user_id: string; tokens: Buffer }>(
          `DELETE FROM wearable_connections WHERE account_id = $1 AND provider = $2
           RETURNING provider_user_id, tokens`,
          [accountId, provider]
        );
        const connection = removed.rows[0];
        if (!connection) return undefined;
        const deleted =
          request.query.runs === 'delete' ? await deleteSourceRuns(client, accountId, provider) : 0;
        return { connection, deleted };
      });
      if (!outcome) return reply.code(404).send({ message: 'That watch isn’t connected.' });

      const brand = setup?.providers.get(provider);
      if (setup && brand) {
        try {
          const tokens = unseal(
            setup.tokenKey,
            tokensContext(provider, accountId),
            outcome.connection.tokens
          ) as ProviderTokens;
          await brand.revoke({
            providerUserId: outcome.connection.provider_user_id,
            tokens: await usableTokens(brand, tokens)
          });
        } catch (error) {
          request.log.warn({ provider, kind: failureKind(error) }, 'wearable.revoke_failed');
        }
      }
      return { provider, deleted: outcome.deleted };
    }
  );
};
