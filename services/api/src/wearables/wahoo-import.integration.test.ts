import { randomBytes, randomUUID } from 'node:crypto';
import {
  createDatabase,
  defaultDatabaseUrl,
  migrate,
  postgisIntegrationEnabled
} from '@runsphere/db';
import { FitBaseType, FitEncoder } from 'fit-file-parser/encoder';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../app.js';
import {
  ACCESS_LOST,
  ProviderHttpError,
  tokensContext,
  wearableSetupFrom,
  type ProviderTokens,
  type WearableProvider
} from './providers.js';
import { seal, unseal } from './token-seal.js';
import { importWearableRun } from './wearable-import.js';

/**
 * A Wahoo run reaching TURFR (ADR-0020 phase 4) against real PostgreSQL,
 * with Wahoo stood in: a notice carrying the app's webhook token queues one
 * import for an outdoor run, and the import refreshes a token that's running
 * out, storing the new pair before using it. Synthetic coordinates only.
 */
const enabled = postgisIntegrationEnabled();
const describePostgis = enabled ? describe : describe.skip;
const db = createDatabase(defaultDatabaseUrl(process.env));
const WEBHOOK_TOKEN = 'wahoo-webhook-test-token';

const semicircles = (degrees: number) => Math.round((degrees * 2 ** 31) / 180);
/** A five-point FIT run (sport 1 = running). */
const fitRun = () => {
  const encoder = new FitEncoder();
  const start = new Date('2026-12-05T01:00:00Z');
  const at = (index: number) =>
    FitEncoder.toFitTimestamp(new Date(start.getTime() + index * 10_000));
  encoder.writeMessage(0, [
    { number: 0, size: 1, baseType: FitBaseType.Enum, value: 4 },
    { number: 1, size: 2, baseType: FitBaseType.Uint16, value: 32 },
    { number: 4, size: 4, baseType: FitBaseType.Uint32, value: at(0) }
  ]);
  for (let index = 0; index < 5; index += 1)
    encoder.writeMessage(
      20,
      [
        { number: 253, size: 4, baseType: FitBaseType.Uint32, value: at(index) },
        {
          number: 0,
          size: 4,
          baseType: FitBaseType.Sint32,
          value: semicircles(2 + index * 0.0002)
        },
        { number: 1, size: 4, baseType: FitBaseType.Sint32, value: semicircles(21) }
      ],
      1
    );
  encoder.writeMessage(
    18,
    [
      { number: 253, size: 4, baseType: FitBaseType.Uint32, value: at(4) },
      { number: 5, size: 1, baseType: FitBaseType.Enum, value: 1 },
      { number: 6, size: 1, baseType: FitBaseType.Enum, value: 0 }
    ],
    2
  );
  return Buffer.from(encoder.close());
};

/** What the stand-in Wahoo answers a refresh with: new tokens, or a status. */
let refreshAnswer: ProviderTokens | number = { accessToken: 'unused' };
const wahoo = {
  id: 'wahoo',
  usesPkce: false,
  authorizeUrl: () => 'https://brand.example/authorize',
  finishSignIn: vi.fn(),
  revoke: vi.fn(async () => undefined),
  refresh: vi.fn(async (_tokens: ProviderTokens) => {
    if (typeof refreshAnswer === 'number') throw new ProviderHttpError(refreshAnswer);
    return refreshAnswer;
  }),
  fetchRunFile: vi.fn(async (_tokens: ProviderTokens, _runId: string) => fitRun())
} satisfies WearableProvider;

const setup = wearableSetupFrom(
  { WEARABLE_TOKEN_KEY: randomBytes(32).toString('base64'), APP_BASE_URL: 'https://api.example' },
  [wahoo]
)!;
const app = buildApp({
  db,
  authSecret: 'wahoo-import-integration-secret',
  runImports: true,
  wearables: setup,
  wahooWebhookToken: WEBHOOK_TOKEN
});
const accounts: string[] = [];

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
  await db.end();
});

/** A runner with Wahoo connected, whose access token ends at `expiresAt`. */
const connectedRunner = async (expiresAt: Date) => {
  const created = await db.query<{ id: string }>(
    `INSERT INTO accounts (email, password_hash, age_asserted_at, age_policy_version)
     VALUES ($1, 'x', now(), '2026-01') RETURNING id`,
    [`wahoo-${randomUUID()}@example.test`]
  );
  const accountId = created.rows[0]!.id;
  accounts.push(accountId);
  const wahooUser = String(Math.floor(Math.random() * 1e9));
  const tokens: ProviderTokens = {
    accessToken: 'old-access',
    refreshToken: 'old-refresh',
    expiresAt: expiresAt.toISOString()
  };
  const connection = await db.query<{ id: string; grant_id: string }>(
    `INSERT INTO wearable_connections (account_id, provider, provider_user_id, tokens)
     VALUES ($1, 'wahoo', $2, $3) RETURNING id, grant_id`,
    [accountId, wahooUser, seal(setup.tokenKey, tokensContext('wahoo', accountId), tokens)]
  );
  return {
    accountId,
    wahooUser,
    connectionId: connection.rows[0]!.id,
    grantId: connection.rows[0]!.grant_id
  };
};

const notice = (wahooUser: string, workoutId: number, typeId = 1, token = WEBHOOK_TOKEN) => ({
  event_type: 'workout_summary',
  webhook_token: token,
  user: { id: Number(wahooUser) },
  workout_summary: {
    id: workoutId + 1000,
    file: { url: 'https://cdn.wahooligan.com/x.fit' },
    workout: { id: workoutId, workout_type_id: typeId, starts: '2026-12-05T01:00:00Z' }
  }
});

const send = (body: unknown) =>
  app.inject({ method: 'POST', url: '/v1/webhooks/wahoo', payload: body as object });

const jobsFor = async (accountId: string) =>
  (
    await db.query<{ payload: unknown }>(
      `SELECT payload FROM outbox_events WHERE topic = 'wearable.import' AND payload->>'accountId' = $1`,
      [accountId]
    )
  ).rows.map((row) => row.payload);

const storedTokens = async (accountId: string) => {
  const row = await db.query<{ tokens: Buffer; last_error: string | null }>(
    `SELECT tokens, last_error FROM wearable_connections WHERE account_id = $1 AND provider = 'wahoo'`,
    [accountId]
  );
  return {
    tokens: unseal(setup.tokenKey, tokensContext('wahoo', accountId), row.rows[0]!.tokens),
    lastError: row.rows[0]!.last_error
  };
};

const later = () => new Date(Date.now() + 2 * 3_600_000);

describePostgis('Wahoo’s webhook (ADR-0020 phase 4)', () => {
  it('queues one import for an outdoor run, however often Wahoo sends it', async () => {
    const runner = await connectedRunner(later());
    expect((await send(notice(runner.wahooUser, 41))).statusCode).toBe(200);
    expect((await send(notice(runner.wahooUser, 41))).statusCode).toBe(200);
    expect(await jobsFor(runner.accountId)).toEqual([
      {
        provider: 'wahoo',
        connectionId: runner.connectionId,
        grantId: runner.grantId,
        accountId: runner.accountId,
        runId: '41'
      }
    ]);
  });

  it('drops rides and treadmill runs, and unknown Wahoo users, with a 200', async () => {
    const runner = await connectedRunner(later());
    expect((await send(notice(runner.wahooUser, 42, 0))).statusCode).toBe(200);
    expect((await send(notice(runner.wahooUser, 43, 5))).statusCode).toBe(200);
    expect((await send(notice('999999999999', 44))).statusCode).toBe(200);
    expect(await jobsFor(runner.accountId)).toEqual([]);
  });

  it('waits for the notice that has the file, so the run isn’t lost', async () => {
    const runner = await connectedRunner(later());
    const early = notice(runner.wahooUser, 47);
    const withoutFile = { ...early, workout_summary: { ...early.workout_summary, file: null } };
    expect((await send(withoutFile)).statusCode).toBe(200);
    expect(await jobsFor(runner.accountId)).toEqual([]);
    // Wahoo's next notice, with the file, is the one that queues the import.
    expect((await send(notice(runner.wahooUser, 47))).statusCode).toBe(200);
    expect(await jobsFor(runner.accountId)).toHaveLength(1);
  });

  it('refuses a notice without the app’s webhook token', async () => {
    const runner = await connectedRunner(later());
    expect((await send(notice(runner.wahooUser, 45, 1, 'wrong'))).statusCode).toBe(401);
    expect(
      (await send({ ...notice(runner.wahooUser, 46), webhook_token: undefined })).statusCode
    ).toBe(401);
    expect(await jobsFor(runner.accountId)).toEqual([]);
  });
});

describePostgis('Wahoo imports with expiring tokens (ADR-0020 phase 4)', () => {
  it('refreshes a token that’s running out, stores the new pair, then fetches with it', async () => {
    const runner = await connectedRunner(new Date(Date.now() + 60_000));
    const fresh = {
      accessToken: 'new-access',
      refreshToken: 'new-refresh',
      expiresAt: later().toISOString()
    };
    refreshAnswer = fresh;
    const outcome = await importWearableRun(
      db,
      {
        provider: 'wahoo',
        connectionId: runner.connectionId,
        grantId: runner.grantId,
        accountId: runner.accountId,
        runId: '51'
      },
      setup
    );
    expect(outcome).toBe('stored');
    expect(wahoo.refresh).toHaveBeenCalledTimes(1);
    expect(wahoo.fetchRunFile.mock.calls[0]![0]).toEqual(fresh);
    expect((await storedTokens(runner.accountId)).tokens).toEqual(fresh);
  });

  it('uses a token with time left as it is', async () => {
    const runner = await connectedRunner(later());
    const outcome = await importWearableRun(
      db,
      {
        provider: 'wahoo',
        connectionId: runner.connectionId,
        grantId: runner.grantId,
        accountId: runner.accountId,
        runId: '52'
      },
      setup
    );
    expect(outcome).toBe('stored');
    expect(wahoo.refresh).not.toHaveBeenCalled();
  });

  it('asks the runner to connect again when Wahoo refuses the refresh', async () => {
    const runner = await connectedRunner(new Date(Date.now() - 60_000));
    refreshAnswer = 400;
    const outcome = await importWearableRun(
      db,
      {
        provider: 'wahoo',
        connectionId: runner.connectionId,
        grantId: runner.grantId,
        accountId: runner.accountId,
        runId: '53'
      },
      setup
    );
    expect(outcome).toBe('access_lost');
    expect(wahoo.fetchRunFile).not.toHaveBeenCalled();
    const after = await storedTokens(runner.accountId);
    expect(after.lastError).toBe(ACCESS_LOST);
    // The old tokens stay as they were: nothing half-written.
    expect(after.tokens).toMatchObject({ accessToken: 'old-access', refreshToken: 'old-refresh' });
  });

  it('tries again later when Wahoo is down during the refresh', async () => {
    const runner = await connectedRunner(new Date(Date.now() + 60_000));
    refreshAnswer = 503;
    await expect(
      importWearableRun(
        db,
        {
          provider: 'wahoo',
          connectionId: runner.connectionId,
          grantId: runner.grantId,
          accountId: runner.accountId,
          runId: '54'
        },
        setup
      )
    ).rejects.toEqual(new ProviderHttpError(503));
    expect((await storedTokens(runner.accountId)).lastError).toBeNull();
  });
});
