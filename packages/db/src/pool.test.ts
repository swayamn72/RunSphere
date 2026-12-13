import type { Pool } from 'pg';
import { describe, expect, it, vi } from 'vitest';
import { createDatabase, withTransaction, type Database } from './index.js';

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
