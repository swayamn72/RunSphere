import {
  boundedResponseBuffer,
  boundedResponseJson,
  discardProviderResponse,
  providerFetch,
  ProviderHttpError,
  SignInRefused,
  type ProviderTokens,
  type WearableProvider
} from './providers.js';

/**
 * Polar AccessLink v3 (ADR-0020 step 5b), from Polar's docs as read on
 * 2026-12-05 (https://www.polar.com/accesslink-api/): OAuth2 code flow, no
 * PKCE; the token answer carries Polar's user id (`x_user_id`); the user must
 * then be registered with TURFR's client before any data can be read; and
 * deleting that registration revokes the token. Runs arrive by webhook
 * (`polar-webhook-routes.ts`) and are read as FIT files.
 */

const AUTHORIZE_URL = 'https://flow.polar.com/oauth2/authorization';
const TOKEN_URL = 'https://polarremote.com/v2/oauth2/token';
export const POLAR_API = 'https://www.polaraccesslink.com/v3';
const SCOPE = 'accesslink.read_all';

export interface PolarCredentials {
  readonly clientId: string;
  readonly clientSecret: string;
}

export const polarCredentialsFrom = (
  environment: NodeJS.ProcessEnv
): PolarCredentials | undefined => {
  const clientId = environment.POLAR_CLIENT_ID?.trim();
  const clientSecret = environment.POLAR_CLIENT_SECRET?.trim();
  return clientId && clientSecret ? { clientId, clientSecret } : undefined;
};

/** Client-level calls (token, webhooks) sign with the client's own id and secret. */
export const polarBasicAuth = ({ clientId, clientSecret }: PolarCredentials) =>
  `Basic ${Buffer.from(`${clientId}:${clientSecret}`, 'utf8').toString('base64')}`;

type Fetch = typeof fetch;

export const polarProvider = (
  credentials: PolarCredentials,
  fetcher: Fetch = fetch
): WearableProvider => ({
  id: 'polar',
  usesPkce: false,

  authorizeUrl: ({ state, redirectUri }) => {
    const url = new URL(AUTHORIZE_URL);
    url.search = new URLSearchParams({
      response_type: 'code',
      client_id: credentials.clientId,
      redirect_uri: redirectUri,
      scope: SCOPE,
      state
    }).toString();
    return url.toString();
  },

  finishSignIn: async ({ code, redirectUri, memberId }) => {
    // One attempt, never retried: Polar ends every token of a grant whose
    // code is presented twice.
    const token = await providerFetch(fetcher, TOKEN_URL, {
      method: 'POST',
      headers: {
        authorization: polarBasicAuth(credentials),
        'content-type': 'application/x-www-form-urlencoded',
        accept: 'application/json;charset=UTF-8'
      },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        redirect_uri: redirectUri
      }).toString()
    });
    if (!token.ok) {
      await discardProviderResponse(token);
      throw new ProviderHttpError(token.status);
    }
    const body = (await boundedResponseJson(token)) as {
      access_token?: unknown;
      expires_in?: unknown;
      x_user_id?: unknown;
    };
    if (
      typeof body.access_token !== 'string' ||
      (typeof body.x_user_id !== 'number' && typeof body.x_user_id !== 'string')
    )
      throw new Error('Polar token answer is missing its token or user');
    const tokens: ProviderTokens = {
      accessToken: body.access_token,
      // Polar's docs say both "about a year" and "until revoked"; keep the
      // end it gives, so a lapsed token can be told from a revoked one.
      ...(typeof body.expires_in === 'number'
        ? { expiresAt: new Date(Date.now() + body.expires_in * 1000).toISOString() }
        : {})
    };

    const registered = await providerFetch(fetcher, `${POLAR_API}/users`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${tokens.accessToken}`,
        'content-type': 'application/json',
        accept: 'application/json'
      },
      body: JSON.stringify({ 'member-id': memberId })
    });
    // 409: already registered with TURFR's client, e.g. after a disconnect
    // whose revoke didn't reach Polar. The token works either way.
    if (registered.status === 403) {
      await discardProviderResponse(registered);
      throw new SignInRefused('consent');
    }
    if (!registered.ok && registered.status !== 409) {
      await discardProviderResponse(registered);
      throw new ProviderHttpError(registered.status);
    }
    await discardProviderResponse(registered);

    return { providerUserId: String(body.x_user_id), tokens, scopes: [SCOPE] };
  },

  revoke: async ({ providerUserId, tokens }) => {
    const response = await providerFetch(
      fetcher,
      `${POLAR_API}/users/${encodeURIComponent(providerUserId)}`,
      {
        method: 'DELETE',
        headers: { authorization: `Bearer ${tokens.accessToken}` }
      }
    );
    // 404: Polar has already forgotten the user.
    if (!response.ok && response.status !== 404) {
      await discardProviderResponse(response);
      throw new ProviderHttpError(response.status);
    }
    await discardProviderResponse(response);
  },

  fetchRunFile: async (tokens, runId) => {
    const response = await providerFetch(
      fetcher,
      `${POLAR_API}/exercises/${encodeURIComponent(runId)}/fit`,
      {
        headers: { authorization: `Bearer ${tokens.accessToken}`, accept: '*/*' }
      }
    );
    if (!response.ok) {
      await discardProviderResponse(response);
      throw new ProviderHttpError(response.status);
    }
    return boundedResponseBuffer(response);
  }
});
