import { createActivityRecorder } from './activity-recorder-core';
import { openResettableDatabase } from './resettable-database.native';

const store = openResettableDatabase(
  'runsphere-activities.db',
  'runsphere.activities.sqlcipher-key.v1'
);
const recorder = createActivityRecorder(store.database);

/**
 * The activity key stays in Keystore/Keychain-backed SecureStore, never in SQLite or app config.
 * Legacy scope re-keying is an in-place row update and must run before any future database copy.
 */
let initialization: Promise<void> | undefined;

export const activityRecorder = {
  ...recorder,
  initialize(): Promise<void> {
    initialization ??= store
      .prepare()
      .then(() => recorder.initialize())
      .catch((error: unknown) => {
        initialization = undefined;
        throw error;
      });
    return initialization;
  },
  /** Deletes runs saved only on this phone; see `resettable-database.native.ts`. */
  async eraseLocalData(): Promise<void> {
    await store.erase();
    initialization = undefined;
  }
};
