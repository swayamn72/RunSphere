import { createHash, randomBytes, randomUUID } from 'node:crypto';
import {
  createDatabase,
  defaultDatabaseUrl,
  migrate,
  postgisIntegrationEnabled,
  withTransaction
} from '@runsphere/db';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../app.js';
import { createAccessToken } from '../auth.js';
import { SignInRefused, stateHash, wearableSetupFrom, type WearableProvider } from './providers.js';

/**
 * Connecting a watch brand's cloud (ADR-0020 phases 3 and 4) against real
 * PostgreSQL, with a stand-in brand: sign-in through the callback, tokens
 * kept sealed, one brand account per runner, and disconnecting that keeps or
 * deletes the brand's runs and asks the brand to forget TURFR.
 */
const enabled = postgisIntegrationEnabled();
const describePostgis = enabled ? describe : describe.skip;
const db = createDatabase(defaultDatabaseUrl(process.env));
const SECRET = 'wearable-connections-integration-secret';

const signIns = new Map<string, string>(); // code → brand user id
const brand = {
  id: 'polar',
  usesPkce: true,
  authorizeUrl: vi.fn(
    ({
      state,
      redirectUri,
      codeChallenge
    }: {
      state: string;
      redirectUri: string;
      codeChallenge?: string;
    }) =>
      `https://brand.example/authorize?state=${state}&redirect_uri=${encodeURIComponent(redirectUri)}&code_challenge=${codeChallenge}`
  ),
  finishSignIn: vi.fn(
    async ({ code }: { code: string; redirectUri: string; codeVerifier?: string }) => {
      const user = signIns.get(code);
      if (!user) throw new Error('bad code');
      if (user === 'needs-consent') throw new SignInRefused('consent');
      return {
        providerUserId: user,
        tokens: { accessToken: `access-${user}`, refreshToken: `refresh-${user}` },
        scopes: ['accesslink.read_all']
      };
    }
  ),
  revoke: vi.fn(async () => undefined),
  fetchRunFile: vi.fn(async () => Buffer.alloc(0))
} satisfies WearableProvider;

const setup = wearableSetupFrom(
  { WEARABLE_TOKEN_KEY: randomBytes(32).toString('base64'), APP_BASE_URL: 'https://api.example' },
  [brand]
);
const app = buildApp({ db, authSecret: SECRET, runImports: true, wearables: setup });
const appWithoutWearables = buildApp({ db, authSecret: SECRET, runImports: false });
const accounts: string[] = [];

const createAccount = async () => {
  const created = await db.query<{ id: string }>(
    `INSERT INTO accounts (email, password_hash, age_asserted_at, age_policy_version)
     VALUES ($1, 'x', now(), '2026-01') RETURNING id`,
    [`wearable-${randomUUID()}@example.test`]
  );
  accounts.push(created.rows[0]!.id);
  return created.rows[0]!.id;
};

const auth = (account: string) => ({
  authorization: `Bearer ${createAccessToken(account, SECRET)}`
});

beforeAll(async () => {
  if (!enabled) return;
  await migrate(db);
}, 120_000);

beforeEach(() => {
  vi.clearAllMocks();
});

afterAll(async () => {
  if (enabled && accounts.length)
    await db.query('DELETE FROM accounts WHERE id = ANY($1::uuid[])', [accounts]);
  await app.close();
  await appWithoutWearables.close();
  await db.end();
});

/** Starts a sign-in and answers the state the brand would send back. */
const startConnect = async (account: string) => {
  const response = await app.inject({
    method: 'POST',
    url: '/v1/wearables/polar/connect',
    headers: auth(account)
  });
  expect(response.statusCode).toBe(200);
  const authorizeUrl = new URL(response.json<{ authorizeUrl: string }>().authorizeUrl);
  return {
    state: authorizeUrl.searchParams.get('state')!,
    challenge: authorizeUrl.searchParams.get('code_challenge')!,
    redirectUri: authorizeUrl.searchParams.get('redirect_uri')!
  };
};

const callback = (query: Record<string, string>) =>
  app.inject({
    method: 'GET',
    url: `/v1/wearables/polar/callback?${new URLSearchParams(query).toString()}`
  });

/** The callback gives the app an opaque completion handle, never a provider code. */
const handedToApp = (location: string) => {
  expect(location.startsWith('runsphere://wearables/polar?')).toBe(true);
  return Object.fromEntries(new URL(location).searchParams) as {
    state?: string;
    code?: string;
    error?: string;
  };
};

/** The app finishing a sign-in with its own login; answers the result. */
const finish = async (account: string, body: Record<string, string | undefined>) => {
  const response = await app.inject({
    method: 'POST',
    url: '/v1/wearables/polar/finish',
    headers: auth(account),
    payload: body
  });
  expect(response.statusCode).toBe(200);
  return response.json<{ result: string }>().result;
};

/** The whole sign-in: start, server callback, then authenticated completion. */
const connect = async (account: string, brandUser: string) => {
  const { state } = await startConnect(account);
  const code = randomUUID();
  signIns.set(code, brandUser);
  const passed = await callback({ code, state });
  return finish(account, handedToApp(passed.headers.location as string));
};

const run = async (account: string, source: string) =>
  (
    await db.query<{ id: string }>(
      `INSERT INTO activity_submissions (account_id, idempotency_key, movement_type, request_fingerprint,
         status, processed_at, finalized_at, source, source_activity_id)
       VALUES ($1, $2, 'run', 'fixture', 'derived', now(), now(), $3, $4) RETURNING id`,
      [account, randomUUID(), source, source === 'phone' ? null : randomUUID()]
    )
  ).rows[0]!.id;

const isDeleted = async (id: string) =>
  (
    await db.query<{ deleted: boolean }>(
      'SELECT deleted_at IS NOT NULL AS deleted FROM activity_submissions WHERE id = $1',
      [id]
    )
  ).rows[0]!.deleted;

describePostgis('connecting a watch brand (ADR-0020)', () => {
  it('prunes an expired unclaimed callback result when a new connect starts', async () => {
    const account = await createAccount();
    const handle = randomUUID();
    await db.query(
      `INSERT INTO wearable_connect_completions
         (handle_hash, account_id, provider, result, provider_user_id, tokens, expires_at)
       VALUES ($1, $2, 'polar', 'connected', 'unclaimed', $3, now() - interval '1 minute')`,
      [stateHash(handle), account, Buffer.from('sealed-placeholder')]
    );

    await startConnect(account);
    expect(
      (
        await db.query('SELECT 1 FROM wearable_connect_completions WHERE handle_hash = $1', [
          stateHash(handle)
        ])
      ).rowCount
    ).toBe(0);
  });

  it('cascades sealed callback results with account erasure', async () => {
    const account = await createAccount();
    const handle = randomUUID();
    await db.query(
      `INSERT INTO wearable_connect_completions
         (handle_hash, account_id, provider, result, provider_user_id, tokens, expires_at)
       VALUES ($1, $2, 'polar', 'connected', 'erasure-cascade', $3, now() + interval '10 minutes')`,
      [stateHash(handle), account, Buffer.from('sealed-placeholder')]
    );

    await withTransaction(db, async (client) => {
      await client.query("SELECT set_config('runsphere.account_erasure', 'on', true)");
      await client.query('DELETE FROM accounts WHERE id = $1', [account]);
    });
    expect(
      (
        await db.query('SELECT 1 FROM wearable_connect_completions WHERE handle_hash = $1', [
          stateHash(handle)
        ])
      ).rowCount
    ).toBe(0);
  });

  it('queues a sealed revoke when a successful callback completion expires before finish', async () => {
    const account = await createAccount();
    const { state } = await startConnect(account);
    const providerCode = randomUUID();
    const providerUser = `expired-${account}`;
    signIns.set(providerCode, providerUser);
    const completion = handedToApp(
      (await callback({ state, code: providerCode })).headers.location as string
    );
    await db.query(
      `UPDATE wearable_connect_completions SET expires_at = now() - interval '1 minute'
       WHERE handle_hash = $1`,
      [stateHash(completion.code!)]
    );

    expect(await finish(account, completion)).toBe('expired');
    expect(
      (await db.query('SELECT 1 FROM wearable_connections WHERE account_id = $1', [account])).rows
    ).toEqual([]);
    const revoke = await db.query<{ payload: Record<string, string> }>(
      `SELECT payload FROM outbox_events WHERE topic = 'wearable.revoke'
       AND payload->>'providerUserId' = $1`,
      [providerUser]
    );
    expect(revoke.rows[0]?.payload).toMatchObject({
      provider: 'polar',
      providerUserId: providerUser
    });
    expect(revoke.rows[0]?.payload.tokens).not.toContain('access-');
  });

  it('signs in through the brand and keeps its tokens sealed', async () => {
    const account = await createAccount();
    const before = await app.inject({
      method: 'GET',
      url: '/v1/wearables',
      headers: auth(account)
    });
    expect(before.json()).toEqual({
      connections: [{ provider: 'polar', connected: false, available: true }]
    });

    const { state, challenge, redirectUri } = await startConnect(account);
    expect(redirectUri).toBe('https://api.example/v1/wearables/polar/callback');
    const code = randomUUID();
    signIns.set(code, `brand-${account}`);
    const passed = await callback({ code, state });
    expect(passed.statusCode).toBe(302);
    // The callback exchanges the provider code server-side. The app receives
    // only a distinct opaque handle that the initiating account must finish.
    const completion = handedToApp(passed.headers.location as string);
    expect(completion).toMatchObject({ state, code: expect.any(String) });
    expect(completion.code).not.toBe(code);
    expect(brand.finishSignIn).toHaveBeenCalledTimes(1);
    expect(await finish(account, completion)).toBe('connected');

    // PKCE: the verifier given to the brand matches the challenge it was shown.
    const { codeVerifier } = brand.finishSignIn.mock.calls[0]![0];
    expect(createHash('sha256').update(codeVerifier!).digest('base64url')).toBe(challenge);

    const stored = await db.query<{ tokens: Buffer; provider_user_id: string }>(
      'SELECT tokens, provider_user_id FROM wearable_connections WHERE account_id = $1',
      [account]
    );
    expect(stored.rows[0]!.provider_user_id).toBe(`brand-${account}`);
    expect(stored.rows[0]!.tokens.toString('latin1')).not.toContain('access-');

    const after = await app.inject({ method: 'GET', url: '/v1/wearables', headers: auth(account) });
    expect(after.json()).toEqual({
      connections: [
        { provider: 'polar', connected: true, available: true, connectedAt: expect.any(String) }
      ]
    });

    // The state is single-use.
    expect(await finish(account, { state, code })).toBe('failed');
  });

  it('says so when the runner says no, or took too long', async () => {
    const account = await createAccount();
    const declined = await startConnect(account);
    const passed = await callback({ state: declined.state, error: 'access_denied' });
    const answer = handedToApp(passed.headers.location as string);
    expect(answer).toMatchObject({ state: declined.state, code: expect.any(String) });
    expect(await finish(account, answer)).toBe('denied');

    const late = await startConnect(account);
    await db.query(
      `UPDATE wearable_connect_states SET expires_at = now() - interval '1 minute'
       WHERE account_id = $1`,
      [account]
    );
    const expired = handedToApp(
      (await callback({ state: late.state, code: 'x' })).headers.location as string
    );
    expect(await finish(account, expired)).toBe('expired');
    expect(brand.finishSignIn).not.toHaveBeenCalled();
    expect(
      (await db.query('SELECT 1 FROM wearable_connections WHERE account_id = $1', [account]))
        .rowCount
    ).toBe(0);
  });

  it('says when the runner must accept the brand’s own data sharing first', async () => {
    const account = await createAccount();
    expect(await connect(account, 'needs-consent')).toBe('consent');
    // A random id stands for the runner at the brand, never TURFR's own.
    const { memberId } = brand.finishSignIn.mock.calls[0]![0] as { memberId: string };
    expect(memberId).toMatch(/^[0-9a-f-]{36}$/);
    expect(memberId).not.toBe(account);
  });

  it('never finishes a sign-in someone else started', async () => {
    // Someone starts a sign-in on their account and gets another runner to
    // open the link and sign in to the brand.
    const starter = await createAccount();
    const runner = await createAccount();
    const { state } = await startConnect(starter);
    const code = randomUUID();
    signIns.set(code, `victim-${runner}`);
    const answer = handedToApp((await callback({ code, state })).headers.location as string);

    // The runner's app can't finish it: the sign-in isn't theirs.
    expect(await finish(runner, answer)).toBe('failed');
    expect(brand.finishSignIn).toHaveBeenCalledWith(expect.objectContaining({ code }));
    expect(
      (
        await db.query('SELECT 1 FROM wearable_connections WHERE account_id = ANY($1::uuid[])', [
          [starter, runner]
        ])
      ).rowCount
    ).toBe(0);
  });

  it('hands back the old brand account’s access when a runner switches accounts', async () => {
    const runner = await createAccount();
    const oldUser = `old-${randomUUID()}`;
    const newUser = `new-${randomUUID()}`;
    expect(await connect(runner, oldUser)).toBe('connected');
    // The same brand account again: nothing to hand back.
    expect(await connect(runner, oldUser)).toBe('connected');
    expect(brand.revoke).not.toHaveBeenCalled();
    expect(await connect(runner, newUser)).toBe('connected');
    expect(brand.revoke).not.toHaveBeenCalled();
    expect(
      (
        await db.query<{ payload: Record<string, string> }>(
          `SELECT payload FROM outbox_events WHERE topic = 'wearable.revoke'
           AND payload->>'providerUserId' = $1`,
          [oldUser]
        )
      ).rows[0]?.payload
    ).toMatchObject({ providerUserId: oldUser });
    const stored = await db.query<{ provider_user_id: string }>(
      'SELECT provider_user_id FROM wearable_connections WHERE account_id = $1',
      [runner]
    );
    expect(stored.rows).toEqual([{ provider_user_id: newUser }]);
  });

  it('won’t give one brand account to two runners, and leaves the first connected', async () => {
    const first = await createAccount();
    const second = await createAccount();
    const shared = `shared-${randomUUID()}`;
    expect(await connect(first, shared)).toBe('connected');
    expect(await connect(second, shared)).toBe('taken');
    // Handing back the second sign-in could end the first runner's access
    // at brands that revoke per brand account, so nothing is revoked.
    expect(brand.revoke).not.toHaveBeenCalled();
    expect(
      (await db.query('SELECT 1 FROM wearable_connections WHERE account_id = $1', [first])).rowCount
    ).toBe(1);
  });

  it('disconnects keeping the runs, and asks the brand to forget TURFR', async () => {
    const account = await createAccount();
    await connect(account, `keep-${account}`);
    const brandRun = await run(account, 'polar');
    const response = await app.inject({
      method: 'DELETE',
      url: '/v1/wearables/polar?runs=keep',
      headers: auth(account)
    });
    expect(response.json()).toEqual({ provider: 'polar', deleted: 0 });
    expect(await isDeleted(brandRun)).toBe(false);
    expect(brand.revoke).not.toHaveBeenCalled();
    expect(
      (
        await db.query<{ payload: Record<string, string> }>(
          `SELECT payload FROM outbox_events WHERE topic = 'wearable.revoke'
           AND payload->>'providerUserId' = $1`,
          [`keep-${account}`]
        )
      ).rows[0]?.payload
    ).toMatchObject({ providerUserId: `keep-${account}` });
    expect(
      (await db.query('SELECT 1 FROM wearable_connections WHERE account_id = $1', [account]))
        .rowCount
    ).toBe(0);

    const twice = await app.inject({
      method: 'DELETE',
      url: '/v1/wearables/polar?runs=keep',
      headers: auth(account)
    });
    expect(twice.statusCode).toBe(404);
  });

  it('disconnects deleting the brand’s runs and nothing else', async () => {
    const account = await createAccount();
    await connect(account, `delete-${account}`);
    const brandRun = await run(account, 'polar');
    const phoneRun = await run(account, 'phone');
    const watchRun = await run(account, 'health_connect');
    const response = await app.inject({
      method: 'DELETE',
      url: '/v1/wearables/polar?runs=delete',
      headers: auth(account)
    });
    expect(response.json()).toEqual({ provider: 'polar', deleted: 1 });
    expect(await isDeleted(brandRun)).toBe(true);
    expect(await isDeleted(phoneRun)).toBe(false);
    expect(await isDeleted(watchRun)).toBe(false);
  });

  it('offers only brands that are set up, and nothing while wearables are off', async () => {
    const account = await createAccount();
    const garmin = await app.inject({
      method: 'POST',
      url: '/v1/wearables/garmin/connect',
      headers: auth(account)
    });
    expect(garmin.statusCode).toBe(404);
    const unknown = await app.inject({
      method: 'POST',
      url: '/v1/wearables/fitbit/connect',
      headers: auth(account)
    });
    expect(unknown.statusCode).toBe(400);
    const off = await appWithoutWearables.inject({
      method: 'GET',
      url: '/v1/wearables',
      headers: auth(account)
    });
    expect(off.statusCode).toBe(404);
  });

  it('needs a choice about the runs to disconnect', async () => {
    const account = await createAccount();
    const response = await app.inject({
      method: 'DELETE',
      url: '/v1/wearables/polar',
      headers: auth(account)
    });
    expect(response.statusCode).toBe(400);
  });
});
