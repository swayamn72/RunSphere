-- Uploads that never finished (B25).
--
-- The worker's `abandoned_upload_expiry` job removes the points of any upload
-- still `received` 30 days after it began, so the 30-day raw-trace promise
-- holds for unfinished uploads too. It runs every maintenance sweep. Almost
-- every upload finishes within minutes, so a partial index over only the
-- unfinished ones stays tiny and keeps that sweep an index read however large
-- `activity_submissions` grows.
--
-- Rollback: DROP INDEX IF EXISTS activity_submissions_unfinished_created_idx;
-- the job still works without it, as a sequential scan.

CREATE INDEX IF NOT EXISTS activity_submissions_unfinished_created_idx
  ON activity_submissions (created_at)
  WHERE status = 'received' AND deleted_at IS NULL;
