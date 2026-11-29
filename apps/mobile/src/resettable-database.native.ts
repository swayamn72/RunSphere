import * as SQLite from 'expo-sqlite';
import type { RecorderDatabase } from './activity-recorder-core';
import { prepareEncryptedDatabase } from './encrypted-sqlite.native';

/**
 * One encrypted database that can be thrown away and started again while the
 * app runs. The recorder and the queue keep the same `database` object; only
 * the handle behind it changes.
 *
 * `erase` is for a file this phone's key can't open: an iPhone restored from a
 * backup gets the database without its Keychain key, and nothing can ever read
 * it. Only a runner's own confirmation calls it.
 */
export const openResettableDatabase = (name: string, keyName: string) => {
  let handle = SQLite.openDatabaseSync(name);
  const database: RecorderDatabase = {
    execAsync: (sql) => handle.execAsync(sql),
    runAsync: (sql, ...params) =>
      handle.runAsync(sql, ...(params as SQLite.SQLiteVariadicBindParams)),
    getFirstAsync: <T>(sql: string, ...params: unknown[]) =>
      handle.getFirstAsync<T>(sql, ...(params as SQLite.SQLiteVariadicBindParams)),
    getAllAsync: <T>(sql: string, ...params: unknown[]) =>
      handle.getAllAsync<T>(sql, ...(params as SQLite.SQLiteVariadicBindParams))
  };
  return {
    database,
    prepare: (): Promise<void> => prepareEncryptedDatabase(database, keyName),
    async erase(): Promise<void> {
      // A handle that never opened properly may refuse to close; the file still goes.
      await handle.closeAsync().catch(() => undefined);
      await SQLite.deleteDatabaseAsync(name);
      handle = SQLite.openDatabaseSync(name);
    }
  };
};
