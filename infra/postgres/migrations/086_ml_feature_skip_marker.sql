-- Remember which finished runs have nothing the ML feature extractor can use.
--
-- A run with no trace, or a trace with nothing measurable, never gets an
-- `ml_run_features` row, so the extractor read it again every sweep. It takes
-- the oldest 25 first, so 25 such runs stopped extraction for every newer run
-- until the raw traces were purged. The worker now sets this when it skips one.
--
-- A nullable column with no default: no table rewrite and no data change. The
-- lock is held for a moment only; if the table is busy for ten seconds the
-- deploy stops, nothing changed, and it can be run again.
--
-- Rollback: after reverting the worker,
--   ALTER TABLE activity_submissions DROP COLUMN IF EXISTS ml_features_skipped_at;

SET LOCAL lock_timeout = '10s';

ALTER TABLE activity_submissions
  ADD COLUMN IF NOT EXISTS ml_features_skipped_at timestamptz;

COMMENT ON COLUMN activity_submissions.ml_features_skipped_at IS
  'Set when the ML feature extractor found nothing usable in this run, so it is not read again.';
