import { createHash, randomBytes } from 'node:crypto';
import { MAX_RUN_FILE_BYTES } from '@runsphere/domain';
import type { WearableProviderId } from '@runsphere/contracts';
import { tokenKeyFrom, type TokenKey } from './token-seal.js';

/**
 * What every watch brand's cloud must do for TURFR (ADR-0020, plan phases 3
 * and 4). A brand is one object implementing this; the routes, the token
 * store and disconnecting are shared. Brand-specific work (webhooks, fetching
 * a run's file) builds on this in its own module.
 */

export interface ProviderTokens {
  readonly accessToken: string;
  readonly refreshToken?: string;
  /** ISO time the access token stops working, when the brand says. */
  readonly expiresAt?: string;
}

export interface ProviderSignIn {
  /** The brand's own id for the runner: how its notices name them. */
  readonly providerUserId: string;
  readonly tokens: ProviderTokens;
  readonly scopes: readonly string[];
}

export interface WearableProvider {
  readonly id: WearableProviderId;
  /** Whether sign-in uses PKCE (RFC 7636); the routes then make and keep the verifier. */
  readonly usesPkce: boolean;
  /** Where to send the runner to sign in to the brand and allow TURFR. */
  authorizeUrl(input: {
    readonly state: string;
    readonly redirectUri: string;
    readonly codeChallenge?: string;
  }): string;
  /**
   * Turns the code the brand sent back into tokens and the runner's brand id,
   * doing whatever else the brand needs to start sending runs (Polar, for
   * one, wants the user registered). Tries once: some brands (Polar) end
   * every token of a grant whose code is used twice. Throws
   * `SignInRefused` when the brand says the runner must do something first.
   */
  finishSignIn(input: {
    readonly code: string;
    readonly redirectUri: string;
    readonly codeVerifier?: string;
    /** A random id for this connection, for brands that want one of ours (Polar's `member-id`). */
    readonly memberId: string;
  }): Promise<ProviderSignIn>;
  /** Asks the brand to forget TURFR's access. Called after the tokens are deleted; best effort. */
  revoke(connection: {
    readonly providerUserId: string;
    readonly tokens: ProviderTokens;
  }): Promise<void>;
  /**
   * One run's file (FIT, GPX or TCX), by the brand's id for it, as its notice
   * named it. Throws `ProviderHttpError` with the brand's status.
   */
  fetchRunFile(tokens: ProviderTokens, runId: string): Promise<Buffer>;
  /**
   * New tokens for ones that are running out, for brands whose access tokens
   * expire (Wahoo's last two hours). Brands without it keep theirs until
   * revoked. Some brands (Wahoo) end the old refresh token once the new
   * access token is used, so the caller stores the answer before using it.
   */
  refresh?(tokens: ProviderTokens): Promise<ProviderTokens>;
}

/** Refresh this long before the end, so a fetch never starts on a dying token. */
const REFRESH_MARGIN_MS = 5 * 60 * 1000;

/** Whether `brand` can and should refresh `tokens` before using them. */
export const needsRefresh = (
  brand: WearableProvider,
  tokens: ProviderTokens,
  now: Date = new Date()
): boolean =>
  Boolean(brand.refresh) &&
  Boolean(tokens.refreshToken) &&
  tokens.expiresAt !== undefined &&
  Date.parse(tokens.expiresAt) - REFRESH_MARGIN_MS <= now.getTime();

/** Tokens fit to use once: refreshed first if they're running out. Nothing is stored. */
export const usableTokens = async (
  brand: WearableProvider,
  tokens: ProviderTokens
): Promise<ProviderTokens> =>
  needsRefresh(brand, tokens) && brand.refresh ? brand.refresh(tokens) : tokens;

/** A brand answered with a status that isn't success. Carries only the status, never the body. */
export class ProviderHttpError extends Error {
  constructor(readonly status: number) {
    super(`brand answered ${status}`);
    this.name = 'ProviderHttpError';
  }
}

/** Provider calls cannot hold the shared delivery worker indefinitely. */
export const PROVIDER_REQUEST_TIMEOUT_MS = 15_000;
/** Token and metadata replies are deliberately much smaller than a run file. */
export const MAX_PROVIDER_JSON_BYTES = 256 * 1024;

export class ProviderTimeoutError extends Error {
  constructor() {
    super('provider request timed out');
    this.name = 'ProviderTimeoutError';
  }
}

export class ProviderResponseTooLarge extends Error {
  constructor() {
    super('provider response is too large');
    this.name = 'ProviderResponseTooLarge';
  }
}

/** A deadline covers both waiting for headers and receiving a slow body. */
export const providerFetch = async (
  fetcher: typeof fetch,
  input: string | URL | Request,
  init?: RequestInit,
  timeoutMs = PROVIDER_REQUEST_TIMEOUT_MS
): Promise<Response> => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetcher(input, { ...init, redirect: 'error', signal: controller.signal });
  } catch (error) {
    if (controller.signal.aborted) throw new ProviderTimeoutError();
    throw error;
  } finally {
    clearTimeout(timer);
  }
};

/** Stream rather than buffer an untrusted run response past its byte limit. */
export const boundedResponseBuffer = async (
  response: Response,
  maxBytes: number = MAX_RUN_FILE_BYTES,
  timeoutMs = PROVIDER_REQUEST_TIMEOUT_MS
): Promise<Buffer> => {
  const declared = Number(response.headers.get('content-length'));
  if (!response.body) return Buffer.alloc(0);
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  const deadline = Date.now() + timeoutMs;
  try {
    if (Number.isFinite(declared) && declared > maxBytes) throw new ProviderResponseTooLarge();
    while (true) {
      const remaining = deadline - Date.now();
      if (remaining <= 0) throw new ProviderTimeoutError();
      let timer: ReturnType<typeof setTimeout> | undefined;
      let next: Awaited<ReturnType<typeof reader.read>>;
      try {
        next = await Promise.race([
          reader.read(),
          new Promise<never>((_resolve, reject) => {
            timer = setTimeout(() => reject(new ProviderTimeoutError()), remaining);
          })
        ]);
      } finally {
        if (timer) clearTimeout(timer);
      }
      if (next.done) break;
      bytes += next.value.byteLength;
      if (bytes > maxBytes) throw new ProviderResponseTooLarge();
      chunks.push(next.value);
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  return Buffer.concat(chunks, bytes);
};

export const boundedResponseJson = async (response: Response): Promise<unknown> =>
  JSON.parse((await boundedResponseBuffer(response, MAX_PROVIDER_JSON_BYTES)).toString('utf8'));

/** Always settle an unused provider response so its body cannot pin a socket. */
export const discardProviderResponse = async (response: Response): Promise<void> => {
  try {
    await boundedResponseBuffer(response, MAX_PROVIDER_JSON_BYTES);
  } catch (error) {
    // The reader is cancelled by boundedResponseBuffer. A huge error body is
    // still just an HTTP failure to the caller, not a reason to buffer it.
    if (!(error instanceof ProviderResponseTooLarge)) throw error;
  }
};

/** The brand won't connect until the runner does something on its side. */
export class SignInRefused extends Error {
  constructor(readonly reason: 'consent') {
    super(`sign-in refused: ${reason}`);
    this.name = 'SignInRefused';
  }
}

/** `last_error` when the brand stopped taking TURFR's access: the runner connects again. */
export const ACCESS_LOST = 'access_lost';

/** What a brand's tokens are sealed against: one brand, one account. */
export const tokensContext = (provider: WearableProviderId, accountId: string) =>
  `tokens:${provider}:${accountId}`;

/** A UUID named by a string (SHA-256 based), for outbox dedupe keys. */
export const namedUuid = (name: string): string => {
  const hex = createHash('sha256').update(name, 'utf8').digest('hex');
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    `5${hex.slice(13, 16)}`,
    `${((parseInt(hex.slice(16, 17), 16) & 0x3) | 0x8).toString(16)}${hex.slice(17, 20)}`,
    hex.slice(20, 32)
  ].join('-');
};

export interface WearableSetup {
  readonly tokenKey: TokenKey;
  /** The API's public address (`APP_BASE_URL`); brands send the runner back under it. */
  readonly baseUrl: string;
  readonly providers: ReadonlyMap<WearableProviderId, WearableProvider>;
}

/**
 * Watch-brand connections from the environment: open only with a token key,
 * a public address, and at least one brand whose own settings are present.
 * Brands are added to `available` as they are built; until then, none is.
 */
export const wearableSetupFrom = (
  environment: NodeJS.ProcessEnv,
  available: readonly WearableProvider[] = []
): WearableSetup | undefined => {
  const tokenKey = tokenKeyFrom(environment.WEARABLE_TOKEN_KEY);
  const baseUrl = environment.APP_BASE_URL?.trim().replace(/\/$/, '');
  if (!tokenKey || !baseUrl || available.length === 0) return undefined;
  return {
    tokenKey,
    baseUrl,
    providers: new Map(available.map((provider) => [provider.id, provider]))
  };
};

/** Where a brand sends the runner back after sign-in. Registered with each brand as is. */
export const callbackUrl = (baseUrl: string, provider: WearableProviderId): string =>
  `${baseUrl}/v1/wearables/${provider}/callback`;

/** Where the API sends the runner when sign-in ends: back into the app. */
export const APP_RETURN_URL = 'runsphere://wearables';

export const newConnectState = (): string => randomBytes(32).toString('base64url');

export const stateHash = (state: string): string =>
  createHash('sha256').update(state, 'utf8').digest('hex');

/** A PKCE verifier and its S256 challenge. */
export const newPkcePair = (): { verifier: string; challenge: string } => {
  const verifier = randomBytes(32).toString('base64url');
  return {
    verifier,
    challenge: createHash('sha256').update(verifier, 'ascii').digest('base64url')
  };
};
