-- Where a run came from, and when it actually happened (ADR-0020).
--
-- Until now every run was recorded by the phone app. Runs can now also come
-- from a file (GPX, TCX, FIT) and later from Health Connect and watch brands'
-- clouds. `source` says which; what a run may do (XP, claims, quests) follows
-- from it in code (`runSourceRules` in packages/domain), so a policy change
-- never needs a data migration. Every existing run is a phone run.
--
-- `source_activity_id` is the source's own id for the run (a file's SHA-256,
-- a provider's activity id), unique per account and source among runs not
-- deleted, so a re-sent file or a repeated webhook can't make a second copy,
-- while a run the runner deleted can be imported again.
--
-- `run_started_at` / `run_ended_at` are the first and last recorded point,
-- written when the worker derives a run. They let the worker see that a
-- watch's copy and the phone's copy are the same run, and let XP count an
-- imported run in the week it was run rather than the week it was uploaded.
-- Runs derived before this migration have none and are never compared.
--
-- Rollback: DROP INDEX activity_submissions_source_activity_idx,
-- activity_submissions_account_run_time_idx; ALTER TABLE activity_submissions
-- DROP CONSTRAINT activity_submissions_source_check, DROP COLUMN source,
-- source_activity_id, source_device, run_started_at, run_ended_at; and redeploy
-- the API and worker from before this migration.

ALTER TABLE activity_submissions
  ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT 'phone',
  ADD COLUMN IF NOT EXISTS source_activity_id text
    CHECK (source_activity_id IS NULL OR char_length(source_activity_id) BETWEEN 1 AND 200),
  ADD COLUMN IF NOT EXISTS source_device text
    CHECK (source_device IS NULL OR char_length(source_device) BETWEEN 1 AND 80),
  ADD COLUMN IF NOT EXISTS run_started_at timestamptz,
  ADD COLUMN IF NOT EXISTS run_ended_at timestamptz;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'activity_submissions_source_check'
  ) THEN
    ALTER TABLE activity_submissions ADD CONSTRAINT activity_submissions_source_check
      CHECK (source IN ('phone', 'file', 'health_connect', 'garmin', 'polar', 'coros', 'suunto', 'wahoo'));
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS activity_submissions_source_activity_idx
  ON activity_submissions (account_id, source, source_activity_id)
  WHERE source_activity_id IS NOT NULL AND deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS activity_submissions_account_run_time_idx
  ON activity_submissions (account_id, run_started_at)
  WHERE run_started_at IS NOT NULL;
