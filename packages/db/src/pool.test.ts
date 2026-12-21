import type { Pool } from 'pg';
import { describe, expect, it, vi } from 'vitest';
import {
  createDatabase,
  defaultDatabaseUrl,
  migrate,
  postgisIntegrationEnabled,
  requirePostgisInCi,
  withTransaction,
  type Database
} from './index.js';

/** No connection is made: the pool connects only when queried. */
describe('createDatabase', () => {
  it('survives the server dropping an idle connection', async () => {
    const lost = vi.fn();
    const database = createDatabase('postgresql://nobody@127.0.0.1:1/none', lost);
    const pool = database as unknown as Pool;
    const error = new Error('Connection terminated unexpectedly');

    // With no listener this would throw, which ends the process.
    expect(() => pool.emit('error', error, undefined as never)).not.toThrow();
    expect(lost).toHaveBeenCalledWith(error, undefined);

    await database.end();
  });

  it('logs the error code only, never the message', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const database = createDatabase('postgresql://nobody@127.0.0.1:1/none');
    try {
      (database as unknown as Pool).emit(
        'error',
        Object.assign(new Error('row (72.87, 19.07) failed'), { code: '57P01' }),
        undefined as never
      );

      expect(log).toHaveBeenCalledWith(expect.stringContaining('57P01'));
      expect(String(log.mock.calls[0]![0])).not.toContain('72.87');
    } finally {
      log.mockRestore();
      await database.end();
    }
  });
});

it('preserves the initial error and discards a connection when rollback fails', async () => {
  const release = vi.fn();
  const client = {
    query: vi.fn().mockResolvedValueOnce({}).mockRejectedValueOnce(new Error('lost connection')),
    release
  };
  const db = { connect: async () => client } as unknown as Database;
  const cause = new Error('work failed');
  await expect(
    withTransaction(db, async () => {
      throw cause;
    })
  ).rejects.toBe(cause);
  expect(release).toHaveBeenCalledWith(true);
});

it('reports the migration error, not the failed clean-up, and closes the connection', async () => {
  const release = vi.fn();
  const cause = new Error('connection lost');
  const client = {
    query: vi.fn().mockResolvedValueOnce({ rows: [] }).mockRejectedValue(cause),
    release
  };
  const db = { connect: async () => client } as unknown as Database;
  await expect(migrate(db)).rejects.toBe(cause);
  expect(release).toHaveBeenCalledWith(true);
});

it('runs its PostGIS suite in CI', () => requirePostgisInCi());

(postgisIntegrationEnabled() ? describe : describe.skip)('a dropped connection', () => {
  it('fails the transaction that lost it and leaves the process and pool working', async () => {
    const database = createDatabase(defaultDatabaseUrl(process.env));
    try {
      await expect(
        withTransaction(database, async (client) => {
          const { rows } = await client.query<{ pid: number }>('SELECT pg_backend_pid() AS pid');
          const ended = new Promise((resolve) => client.once('end', resolve));
          await database.query('SELECT pg_terminate_backend($1)', [rows[0]!.pid]);
          // Idle between statements, as while a transaction waits on a provider.
          await ended;
          await client.query('SELECT 1');
        })
      ).rejects.toThrow();
      expect((await database.query<{ one: number }>('SELECT 1 AS one')).rows[0]?.one).toBe(1);
    } finally {
      await database.end();
    }
  });
});
