-- One import job per run a watch brand tells TURFR about (ADR-0020 step 5b).
--
-- A brand's webhook (Polar's, first) says "this runner has a new run" and the
-- API queues a `wearable.import` job; the worker fetches the run's file and
-- stores it. Brands resend a notice they think was missed, so the job's
-- `aggregate_id` is a UUID named by the connection and the brand's run id,
-- and this index keeps a resent notice from queueing the work twice. The run
-- itself is deduplicated again when stored (`source_activity_id`).
--
-- Rollback: DROP INDEX outbox_events_wearable_import_once_idx; and redeploy
-- the API and worker from before this migration.

CREATE UNIQUE INDEX IF NOT EXISTS outbox_events_wearable_import_once_idx
  ON outbox_events (topic, aggregate_id) WHERE topic = 'wearable.import';
