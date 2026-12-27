import { POLAR_API, polarBasicAuth, polarCredentialsFrom, type PolarCredentials } from './polar.js';

/**
 * Sets up Polar's webhook for TURFR's AccessLink client (ADR-0020 step 5b).
 * Polar allows one webhook per client, sends a PING to it while creating it,
 * and shows its signing secret only then. Run by the owner, with the API
 * already deployed at `APP_BASE_URL` with wearables on:
 *
 *   pnpm --filter @runsphere/api polar:webhook show
 *   pnpm --filter @runsphere/api polar:webhook create     # prints the secret, once
 *   pnpm --filter @runsphere/api polar:webhook set-url    # after APP_BASE_URL changes
 *   pnpm --filter @runsphere/api polar:webhook activate   # after Polar switched it off
 *
 * Reads POLAR_CLIENT_ID, POLAR_CLIENT_SECRET and APP_BASE_URL from `.env`.
 */

type Fetch = typeof fetch;

interface Webhook {
  readonly id: string;
  readonly url: string;
  readonly events: readonly string[];
}

export const webhookUrl = (baseUrl: string) => `${baseUrl.replace(/\/$/, '')}/v1/webhooks/polar`;

const call = async (
  fetcher: Fetch,
  credentials: PolarCredentials,
  method: string,
  path: string,
  body?: unknown
) =>
  fetcher(`${POLAR_API}${path}`, {
    method,
    headers: {
      authorization: polarBasicAuth(credentials),
      accept: 'application/json',
      ...(body === undefined ? {} : { 'content-type': 'application/json' })
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) })
  });

const webhookFrom = (data: unknown): Webhook | undefined => {
  const first = Array.isArray(data) ? (data[0] as unknown) : data;
  const value = first as Partial<Webhook> | undefined;
  return value && typeof value.id === 'string' && typeof value.url === 'string'
    ? { id: value.id, url: value.url, events: value.events ?? [] }
    : undefined;
};

export const showWebhook = async (fetcher: Fetch, credentials: PolarCredentials) => {
  const response = await call(fetcher, credentials, 'GET', '/webhooks');
  if (!response.ok) return `Polar answered ${response.status}.`;
  const hook = webhookFrom(((await response.json()) as { data?: unknown }).data);
  return hook
    ? `Webhook ${hook.id}: ${hook.url} (${hook.events.join(', ')})`
    : 'No webhook yet. Run `create`.';
};

export const createWebhook = async (
  fetcher: Fetch,
  credentials: PolarCredentials,
  baseUrl: string
) => {
  const response = await call(fetcher, credentials, 'POST', '/webhooks', {
    events: ['EXERCISE'],
    url: webhookUrl(baseUrl)
  });
  if (response.status === 409)
    return 'A webhook already exists for this client. Run `show`, or `set-url` to move it.';
  if (!response.ok)
    return `Polar answered ${response.status}. Is the API deployed at ${baseUrl} with WEARABLES_ENABLED=true and Polar set up? Polar's PING must get a 200.`;
  const created = (await response.json()) as { data?: { signature_secret_key?: unknown } };
  const secret = created.data?.signature_secret_key;
  if (typeof secret !== 'string') return 'Created, but Polar sent no signing secret.';
  return [
    `Created: ${webhookUrl(baseUrl)}`,
    'Polar shows this secret only now. Put it in .env (and on the server, for the API) as:',
    `POLAR_WEBHOOK_SECRET=${secret}`,
    'then redeploy the API. Until then Polar retries its notices.'
  ].join('\n');
};

export const setWebhookUrl = async (
  fetcher: Fetch,
  credentials: PolarCredentials,
  baseUrl: string
) => {
  const listed = await call(fetcher, credentials, 'GET', '/webhooks');
  if (!listed.ok) return `Polar answered ${listed.status}.`;
  const hook = webhookFrom(((await listed.json()) as { data?: unknown }).data);
  if (!hook) return 'No webhook yet. Run `create`.';
  const response = await call(fetcher, credentials, 'PATCH', `/webhooks/${hook.id}`, {
    // Polar answers a bare 400, without trying the address, when these are missing.
    events: ['EXERCISE'],
    url: webhookUrl(baseUrl)
  });
  return response.ok
    ? `Moved to ${webhookUrl(baseUrl)}. The signing secret is unchanged.`
    : `Polar answered ${response.status}. Its PING to the new address must get a 200.`;
};

export const activateWebhook = async (fetcher: Fetch, credentials: PolarCredentials) => {
  const response = await call(fetcher, credentials, 'POST', '/webhooks/activate');
  return response.status === 204
    ? 'No webhook yet. Run `create`.'
    : response.ok
      ? 'Active again.'
      : `Polar answered ${response.status}.`;
};

const main = async () => {
  const command = process.argv[2];
  const credentials = polarCredentialsFrom(process.env);
  const baseUrl = process.env.APP_BASE_URL?.trim();
  if (!credentials) return 'Set POLAR_CLIENT_ID and POLAR_CLIENT_SECRET in .env first.';
  if (command === 'show') return showWebhook(fetch, credentials);
  if (command === 'activate') return activateWebhook(fetch, credentials);
  if (!baseUrl?.startsWith('https://'))
    return 'Set APP_BASE_URL in .env to the API’s public https address first.';
  if (command === 'create') return createWebhook(fetch, credentials, baseUrl);
  if (command === 'set-url') return setWebhookUrl(fetch, credentials, baseUrl);
  return 'Use: polar:webhook show | create | set-url | activate';
};

if (process.argv[1]?.includes('polar-webhook-cli')) {
  main().then(
    (message) => console.log(message),
    (error: unknown) => {
      console.error(error instanceof Error ? error.name : 'failed');
      process.exitCode = 1;
    }
  );
}
