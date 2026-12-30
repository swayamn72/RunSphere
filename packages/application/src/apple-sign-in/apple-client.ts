import { createPrivateKey, sign, type KeyObject } from 'node:crypto';
import { seal, tokenKeyFrom, unseal, type TokenKey } from '../wearables/token-seal.js';

/**
 * Talking to Apple's token service for Sign in with Apple (ADR-0035).
 *
 * The API swaps the app's one-use authorization code for a refresh token, and
 * the worker revokes that token when the account is erased, which Apple
 * requires of every app that offers this sign-in. Who the runner is comes from
 * the identity token, checked separately (`apple-id-token.ts` in the API).
 */

const APPLE_ISSUER = 'https://appleid.apple.com';
const TOKEN_URL = `${APPLE_ISSUER}/auth/token`;
const REVOKE_URL = `${APPLE_ISSUER}/auth/revoke`;
const CLIENT_SECRET_SECONDS = 5 * 60;
const REQUEST_TIMEOUT_MS = 10_000;

export interface AppleSignInConfig {
  readonly teamId: string;
  readonly keyId: string;
  readonly privateKey: KeyObject;
  /** The app's bundle id: the audience of its identity tokens. */
  readonly clientId: string;
  readonly tokenKey: TokenKey;
}

export interface AppleGrant {
  readonly refreshToken: string;
  /** Whose code it was; must match the identity token it arrived with. */
  readonly subject: string;
}

/** Apple says the code is used, expired or not ours. Trying again won't help. */
export class AppleCodeRefused extends Error {
  constructor() {
    super('Apple refused the authorization code');
    this.name = 'AppleCodeRefused';
  }
}

export interface AppleSignIn {
  readonly clientId: string;
  /** Throws `AppleCodeRefused` for a bad code, and any other error when Apple can't be asked. */
  exchangeCode(code: string): Promise<AppleGrant>;
  /** Resolves once the token is no longer valid, including when it already wasn't. */
  revoke(refreshToken: string): Promise<void>;
  /** For storage: bound to `subject`, so it opens for nobody else. */
  sealToken(subject: string, refreshToken: string): Buffer;
  /** Throws when changed, sealed under another key, or for another subject. */
  openToken(subject: string, sealed: Buffer): string;
}

const REQUIRED = [
  'APPLE_TEAM_ID',
  'APPLE_KEY_ID',
  'APPLE_PRIVATE_KEY',
  'APPLE_CLIENT_ID',
  'APPLE_TOKEN_KEY'
] as const;

/**
 * Undefined when nothing is set: Apple sign-in is off. Part of it set is a
 * mistake and throws, naming the variables and never their values: accounts
 * made without the revoking half could not be deleted the way Apple requires.
 */
export const readAppleSignInConfig = (
  environment: NodeJS.ProcessEnv
): AppleSignInConfig | undefined => {
  const value = (name: (typeof REQUIRED)[number]) => environment[name]?.trim() ?? '';
  const missing = REQUIRED.filter((name) => value(name) === '');
  if (missing.length === REQUIRED.length) return undefined;
  if (missing.length > 0)
    throw new Error(`Sign in with Apple is half configured. Also set ${missing.join(', ')}.`);

  let privateKey: KeyObject;
  try {
    // Env files hold the .p8 on one line, with its line breaks written as \n.
    privateKey = createPrivateKey(value('APPLE_PRIVATE_KEY').replaceAll('\\n', '\n'));
  } catch {
    // The parser's own error can quote the key.
    throw new Error('APPLE_PRIVATE_KEY must be the contents of the .p8 key from Apple.');
  }
  if (privateKey.asymmetricKeyDetails?.namedCurve !== 'prime256v1')
    throw new Error('APPLE_PRIVATE_KEY must be the contents of the .p8 key from Apple.');
  return {
    teamId: value('APPLE_TEAM_ID'),
    keyId: value('APPLE_KEY_ID'),
    privateKey,
    clientId: value('APPLE_CLIENT_ID'),
    tokenKey: tokenKeyFrom(value('APPLE_TOKEN_KEY'), 'APPLE_TOKEN_KEY')!
  };
};

const base64url = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');

/** The short-lived ES256 token Apple takes in place of a fixed client secret. */
const clientSecret = (config: AppleSignInConfig, nowSeconds: number): string => {
  const signed = `${base64url({ alg: 'ES256', kid: config.keyId, typ: 'JWT' })}.${base64url({
    iss: config.teamId,
    iat: nowSeconds,
    exp: nowSeconds + CLIENT_SECRET_SECONDS,
    aud: APPLE_ISSUER,
    sub: config.clientId
  })}`;
  const signature = sign('sha256', Buffer.from(signed), {
    key: config.privateKey,
    dsaEncoding: 'ieee-p1363'
  });
  return `${signed}.${signature.toString('base64url')}`;
};

/**
 * `sub` from the identity token in Apple's own answer. Its signature needs no
 * check: it came straight from Apple over TLS (OpenID Connect Core 3.1.3.7).
 */
const subjectOf = (idToken: unknown): string | undefined => {
  if (typeof idToken !== 'string') return undefined;
  try {
    const claims = JSON.parse(
      Buffer.from(idToken.split('.')[1] ?? '', 'base64url').toString('utf8')
    ) as { sub?: unknown };
    return typeof claims.sub === 'string' ? claims.sub : undefined;
  } catch {
    return undefined;
  }
};

export const createAppleSignIn = (
  config: AppleSignInConfig,
  fetcher: typeof fetch = fetch
): AppleSignIn => {
  const post = (url: string, form: Record<string, string>) =>
    fetcher(url, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: config.clientId,
        client_secret: clientSecret(config, Math.floor(Date.now() / 1000)),
        ...form
      }).toString(),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
    });
  const answer = async (response: Response) =>
    ((await response.json().catch(() => undefined)) ?? {}) as Record<string, unknown>;
  /** Apple's short error code only; nothing that was sent. */
  const failure = (what: string, response: Response, code: unknown) =>
    new Error(
      `Apple ${what} answered ${response.status}${typeof code === 'string' ? ` (${code.slice(0, 40)})` : ''}`
    );
  const context = (subject: string) => `apple:${subject}`;

  return {
    clientId: config.clientId,
    async exchangeCode(code) {
      const response = await post(TOKEN_URL, { grant_type: 'authorization_code', code });
      const body = await answer(response);
      if (!response.ok) {
        if (body.error === 'invalid_grant') throw new AppleCodeRefused();
        throw failure('token', response, body.error);
      }
      const subject = subjectOf(body.id_token);
      if (typeof body.refresh_token !== 'string' || !subject)
        throw new Error('Apple token answered without a refresh token');
      return { refreshToken: body.refresh_token, subject };
    },
    async revoke(refreshToken) {
      const response = await post(REVOKE_URL, {
        token: refreshToken,
        token_type_hint: 'refresh_token'
      });
      // 200 also covers a token that was already invalid.
      if (!response.ok) throw failure('revoke', response, (await answer(response)).error);
    },
    sealToken: (subject, refreshToken) => seal(config.tokenKey, context(subject), refreshToken),
    openToken(subject, sealed) {
      const value = unseal(config.tokenKey, context(subject), sealed);
      if (typeof value !== 'string') throw new Error('sealed value is not a token');
      return value;
    }
  };
};

/** From the environment; undefined leaves Sign in with Apple off. */
export const configuredAppleSignIn = (environment: NodeJS.ProcessEnv): AppleSignIn | undefined => {
  const config = readAppleSignInConfig(environment);
  return config ? createAppleSignIn(config) : undefined;
};
