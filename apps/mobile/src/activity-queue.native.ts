import { createActivityQueue } from './activity-queue-core';
import { openResettableDatabase } from './resettable-database.native';

const store = openResettableDatabase(
  'runsphere-activity-queue.db',
  'runsphere.activity-queue.sqlcipher-key.v1'
);
const queue = createActivityQueue(store.database);

/** Logout marker and legacy queue protected by its own Keystore/Keychain-backed SQLCipher key. */
let initialization: Promise<void> | undefined;

export const activityQueue = {
  ...queue,
  initialize(): Promise<void> {
    initialization ??= store
      .prepare()
      .then(() => queue.initialize())
      .catch((error: unknown) => {
        initialization = undefined;
        throw error;
      });
    return initialization;
  },
  async eraseLocalData(): Promise<void> {
    await store.erase();
    initialization = undefined;
  }
};
