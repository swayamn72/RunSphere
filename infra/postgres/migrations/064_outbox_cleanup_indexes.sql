-- Indexes for outbox cleanup and lookups by aggregate (B33).
--
-- Processed outbox events were never removed, so the table grew with every
-- run, notification and email. The worker's `outbox_prune` job now deletes
-- events processed more than 30 days ago; `outbox_events_processed_idx` keeps
-- that sweep an index read. Failed and pending events are never pruned.
--
-- Deleting a run and erasing an account look events up by `aggregate_id`
-- (`activity-routes.ts`, `worker.ts` `eraseAccount`), and the challenge
-- enqueue checks for an existing event per challenge; without an index each
-- of those scanned the whole table.
--
-- Rollback: DROP INDEX IF EXISTS outbox_events_aggregate_idx;
--           DROP INDEX IF EXISTS outbox_events_processed_idx;
-- (the worker's prune still works without them, more slowly).

CREATE INDEX IF NOT EXISTS outbox_events_aggregate_idx
  ON outbox_events (aggregate_id);

CREATE INDEX IF NOT EXISTS outbox_events_processed_idx
  ON outbox_events (processed_at)
  WHERE processed_at IS NOT NULL;
