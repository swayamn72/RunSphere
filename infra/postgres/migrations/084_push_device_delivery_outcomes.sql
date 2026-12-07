-- Persist per-device terminal push outcomes. A notification's outbox event can
-- be retried after one phone accepted it and another timed out; retaining the
-- successful outcome prevents retrying the first phone while the second stays
-- eligible. Rollback: DROP TABLE IF EXISTS push_dispatch_device_outcomes.

CREATE TABLE IF NOT EXISTS push_dispatch_device_outcomes (
  notification_id uuid NOT NULL REFERENCES notification_inbox(id) ON DELETE CASCADE,
  device_id uuid NOT NULL REFERENCES push_devices(id) ON DELETE CASCADE,
  outcome text NOT NULL CHECK (outcome IN ('sent', 'unregistered')),
  recorded_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (notification_id, device_id)
);
