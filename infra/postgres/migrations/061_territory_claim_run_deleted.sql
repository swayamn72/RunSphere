-- A claim whose run was deleted is released, and its ghost is removed (B26, ADR-0011 amendment).
--
-- Deleting a run removed its points and route but left the ground it claimed
-- on the public map and its trimmed ghost trace raceable by rivals. Claims
-- are never deleted (ADR-0011), so the claim is *released* with a reason of
-- its own: "the run behind it was deleted" is a different fact from "a faster
-- loop took it" or "the month ended", and a territory's history has to be
-- able to tell them apart, the same reason `037` added `season_expired_at`.
-- The ghost trace is deleted outright: it is the runner's route, and deleting
-- the run is the runner asking for that route to be gone.
--
-- Also releases claims, and deletes ghosts, of runs already deleted before
-- this migration, so the fix covers them too.
--
-- Rollback: claims released here cannot be made live again by a rollback (a
-- faster loop may have claimed the ground since), and deleted ghosts are
-- gone. To remove the schema change: set run_deleted_at to NULL and
-- season_expired_at to released_at on those rows (recording them as
-- season-ended), restore the `037` constraint, then DROP COLUMN run_deleted_at.

ALTER TABLE territory_claims
  ADD COLUMN IF NOT EXISTS run_deleted_at timestamptz;

ALTER TABLE territory_claims
  DROP CONSTRAINT IF EXISTS territory_claims_release_has_a_reason;

UPDATE territory_claims claim
SET released_at = now(), run_deleted_at = now()
FROM activity_submissions submission
WHERE submission.id = claim.activity_id
  AND submission.deleted_at IS NOT NULL
  AND claim.released_at IS NULL;

DELETE FROM territory_claim_ghost_traces ghost
USING territory_claims claim, activity_submissions submission
WHERE ghost.claim_id = claim.id
  AND submission.id = claim.activity_id
  AND submission.deleted_at IS NOT NULL;

ALTER TABLE territory_claims
  ADD CONSTRAINT territory_claims_release_has_a_reason CHECK (
    -- Live.
    (released_at IS NULL AND released_to_claim_id IS NULL AND season_expired_at IS NULL
      AND run_deleted_at IS NULL)
    -- Taken by a faster loop.
    OR (released_at IS NOT NULL AND released_to_claim_id IS NOT NULL
        AND season_expired_at IS NULL AND run_deleted_at IS NULL)
    -- The month ended under it.
    OR (released_at IS NOT NULL AND released_to_claim_id IS NULL
        AND season_expired_at IS NOT NULL AND run_deleted_at IS NULL)
    -- The run behind it was deleted.
    OR (released_at IS NOT NULL AND released_to_claim_id IS NULL
        AND season_expired_at IS NULL AND run_deleted_at IS NOT NULL)
  );
