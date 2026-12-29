-- Persist per-device push outcomes. A notification's bounded device pages
-- retain terminal sends and record a transient failure's delivery round, so
-- every address gets one try before that round consumes an outbox retry.
-- Rollback: DROP TABLE IF EXISTS push_dispatch_device_outcomes.

CREATE TABLE IF NOT EXISTS push_dispatch_device_outcomes (
  notification_id uuid NOT NULL REFERENCES notification_inbox(id) ON DELETE CASCADE,
  device_id uuid NOT NULL REFERENCES push_devices(id) ON DELETE CASCADE,
  outcome text NOT NULL CHECK (outcome IN ('sent', 'unregistered', 'failed')),
  attempted_round integer NOT NULL DEFAULT 0 CHECK (attempted_round >= 0),
  recorded_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (notification_id, device_id)
);
