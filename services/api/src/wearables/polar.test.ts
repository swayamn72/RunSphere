import { describe, expect, it, vi } from 'vitest';
import { polarCredentialsFrom, polarProvider } from './polar.js';
import { ProviderHttpError, SignInRefused } from './providers.js';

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

const signIn = { code: 'code-1', redirectUri: 'https://api.example/cb', memberId: 'member-1' };

describe('Polar AccessLink (ADR-0020 5b)', () => {
  it('is set up only with both client settings', () => {
    expect(polarCredentialsFrom({})).toBeUndefined();
    expect(polarCredentialsFrom({ POLAR_CLIENT_ID: 'a' })).toBeUndefined();
    expect(polarCredentialsFrom({ POLAR_CLIENT_ID: 'a', POLAR_CLIENT_SECRET: 'b' })).toEqual({
      clientId: 'a',
      clientSecret: 'b'
    });
  });

  it('sends the runner to Polar’s sign-in with the code flow and read scope', () => {
    const url = new URL(
      polarProvider(credentials).authorizeUrl({
        state: 's1',
        redirectUri: 'https://api.example/cb'
      })
    );
    expect(url.origin + url.pathname).toBe('https://flow.polar.com/oauth2/authorization');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      response_type: 'code',
      client_id: 'client-1',
      redirect_uri: 'https://api.example/cb',
      scope: 'accesslink.read_all',
      state: 's1'
    });
  });

  it('exchanges the code once with the client’s Basic auth, then registers the runner', async () => {
    const { fetcher, calls } = scripted(
      json(200, { access_token: 'tok', token_type: 'bearer', expires_in: 3600, x_user_id: 475 }),
      json(200, { 'polar-user-id': 475 })
    );
    const result = await polarProvider(credentials, fetcher).finishSignIn(signIn);
    expect(result.providerUserId).toBe('475');
    expect(result.tokens.accessToken).toBe('tok');
    expect(new Date(result.tokens.expiresAt!).getTime()).toBeGreaterThan(Date.now());

    expect(calls[0]!.url).toBe('https://polarremote.com/v2/oauth2/token');
    const headers = calls[0]!.init!.headers as Record<string, string>;
    expect(headers.authorization).toBe(
      `Basic ${Buffer.from('client-1:secret-1').toString('base64')}`
    );
    expect(headers['content-type']).toBe('application/x-www-form-urlencoded');
    expect(Object.fromEntries(new URLSearchParams(String(calls[0]!.init!.body)))).toEqual({
      grant_type: 'authorization_code',
      code: 'code-1',
      redirect_uri: 'https://api.example/cb'
    });

    expect(calls[1]!.url).toBe('https://www.polaraccesslink.com/v3/users');
    expect((calls[1]!.init!.headers as Record<string, string>).authorization).toBe('Bearer tok');
    expect(JSON.parse(String(calls[1]!.init!.body))).toEqual({ 'member-id': 'member-1' });
  });

  it('never tries the code twice: a failed exchange just fails', async () => {
    const { fetcher, calls } = scripted(json(500, { error: 'server_error' }));
    await expect(polarProvider(credentials, fetcher).finishSignIn(signIn)).rejects.toBeInstanceOf(
      ProviderHttpError
    );
    expect(calls).toHaveLength(1);
  });

  it('takes "already registered" as connected, and missing consents as their own answer', async () => {
    const already = scripted(json(200, { access_token: 't', x_user_id: 1 }), json(409, {}));
    await expect(
      polarProvider(credentials, already.fetcher).finishSignIn(signIn)
    ).resolves.toMatchObject({ providerUserId: '1' });

    const noConsent = scripted(json(200, { access_token: 't', x_user_id: 1 }), json(403, {}));
    const refused = polarProvider(credentials, noConsent.fetcher).finishSignIn(signIn);
    await expect(refused).rejects.toBeInstanceOf(SignInRefused);
    await expect(refused).rejects.toMatchObject({ reason: 'consent' });
  });

  it('revokes by deleting the registration, and fetches a run as FIT', async () => {
    const { fetcher, calls } = scripted(
      new Response(null, { status: 204 }),
      new Response(Buffer.from('fit-bytes'), { status: 200 }),
      new Response(null, { status: 404 })
    );
    const polar = polarProvider(credentials, fetcher);
    await polar.revoke({ providerUserId: '475', tokens: { accessToken: 'tok' } });
    expect(calls[0]!.url).toBe('https://www.polaraccesslink.com/v3/users/475');
    expect(calls[0]!.init!.method).toBe('DELETE');

    const file = await polar.fetchRunFile({ accessToken: 'tok' }, 'aQlC83');
    expect(file.toString()).toBe('fit-bytes');
    expect(calls[1]!.url).toBe('https://www.polaraccesslink.com/v3/exercises/aQlC83/fit');

    await expect(polar.fetchRunFile({ accessToken: 'tok' }, 'gone')).rejects.toMatchObject({
      status: 404
    });
  });
});
