import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import {
  createDatabase,
  defaultDatabaseUrl,
  migrate,
  postgisIntegrationEnabled
} from '@runsphere/db';
import { FitBaseType, FitEncoder } from 'fit-file-parser/encoder';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../app.js';
import { createAccessToken } from '../auth.js';
import {
  ProviderHttpError,
  tokensContext,
  wearableSetupFrom,
  type WearableProvider
} from './providers.js';
import { seal } from './token-seal.js';
import { LegacyWearableImportPayloadError, importWearableRun } from './wearable-import.js';
import { queueBrandRevokes, revokeErasedConnection } from './wearable-revoke.js';

/**
 * A Polar run reaching TURFR (ADR-0020 step 5b) against real PostgreSQL,
 * with Polar stood in: its signed webhook notice queues one import job, and
 * the job fetches the run's FIT file and stores it as a Polar run, once.
 * Synthetic coordinates only, nowhere near anyone's home.
 */
const enabled = postgisIntegrationEnabled();
const describePostgis = enabled ? describe : describe.skip;
const db = createDatabase(defaultDatabaseUrl(process.env));
const SECRET = 'polar-import-integration-secret';
const WEBHOOK_SECRET = 'polar-webhook-test-secret';

const semicircles = (degrees: number) => Math.round((degrees * 2 ** 31) / 180);
/** A five-point FIT run (sport 1 = running), or another sport. */
const fitRun = (sport = 1) => {
  const encoder = new FitEncoder();
  const start = new Date('2026-12-04T01:00:00Z');
  const at = (index: number) =>
    FitEncoder.toFitTimestamp(new Date(start.getTime() + index * 10_000));
  encoder.writeMessage(0, [
    { number: 0, size: 1, baseType: FitBaseType.Enum, value: 4 },
    { number: 1, size: 2, baseType: FitBaseType.Uint16, value: 123 },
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
          value: semicircles(1 + index * 0.0002)
        },
        { number: 1, size: 4, baseType: FitBaseType.Sint32, value: semicircles(20) }
      ],
      1
    );
  encoder.writeMessage(
    18,
    [
      { number: 253, size: 4, baseType: FitBaseType.Uint32, value: at(4) },
      { number: 5, size: 1, baseType: FitBaseType.Enum, value: sport },
      { number: 6, size: 1, baseType: FitBaseType.Enum, value: 0 }
    ],
    2
  );
  return Buffer.from(encoder.close());
};

/** Polar's answers for each exercise id: a file, or a status. */
const exercises = new Map<string, Buffer | number>();
const polar = {
  id: 'polar',
  usesPkce: false,
  authorizeUrl: () => 'https://brand.example/authorize',
  finishSignIn: vi.fn(),
  revoke: vi.fn(async () => undefined),
  fetchRunFile: vi.fn(async (_tokens: unknown, runId: string) => {
    const answer = exercises.get(runId);
    if (answer === undefined) throw new ProviderHttpError(404);
    if (typeof answer === 'number') throw new ProviderHttpError(answer);
    return answer;
  })
} satisfies WearableProvider;

const setup = wearableSetupFrom(
  { WEARABLE_TOKEN_KEY: randomBytes(32).toString('base64'), APP_BASE_URL: 'https://api.example' },
  [polar]
)!;
const app = buildApp({
  db,
  authSecret: SECRET,
  runImports: true,
  wearables: setup,
  polarWebhookSecret: WEBHOOK_SECRET
});
const appWithoutSecret = buildApp({ db, authSecret: SECRET, runImports: true, wearables: setup });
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
  await appWithoutSecret.close();
  await db.end();
});

/** A runner with Polar connected, as a finished sign-in leaves them. */
const connectedRunner = async () => {
  const created = await db.query<{ id: string }>(
    `INSERT INTO accounts (email, password_hash, age_asserted_at, age_policy_version)
     VALUES ($1, 'x', now(), '2026-01') RETURNING id`,
    [`polar-${randomUUID()}@example.test`]
  );
  const accountId = created.rows[0]!.id;
  accounts.push(accountId);
  const polarUser = String(Math.floor(Math.random() * 1e9));
  const connection = await db.query<{ id: string; grant_id: string }>(
    `INSERT INTO wearable_connections (account_id, provider, provider_user_id, tokens)
     VALUES ($1, 'polar', $2, $3) RETURNING id, grant_id`,
    [
      accountId,
      polarUser,
      seal(setup.tokenKey, tokensContext('polar', accountId), { accessToken: 't' })
    ]
  );
  return {
    accountId,
    polarUser,
    connectionId: connection.rows[0]!.id,
    grantId: connection.rows[0]!.grant_id
  };
};

const notice = (polarUser: string, exerciseId: string) =>
  JSON.stringify({
    event: 'EXERCISE',
    user_id: Number(polarUser),
    entity_id: exerciseId,
    timestamp: '2026-12-04T01:10:00Z',
    url: `https://www.polaraccesslink.com/v3/exercises/${exerciseId}`
  });

const sign = (body: string, secret = WEBHOOK_SECRET) =>
  createHmac('sha256', secret).update(body).digest('hex');

const send = (body: string, headers: Record<string, string>, target = app) =>
  target.inject({
    method: 'POST',
    url: '/v1/webhooks/polar',
    headers: { 'content-type': 'application/json', 'polar-webhook-event': 'EXERCISE', ...headers },
    payload: body
  });

const jobsFor = async (accountId: string) =>
  (
    await db.query<{ payload: unknown }>(
      `SELECT payload FROM outbox_events WHERE topic = 'wearable.import' AND payload->>'accountId' = $1`,
      [accountId]
    )
  ).rows.map((row) => row.payload);

const liveRuns = async (accountId: string) =>
  (
    await db.query<{ id: string; source: string; source_activity_id: string; status: string }>(
      `SELECT id, source, source_activity_id, status FROM activity_submissions
       WHERE account_id = $1 AND deleted_at IS NULL`,
      [accountId]
    )
  ).rows;

describePostgis('Polar’s webhook (ADR-0020 5b)', () => {
  it('answers Polar’s PING unchecked, and queues nothing', async () => {
    const response = await send(JSON.stringify({ event: 'PING', timestamp: 'x' }), {
      'polar-webhook-event': 'PING'
    });
    expect(response.statusCode).toBe(200);
    // Even without the event header, and before the secret exists.
    const bare = await appWithoutSecret.inject({
      method: 'POST',
      url: '/v1/webhooks/polar',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({ event: 'PING', timestamp: 'x' })
    });
    expect(bare.statusCode).toBe(200);
  });

  it('queues one import for a signed notice, however often Polar sends it', async () => {
    const runner = await connectedRunner();
    const body = notice(runner.polarUser, 'ex-1');
    expect((await send(body, { 'polar-webhook-signature': sign(body) })).statusCode).toBe(200);
    expect((await send(body, { 'polar-webhook-signature': sign(body) })).statusCode).toBe(200);
    expect(await jobsFor(runner.accountId)).toEqual([
      {
        provider: 'polar',
        connectionId: runner.connectionId,
        grantId: runner.grantId,
        accountId: runner.accountId,
        runId: 'ex-1'
      }
    ]);
  });

  it('refuses a notice with a wrong signature, or before the secret is set', async () => {
    const runner = await connectedRunner();
    const body = notice(runner.polarUser, 'ex-2');
    expect((await send(body, { 'polar-webhook-signature': sign(body, 'wrong') })).statusCode).toBe(
      401
    );
    expect((await send(body, {})).statusCode).toBe(401);
    expect(
      (await send(body, { 'polar-webhook-signature': sign(body) }, appWithoutSecret)).statusCode
    ).toBe(503);
    expect(await jobsFor(runner.accountId)).toEqual([]);
  });

  it('drops a notice for a Polar user nobody has connected', async () => {
    const body = notice('999999999999', 'ex-3');
    const response = await send(body, { 'polar-webhook-signature': sign(body) });
    expect(response.statusCode).toBe(200);
  });
});

describePostgis('importing a Polar run (ADR-0020 5b)', () => {
  it('stores the run once, as a Polar run, and a deleted one stays deleted', async () => {
    const runner = await connectedRunner();
    exercises.set('run-a', fitRun());
    const body = notice(runner.polarUser, 'run-a');
    await send(body, { 'polar-webhook-signature': sign(body) });
    const [job] = await jobsFor(runner.accountId);

    expect(await importWearableRun(db, job, setup)).toBe('stored');
    const [run] = await liveRuns(runner.accountId);
    expect(run).toMatchObject({
      source: 'polar',
      source_activity_id: 'run-a',
      status: 'validating'
    });
    expect(await importWearableRun(db, job, setup)).toBe('already');
    expect(await liveRuns(runner.accountId)).toHaveLength(1);

    const deleted = await app.inject({
      method: 'DELETE',
      url: `/v1/activities/${run!.id}`,
      headers: { authorization: `Bearer ${createAccessToken(runner.accountId, SECRET)}` }
    });
    expect(deleted.statusCode).toBe(204);
    expect(await importWearableRun(db, job, setup)).toBe('already');
    expect(await liveRuns(runner.accountId)).toHaveLength(0);
  });

  it('settles without a run when it isn’t a run, is gone, or the runner disconnected', async () => {
    const runner = await connectedRunner();
    exercises.set('ride', fitRun(2));
    const job = (runId: string) => ({
      provider: 'polar',
      connectionId: runner.connectionId,
      grantId: runner.grantId,
      accountId: runner.accountId,
      runId
    });
    expect(await importWearableRun(db, job('ride'), setup)).toBe('refused');
    expect(await importWearableRun(db, job('missing'), setup)).toBe('gone');
    await expect(
      importWearableRun(
        db,
        {
          provider: 'polar',
          connectionId: runner.connectionId,
          accountId: runner.accountId,
          runId: 'legacy-visible'
        },
        setup
      )
    ).rejects.toBeInstanceOf(LegacyWearableImportPayloadError);
    expect(await importWearableRun(db, { nonsense: true }, setup)).toBe('refused');
    await db.query('DELETE FROM wearable_connections WHERE id = $1', [runner.connectionId]);
    exercises.set('late', fitRun());
    expect(await importWearableRun(db, job('late'), setup)).toBe('gone');
    expect(polar.fetchRunFile).toHaveBeenCalledTimes(2);
    expect(await liveRuns(runner.accountId)).toHaveLength(0);
  });

  it('asks the runner to connect again when Polar stops taking the access', async () => {
    const runner = await connectedRunner();
    exercises.set('revoked', 401);
    expect(
      await importWearableRun(
        db,
        {
          provider: 'polar',
          connectionId: runner.connectionId,
          grantId: runner.grantId,
          accountId: runner.accountId,
          runId: 'revoked'
        },
        setup
      )
    ).toBe('access_lost');
    const list = await app.inject({
      method: 'GET',
      url: '/v1/wearables',
      headers: { authorization: `Bearer ${createAccessToken(runner.accountId, SECRET)}` }
    });
    expect(list.json()).toMatchObject({
      connections: [{ provider: 'polar', connected: true, needsReconnect: true }]
    });
  });

  it('tries again later when Polar is busy or down', async () => {
    const runner = await connectedRunner();
    exercises.set('busy', 503);
    await expect(
      importWearableRun(
        db,
        {
          provider: 'polar',
          connectionId: runner.connectionId,
          grantId: runner.grantId,
          accountId: runner.accountId,
          runId: 'busy'
        },
        setup
      )
    ).rejects.toBeInstanceOf(ProviderHttpError);
    await expect(
      importWearableRun(
        db,
        {
          provider: 'polar',
          connectionId: runner.connectionId,
          grantId: runner.grantId,
          accountId: runner.accountId,
          runId: 'x'
        },
        undefined
      )
    ).rejects.toThrow(/isn't set up/);
  });
});

const revokeJob = async (connectionId: string) =>
  (
    await db.query<{ payload: Record<string, unknown> }>(
      `SELECT payload FROM outbox_events WHERE topic = 'wearable.revoke' AND aggregate_id = $1`,
      [connectionId]
    )
  ).rows[0];

describePostgis('telling Polar an erased account is gone (ADR-0012, ADR-0020)', () => {
  it('queues a revoke that outlives the account, revokes, then blanks the login', async () => {
    const runner = await connectedRunner();
    await db.query(
      `INSERT INTO outbox_events (topic, aggregate_id, payload) VALUES ('wearable.import', $1, $2)`,
      [randomUUID(), JSON.stringify({ provider: 'polar', accountId: runner.accountId, runId: 'r' })]
    );
    await queueBrandRevokes(db, runner.accountId);
    await db.query('DELETE FROM accounts WHERE id = $1', [runner.accountId]);

    const imports = await db.query(
      `SELECT 1 FROM outbox_events WHERE topic = 'wearable.import' AND payload->>'accountId' = $1`,
      [runner.accountId]
    );
    expect(imports.rows).toHaveLength(0);
    const job = await revokeJob(runner.connectionId);
    expect(job?.payload).toMatchObject({ provider: 'polar', providerUserId: runner.polarUser });

    expect(await revokeErasedConnection(db, runner.connectionId, job!.payload, setup)).toBe(
      'revoked'
    );
    expect(polar.revoke).toHaveBeenCalledWith({
      providerUserId: runner.polarUser,
      tokens: { accessToken: 't' }
    });
    expect((await revokeJob(runner.connectionId))?.payload).toEqual({ provider: 'polar' });
    await db.query(`DELETE FROM outbox_events WHERE aggregate_id = $1`, [runner.connectionId]);
  });

  it('tries again later while the brand is down or the worker isn’t set up for it', async () => {
    const runner = await connectedRunner();
    await queueBrandRevokes(db, runner.accountId);
    await db.query('DELETE FROM accounts WHERE id = $1', [runner.accountId]);
    const job = await revokeJob(runner.connectionId);
    await expect(
      revokeErasedConnection(db, runner.connectionId, job!.payload, undefined)
    ).rejects.toThrow(/isn't set up/);
    polar.revoke.mockRejectedValueOnce(new ProviderHttpError(503));
    await expect(
      revokeErasedConnection(db, runner.connectionId, job!.payload, setup)
    ).rejects.toBeInstanceOf(ProviderHttpError);
    // Nothing blanked yet: the next try still has what it needs.
    expect((await revokeJob(runner.connectionId))?.payload).toHaveProperty('tokens');
    await db.query(`DELETE FROM outbox_events WHERE aggregate_id = $1`, [runner.connectionId]);
  });
});
