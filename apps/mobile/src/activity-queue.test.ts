import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it, onTestFinished } from 'vitest';
import { createActivityQueue } from './activity-queue-core.js';

describe('legacy activity storage', () => {
  it('preserves old data on startup and clears only the queue during logout', async () => {
    const db = new DatabaseSync(':memory:');
    onTestFinished(() => db.close());
    db.exec(`CREATE TABLE activity_queue (
      id TEXT PRIMARY KEY, movement_type TEXT, created_at TEXT, status TEXT
    );
    INSERT INTO activity_queue VALUES ('legacy', 'run', '2026-08-27', 'ready');
    PRAGMA user_version = 3;`);
    const queue = createActivityQueue({
      async execAsync(sql) {
        db.exec(sql);
      },
      async runAsync(sql, ...params) {
        return { changes: Number(db.prepare(sql).run(...(params as never[])).changes) };
      },
      async getAllAsync<T>(sql: string, ...params: unknown[]) {
        return db.prepare(sql).all(...(params as never[])) as T[];
      }
    });
    const rows = () => db.prepare('SELECT id FROM activity_queue').all();
    await queue.initialize();
    expect(db.prepare('PRAGMA user_version').get()?.user_version).toBe(4);
    expect(rows()).toEqual([{ id: 'legacy' }]);
    await queue.beginLogout('owner');
    await queue.clear();
    await queue.initialize();
    expect(rows()).toEqual([]);
    expect(await queue.pendingLogout()).toEqual({ clearAccountId: 'owner' });
    await queue.completeLogout();
    expect(await queue.pendingLogout()).toBeUndefined();
  });
});
