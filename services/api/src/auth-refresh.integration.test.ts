import { randomUUID } from 'node:crypto';
import {
  createDatabase,
  defaultDatabaseUrl,
  migrate,
  postgisIntegrationEnabled,
  requirePostgisInCi
} from '@runsphere/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from './app.js';
import { hashPassword } from './auth.js';

/**
 * M1.2 against real PostgreSQL. A refresh token replayed within a few seconds
 * of its first use is a client retrying after a lost response, and gets a new
 * token. A replay after that window is treated as theft and revokes the whole
 * session, exactly as before.
 */

const enabled = postgisIntegrationEnabled();
const describePostgis = enabled ? describe : describe.skip;
const db = createDatabase(defaultDatabaseUrl(process.env));
const app = buildApp({ db, authSecret: 'auth-refresh-integration-secret' });

beforeAll(async () => {
  if (enabled) await migrate(db);
});
afterAll(async () => {
  await app.close();
  await db.end();
});

let nextClient = 0;
const register = async () => {
  const response = await app.inject({
    method: 'POST',
    url: '/v1/auth/register',
    remoteAddress: `198.51.100.${200 + (nextClient += 1)}`,
    payload: {
      email: `refresh-${randomUUID()}@example.test`,
      password: 'a-safe-pilot-password',
      dateOfBirth: '1990-01-01',
      policyVersion: 'm2'
    }
  });
  expect(response.statusCode).toBe(201);
  return response.json() as { accessToken: string; refreshToken: string };
};

const refresh = (refreshToken: string) =>
  app.inject({ method: 'POST', url: '/v1/auth/refresh', payload: { refreshToken } });

/** Pretend the token was first used `seconds` ago. */
const ageFirstUse = (refreshToken: string, seconds: number) =>
  db.query(
    `UPDATE refresh_tokens SET used_at = now() - $2::interval
     WHERE selector_hash = encode(digest($1, 'sha256'), 'hex')`,
    [refreshToken.split('.')[0], `${seconds} seconds`]
  );

describePostgis('refresh token reuse window (M1.2)', () => {
  it('lets a client retry a refresh whose response it lost, without signing it out', async () => {
    const session = await register();
    const first = await refresh(session.refreshToken);
    expect(first.statusCode).toBe(200);

    // The response above never reached the phone; it retries with the old token.
    const retry = await refresh(session.refreshToken);
    expect(retry.statusCode).toBe(200);

    // The session is intact: the retried token keeps rotating normally.
    const next = await refresh((retry.json() as { refreshToken: string }).refreshToken);
    expect(next.statusCode).toBe(200);
  });

  it('still revokes the whole session when a spent token is replayed later', async () => {
    const session = await register();
    const first = await refresh(session.refreshToken);
    expect(first.statusCode).toBe(200);
    await ageFirstUse(session.refreshToken, 120);

    const replay = await refresh(session.refreshToken);
    expect(replay.statusCode).toBe(401);
    // Theft response: the legitimate successor dies with it.
    const successor = await refresh((first.json() as { refreshToken: string }).refreshToken);
    expect(successor.statusCode).toBe(401);
  });

  it('does not fork the session: the token a retry replaced ends it if it comes back', async () => {
    const session = await register();
    const first = await refresh(session.refreshToken);
    const successor = (first.json() as { refreshToken: string }).refreshToken;

    // A copy of the spent token is replayed inside the window...
    const replay = await refresh(session.refreshToken);
    expect(replay.statusCode).toBe(200);
    const forked = (replay.json() as { refreshToken: string }).refreshToken;

    // ...and the owner, who did receive the first answer, uses theirs. Two
    // parties hold the session, so it ends for both.
    expect((await refresh(successor)).statusCode).toBe(401);
    expect((await refresh(forked)).statusCode).toBe(401);
  });

  it('treats a replay inside the window as theft once the chain has moved on', async () => {
    const session = await register();
    const first = await refresh(session.refreshToken);
    const successor = (first.json() as { refreshToken: string }).refreshToken;
    const second = await refresh(successor);
    expect(second.statusCode).toBe(200);

    expect((await refresh(session.refreshToken)).statusCode).toBe(401);
    const latest = (second.json() as { refreshToken: string }).refreshToken;
    expect((await refresh(latest)).statusCode).toBe(401);
  });

  it('does not revive a revoked session inside the window', async () => {
    const session = await register();
    expect((await refresh(session.refreshToken)).statusCode).toBe(200);
    await app.inject({
      method: 'POST',
      url: '/v1/auth/logout',
      payload: { refreshToken: session.refreshToken }
    });

    expect((await refresh(session.refreshToken)).statusCode).toBe(401);
  });

  it('leaves one live successor when a first use and a replay arrive together', async () => {
    // Several rounds, because the fork needed a replay to land between the
    // first use marking the token spent and issuing its successor.
    for (let round = 0; round < 5; round += 1) {
      const session = await register();
      const family = (await familyOf(session.refreshToken)).rows[0]!.family_id;

      // Hold the session so both requests queue up behind the same lock.
      const side = await db.connect();
      try {
        await side.query('BEGIN');
        await side.query('SELECT id FROM refresh_token_families WHERE id = $1 FOR UPDATE', [
          family
        ]);
        const both = Promise.all([refresh(session.refreshToken), refresh(session.refreshToken)]);
        try {
          await waitForLockWaiters(1);
          await side.query('COMMIT');
        } catch (error) {
          await side.query('ROLLBACK');
          await both.catch(() => undefined);
          throw error;
        }
        const answers = await both;
        expect(answers.map((answer) => answer.statusCode)).toEqual([200, 200]);
      } finally {
        side.release();
      }

      const live = await db.query<{ count: string }>(
        `SELECT count(*)::text AS count FROM refresh_tokens
         WHERE family_id = $1 AND used_at IS NULL AND superseded_at IS NULL`,
        [family]
      );
      expect(live.rows[0]!.count).toBe('1');
    }
  });
});

/** Until at least `count` other sessions are waiting on a row lock. */
const waitForLockWaiters = async (count: number) => {
  for (let tries = 0; tries < 100; tries += 1) {
    const waiting = await db.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM pg_stat_activity
       WHERE datname = current_database() AND wait_event_type = 'Lock'`
    );
    if (Number(waiting.rows[0]!.count) >= count) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error('nobody queued behind the lock');
};

const familyOf = (refreshToken: string) =>
  db.query<{ family_id: string; token_hash: string; expires_at: Date }>(
    `SELECT token.family_id, token.token_hash, family.expires_at
     FROM refresh_tokens token JOIN refresh_token_families family ON family.id = token.family_id
     WHERE token.selector_hash = encode(digest($1, 'sha256'), 'hex')`,
    [refreshToken.split('.')[0]]
  );

describePostgis('refresh token storage and lifetime', () => {
  it('stores a fast hash, never the token, and still accepts an argon2 one from before', async () => {
    const session = await register();
    const stored = (await familyOf(session.refreshToken)).rows[0]!;
    expect(stored.token_hash).toMatch(/^[a-f0-9]{64}$/);
    expect(stored.token_hash).not.toContain(session.refreshToken);

    // A token issued before the change is stored as argon2 and must keep working.
    await db.query(
      `UPDATE refresh_tokens SET token_hash = $2
       WHERE selector_hash = encode(digest($1, 'sha256'), 'hex')`,
      [session.refreshToken.split('.')[0], await hashPassword(session.refreshToken)]
    );
    expect((await refresh(session.refreshToken)).statusCode).toBe(200);
  });

  it('revokes the session when the verifier half of a token is wrong', async () => {
    const session = await register();
    const [selector] = session.refreshToken.split('.');
    expect((await refresh(`${selector}.not-the-real-verifier`)).statusCode).toBe(401);
    expect((await refresh(session.refreshToken)).statusCode).toBe(401);
  });

  it('keeps a session in use alive past 30 days from sign-in', async () => {
    const session = await register();
    const { family_id: familyId } = (await familyOf(session.refreshToken)).rows[0]!;
    // Signed in 25 days ago: five days left on the old fixed lifetime.
    await db.query(
      `UPDATE refresh_token_families SET expires_at = now() + interval '5 days' WHERE id = $1`,
      [familyId]
    );

    const rotated = await refresh(session.refreshToken);
    expect(rotated.statusCode).toBe(200);
    const next = (rotated.json() as { refreshToken: string }).refreshToken;
    const after = (await familyOf(next)).rows[0]!;
    expect(after.expires_at.getTime()).toBeGreaterThan(Date.now() + 29 * 24 * 3600 * 1000);
  });
});

describe('refresh reuse window integration gate', () => {
  it('is open in CI', () => {
    expect(() => requirePostgisInCi()).not.toThrow();
  });
});
