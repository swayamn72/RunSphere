-- One account whose erasure fails no longer blocks everybody else's (B29, ADR-0012).
--
-- The worker erased pending accounts oldest first in one loop, so an erasure
-- that threw stopped the loop. The next sweep began with the same account and
-- failed again, and nobody queued behind it was ever erased. Each account is
-- now erased on its own: a failure is rolled back for that account alone and
-- recorded here, and that account waits before its next try (1, 5, 15, then
-- 60 minutes, then every 60 minutes; erasure is never given up). No error text
-- is stored: a database error can quote the very values being erased.
--
-- Both columns vanish with the row once erasure succeeds.
--
-- Rollback: revert the worker, then
--   ALTER TABLE accounts DROP COLUMN erasure_attempts, DROP COLUMN erasure_next_attempt_at;

ALTER TABLE accounts
  ADD COLUMN IF NOT EXISTS erasure_attempts integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS erasure_next_attempt_at timestamptz;
