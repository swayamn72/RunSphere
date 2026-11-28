-- Space out worker retries, and close out runs that could never be checked (B27, B28).
--
-- A failed outbox job went straight back to the queue and was picked up again
-- in the same worker loop, so all five tries were spent within milliseconds
-- and a 30-second provider or database outage failed every job in it for
-- good. `next_attempt_at` holds when a failed job may be tried again; the
-- worker waits 1, 5, 15, then 60 minutes between tries (`worker.ts`
-- `retryDelays`). NULL means "now", which is every job that has not failed.
-- The claim queries' existing partial index (`002` outbox_events_claim_idx)
-- still narrows them to unprocessed jobs, so this adds no index.
--
-- When a run's check failed all five tries, its job was given up but the run
-- stayed `validating`, shown as "checking" forever. The worker now rejects it
-- as `processing_failed` in the same statement; this backfill does the same
-- for runs already stuck that way.
--
-- Rollback: revert the worker first (an older worker ignores the column and
-- retries immediately again), then DROP COLUMN next_attempt_at. Runs rejected
-- here stay rejected; to retry one, set it back to 'validating' and clear its
-- event's failed_at and attempts.

ALTER TABLE outbox_events
  ADD COLUMN IF NOT EXISTS next_attempt_at timestamptz;

UPDATE activity_submissions submission
SET status = 'rejected', rejection_reason = 'processing_failed', processed_at = now(),
  validation_errors = '["This run could not be checked after several tries."]'::jsonb
FROM outbox_events event
WHERE event.topic = 'activity.finalized' AND event.aggregate_id = submission.id
  AND event.failed_at IS NOT NULL AND event.processed_at IS NULL
  AND submission.status = 'validating' AND submission.deleted_at IS NULL;
