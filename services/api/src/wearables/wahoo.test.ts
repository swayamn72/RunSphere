import { describe, expect, it, vi } from 'vitest';
import { needsRefresh, ProviderHttpError, usableTokens } from './providers.js';
import { isPublicHttps, wahooCredentialsFrom, wahooProvider } from './wahoo.js';
import { wahooTokenMatches } from './wahoo-webhook-routes.js';

const credentials = { clientId: 'client-1', clientSecret: 'secret-1' };

/** A fetch that answers each call in turn, recording what was asked. */
const scripted = (...answers: Response[]) => {
  const calls: { url: string; init: RequestInit | undefined }[] = [];
  const fetcher = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init });
    const next = answers.shift();
    if (!next) throw new Error('unexpected call');
    return next;
  });
  return { fetcher: fetcher as unknown as typeof fetch, calls };
};

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const form = (init: RequestInit | undefined) =>
  Object.fromEntries(new URLSearchParams(String(init?.body)));

const signIn = { code: 'code-1', redirectUri: 'https://api.example/cb', memberId: 'member-1' };
const soon = () => new Date(Date.now() + 60_000).toISOString();
const later = () => new Date(Date.now() + 2 * 3_600_000).toISOString();

describe('Wahoo Cloud API (ADR-0020 phase 4)', () => {
  it('is set up only with both client settings', () => {
    expect(wahooCredentialsFrom({ WAHOO_CLIENT_ID: 'a' })).toBeUndefined();
    expect(wahooCredentialsFrom({ WAHOO_CLIENT_ID: 'a', WAHOO_CLIENT_SECRET: 'b' })).toEqual({
      clientId: 'a',
      clientSecret: 'b'
    });
  });

  it('asks for reading the runner, their workouts, and notices while they’re away', () => {
    const url = new URL(
      wahooProvider(credentials).authorizeUrl({
        state: 's1',
        redirectUri: 'https://api.example/cb'
      })
    );
    expect(url.origin + url.pathname).toBe('https://api.wahooligan.com/oauth/authorize');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      client_id: 'client-1',
      redirect_uri: 'https://api.example/cb',
      response_type: 'code',
      scope: 'user_read workouts_read offline_data',
      state: 's1'
    });
  });

  it('swaps the code for tokens, then reads the runner’s Wahoo id', async () => {
    const { fetcher, calls } = scripted(
      json(200, { access_token: 'tok', refresh_token: 'ref', expires_in: 7200 }),
      json(200, { id: 60462 })
    );
    const result = await wahooProvider(credentials, fetcher).finishSignIn(signIn);
    expect(result.providerUserId).toBe('60462');
    expect(result.tokens).toMatchObject({ accessToken: 'tok', refreshToken: 'ref' });
    expect(Date.parse(result.tokens.expiresAt!)).toBeGreaterThan(Date.now() + 7_000_000);
    expect(calls[0]!.url).toBe('https://api.wahooligan.com/oauth/token');
    expect(form(calls[0]!.init)).toEqual({
      client_id: 'client-1',
      client_secret: 'secret-1',
      grant_type: 'authorization_code',
      code: 'code-1',
      redirect_uri: 'https://api.example/cb'
    });
    expect(calls[1]!.url).toBe('https://api.wahooligan.com/v1/user');
    expect((calls[1]!.init?.headers as Record<string, string>).authorization).toBe('Bearer tok');
  });

  it('refreshes with the refresh token and keeps the new pair Wahoo hands back', async () => {
    const { fetcher, calls } = scripted(
      json(200, { access_token: 'tok-2', refresh_token: 'ref-2', expires_in: 7200 })
    );
    const fresh = await wahooProvider(credentials, fetcher).refresh!({
      accessToken: 'tok',
      refreshToken: 'ref',
      expiresAt: soon()
    });
    expect(fresh).toMatchObject({ accessToken: 'tok-2', refreshToken: 'ref-2' });
    expect(form(calls[0]!.init)).toMatchObject({
      grant_type: 'refresh_token',
      refresh_token: 'ref'
    });
  });

  it('refreshes only tokens that are running out, and only for brands that can', async () => {
    const wahoo = wahooProvider(credentials);
    expect(needsRefresh(wahoo, { accessToken: 't', refreshToken: 'r', expiresAt: soon() })).toBe(
      true
    );
    expect(needsRefresh(wahoo, { accessToken: 't', refreshToken: 'r', expiresAt: later() })).toBe(
      false
    );
    expect(needsRefresh(wahoo, { accessToken: 't', expiresAt: soon() })).toBe(false);
    const noRefresh = { ...wahoo, refresh: undefined };
    expect(
      needsRefresh(noRefresh, { accessToken: 't', refreshToken: 'r', expiresAt: soon() })
    ).toBe(false);
    const { fetcher } = scripted(json(200, { access_token: 'tok-2', expires_in: 7200 }));
    const used = await usableTokens(wahooProvider(credentials, fetcher), {
      accessToken: 'tok',
      refreshToken: 'ref',
      expiresAt: soon()
    });
    // Wahoo left the refresh token out: the old one is kept.
    expect(used).toMatchObject({ accessToken: 'tok-2', refreshToken: 'ref' });
  });

  it('fetches a workout’s FIT through its summary, from a public https host only', async () => {
    const fit = Buffer.from('fit-bytes');
    const { fetcher, calls } = scripted(
      json(200, { workout_summary: { file: { url: 'https://cdn.wahooligan.com/x/run.fit' } } }),
      new Response(fit, { status: 200 })
    );
    const file = await wahooProvider(credentials, fetcher).fetchRunFile(
      { accessToken: 'tok' },
      '77'
    );
    expect(file.equals(fit)).toBe(true);
    expect(calls[0]!.url).toBe('https://api.wahooligan.com/v1/workouts/77');
    expect(calls[1]!.url).toBe('https://cdn.wahooligan.com/x/run.fit');

    const elsewhere = scripted(
      json(200, { workout_summary: { file: { url: 'https://169.254.169.254/latest/run.fit' } } })
    );
    await expect(
      wahooProvider(credentials, elsewhere.fetcher).fetchRunFile({ accessToken: 'tok' }, '77')
    ).rejects.toThrow('not public https');

    const noFile = scripted(json(200, { workout_summary: null }));
    await expect(
      wahooProvider(credentials, noFile.fetcher).fetchRunFile({ accessToken: 'tok' }, '77')
    ).rejects.toEqual(new ProviderHttpError(404));
  });

  it('revokes with the runner’s token, and takes “already gone” as done', async () => {
    const { fetcher, calls } = scripted(
      new Response(null, { status: 204 }),
      new Response(null, { status: 401 })
    );
    const wahoo = wahooProvider(credentials, fetcher);
    await wahoo.revoke({ providerUserId: '1', tokens: { accessToken: 'tok' } });
    await wahoo.revoke({ providerUserId: '1', tokens: { accessToken: 'tok' } });
    expect(calls[0]!.url).toBe('https://api.wahooligan.com/v1/permissions');
    expect(calls[0]!.init?.method).toBe('DELETE');
  });

  it('takes a notice only with the app’s webhook token', () => {
    expect(wahooTokenMatches('hook-token', 'hook-token')).toBe(true);
    expect(wahooTokenMatches('hook-token', 'hook-tokem')).toBe(false);
    expect(wahooTokenMatches('hook-token', '')).toBe(false);
    expect(wahooTokenMatches('hook-token', undefined)).toBe(false);
  });

  it('downloads files only from public https hosts', () => {
    const ok = (address: string) => isPublicHttps(new URL(address));
    expect(ok('https://cdn.wahooligan.com/a.fit')).toBe(true);
    expect(ok('https://bucket.s3.amazonaws.com/a.fit')).toBe(true);
    expect(ok('http://cdn.wahooligan.com/a.fit')).toBe(false);
    expect(ok('https://10.0.0.5/a.fit')).toBe(false);
    expect(ok('https://[::1]/a.fit')).toBe(false);
    expect(ok('https://localhost/a.fit')).toBe(false);
    expect(ok('https://db.internal/a.fit')).toBe(false);
    expect(ok('https://cdn.wahooligan.com:8443/a.fit')).toBe(false);
    expect(ok('https://user:pw@cdn.wahooligan.com/a.fit')).toBe(false);
  });
});
