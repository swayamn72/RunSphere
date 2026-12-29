-- Runs read from Apple Health on iPhone (ADR-0020), beside Health Connect on
-- Android. Only the list of allowed sources grows; what such a run may do is
-- decided in code (`runSourceRules`), the same as every other synced run.
--
-- 086 is taken by the ML branch (PR #20); the runner applies files by name, so
-- the gap is harmless whichever merges first.
--
-- Rollback: delete or relabel runs with source 'apple_health', then DROP
-- CONSTRAINT activity_submissions_source_check and add it back as in 070.

ALTER TABLE activity_submissions DROP CONSTRAINT IF EXISTS activity_submissions_source_check;
ALTER TABLE activity_submissions ADD CONSTRAINT activity_submissions_source_check
  CHECK (source IN ('phone', 'file', 'health_connect', 'apple_health', 'garmin', 'polar', 'coros', 'suunto', 'wahoo'));
