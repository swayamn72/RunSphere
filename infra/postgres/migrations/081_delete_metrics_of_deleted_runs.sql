-- Remove the metrics of runs the runner already deleted.
--
-- Deleting a run is a soft delete: the submission row stays, and
-- `activity_metrics` only cascades when that row is removed. Splits, pace and
-- heart rate (ADR-0020) were therefore kept for every deleted run, including
-- runs deleted along with a disconnected source. Deleting a run now removes its
-- metrics (`deleteRun`); this clears the rows left from before.
--
-- Rollback: none. The runner asked for these runs to be deleted, so the rows
-- must not come back.
DELETE FROM activity_metrics metrics
USING activity_submissions submission
WHERE metrics.activity_id = submission.id
  AND submission.deleted_at IS NOT NULL;
