-- Count raw GPS retention from upload creation, including incomplete uploads.
-- Rollback: no automatic rollback; extending a retention deadline would retain
-- location data beyond the period already promised to runners.
UPDATE activity_submissions
SET raw_trace_retention_until = created_at + interval '30 days'
WHERE raw_trace_retention_until > created_at + interval '30 days';

UPDATE raw_trace_objects object
SET retention_until = submission.raw_trace_retention_until
FROM activity_submissions submission
WHERE object.activity_id = submission.id
  AND object.purged_at IS NULL
  AND object.retention_until > submission.raw_trace_retention_until;
