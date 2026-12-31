import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { ApiFailure, MobileApiClient } from './api-client.js';
import { createAuthStorage, type SecureKeyValueStore } from './auth-storage-core.js';
import { AuthFailure } from './auth-failure.js';

class MemorySecureStore implements SecureKeyValueStore {
  private readonly values = new Map<string, string>();
  async getItemAsync(key: string): Promise<string | null> {
    return this.values.get(key) ?? null;
  }
  async setItemAsync(key: string, value: string): Promise<void> {
    this.values.set(key, value);
  }
  async deleteItemAsync(key: string): Promise<void> {
    this.values.delete(key);
  }
}

const session = {
  accessToken: 'access-token',
  refreshToken: 'refresh-token',
  expiresInSeconds: 900
};

describe('mobile API read reuse', () => {
  it('sends one request for concurrent and repeated reads within the freshness window', async () => {
    const storage = createAuthStorage(new MemorySecureStore());
    await storage.save(session);
    const fetcher = vi.fn(async () => Response.json({ data: [] }));
    const client = new MobileApiClient('https://api.runsphere.test', fetcher, storage);

    await Promise.all(Array.from({ length: 10 }, () => client.listFriends()));
    for (let visit = 0; visit < 10; visit++) await client.listFriends();

    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('refreshes expired reads and preserves separation across queries and signed-in accounts', async () => {
    const storage = createAuthStorage(new MemorySecureStore());
    await storage.save(session);
    const fetcher = vi.fn(async () => Response.json({ data: [], nextCursor: null }));
    const client = new MobileApiClient('https://api.runsphere.test', fetcher, storage);
    const now = vi.spyOn(Date, 'now').mockReturnValue(100_000);
    try {
      await client.getRunLog();
      await client.getRunLog('next-page');
      await client.getRunLog();
      expect(fetcher).toHaveBeenCalledTimes(2);

      now.mockReturnValue(121_000);
      await client.getRunLog();
      await storage.save({ ...session, accessToken: 'different-account' });
      await client.getRunLog();
      expect(fetcher).toHaveBeenCalledTimes(4);
    } finally {
      now.mockRestore();
    }
  });

  it('invalidates an edited resource, retains unrelated reads and retries failed reads', async () => {
    const storage = createAuthStorage(new MemorySecureStore());
    await storage.save(session);
    const fetcher = vi.fn<typeof fetch>().mockImplementation(async () => Response.json({}));
    const client = new MobileApiClient('https://api.runsphere.test', fetcher, storage);
    await client.getProfile();
    await client.getTerritoryClaimSummary();
    await client.updateProfile({ displayName: 'Updated name' });
    await client.getTerritoryClaimSummary();
    fetcher.mockResolvedValueOnce(Response.json({}, { status: 503 }));
    await expect(client.getProfile()).rejects.toMatchObject({ status: 503 });
    await client.getProfile();
    expect(fetcher).toHaveBeenCalledTimes(5);
  });

  it('shares simultaneous inbox reads but fetches again after they settle', async () => {
    const storage = createAuthStorage(new MemorySecureStore());
    await storage.save(session);
    const fetcher = vi.fn(async () => Response.json({ data: [] }));
    const client = new MobileApiClient('https://api.runsphere.test', fetcher, storage);

    await Promise.all([client.getNotificationInbox(), client.getNotificationInbox()]);
    await client.getNotificationInbox();
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('asks for a short first page of runs, full pages after it, and this season for claims', async () => {
    const storage = createAuthStorage(new MemorySecureStore());
    await storage.save(session);
    const fetcher = vi.fn<typeof fetch>(async () => Response.json({ data: [], nextCursor: null }));
    const client = new MobileApiClient('https://api.runsphere.test', fetcher, storage);

    await client.getRunLog(undefined, 5);
    await client.getRunLog('next page');
    await client.listActivities('current');
    expect(fetcher.mock.calls.map(([url]) => String(url))).toEqual([
      'https://api.runsphere.test/v1/runs?limit=5',
      'https://api.runsphere.test/v1/runs?cursor=next+page',
      'https://api.runsphere.test/v1/activities?season=current'
    ]);
  });

  it('asks for Turf claims with or without the grid and reuses each shape per session', async () => {
    const storage = createAuthStorage(new MemorySecureStore());
    await storage.save(session);
    const fetcher = vi.fn<typeof fetch>(async () => Response.json({ data: [] }));
    const client = new MobileApiClient('https://api.runsphere.test', fetcher, storage);
    const bounds = { west: 72.8, south: 19, east: 72.9, north: 19.1 };

    await client.getTerritoryClaims(bounds);
    await client.getTerritoryClaims(bounds, true);
    await client.getTerritoryClaims(bounds, false);
    await client.getTerritoryClaims(bounds, false);
    await storage.save({ ...session, accessToken: 'different-account' });
    await client.getTerritoryClaims(bounds, false);

    const base =
      'https://api.runsphere.test/v1/territory/claims?west=72.8&south=19&east=72.9&north=19.1';
    expect(fetcher.mock.calls.map(([url]) => String(url))).toEqual([
      base,
      `${base}&grid=0`,
      `${base}&grid=0`
    ]);
  });

  describe('run log pages after the runs change (B128)', () => {
    const setup = async () => {
      const storage = createAuthStorage(new MemorySecureStore());
      await storage.save({
        ...session,
        accessToken: `${btoa(JSON.stringify({ sub: 'account-1' }))}.signature`
      });
      const fetcher = vi.fn<typeof fetch>(async () =>
        Response.json({ data: [], nextCursor: null })
      );
      const client = new MobileApiClient('https://api.runsphere.test', fetcher, storage);
      return {
        client,
        fetcher,
        reads: () => fetcher.mock.calls.filter(([, init]) => init?.method === 'GET').length,
        readPages: () => Promise.all([client.getRunLog(undefined, 5), client.getRunLog('next')])
      };
    };

    it.each<[string, (client: MobileApiClient) => Promise<unknown>]>([
      [
        'zone creation',
        (api) => api.createPrivacyZone({ name: 'Home', center: { latitude: 1, longitude: 2 } })
      ],
      ['zone removal', (api) => api.deletePrivacyZone('zone-1')],
      ['Health Connect delete', (api) => api.deleteRunsFromSource('health_connect', 'account-1')],
      ['Polar disconnect and delete', (api) => api.disconnectWearable('polar', 'delete')],
      ['file import', (api) => api.importActivityFile(new Uint8Array([1]))],
      ['watch run upload', (api) => api.finalizeActivity('run-1', [], 'account-1')]
    ])('loads every page again after a %s, but not after a failed one', async (_name, change) => {
      const { client, fetcher, reads, readPages } = await setup();
      await readPages();
      fetcher.mockResolvedValueOnce(Response.json({}, { status: 503 }));
      await expect(change(client)).rejects.toMatchObject({ status: 503 });
      await readPages();
      expect(reads()).toBe(2);
      await change(client);
      await readPages();
      expect(reads()).toBe(4);
    });

    it('keeps the pages when Polar is disconnected and its runs stay', async () => {
      const { client, reads, readPages } = await setup();
      await readPages();
      await client.disconnectWearable('polar', 'keep');
      await readPages();
      expect(reads()).toBe(2);
    });

    it('never reuses a read that started before the delete and answered after it', async () => {
      const { client, fetcher, reads } = await setup();
      let answer!: (response: Response) => void;
      fetcher.mockReturnValueOnce(
        new Promise<Response>((resolve) => {
          answer = resolve;
        })
      );
      const late = client.getRunLog(undefined, 5);
      await vi.waitFor(() => expect(reads()).toBe(1));
      await client.deleteRunsFromSource('health_connect', 'account-1');
      await client.getRunLog(undefined, 5);
      answer(Response.json({ data: [{ id: 'deleted' }], nextCursor: null }));
      await late;
      expect((await client.getRunLog(undefined, 5)).data).toEqual([]);
      expect(reads()).toBe(2);
    });
  });
});

describe('mobile API auth client', () => {
  it('registers and persists the returned bearer and refresh tokens', async () => {
    const storage = createAuthStorage(new MemorySecureStore());
    const fetcher = async () => new Response(JSON.stringify(session), { status: 201 });
    const client = new MobileApiClient('https://api.runsphere.test', fetcher, storage);
    await expect(
      client.register({
        email: 'maya@example.com',
        password: 'long-enough-password',
        dateOfBirth: '1990-01-01',
        policyVersion: 'm1'
      })
    ).resolves.toEqual(session);
    await expect(storage.read()).resolves.toEqual(session);
  });

  it('classifies duplicate registration without exposing the server response body', async () => {
    const client = new MobileApiClient(
      'https://api.runsphere.test',
      async () =>
        new Response(JSON.stringify({ message: 'sensitive server detail' }), { status: 409 })
    );

    await expect(
      client.register({
        email: 'maya@example.com',
        password: 'long-enough-password',
        dateOfBirth: '1990-01-01',
        policyVersion: 'm1'
      })
    ).rejects.toMatchObject({
      name: 'AuthFailure',
      kind: 'account-exists',
      status: 409,
      message:
        'An account may already exist for this email. Sign in instead, or use a different email.'
    });
  });

  it.each([
    ['body/email must match format "email"', 'email', 'Enter a valid email address'],
    ['body/password must NOT have fewer than 12 characters', 'password', 'at least 12 characters'],
    ['body/password must NOT have more than 256 characters', 'password', 'Use a shorter password'],
    ['body/dateOfBirth must match format "date"', 'birthDate', 'Enter a valid date of birth'],
    ['You need to be 18 or older to use TURFR.', 'birthDate', '18 or older'],
    ['That name is reserved. Try another.', 'username', 'Try another']
  ])(
    'turns registration validation into safe field feedback (%s)',
    async (message, field, copy) => {
      const client = new MobileApiClient(
        'https://api.runsphere.test',
        async () => new Response(JSON.stringify({ message }), { status: 400 })
      );

      await expect(
        client.register({
          email: 'maya@example.com',
          password: 'long-enough-password',
          dateOfBirth: '1990-01-01',
          username: 'maya',
          policyVersion: 'm1'
        })
      ).rejects.toMatchObject({
        kind: 'invalid-request',
        registrationIssue: { field },
        message: expect.stringContaining(copy)
      });
    }
  );

  it.each([
    ['That username is taken. Try another.', 'username-taken'],
    ['Account could not be created', 'account-exists']
  ])('distinguishes registration conflicts (%s)', async (message, kind) => {
    const client = new MobileApiClient(
      'https://api.runsphere.test',
      async () => new Response(JSON.stringify({ message }), { status: 409 })
    );

    await expect(
      client.register({
        email: 'maya@example.com',
        password: 'long-enough-password',
        dateOfBirth: '1990-01-01',
        username: 'maya',
        policyVersion: 'm1'
      })
    ).rejects.toMatchObject({ kind });
  });

  it.each([
    [new TypeError('Network request failed'), 'network'],
    [new Error('SSLHandshakeException: Trust anchor not found'), 'tls']
  ])('classifies transport failures safely', async (transportError, expectedKind) => {
    const client = new MobileApiClient('https://api.runsphere.test', async () => {
      throw transportError;
    });

    const request = client.login({ email: 'maya@example.com', password: 'long-enough-password' });
    await expect(request).rejects.toBeInstanceOf(AuthFailure);
    await expect(request).rejects.toMatchObject({ kind: expectedKind });
  });

  it('does not clear secure storage until account-scoped cleanup runs', async () => {
    const storage = createAuthStorage(new MemorySecureStore());
    await storage.save(session);
    const client = new MobileApiClient(
      'https://api.runsphere.test',
      async () => new Response(null, { status: 204 }),
      storage
    );
    await client.logout();
    await expect(storage.read()).resolves.toEqual(session);
  });

  it('rotates persisted tokens through the refresh endpoint', async () => {
    const storage = createAuthStorage(new MemorySecureStore());
    await storage.save(session);
    const rotated = { ...session, accessToken: 'rotated-access', refreshToken: 'rotated-refresh' };
    const client = new MobileApiClient(
      'https://api.runsphere.test',
      async () => new Response(JSON.stringify(rotated)),
      storage
    );
    await expect(client.refresh()).resolves.toEqual(rotated);
    await expect(storage.read()).resolves.toEqual(rotated);
  });

  /**
   * B1. The fake server behaves like `rotateSession`: each refresh token works
   * once, and presenting a spent one revokes the whole family. Before the
   * single-flight refresh, five parallel 401s sent the same refresh token five
   * times and the runner was signed out by their own app.
   */
  it('rotates once when several requests hit an expired token together', async () => {
    const storage = createAuthStorage(new MemorySecureStore());
    await storage.save(session);
    let refreshCalls = 0;
    let revoked = false;
    let currentAccess = 'fresh-access-0';
    const spent = new Set<string>();
    const fetcher = async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/v1/auth/refresh')) {
        refreshCalls += 1;
        const { refreshToken } = JSON.parse(String(init?.body)) as { refreshToken: string };
        if (spent.has(refreshToken) || revoked) {
          revoked = true;
          return new Response(JSON.stringify({ message: 'Invalid refresh token' }), {
            status: 401
          });
        }
        spent.add(refreshToken);
        // Let the other requests reach the client's 401 handling first.
        await new Promise((resolve) => setTimeout(resolve, 5));
        currentAccess = `fresh-access-${refreshCalls}`;
        return new Response(
          JSON.stringify({
            accessToken: currentAccess,
            refreshToken: `fresh-refresh-${refreshCalls}`,
            expiresInSeconds: 900
          })
        );
      }
      const authorization = new Headers(init?.headers).get('authorization');
      return authorization === `Bearer ${currentAccess}` && !revoked
        ? new Response(JSON.stringify({ data: [] }))
        : new Response(JSON.stringify({ message: 'Unauthorized' }), { status: 401 });
    };
    const client = new MobileApiClient('https://api.runsphere.test', fetcher, storage);

    const results = await Promise.all([
      client.listFriendRequests(),
      client.listFriends(),
      client.listBlocks(),
      client.getNotificationInbox(),
      client.listChallenges()
    ]);

    expect(results).toHaveLength(5);
    expect(refreshCalls).toBe(1);
    expect(revoked).toBe(false);
    await expect(storage.read()).resolves.toMatchObject({ accessToken: 'fresh-access-1' });
  });

  it('retries with a token another request already rotated, without refreshing again', async () => {
    const storage = createAuthStorage(new MemorySecureStore());
    await storage.save(session);
    const rotated = { ...session, refreshToken: 'rotated-refresh', accessToken: 'rotated-access' };
    let refreshCalls = 0;
    const fetcher = async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).endsWith('/v1/auth/refresh')) {
        refreshCalls += 1;
        return Response.json(rotated);
      }
      const authorization = new Headers(init?.headers).get('authorization');
      if (authorization === 'Bearer access-token') {
        // The request is "on the wire" while some other request rotates.
        await client.refresh();
        return new Response(null, { status: 401 });
      }
      return new Response(JSON.stringify({ data: [] }));
    };
    const client = new MobileApiClient('https://api.runsphere.test', fetcher, storage);

    await expect(client.listFriendRequests()).resolves.toBeDefined();
    expect(refreshCalls).toBe(1);
  });

  it('never retries an account write with credentials from a new sign-in', async () => {
    const storage = createAuthStorage(new MemorySecureStore());
    await storage.save(session);
    const nextSession = { ...session, refreshToken: 'next-refresh', accessToken: 'next-access' };
    const fetcher = vi.fn(async () => {
      await storage.clear();
      await storage.save(nextSession);
      return new Response(null, { status: 401 });
    });
    const client = new MobileApiClient('https://api.runsphere.test', fetcher, storage);

    await expect(client.updateProfile({ displayName: 'Old profile' })).rejects.toMatchObject({
      kind: 'session-changed'
    });
    expect(fetcher).toHaveBeenCalledTimes(1);
    await expect(storage.read()).resolves.toEqual(nextSession);
  });

  it.each([false, true])(
    'discards a late refresh after logout (new sign-in: %s)',
    async (signIn) => {
      const storage = createAuthStorage(new MemorySecureStore());
      await storage.save(session);
      let respondToOldRefresh!: (response: Response) => void;
      const oldResponse = new Promise<Response>((resolve) => {
        respondToOldRefresh = resolve;
      });
      let markOldRefreshStarted!: () => void;
      const oldStarted = new Promise<void>((resolve) => {
        markOldRefreshStarted = resolve;
      });
      const nextSession = { ...session, refreshToken: 'next-refresh', accessToken: 'next-access' };
      const nextRotated = {
        ...nextSession,
        refreshToken: 'next-rotated',
        accessToken: 'next-fresh'
      };
      const fetcher = async (_input: RequestInfo | URL, init?: RequestInit) => {
        if (JSON.parse(String(init?.body)).refreshToken === session.refreshToken) {
          markOldRefreshStarted();
          return oldResponse;
        }
        return Response.json(nextRotated);
      };
      const client = new MobileApiClient('https://api.runsphere.test', fetcher, storage);

      const oldRefresh = expect(client.refresh()).rejects.toMatchObject({
        kind: 'session-changed'
      });
      await oldStarted;
      await storage.clear();
      if (signIn) {
        await storage.save(nextSession);
        await expect(client.refresh()).resolves.toEqual(nextRotated);
      }

      respondToOldRefresh(Response.json({ ...session, refreshToken: 'stale-rotated' }));
      await oldRefresh;
      await expect(storage.read()).resolves.toEqual(signIn ? nextRotated : undefined);
    }
  );
});

interface RecordedCall {
  readonly url: string;
  readonly method: string;
  readonly authorization?: string;
  readonly contentType?: string;
  readonly body?: string;
}

const json = (payload: unknown, status = 200) =>
  new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json' }
  });

/** Signed-in client that records every outbound call for boundary assertions. */
const recordingClient = async (
  responder: (call: RecordedCall) => Response,
  credentials = session
): Promise<{ client: MobileApiClient; calls: RecordedCall[] }> => {
  const storage = createAuthStorage(new MemorySecureStore());
  await storage.save(credentials);
  const calls: RecordedCall[] = [];
  const client = new MobileApiClient(
    'https://api.runsphere.test',
    async (input, init) => {
      const headers = new Headers(init?.headers);
      const authorization = headers.get('authorization');
      const contentType = headers.get('content-type');
      const call: RecordedCall = {
        url: String(input),
        method: init?.method ?? 'GET',
        ...(authorization ? { authorization } : {}),
        ...(contentType ? { contentType } : {}),
        ...(typeof init?.body === 'string' ? { body: init.body } : {})
      };
      calls.push(call);
      return responder(call);
    },
    storage
  );
  return { client, calls };
};

const profile = {
  id: '11111111-1111-4111-8111-111111111111',
  displayName: 'Maya',
  cosmetic: { avatarKey: 'loop-default' },
  activityVisibility: 'private' as const
};

describe('mobile gamification API client', () => {
  it('reads the account profile with the stored bearer session', async () => {
    const { client, calls } = await recordingClient(() => json(profile));
    await expect(client.getProfile()).resolves.toEqual(profile);
    expect(calls).toEqual([
      {
        url: 'https://api.runsphere.test/v1/profile',
        method: 'GET',
        authorization: 'Bearer access-token'
      }
    ]);
  });

  it('surfaces a missing profile as a 404 failure instead of an empty identity', async () => {
    const { client } = await recordingClient(() => json({ message: 'Profile not found' }, 404));
    const request = client.getProfile();
    await expect(request).rejects.toBeInstanceOf(ApiFailure);
    await expect(request).rejects.toMatchObject({ status: 404, message: 'Profile not found' });
  });

  it('unwraps friend, request, inbox, and achievement list envelopes', async () => {
    const friendRequest = {
      id: '22222222-2222-4222-8222-222222222222',
      accountId: profile.id,
      counterpartProfile: profile,
      status: 'pending' as const,
      createdAt: '2026-09-01T04:00:00.000Z'
    };
    const inboxEntry = {
      id: '33333333-3333-4333-8333-333333333333',
      kind: 'friend_request' as const,
      title: 'New friend request',
      body: 'Someone sent you a friend request.',
      createdAt: '2026-09-01T04:00:00.000Z'
    };
    const achievement = {
      key: 'first-quest',
      ruleVersion: 'progression-1',
      title: 'First quest',
      description: 'Complete a curated quest.',
      rewardXp: 50,
      earned: false
    };
    const { client } = await recordingClient((call) => {
      if (call.url.endsWith('/v1/friends')) return json({ data: [profile] });
      if (call.url.endsWith('/v1/friends/requests')) return json({ data: [friendRequest] });
      if (call.url.endsWith('/v1/notifications')) return json({ data: [inboxEntry] });
      return json({ data: [achievement] });
    });

    await expect(client.listFriends()).resolves.toEqual([profile]);
    await expect(client.listFriendRequests()).resolves.toEqual([friendRequest]);
    await expect(client.getNotificationInbox()).resolves.toEqual([inboxEntry]);
    await expect(client.getAchievements()).resolves.toEqual([achievement]);
  });

  it('keeps the friend request response generic so an address is never confirmed', async () => {
    const { client, calls } = await recordingClient(() => json({ status: 'recorded' }, 202));
    await expect(client.sendFriendRequest({ email: 'friend@example.com' })).resolves.toEqual({
      status: 'recorded'
    });
    expect(calls[0]?.method).toBe('POST');
    expect(calls[0]?.body).toBe(JSON.stringify({ email: 'friend@example.com' }));
  });

  it('treats 204 acknowledgements as empty and encodes path parameters', async () => {
    const { client, calls } = await recordingClient(() => new Response(null, { status: 204 }));
    await expect(client.respondFriendRequest('req/44', true)).resolves.toBeUndefined();
    await expect(client.markNotificationsRead(['note-55'])).resolves.toBeUndefined();
    expect(calls.map((call) => [call.method, call.url, call.body])).toEqual([
      [
        'POST',
        'https://api.runsphere.test/v1/friends/requests/req%2F44/respond',
        JSON.stringify({ accept: true })
      ],
      [
        'POST',
        'https://api.runsphere.test/v1/notifications/read',
        JSON.stringify({ ids: ['note-55'] })
      ]
    ]);
  });

  it('reads the server-owned progression summary without deriving XP locally', async () => {
    const summary = {
      totalXp: 420,
      questsCompleted: 3,
      achievements: [],
      weeklyConsistency: {
        periodStart: '2026-08-31',
        activeDays: 4,
        cappedActiveMinutes: 180,
        goalActiveDays: 5,
        current: true
      },
      level: { level: 3, xpInLevel: 20, nextLevelAt: 100 }
    };
    const { client, calls } = await recordingClient(() => json(summary));
    await expect(client.getProgressionSummary()).resolves.toEqual(summary);
    expect(calls[0]?.url).toBe('https://api.runsphere.test/v1/progression');
  });

  // Fastify rejects an empty body under `content-type: application/json`, so a
  // body-less sync must still send an explicit JSON object.
  it('posts an explicit JSON object for the progression and achievement syncs', async () => {
    const { client, calls } = await recordingClient((call) =>
      call.url.endsWith('/v1/progression/sync')
        ? json({ status: 'synced', finalizedWeeks: 2 })
        : json({ status: 'synced', newlyAwarded: 1 })
    );
    await expect(client.syncProgression()).resolves.toEqual({
      status: 'synced',
      finalizedWeeks: 2
    });
    await expect(client.syncAchievements()).resolves.toEqual({
      status: 'synced',
      newlyAwarded: 1
    });
    expect(calls.map((call) => call.body)).toEqual(['{}', '{}']);
  });

  it('reports block and unblock outcomes from the server response', async () => {
    const { client, calls } = await recordingClient((call) =>
      json({ accountId: profile.id, status: call.method === 'POST' ? 'blocked' : 'unblocked' })
    );
    await expect(client.blockAccount({ accountId: profile.id })).resolves.toEqual({
      accountId: profile.id,
      status: 'blocked'
    });
    await expect(client.unblockAccount(profile.id)).resolves.toEqual({
      accountId: profile.id,
      status: 'unblocked'
    });
    expect(calls[1]?.method).toBe('DELETE');
    expect(calls[1]?.url).toBe(`https://api.runsphere.test/v1/blocks/${profile.id}`);
  });

  // Challenge routes arrive in milestone 2.5; until then the client must fail
  // loudly so no Play surface can present a challenge as live.
  it('fails with a typed 404 while the challenge routes are unimplemented', async () => {
    const { client } = await recordingClient(() => json({ message: 'Not Found' }, 404));
    await expect(
      client.createChallenge({
        friendAccountId: profile.id,
        mode: 'active_minutes',
        lengthDays: 7
      })
    ).rejects.toMatchObject({ name: 'ApiFailure', status: 404 });
  });
});

describe('mobile API body-less POST handling', () => {
  // Fastify answers 400 FST_ERR_CTP_EMPTY_JSON_BODY when `content-type` is
  // `application/json` and the body is empty, so every POST this client sends
  // must carry at least an empty JSON object.
  it('sends an explicit empty object for resend-verification and contact accept', async () => {
    const { client, calls } = await recordingClient((call) =>
      call.url.endsWith('/v1/account/email-verification')
        ? json({ status: 'requested' }, 202)
        : json({ status: 'accepted' })
    );
    await client.requestEmailVerification();
    await client.acceptSafetyContact('contact-1');
    expect(calls.map((call) => [call.method, call.url, call.body])).toEqual([
      ['POST', 'https://api.runsphere.test/v1/account/email-verification', '{}'],
      ['POST', 'https://api.runsphere.test/v1/safety-contacts/contact-1/accept', '{}']
    ]);
  });

  // The same rule broke every body-less DELETE (dropping a quest answered 400):
  // with no body there must be no JSON content-type either.
  it('sends no JSON content-type on a body-less DELETE, and keeps it with a body', async () => {
    const { client, calls } = await recordingClient((call) =>
      call.method === 'DELETE'
        ? call.url.includes('/v1/blocks/')
          ? json({ accountId: profile.id, status: 'unblocked' })
          : new Response(null, { status: 204 })
        : json({ status: 'accepted' })
    );
    await client.dropQuest('quest-1');
    await client.unblockAccount(profile.id);
    await client.acceptSafetyContact('contact-1');
    expect(calls.map((call) => [call.method, call.contentType, call.body])).toEqual([
      ['DELETE', undefined, undefined],
      ['DELETE', undefined, undefined],
      ['POST', 'application/json', '{}']
    ]);
  });
});

describe('mobile API non-JSON answers', () => {
  // A 2xx carrying HTML is what a Metro dev server, a captive portal, or an
  // expired preview tunnel returns. `Response.json()` throws a bare
  // `SyntaxError` there, which reached the screens as a crash instead of a
  // non-state.
  const html = (status = 200) =>
    new Response('<!doctype html><html><body>Not the API</body></html>', {
      status,
      headers: { 'content-type': 'text/html' }
    });

  it('reports an unreadable authenticated answer as a typed API failure', async () => {
    const { client } = await recordingClient(() => html());
    await expect(client.getWeeklyGoal()).rejects.toMatchObject({
      name: 'ApiFailure',
      status: 200,
      message: 'Request to /v1/goals/weekly returned an unreadable answer.'
    });
  });

  it('builds a quest’s picture address, and only for one of ours', () => {
    const client = new MobileApiClient('https://api.runsphere.test', async () => html());
    expect(client.questPictureUrl({ picturePath: '/v1/quests/q-1/picture/abc' })).toBe(
      'https://api.runsphere.test/v1/quests/q-1/picture/abc'
    );
    expect(client.questPictureUrl({})).toBeUndefined();
    expect(client.questPictureUrl({ picturePath: '.evil.test/x' })).toBeUndefined();
  });

  it('reports an unreadable quest list as a typed API failure', async () => {
    const client = new MobileApiClient('https://api.runsphere.test', async () => html());
    await expect(client.listQuests()).rejects.toMatchObject({
      name: 'ApiFailure',
      status: 200,
      message: 'Request to /v1/quests returned an unreadable answer.'
    });
  });

  // Not `invalid-credentials`: the password is fine, something other than the
  // API answered, and sending the runner to a password reset would be wrong.
  it('reports an unreadable sign-in answer as an unknown auth failure', async () => {
    const client = new MobileApiClient('https://api.runsphere.test', async () => html());
    await expect(
      client.login({ email: 'maya@example.com', password: 'long-enough-password' })
    ).rejects.toMatchObject({ name: 'AuthFailure', kind: 'unknown', status: 200 });
  });

  it('still accepts a body-less 204 on an empty-response route', async () => {
    const { client } = await recordingClient(() => new Response(null, { status: 204 }), {
      ...session,
      accessToken: `${globalThis.btoa(JSON.stringify({ sub: 'owner' }))}.signature`
    });
    await expect(client.stopSafetyShare('share-1', 'owner')).resolves.toBeUndefined();
  });
});

describe('legal page links (M8 C.2)', () => {
  it('points at the pages the API serves', () => {
    const client = new MobileApiClient('https://api.runsphere.test/', fetch);
    expect(client.legalPageUrl('privacy')).toBe('https://api.runsphere.test/privacy');
    expect(client.legalPageUrl('terms')).toBe('https://api.runsphere.test/terms');
  });

  it('offers no link when the app has no API address', () => {
    expect(new MobileApiClient('', fetch).legalPageUrl('privacy')).toBeUndefined();
  });
});

describe('mobile API refusals versus ended sessions', () => {
  const clientAnswering = async (status: number, message: string) => {
    const storage = createAuthStorage(new MemorySecureStore());
    await storage.save(session);
    const fetcher = vi.fn(async () => Response.json({ message }, { status }));
    return { client: new MobileApiClient('https://api.runsphere.test', fetcher, storage), storage };
  };

  it('keeps a 403 as a refusal with the server’s words, and the runner signed in', async () => {
    const { client, storage } = await clientAnswering(
      403,
      'This is your own ground. There is no ghost to race.'
    );
    const failure = await client.getGhostTrace('claim-1').catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(ApiFailure);
    expect(failure).toMatchObject({
      status: 403,
      message: 'This is your own ground. There is no ghost to race.'
    });
    expect(await storage.read()).toEqual(session);
  });

  it('still reports a 401 that survives a refresh as an ended session', async () => {
    const { client } = await clientAnswering(401, 'Unauthorized');
    const failure = await client.getGhostTrace('claim-1').catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(AuthFailure);
    expect(failure).toMatchObject({ kind: 'invalid-credentials' });
  });
});

describe('mobile API request time limit', () => {
  /** A connection that opened and then went silent: it answers only to an abort. */
  const silentFetcher = vi.fn(
    (_input: RequestInfo | URL, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () =>
          reject(Object.assign(new Error('Aborted'), { name: 'AbortError' }))
        );
      })
  );

  it('gives up on a silent connection and reports it as offline', async () => {
    vi.useFakeTimers();
    onTestFinished(() => void vi.useRealTimers());
    const storage = createAuthStorage(new MemorySecureStore());
    await storage.save(session);
    const client = new MobileApiClient('https://api.runsphere.test', silentFetcher, storage);

    const failure = client.listFriends().catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(24_000);
    expect(silentFetcher).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1_500);
    const error = await failure;
    expect(error).toBeInstanceOf(AuthFailure);
    expect(error).toMatchObject({ kind: 'network' });
  });

  it('gives up on an answer that starts and then stalls, and reports it as offline', async () => {
    vi.useFakeTimers();
    onTestFinished(() => void vi.useRealTimers());
    const storage = createAuthStorage(new MemorySecureStore());
    await storage.save(session);
    // As expo/fetch does: resolved once the headers are in, body still to come.
    const stalledBody = vi.fn(
      async (_input: RequestInfo | URL, init?: RequestInit) =>
        new Response(
          new ReadableStream({
            start(controller) {
              controller.enqueue(new TextEncoder().encode('{"data":['));
              init?.signal?.addEventListener('abort', () =>
                controller.error(new DOMException('Aborted', 'AbortError'))
              );
            }
          }) as unknown as ConstructorParameters<typeof Response>[0],
          { headers: { 'content-type': 'application/json' } }
        )
    );
    const client = new MobileApiClient('https://api.runsphere.test', stalledBody, storage);

    let settled = false;
    const failure = client
      .listFriends()
      .catch((error: unknown) => error)
      .finally(() => (settled = true));
    await vi.advanceTimersByTimeAsync(24_000);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1_500);
    expect(settled).toBe(true);
    expect(await failure).toMatchObject({ kind: 'network' });
  });

  it('stops its clock once the answer has been read', async () => {
    vi.useFakeTimers();
    onTestFinished(() => void vi.useRealTimers());
    const storage = createAuthStorage(new MemorySecureStore());
    await storage.save(session);
    const client = new MobileApiClient(
      'https://api.runsphere.test',
      vi.fn(async () => Response.json({ data: [] })),
      storage
    );
    await client.listFriends();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('leaves a request that answers in time alone', async () => {
    const storage = createAuthStorage(new MemorySecureStore());
    await storage.save(session);
    const fetcher = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      expect(init?.signal).toBeInstanceOf(AbortSignal);
      return Response.json({ data: [] });
    });
    const client = new MobileApiClient('https://api.runsphere.test', fetcher, storage, 50);
    await expect(client.listFriends()).resolves.toEqual([]);
  });
});

describe('adding a run from a file (ADR-0020)', () => {
  const imported = () =>
    Response.json(
      {
        id: '00000000-0000-4000-8000-000000000001',
        status: 'validating',
        imported: true,
        source: 'file'
      },
      { status: 201 }
    );

  it('sends the file as raw bytes, signed in, and drops cached run reads after', async () => {
    const storage = createAuthStorage(new MemorySecureStore());
    await storage.save(session);
    const fetcher = vi.fn(async (input: RequestInfo | URL) =>
      String(input).endsWith('/v1/activities/import') ? imported() : Response.json({ data: [] })
    );
    const client = new MobileApiClient('https://api.runsphere.test', fetcher, storage);
    await client.listActivities();
    const bytes = new Uint8Array([60, 103, 112, 120]).buffer;

    await expect(client.importActivityFile(bytes)).resolves.toMatchObject({ imported: true });

    const [url, init] = fetcher.mock.calls[1] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.runsphere.test/v1/activities/import');
    expect(init.method).toBe('POST');
    expect(init.body).toBe(bytes);
    expect(init.headers).toMatchObject({
      authorization: 'Bearer access-token',
      'content-type': 'application/octet-stream'
    });
    // The run list is read again, so the new run shows.
    await client.listActivities();
    expect(fetcher).toHaveBeenCalledTimes(3);
  });

  it('gives a file upload longer than the usual time limit', async () => {
    vi.useFakeTimers();
    onTestFinished(() => {
      vi.useRealTimers();
    });
    const storage = createAuthStorage(new MemorySecureStore());
    await storage.save(session);
    const fetcher = vi.fn(
      (_input: RequestInfo | URL, init?: RequestInit) =>
        new Promise<Response>((resolve, reject) => {
          const timer = setTimeout(() => resolve(imported()), 60_000);
          init?.signal?.addEventListener('abort', () => {
            clearTimeout(timer);
            reject(new TypeError('Network request failed'));
          });
        })
    );
    const client = new MobileApiClient('https://api.runsphere.test', fetcher, storage);
    const upload = client.importActivityFile(new ArrayBuffer(4));
    await vi.advanceTimersByTimeAsync(60_000);
    await expect(upload).resolves.toMatchObject({ imported: true });
  });
});

describe('a run synced from Health Connect (ADR-0020 4c)', () => {
  it('starts it marked as synced, with its own id, start and key', async () => {
    const storage = createAuthStorage(new MemorySecureStore());
    await storage.save(session);
    const fetcher = vi.fn(async () =>
      Response.json(
        { id: '00000000-0000-4000-8000-000000000002', status: 'received' },
        { status: 201 }
      )
    );
    const client = new MobileApiClient('https://api.runsphere.test', fetcher, storage);
    await client.createSyncedActivity(
      {
        source: 'health_connect',
        sourceActivityId: 'hc-1',
        startedAt: '2026-12-01T00:30:00.000Z',
        sourceDevice: 'Watch'
      },
      'hc:hc-1'
    );
    const [url, init] = fetcher.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.runsphere.test/v1/activities');
    expect(init.headers).toMatchObject({ 'idempotency-key': 'hc:hc-1' });
    expect(JSON.parse(String(init.body))).toEqual({
      movementType: 'run',
      source: 'health_connect',
      sourceActivityId: 'hc-1',
      startedAt: '2026-12-01T00:30:00.000Z',
      sourceDevice: 'Watch'
    });
  });
});

describe('a run upload bound to its account', () => {
  const tokenFor = (accountId: string) =>
    `${globalThis.btoa(JSON.stringify({ sub: accountId }))}.signature`;
  const signedInAs = (accountId: string) => ({
    accessToken: tokenFor(accountId),
    refreshToken: `refresh-${accountId}`,
    expiresInSeconds: 900
  });
  const chunk = { sequence: 0, points: [] };

  it('requires an explicit safety update result for the current account', async () => {
    const storage = createAuthStorage(new MemorySecureStore());
    await storage.save(signedInAs('owner'));
    const request = vi
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(Response.json({}))
      .mockResolvedValueOnce(Response.json({ outcome: 'private-zone' }))
      .mockResolvedValueOnce(Response.json({ outcome: 'queued' }));
    const client = new MobileApiClient('https://api.runsphere.test', request, storage);
    const send = (account = 'owner') =>
      client.sendSafetyShareUpdate(
        'share',
        {
          recordingId: 'one',
          latitude: 1,
          longitude: 10,
          observedAt: '2026-12-27T00:00:00Z'
        },
        account
      );
    await expect(send('other')).rejects.toMatchObject({ kind: 'session-changed' });
    expect(request).not.toHaveBeenCalled();
    await expect(send()).rejects.toBeInstanceOf(ApiFailure);
    await expect(send()).rejects.toBeInstanceOf(ApiFailure);
    await expect(send()).resolves.toEqual({ outcome: 'private-zone' });
    await expect(send()).resolves.toEqual({ outcome: 'queued' });
  });

  it('only sends safety stops for the signed-in account and accepts a repeated stop', async () => {
    const storage = createAuthStorage(new MemorySecureStore());
    await storage.save(signedInAs('owner'));
    const request = vi
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(Response.json({ message: 'Already ended' }, { status: 404 }));
    const client = new MobileApiClient('https://api.runsphere.test', request, storage);
    await expect(client.stopSafetyRecording('one', 'another')).rejects.toMatchObject({
      kind: 'session-changed'
    });
    await expect(client.stopSafetyShare('share-1', 'another')).rejects.toMatchObject({
      kind: 'session-changed'
    });
    expect(request).not.toHaveBeenCalled();
    await client.stopSafetyRecording('one', 'owner');
    expect(request).toHaveBeenCalledWith(
      'https://api.runsphere.test/v1/safety-shares/recordings/one',
      expect.objectContaining({ method: 'DELETE' })
    );
    await client.stopSafetyShare('share-1', 'owner');
    await expect(client.stopSafetyShare('share-1', 'owner')).resolves.toBeUndefined();
  });

  it('sends nothing as another account that signed in mid-upload', async () => {
    // Account A's points are already loaded when A signs out and B signs in.
    // Each request reads the current sign-in, so without the binding the rest
    // of A's run went to the server under B.
    const storage = createAuthStorage(new MemorySecureStore());
    await storage.save(signedInAs('account-a'));
    const fetcher = vi.fn(async () => new Response(null, { status: 204 }));
    const client = new MobileApiClient('https://api.runsphere.test', fetcher, storage);

    await client.uploadActivityChunk('run-1', chunk, 'account-a');
    expect(fetcher).toHaveBeenCalledTimes(1);

    await storage.save(signedInAs('account-b'));
    await expect(client.uploadActivityChunk('run-1', chunk, 'account-a')).rejects.toMatchObject({
      kind: 'session-changed'
    });
    await expect(client.finalizeActivity('run-1', [], 'account-a')).rejects.toBeInstanceOf(
      AuthFailure
    );
    await expect(
      client.createActivity('run', 'key-1', undefined, undefined, undefined, 'account-a')
    ).rejects.toBeInstanceOf(AuthFailure);
    await expect(client.deleteActivity('run-1', 'account-a')).rejects.toMatchObject({
      kind: 'session-changed'
    });
    await expect(client.deleteRunsFromSource('health_connect', 'account-a')).rejects.toMatchObject({
      kind: 'session-changed'
    });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});
