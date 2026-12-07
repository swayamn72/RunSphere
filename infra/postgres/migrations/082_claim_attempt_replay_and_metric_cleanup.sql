-- Make failed territory-claim retries idempotent and remove retained metrics.
--
-- A run can contest several claims, but it must record each defending claim at
-- most once. Earlier rows predate the challenger activity reference and remain
-- valid history. Soft-deleted runs and duplicate copies retain their submission
-- rows, so their metrics do not cascade and need this one-time cleanup.
--
-- Rollback: leave the nullable reference and unique partial index in place;
-- reintroducing retained health metrics or replayable battles is unsafe.

ALTER TABLE territory_claim_attempts
  ADD COLUMN IF NOT EXISTS challenger_activity_id uuid
    REFERENCES activity_submissions(id) ON DELETE SET NULL;

CREATE UNIQUE INDEX IF NOT EXISTS territory_claim_attempts_challenger_defender_once
  ON territory_claim_attempts (challenger_activity_id, defending_claim_id)
  WHERE challenger_activity_id IS NOT NULL;

DELETE FROM activity_metrics metrics
USING activity_submissions submission
WHERE metrics.activity_id = submission.id
  AND (
    submission.deleted_at IS NOT NULL
    OR (submission.status = 'rejected' AND submission.rejection_reason = 'duplicate')
  );
