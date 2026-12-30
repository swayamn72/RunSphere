import { generateKeyPairSync, randomBytes, verify, type KeyObject } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import {
  AppleCodeRefused,
  configuredAppleSignIn,
  createAppleSignIn,
  readAppleSignInConfig
} from './apple-client.js';

/** ADR-0032: Apple's token service, as our client sees it. */

const pair = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
const pem = pair.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
const environment = {
  APPLE_TEAM_ID: 'TEAM123456',
  APPLE_KEY_ID: 'KEY1234567',
  APPLE_PRIVATE_KEY: pem,
  APPLE_CLIENT_ID: 'com.example.app',
  APPLE_TOKEN_KEY: randomBytes(32).toString('base64')
};
const config = readAppleSignInConfig(environment)!;

const decode = (part: string) =>
  JSON.parse(Buffer.from(part, 'base64url').toString()) as Record<string, unknown>;
const signedBy = (jwt: string, key: KeyObject) => {
  const [header, claims, signature] = jwt.split('.');
  return verify(
    'sha256',
    Buffer.from(`${header}.${claims}`),
    { key, dsaEncoding: 'ieee-p1363' },
    Buffer.from(signature!, 'base64url')
  );
};
const idTokenFor = (sub: string) =>
  `h.${Buffer.from(JSON.stringify({ sub })).toString('base64url')}.s`;

const appleAnswering = (body: unknown, status = 200) => {
  const fetcher = vi.fn(
    async (_url: string | URL | Request, _init?: RequestInit) =>
      new Response(body === undefined ? null : JSON.stringify(body), { status })
  );
  return { fetcher, apple: createAppleSignIn(config, fetcher) };
};
const sent = (fetcher: ReturnType<typeof appleAnswering>['fetcher']) => ({
  url: String(fetcher.mock.calls[0]![0]),
  form: new URLSearchParams(String(fetcher.mock.calls[0]![1]!.body))
});

describe('reading the settings', () => {
  it('is off when nothing is set', () => {
    expect(readAppleSignInConfig({})).toBeUndefined();
    expect(configuredAppleSignIn({ APPLE_TEAM_ID: ' ' })).toBeUndefined();
  });

  it('refuses half a setup, naming what is missing and no values', () => {
    const half = { ...environment, APPLE_PRIVATE_KEY: '', APPLE_TOKEN_KEY: undefined };
    expect(() => readAppleSignInConfig(half)).toThrow(/APPLE_PRIVATE_KEY, APPLE_TOKEN_KEY/);
    expect(() => readAppleSignInConfig(half)).not.toThrow(/TEAM123456/);
  });

  it('takes the key on one line, as env files hold it', () => {
    expect(
      readAppleSignInConfig({ ...environment, APPLE_PRIVATE_KEY: pem.replaceAll('\n', '\\n') })
    ).toBeDefined();
  });

  it('refuses a key that is not Apple’s kind, without quoting it', () => {
    const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey;
    for (const value of ['not-a-key', rsa.export({ type: 'pkcs8', format: 'pem' }).toString()])
      expect(() => readAppleSignInConfig({ ...environment, APPLE_PRIVATE_KEY: value })).toThrow(
        'APPLE_PRIVATE_KEY must be the contents of the .p8 key from Apple.'
      );
    expect(() => readAppleSignInConfig({ ...environment, APPLE_TOKEN_KEY: 'c2hvcnQ=' })).toThrow(
      /APPLE_TOKEN_KEY must be 32 bytes/
    );
  });
});

describe('exchanging a code', () => {
  it('signs the request as Apple asks and returns whose token it is', async () => {
    const { apple, fetcher } = appleAnswering({
      refresh_token: 'refresh',
      id_token: idTokenFor('apple-sub')
    });
    await expect(apple.exchangeCode('the-code')).resolves.toEqual({
      refreshToken: 'refresh',
      subject: 'apple-sub'
    });

    const { url, form } = sent(fetcher);
    expect(url).toBe('https://appleid.apple.com/auth/token');
    expect(form.get('grant_type')).toBe('authorization_code');
    expect(form.get('code')).toBe('the-code');
    expect(form.get('client_id')).toBe('com.example.app');
    const secret = form.get('client_secret')!;
    expect(signedBy(secret, pair.publicKey)).toBe(true);
    expect(decode(secret.split('.')[0]!)).toMatchObject({ alg: 'ES256', kid: 'KEY1234567' });
    const claims = decode(secret.split('.')[1]!);
    expect(claims).toMatchObject({
      iss: 'TEAM123456',
      sub: 'com.example.app',
      aud: 'https://appleid.apple.com'
    });
    expect(Number(claims.exp) - Number(claims.iat)).toBe(300);
  });

  it('tells a used or expired code from Apple being unavailable', async () => {
    await expect(
      appleAnswering({ error: 'invalid_grant' }, 400).apple.exchangeCode('used')
    ).rejects.toBeInstanceOf(AppleCodeRefused);
    for (const [body, status] of [
      [{ error: 'invalid_client' }, 400],
      [undefined, 503],
      [{ refresh_token: 'r' }, 200]
    ] as const) {
      const failed = appleAnswering(body, status).apple.exchangeCode('the-code');
      await expect(failed).rejects.not.toBeInstanceOf(AppleCodeRefused);
      await expect(failed).rejects.not.toThrow(/the-code/);
    }
  });
});

describe('revoking', () => {
  it('sends the refresh token and accepts Apple’s empty 200', async () => {
    const { apple, fetcher } = appleAnswering(undefined);
    await expect(apple.revoke('refresh')).resolves.toBeUndefined();
    const { url, form } = sent(fetcher);
    expect(url).toBe('https://appleid.apple.com/auth/revoke');
    expect(form.get('token')).toBe('refresh');
    expect(form.get('token_type_hint')).toBe('refresh_token');
  });

  it('throws on anything else, so the job is tried again', async () => {
    await expect(
      appleAnswering({ error: 'invalid_client' }, 400).apple.revoke('refresh')
    ).rejects.toThrow('Apple revoke answered 400 (invalid_client)');
  });
});

describe('the sealed token', () => {
  const { apple } = appleAnswering({});

  it('opens only for the person it was sealed for, unchanged', () => {
    const sealed = apple.sealToken('me', 'refresh');
    expect(sealed.toString('latin1')).not.toContain('refresh');
    expect(apple.openToken('me', sealed)).toBe('refresh');
    expect(() => apple.openToken('someone-else', sealed)).toThrow();
    sealed[sealed.length - 1]! ^= 1;
    expect(() => apple.openToken('me', sealed)).toThrow();
  });
});
