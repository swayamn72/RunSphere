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

    // The next caller's own token goes out, not the refreshed one.
    await expect(api.getStaffRoles('someone-else')).rejects.toMatchObject({ status: 401 });
    const last = fetchMock.mock.calls.at(-1)!;
    expect(new Headers(last[1]?.headers).get('authorization')).toBe('Bearer someone-else');
  });
});
