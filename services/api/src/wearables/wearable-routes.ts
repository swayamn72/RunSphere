import type { FastifyInstance } from 'fastify';
import {
  ActivityAuthorizationHeadersSchema,
  ErrorResponseSchema,
  WearableCallbackQuerySchema,
  WearableConnectionListResponseSchema,
  WearableConnectResponseSchema,
  WearableDisconnectQuerySchema,
  WearableDisconnectResponseSchema,
  WearableProviderIdSchema,
  WearableProviderParamsSchema,
  type WearableCallbackQuery,
  type WearableConnection,
  type WearableDisconnectQuery,
  type WearableProviderId
} from '@runsphere/contracts';
import { withTransaction, type Database } from '@runsphere/db';
import { deleteSourceRuns } from '../activity-routes.js';
import { requireAccount } from '../auth-routes.js';
import {
  APP_RETURN_URL,
  callbackUrl,
  newConnectState,
  newPkcePair,
  stateHash,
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
 * and `callback` sends them back into the app with how it went. The brand's
 * tokens are sealed before they touch the database and never logged.
 */

export interface WearableRouteDeps {
  routes: FastifyInstance;
  database: Database | undefined;
  authSecret: string;
  setup: WearableSetup | undefined;
}

/** How long a runner has to finish signing in to the brand. */
const CONNECT_WINDOW = '10 minutes';

/** How sign-in ended, as the app is told. */
export type ConnectResult = 'connected' | 'denied' | 'taken' | 'expired' | 'failed';

const PROVIDERS = WearableProviderIdSchema.anyOf.map(
  (literal) => literal.const
) as readonly WearableProviderId[];

const tokensContext = (provider: WearableProviderId, accountId: string) =>
  `tokens:${provider}:${accountId}`;
const verifierContext = (provider: WearableProviderId, accountId: string) =>
  `pkce:${provider}:${accountId}`;

const returnTo = (provider: WearableProviderId, result: ConnectResult) =>
  `${APP_RETURN_URL}/${provider}?result=${result}`;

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
      }>(
        `SELECT provider, connected_at, last_synced_at FROM wearable_connections
         WHERE account_id = $1`,
        [accountId]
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
            ...(row?.last_synced_at ? { lastSyncedAt: row.last_synced_at.toISOString() } : {})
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

  // The brand sends the runner's browser here, so there is no TURFR login:
  // the single-use `state` says whose sign-in this is.
  routes.get<{ Params: { provider: WearableProviderId }; Querystring: WearableCallbackQuery }>(
    '/v1/wearables/:provider/callback',
    { schema: { params: WearableProviderParamsSchema, querystring: WearableCallbackQuerySchema } },
    async (request, reply) => {
      const { provider } = request.params;
      const send = (result: ConnectResult) => reply.redirect(returnTo(provider, result), 302);
      const brand = setup?.providers.get(provider);
      if (!database || !setup || !brand || !request.query.state) return send('failed');

      const pending = await database.query<{
        account_id: string;
        provider: WearableProviderId;
        code_verifier: Buffer | null;
        live: boolean;
      }>(
        `DELETE FROM wearable_connect_states WHERE state_hash = $1
         RETURNING account_id, provider, code_verifier, expires_at > now() AS live`,
        [stateHash(request.query.state)]
      );
      const started = pending.rows[0];
      if (!started || started.provider !== provider) return send('failed');
      if (!started.live) return send('expired');
      if (request.query.error || !request.query.code) return send('denied');
      const accountId = started.account_id;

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
          code: request.query.code,
          redirectUri: callbackUrl(setup.baseUrl, provider),
          ...(codeVerifier ? { codeVerifier } : {})
        });
      } catch (error) {
        request.log.warn({ provider, kind: failureKind(error) }, 'wearable.sign_in_failed');
        return send('failed');
      }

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
        // Hand back this sign-in's access, which nothing will use.
        if ((error as { code?: string }).code === '23505') {
          await brand
            .revoke({ providerUserId: signIn.providerUserId, tokens: signIn.tokens })
            .catch(() => undefined);
          return send('taken');
        }
        throw error;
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
          await brand.revoke({ providerUserId: outcome.connection.provider_user_id, tokens });
        } catch (error) {
          request.log.warn({ provider, kind: failureKind(error) }, 'wearable.revoke_failed');
        }
      }
      return { provider, deleted: outcome.deleted };
    }
  );
};
