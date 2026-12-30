import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * R11: the console kept only the 15-minute access token and never refreshed,
 * so staff were signed out mid-task. The fake server rotates like the real one:
 * each refresh token works once, and reusing a spent one revokes the session.
 */
const fakeServer = () => {
  const state = { access: 'access-0', refreshCalls: 0, revoked: false, spent: new Set<string>() };
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith('/v1/auth/login'))
      return new Response(JSON.stringify({ accessToken: 'access-0', refreshToken: 'refresh-0' }));
    if (url.endsWith('/v1/auth/refresh')) {
      state.refreshCalls += 1;
      const { refreshToken } = JSON.parse(String(init?.body)) as { refreshToken: string };
      if (state.spent.has(refreshToken) || state.revoked) {
        state.revoked = true;
        return new Response(JSON.stringify({ message: 'Invalid refresh token' }), { status: 401 });
      }
      state.spent.add(refreshToken);
      await new Promise((resolve) => setTimeout(resolve, 5));
      state.access = `access-${state.refreshCalls}`;
      return new Response(
        JSON.stringify({ accessToken: state.access, refreshToken: `refresh-${state.refreshCalls}` })
      );
    }
    const authorization = new Headers(init?.headers).get('authorization');
    return authorization === `Bearer ${state.access}` && !state.revoked
      ? new Response(JSON.stringify({ roles: ['admin'] }))
      : new Response(JSON.stringify({ message: 'Unauthorized' }), { status: 401 });
  });
  return { state, fetchMock };
};

beforeEach(() => {
  vi.resetModules();
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe('staff session refresh (R11)', () => {
  it('cancels a campaign without declaring an absent JSON body', async () => {
    const fetchMock = vi.fn<typeof fetch>(
      async () => new Response(JSON.stringify({ status: 'cancelled' }))
    );
    vi.stubGlobal('fetch', fetchMock);
    const api = await import('./api');
    await api.cancelCampaign('staff-token', 'campaign-id');
    const [url, init] = fetchMock.mock.calls[0] as [RequestInfo | URL, RequestInit];
    expect(String(url)).toContain('/v1/staff/campaigns/campaign-id/cancel');
    expect(init.method).toBe('POST');
    expect(init.body).toBeUndefined();
    expect(new Headers(init.headers).has('content-type')).toBe(false);
    expect(new Headers(init.headers).get('authorization')).toBe('Bearer staff-token');
  });

  it('retains JSON content type and serialized bodies for campaign scheduling', async () => {
    const fetchMock = vi.fn<typeof fetch>(
      async () => new Response(JSON.stringify({ status: 'scheduled' }))
    );
    vi.stubGlobal('fetch', fetchMock);
    const api = await import('./api');
    await api.scheduleCampaign('staff-token', 'campaign-id', '2026-12-08T10:00:00Z');
    const [, init] = fetchMock.mock.calls[0] as [RequestInfo | URL, RequestInit];
    expect(new Headers(init.headers).get('content-type')).toBe('application/json');
    expect(JSON.parse(String(init.body))).toEqual({ scheduledFor: '2026-12-08T10:00:00Z' });
  });

  it('rotates an expired token once for parallel calls and keeps working', async () => {
    const { state, fetchMock } = fakeServer();
    vi.stubGlobal('fetch', fetchMock);
    const api = await import('./api');
    const { accessToken } = await api.signIn('staff@example.test', 'a-long-password');

    state.access = 'expired-elsewhere'; // the 15 minutes have passed
    const results = await Promise.all(
      Array.from({ length: 4 }, () => api.getStaffRoles(accessToken))
    );

    expect(results).toEqual(Array.from({ length: 4 }, () => ({ roles: ['admin'] })));
    expect(state.refreshCalls).toBe(1);
    expect(state.revoked).toBe(false);
    // Later calls passing the original token still use the rotated one.
    await expect(api.getStaffRoles(accessToken)).resolves.toEqual({ roles: ['admin'] });
    expect(state.refreshCalls).toBe(1);
  });

  it('surfaces the 401 when the session cannot be refreshed', async () => {
    const { state, fetchMock } = fakeServer();
    vi.stubGlobal('fetch', fetchMock);
    const api = await import('./api');
    const { accessToken } = await api.signIn('staff@example.test', 'a-long-password');

    state.access = 'expired-elsewhere';
    state.revoked = true;

    await expect(api.getStaffRoles(accessToken)).rejects.toMatchObject({
      name: 'HttpError',
      status: 401
    });
  });

  it('says the session ended, and keeps saying it, once the server refuses to renew it', async () => {
    const { state, fetchMock } = fakeServer();
    vi.stubGlobal('fetch', fetchMock);
    const api = await import('./api');
    const { accessToken } = await api.signIn('staff@example.test', 'a-long-password');
    state.revoked = true;

    await expect(api.getStaffRoles(accessToken)).rejects.toBeInstanceOf(api.SessionEndedError);
  });

  it('keeps the session when renewing it meets a restarting server', async () => {
    const { state, fetchMock } = fakeServer();
    let restarting = true;
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) =>
      restarting && String(input).endsWith('/v1/auth/refresh')
        ? Response.json({ message: 'Service unavailable' }, { status: 503 })
        : fetchMock(input, init)
    );
    const api = await import('./api');
    const { accessToken } = await api.signIn('staff@example.test', 'a-long-password');
    state.access = 'expired-elsewhere';

    await expect(api.getStaffRoles(accessToken)).rejects.toMatchObject({ status: 503 });
    restarting = false;
    await expect(api.getStaffRoles(accessToken)).resolves.toEqual({ roles: ['admin'] });
  });

  it('does not bring back a session signed out while its refresh was in flight', async () => {
    const { state, fetchMock } = fakeServer();
    let refreshAsked = false;
    let answerRefresh!: () => void;
    const held = new Promise<void>((resolve) => (answerRefresh = resolve));
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).endsWith('/v1/auth/refresh')) {
        refreshAsked = true;
        await held;
      }
      return fetchMock(input, init);
    });
    const api = await import('./api');
    const { accessToken } = await api.signIn('staff@example.test', 'a-long-password');

    state.access = 'expired-elsewhere';
    const pending = api.getStaffRoles(accessToken);
    await vi.waitFor(() => expect(refreshAsked).toBe(true));
    api.clearStaffSession();
    answerRefresh();
    await expect(pending).rejects.toMatchObject({ status: 401 });

    // Stale callers cannot send anything after sign-out.
    const callsBefore = fetchMock.mock.calls.length;
    await expect(api.getStaffRoles('someone-else')).rejects.toMatchObject({ status: 401 });
    expect(fetchMock.mock.calls.length).toBe(callsBefore);
  });

  it('does not replay a delayed account-A mutation under account B', async () => {
    let release!: (response: Response) => void;
    const held = new Promise<Response>((resolve) => (release = resolve));
    const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
      if (String(input).endsWith('/v1/auth/login')) {
        const { email } = JSON.parse(String(init?.body)) as { email: string };
        return Response.json({ accessToken: email, refreshToken: `refresh-${email}` });
      }
      return held;
    });
    vi.stubGlobal('fetch', fetchMock);
    const api = await import('./api');
    await api.signIn('staff-a@example.test', 'password');
    const pending = api.cancelCampaign('staff-a@example.test', 'campaign-a');
    const rejected = expect(pending).rejects.toMatchObject({ status: 401 });
    await api.signIn('staff-b@example.test', 'password');
    release(Response.json({ message: 'Expired' }, { status: 401 }));
    await rejected;
    expect(fetchMock.mock.calls.filter(([url]) => String(url).includes('/cancel'))).toHaveLength(1);
    await expect(api.cancelCampaign('staff-a@example.test', 'campaign-a')).rejects.toMatchObject({
      status: 401
    });
    expect(fetchMock.mock.calls.filter(([url]) => String(url).includes('/cancel'))).toHaveLength(1);
  });

  it('revokes the captured refresh-token family on staff sign-out', async () => {
    const fetchMock = vi.fn<typeof fetch>(async (input) =>
      String(input).endsWith('/v1/auth/login')
        ? Response.json({ accessToken: 'staff-access', refreshToken: 'staff-refresh' })
        : new Response(null, { status: 204 })
    );
    vi.stubGlobal('fetch', fetchMock);
    const api = await import('./api');
    await api.signIn('staff@example.test', 'password');
    await api.signOutStaff();
    const [url, init] = fetchMock.mock.calls.at(-1)!;
    expect(String(url)).toContain('/v1/auth/logout');
    expect(init?.method).toBe('POST');
    expect(JSON.parse(String(init?.body))).toEqual({ refreshToken: 'staff-refresh' });
    await expect(api.getStaffRoles('staff-access')).rejects.toMatchObject({ status: 401 });
  });

  it('cannot restore a late sign-in after the user clears the session', async () => {
    let release!: (response: Response) => void;
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise<Response>((resolve) => (release = resolve)))
    );
    const api = await import('./api');
    const pending = api.signIn('staff@example.test', 'password');
    const rejected = expect(pending).rejects.toMatchObject({ status: 401 });
    api.clearStaffSession();
    release(Response.json({ accessToken: 'late-access', refreshToken: 'late-refresh' }));
    await rejected;
  });
});

describe('request deadlines', () => {
  // Neither stall reacts to the abort signal: the deadline has to hold alone.
  const stalls: [string, () => Promise<Response>][] = [
    ['headers never arrive', () => new Promise<Response>(() => undefined)],
    ['the body stalls', async () => new Response(new ReadableStream())]
  ];

  /** Signed in, with calls to `path` stalling until `recover` is called. */
  const stalledConsole = async (path: string, stall: () => Promise<Response>) => {
    const { state, fetchMock } = fakeServer();
    const signals: (AbortSignal | null | undefined)[] = [];
    let stalled = true;
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      if (!String(input).endsWith(path)) return fetchMock(input, init);
      signals.push(init?.signal);
      return stalled ? stall() : fetchMock(input, init);
    });
    const api = await import('./api');
    const { accessToken } = await api.signIn('staff@example.test', 'a-long-password');
    vi.useFakeTimers();
    return { api, accessToken, state, signals, recover: () => (stalled = false) };
  };

  afterEach(() => {
    vi.useRealTimers();
  });

  it.each(stalls)('ends a read when %s, and a retry works', async (_name, stall) => {
    const { api, accessToken, state, signals, recover } = await stalledConsole(
      '/v1/staff/roles',
      stall
    );
    const settled = vi.fn();
    const pending = api.getStaffRoles(accessToken).catch(settled);
    await vi.advanceTimersByTimeAsync(api.REQUEST_TIMEOUT_MS - 1);
    expect(settled).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await pending;
    expect(settled).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'This is taking too long. Try again in a moment.' })
    );
    expect(signals).toHaveLength(1);
    expect(signals[0]?.aborted).toBe(true);

    recover();
    await expect(api.getStaffRoles(accessToken)).resolves.toEqual({ roles: ['admin'] });
    expect(state.refreshCalls).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each(stalls)('does not resend a staff change when %s', async (_name, stall) => {
    const { api, accessToken, state, signals } = await stalledConsole('/cancel', stall);
    const rejected = expect(api.cancelCampaign(accessToken, 'campaign-id')).rejects.toThrow(
      'Your change may have gone through. Reload and check before you try again.'
    );
    await vi.advanceTimersByTimeAsync(api.REQUEST_TIMEOUT_MS);
    await rejected;
    await vi.advanceTimersByTimeAsync(api.REQUEST_TIMEOUT_MS);
    expect(signals).toHaveLength(1);
    expect(state.refreshCalls).toBe(0);
  });

  it.each(stalls)('releases the shared refresh when %s', async (_name, stall) => {
    const { api, accessToken, state, signals, recover } = await stalledConsole(
      '/v1/auth/refresh',
      stall
    );
    state.access = 'expired-elsewhere';
    const rejected = Promise.all(
      Array.from({ length: 2 }, () =>
        expect(api.getStaffRoles(accessToken)).rejects.toThrow(
          'Your sign-in could not be renewed just now.'
        )
      )
    );
    await vi.advanceTimersByTimeAsync(api.REQUEST_TIMEOUT_MS);
    await rejected;
    expect(signals).toHaveLength(1);
    expect(signals[0]?.aborted).toBe(true);

    // The session survived, so the next call renews it and carries on.
    recover();
    const retried = expect(api.getStaffRoles(accessToken)).resolves.toEqual({ roles: ['admin'] });
    await vi.advanceTimersByTimeAsync(10);
    await retried;
    expect(state.refreshCalls).toBe(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('ignores a renewal that answers after its deadline', async () => {
    let release!: (response: Response) => void;
    const { api, accessToken, state, recover } = await stalledConsole(
      '/v1/auth/refresh',
      () => new Promise<Response>((resolve) => (release = resolve))
    );
    state.access = 'expired-elsewhere';
    const rejected = expect(api.getStaffRoles(accessToken)).rejects.toThrow('could not be renewed');
    await vi.advanceTimersByTimeAsync(api.REQUEST_TIMEOUT_MS);
    await rejected;
    release(Response.json({ message: 'Invalid refresh token' }, { status: 401 }));
    await vi.advanceTimersByTimeAsync(0);

    recover();
    const retried = expect(api.getStaffRoles(accessToken)).resolves.toEqual({ roles: ['admin'] });
    await vi.advanceTimersByTimeAsync(10);
    await retried;
  });
});
