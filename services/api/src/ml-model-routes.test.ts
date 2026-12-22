import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Database } from '@runsphere/db';
import { buildApp } from './app.js';
import { createAccessToken } from './auth.js';

const SECRET = 'ml-model-routes-test-secret';
const ME = '00000000-0000-4000-8000-00000000000a';
const MODEL = '00000000-0000-4000-8000-000000000001';
const PROMOTE = `/v1/staff/ml/models/${MODEL}/promote`;

const row = {
  id: MODEL,
  kind: 'anticheat',
  version: 'anticheat_v2',
  trained_on_runs: 12_000,
  flag_rate: 0.03,
  baseline_flag_rate: null,
  metrics: { artifact_sha256: 'a'.repeat(64), holdout: { rows: 2_400 } },
  promotion_note: null,
  proposed_at: new Date('2026-12-01T00:00:00.000Z'),
  promoted_at: null,
  retired_at: null
};

const fakeDatabase = (roles: string[], model: Record<string, unknown> | undefined = row) => {
  const query = vi.fn(async (sql: string, _values?: readonly unknown[]) => {
    if (sql.includes('FROM staff_role_assignments'))
      return { rows: roles.map((role) => ({ role })) };
    if (sql.includes('RETURNING'))
      return { rows: [{ ...model, promoted_at: new Date(), promotion_note: 'ok' }] };
    if (sql.includes('FROM ml_models')) return { rows: model ? [model] : [] };
    return { rows: [] };
  });
  const connect = vi.fn(async () => ({ query, release: vi.fn() }));
  return { query, connect, sql: () => query.mock.calls.map(([sql]) => sql) };
};

const apps: ReturnType<typeof buildApp>[] = [];
afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.close()));
});

const send = (
  db: ReturnType<typeof fakeDatabase> | undefined,
  options: { payload?: object; signedIn?: boolean; url?: string } = {}
) => {
  const app = buildApp({ ...(db ? { db: db as unknown as Database } : {}), authSecret: SECRET });
  apps.push(app);
  return app.inject({
    method: options.payload ? 'POST' : 'GET',
    url: options.url ?? (options.payload ? PROMOTE : '/v1/staff/ml/models'),
    headers: {
      authorization: `Bearer ${options.signedIn === false ? 'nobody' : createAccessToken(ME, SECRET)}`
    },
    ...(options.payload ? { payload: options.payload } : {})
  });
};
const note = { note: 'Better holdout' };

describe('who may see and promote models', () => {
  it('only an admin: other staff roles are refused before anything is read', async () => {
    for (const payload of [undefined, note]) {
      const db = fakeDatabase(['moderator', 'data_steward', 'season_operator']);
      expect((await send(db, payload ? { payload } : {})).statusCode).toBe(403);
      expect(db.sql().some((sql) => sql.includes('ml_models'))).toBe(false);
      expect(db.connect).not.toHaveBeenCalled();
    }
  });

  it('answers 401 signed out and 503 with no database', async () => {
    const admin = fakeDatabase(['admin']);
    expect((await send(admin, { signedIn: false })).statusCode).toBe(401);
    expect((await send(admin, { signedIn: false, payload: note })).statusCode).toBe(401);
    expect((await send(undefined)).statusCode).toBe(503);
    expect((await send(undefined, { payload: note })).statusCode).toBe(503);
  });
});

describe('GET /v1/staff/ml/models', () => {
  it('lists the newest first, capped, with every measurement, and audits the read', async () => {
    const db = fakeDatabase(['admin']);
    const response = await send(db);

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      data: [
        {
          id: MODEL,
          kind: 'anticheat',
          version: 'anticheat_v2',
          live: false,
          trainedOnRuns: 12_000,
          flagRate: 0.03,
          metrics: row.metrics,
          proposedAt: '2026-12-01T00:00:00.000Z'
        }
      ]
    });
    expect(db.sql().join('\n')).toMatch(/ORDER BY proposed_at DESC, id LIMIT 100/);
    expect(db.query.mock.calls.at(-1)?.[1]).toEqual([ME, 'ml.models.read']);
  });
});

describe('POST /v1/staff/ml/models/:modelId/promote', () => {
  it('needs a reason, and a model id that is one', async () => {
    const db = fakeDatabase(['admin']);
    for (const payload of [{}, { note: '' }, { note: '   ' }, { note: 'x'.repeat(501) }])
      expect((await send(db, { payload })).statusCode).toBe(400);
    expect(
      (await send(db, { payload: note, url: '/v1/staff/ml/models/latest/promote' })).statusCode
    ).toBe(400);
    expect(db.connect).not.toHaveBeenCalled();
  });

  it('retires, promotes and audits in one transaction', async () => {
    const db = fakeDatabase(['admin']);
    const response = await send(db, { payload: note });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ id: MODEL, live: true });
    const sql = db.sql().slice(1);
    const steps = [
      'BEGIN',
      'pg_advisory_xact_lock',
      'FOR UPDATE',
      'SET retired_at',
      'SET promoted_at',
      'staff_audit_events',
      'COMMIT'
    ];
    expect(sql).toHaveLength(steps.length);
    steps.forEach((step, index) => expect(sql[index]).toContain(step));
  });

  it('refuses a model that is live, one with no usable file hash, and an unknown one', async () => {
    const status = async (model: Record<string, unknown> | undefined) => {
      const db = fakeDatabase(['admin'], model);
      if (!model)
        db.query.mockImplementation(
          async (sql) =>
            ({
              rows: sql.includes('FROM staff_role_assignments') ? [{ role: 'admin' }] : []
            }) as never
        );
      const { statusCode } = await send(db, { payload: note });
      expect(db.sql().some((sql) => sql.includes('UPDATE ml_models'))).toBe(false);
      return statusCode;
    };

    expect(await status({ ...row, promoted_at: new Date() })).toBe(409);
    expect(await status({ ...row, metrics: {} })).toBe(409);
    expect(await status({ ...row, metrics: { artifact_sha256: 'short' } })).toBe(409);
    expect(await status(undefined)).toBe(404);
  });
});
