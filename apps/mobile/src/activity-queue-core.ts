export const ACTIVITY_QUEUE_SCHEMA_VERSION = 4;

export interface ActivityQueueDatabase {
  execAsync(sql: string): Promise<void>;
  runAsync(sql: string, ...params: unknown[]): Promise<{ changes: number }>;
  getAllAsync<T>(sql: string, ...params: unknown[]): Promise<T[]>;
}

export const activityQueueSchema = `
  CREATE TABLE IF NOT EXISTS activity_queue (
    id TEXT PRIMARY KEY NOT NULL,
    movement_type TEXT NOT NULL CHECK (movement_type = 'run'),
    created_at TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status = 'ready')
  );
  CREATE TABLE IF NOT EXISTS pending_logout (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    clear_account_id TEXT
  );
  PRAGMA user_version = ${ACTIVITY_QUEUE_SCHEMA_VERSION};
`;

export const createActivityQueue = (database: ActivityQueueDatabase) => ({
  async initialize(): Promise<void> {
    await database.execAsync(activityQueueSchema);
  },

  // A null account means automatic expiry. Keep the account's local runs.
  // This row must survive clearing the queue and a failed SecureStore write.
  async beginLogout(clearAccountId: string | null): Promise<void> {
    await database.runAsync(
      'INSERT OR REPLACE INTO pending_logout (id, clear_account_id) VALUES (1, ?)',
      clearAccountId
    );
  },
  async pendingLogout() {
    const rows = await database.getAllAsync<{ clearAccountId: string | null }>(
      'SELECT clear_account_id AS clearAccountId FROM pending_logout WHERE id = 1'
    );
    return rows[0];
  },
  async completeLogout(): Promise<void> {
    await database.runAsync('DELETE FROM pending_logout WHERE id = 1');
  },

  // Clear metadata left by older clients on logout. Uploads now come from
  // the recorder and never write here.
  async clear(): Promise<void> {
    await database.runAsync('DELETE FROM activity_queue');
  }
});

export type ActivityQueue = ReturnType<typeof createActivityQueue>;
