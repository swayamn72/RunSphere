import {
  boundedResponseBuffer,
  boundedResponseJson,
  discardProviderResponse,
  providerFetch,
  ProviderHttpError,
  type ProviderTokens,
  type WearableProvider
} from './providers.js';

/**
 * Wahoo Cloud API (ADR-0020 phase 4), from Wahoo's docs as read on
 * 2026-12-06 (https://cloud-api.wahooligan.com/): OAuth2 code flow with the
 * client secret; access tokens last two hours and are refreshed, and a
 * refresh hands back a new refresh token too, the old pair ending once the
 * new access token is used; the runner's Wahoo id comes from `/v1/user`.
 * Runs arrive by webhook (`wahoo-webhook-routes.ts`) and are read as the FIT
 * file a workout's summary points to.
 *
 * Wahoo approves each app (a sandbox app is capped at 25 calls in 5 minutes)
 * and keeps at most 10 unrevoked tokens per user.
 */

export const WAHOO_API = 'https://api.wahooligan.com';
/** `offline_data` is what lets Wahoo send webhooks for the runner. */
const SCOPES = ['user_read', 'workouts_read', 'offline_data'] as const;

/**
 * Wahoo's `workout_type_id`s for running outdoors, where a route is recorded
 * (Data Types: 1 running, 3 track, 4 trail, 67 race). Treadmill (5) and
 * indoor virtual (71) runs have no route, so they aren't fetched at all.
 */
export const WAHOO_OUTDOOR_RUN_TYPES: ReadonlySet<number> = new Set([1, 3, 4, 67]);

export interface WahooCredentials {
  readonly clientId: string;
  readonly clientSecret: string;
}

export const wahooCredentialsFrom = (
  environment: NodeJS.ProcessEnv
): WahooCredentials | undefined => {
  const clientId = environment.WAHOO_CLIENT_ID?.trim();
  const clientSecret = environment.WAHOO_CLIENT_SECRET?.trim();
  return clientId && clientSecret ? { clientId, clientSecret } : undefined;
};

type Fetch = typeof fetch;

/**
 * An https address on a named public host: no IP literals, no localhost or
 * internal names, no credentials, default port. Enough for an address that
 * came from Wahoo's own authenticated answer, which only Wahoo writes.
 */
export const isPublicHttps = (url: URL): boolean => {
  const host = url.hostname.toLowerCase();
  return (
    url.protocol === 'https:' &&
    url.port === '' &&
    url.username === '' &&
    url.password === '' &&
    host.includes('.') &&
    !host.startsWith('[') &&
    !/^\d+(\.\d+){3}$/.test(host) &&
    !/(^|\.)(localhost|local|internal|lan|home|arpa)$/.test(host)
  );
};

/** Wahoo's token answer, read without trusting its shape. */
const tokensFrom = (body: unknown, previous?: ProviderTokens): ProviderTokens => {
  const value = body as {
    access_token?: unknown;
    refresh_token?: unknown;
    expires_in?: unknown;
  } | null;
  if (!value || typeof value.access_token !== 'string')
    throw new Error('Wahoo token answer is missing its token');
  const refreshToken =
    typeof value.refresh_token === 'string' ? value.refresh_token : previous?.refreshToken;
  return {
    accessToken: value.access_token,
    ...(refreshToken ? { refreshToken } : {}),
    ...(typeof value.expires_in === 'number'
      ? { expiresAt: new Date(Date.now() + value.expires_in * 1000).toISOString() }
      : {})
  };
};

export const wahooProvider = (
  credentials: WahooCredentials,
  fetcher: Fetch = fetch
): WearableProvider => {
  const tokenCall = async (params: Record<string, string>, previous?: ProviderTokens) => {
    const response = await providerFetch(fetcher, `${WAHOO_API}/oauth/token`, {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        accept: 'application/json'
      },
      body: new URLSearchParams({
        client_id: credentials.clientId,
        client_secret: credentials.clientSecret,
        ...params
      }).toString()
    });
    if (!response.ok) {
      await discardProviderResponse(response);
      throw new ProviderHttpError(response.status);
    }
    return tokensFrom(await boundedResponseJson(response), previous);
  };

  const getJson = async (tokens: ProviderTokens, path: string): Promise<unknown> => {
    const response = await providerFetch(fetcher, `${WAHOO_API}${path}`, {
      headers: { authorization: `Bearer ${tokens.accessToken}`, accept: 'application/json' }
    });
    if (!response.ok) {
      await discardProviderResponse(response);
      throw new ProviderHttpError(response.status);
    }
    return boundedResponseJson(response);
  };

  return {
    id: 'wahoo',
    usesPkce: false,

    authorizeUrl: ({ state, redirectUri }) => {
      const url = new URL(`${WAHOO_API}/oauth/authorize`);
      url.search = new URLSearchParams({
        client_id: credentials.clientId,
        redirect_uri: redirectUri,
        response_type: 'code',
        scope: SCOPES.join(' '),
        state
      }).toString();
      return url.toString();
    },

    finishSignIn: async ({ code, redirectUri }) => {
      const tokens = await tokenCall({
        grant_type: 'authorization_code',
        code,
        redirect_uri: redirectUri
      });
      const user = (await getJson(tokens, '/v1/user')) as { id?: unknown } | null;
      if (typeof user?.id !== 'number' && typeof user?.id !== 'string')
        throw new Error('Wahoo user answer is missing its id');
      return { providerUserId: String(user.id), tokens, scopes: [...SCOPES] };
    },

    refresh: async (tokens) => {
      if (!tokens.refreshToken) throw new Error('no Wahoo refresh token');
      return tokenCall({ grant_type: 'refresh_token', refresh_token: tokens.refreshToken }, tokens);
    },

    revoke: async ({ tokens }) => {
      const response = await providerFetch(fetcher, `${WAHOO_API}/v1/permissions`, {
        method: 'DELETE',
        headers: { authorization: `Bearer ${tokens.accessToken}` }
      });
      // 401: the access is already gone, which is what was asked.
      if (!response.ok && response.status !== 401) {
        await discardProviderResponse(response);
        throw new ProviderHttpError(response.status);
      }
      await discardProviderResponse(response);
    },

    fetchRunFile: async (tokens, runId) => {
      const workout = (await getJson(tokens, `/v1/workouts/${encodeURIComponent(runId)}`)) as {
        workout_summary?: { file?: { url?: unknown } | null } | null;
      } | null;
      const fileUrl = workout?.workout_summary?.file?.url;
      // No summary or file yet: Wahoo sends another notice when it has one.
      if (typeof fileUrl !== 'string') throw new ProviderHttpError(404);
      const url = new URL(fileUrl);
      // Wahoo's docs show only a placeholder host for these files, so any
      // public https address is taken. The server fetches it, so never one
      // inside a network, and the runner's token is never sent with it.
      if (!isPublicHttps(url)) throw new Error('Wahoo file address is not public https');
      const response = await providerFetch(fetcher, url, { headers: { accept: '*/*' } });
      if (!response.ok) {
        await discardProviderResponse(response);
        throw new ProviderHttpError(response.status);
      }
      return boundedResponseBuffer(response);
    }
  };
};
