import type { RecorderDatabase } from './activity-recorder-core';
import type { MobileApiClient } from './api-client';

// Kept in the encrypted recorder. A recording takes its reservation on the
// same SQLite write that starts it. A stop survives a crash, even if discard
// removes the recording itself. No positions or contact details live here.
export const safetyShareSchema = `
  CREATE TABLE IF NOT EXISTS safety_share_actions (
    account_id TEXT NOT NULL,
    id TEXT NOT NULL,
    action TEXT NOT NULL CHECK (action IN ('ready', 'recording', 'stop-run', 'stop-share')),
    PRIMARY KEY (account_id, id)
  );
  CREATE UNIQUE INDEX IF NOT EXISTS one_next_safety_run
    ON safety_share_actions(account_id) WHERE action = 'ready';
  CREATE TRIGGER IF NOT EXISTS safety_run_start AFTER INSERT ON recorded_activities
  WHEN NEW.state = 'active'
  BEGIN
    UPDATE safety_share_actions
       SET action = CASE WHEN id = NEW.id THEN 'recording' ELSE 'stop-run' END
     WHERE account_id = NEW.account_id AND action = 'ready';
  END;
  CREATE TRIGGER IF NOT EXISTS safety_run_end AFTER UPDATE OF state ON recorded_activities
  WHEN OLD.state IN ('active','paused','resumed') AND NEW.state NOT IN ('active','paused','resumed')
  BEGIN
    UPDATE safety_share_actions SET action = 'stop-run'
     WHERE account_id = NEW.account_id AND id = NEW.id AND action = 'recording';
  END;
  CREATE TRIGGER IF NOT EXISTS safety_run_remove AFTER DELETE ON recorded_activities
  BEGIN
    UPDATE safety_share_actions SET action = 'stop-run'
     WHERE account_id = OLD.account_id AND id = OLD.id AND action = 'recording';
  END;
`;

type StopApi = Pick<MobileApiClient, 'stopSafetyRecording' | 'stopSafetyShare'>;

export const createSafetyShareStore = (db: RecorderDatabase) => {
  const nextRecordingId = async (account: string) =>
    (
      await db.getFirstAsync<{ id: string }>(
        "SELECT id FROM safety_share_actions WHERE account_id = ? AND action = 'ready'",
        account
      )
    )?.id;

  const pending = (account: string) =>
    db.getAllAsync<{ id: string; action: 'stop-run' | 'stop-share' }>(
      "SELECT id, action FROM safety_share_actions WHERE account_id = ? AND action IN ('stop-run','stop-share')",
      account
    );

  return {
    nextRecordingId,
    async hasRecording(account: string, recording: string): Promise<boolean> {
      return Boolean(
        await db.getFirstAsync<{ id: string }>(
          "SELECT id FROM safety_share_actions WHERE account_id = ? AND id = ? AND action = 'recording'",
          account,
          recording
        )
      );
    },
    async reserve(account: string, candidate: string): Promise<string> {
      // Several contacts chosen before the same run share one reservation.
      await db.runAsync(
        "INSERT OR IGNORE INTO safety_share_actions (account_id, id, action) VALUES (?, ?, 'ready')",
        account,
        candidate
      );
      const id = await nextRecordingId(account);
      if (!id) throw new Error('The run has already started.');
      return id;
    },
    async stopShare(account: string, shareId: string) {
      await db.runAsync(
        "INSERT OR IGNORE INTO safety_share_actions (account_id, id, action) VALUES (?, ?, 'stop-share')",
        account,
        shareId
      );
    },
    async suppressed(account: string) {
      return new Set((await pending(account)).map(({ id }) => id));
    },
    async clearAccount(account: string) {
      await db.runAsync(
        "UPDATE safety_share_actions SET action = 'stop-run' WHERE account_id = ? AND action IN ('ready','recording')",
        account
      );
    },
    /** Only acknowledge successful stops. A later sign-in can retry the same IDs. */
    async flush(account: string, api: StopApi): Promise<boolean> {
      try {
        await Promise.all(
          (await pending(account)).map(async ({ id, action }) => {
            if (action === 'stop-run') await api.stopSafetyRecording(id, account);
            else await api.stopSafetyShare(id, account);
            await db.runAsync(
              'DELETE FROM safety_share_actions WHERE account_id = ? AND id = ? AND action = ?',
              account,
              id,
              action
            );
          })
        );
        return true;
      } catch {
        return false;
      }
    }
  };
};
