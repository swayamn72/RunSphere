-- Remove chunks missed by an earlier abandoned-upload cleanup race.
-- Rollback: raw location points cannot be restored after deletion.
DELETE FROM activity_chunks chunk
USING activity_submissions submission
WHERE chunk.activity_id = submission.id
  AND submission.status = 'rejected'
  AND submission.rejection_reason = 'upload_incomplete'
  AND submission.raw_trace_purged_at IS NOT NULL;
