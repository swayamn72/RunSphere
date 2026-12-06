-- Reconcile activity XP for existing imports in closed
-- weeks (ADR-0020). The worker keeps previous grants and adds only the
-- uncaptured part of each week's capped total.
-- Rollback: remove unprocessed progression.late_import events. Grants already
-- awarded remain in the ledger.

INSERT INTO outbox_events (topic, aggregate_id, payload)
SELECT 'progression.late_import', submission.id, '{}'::jsonb
FROM activity_submissions submission
WHERE submission.source <> 'phone'
  AND submission.status = 'derived'
  AND submission.deleted_at IS NULL
  AND submission.run_started_at <
    (date_trunc('week', now() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata')
  AND NOT EXISTS (
    SELECT 1 FROM outbox_events event
    WHERE event.topic = 'progression.late_import' AND event.aggregate_id = submission.id
  );
