-- Indexes for the foreign keys a deleted run or claim is looked up by. Without
-- one, PostgreSQL reads the whole referencing table for every row deleted, so
-- erasing a runner's account or runs slowed with everybody else's. Measured on
-- 20,000 claims and 50,000 runs: 50 claims went from 6.3 s to 0.04 s, and 50
-- runs from 4.3 s to 0.05 s. The run log also looks quest completions up by
-- run, once per run it lists.
--
-- Rollback: DROP INDEX IF EXISTS each index named below. No data changes.
--
-- This runs while the previous version still serves. Every lock is taken up
-- front, in the order that code takes them (runs before what they earned;
-- attempts before claims), so the two can't deadlock. If the tables are busy it
-- gives up after ten seconds: the deploy stops, nothing changed, and it can be
-- run again.

SET LOCAL lock_timeout = '10s';
LOCK TABLE activity_submissions, quest_completions, xp_entries, territory_claim_attempts,
  territory_claims, territory_claim_takeovers IN SHARE MODE;

CREATE INDEX IF NOT EXISTS quest_completions_activity_idx
  ON quest_completions (activity_submission_id) WHERE activity_submission_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS xp_entries_activity_idx
  ON xp_entries (activity_id) WHERE activity_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS activity_submissions_ghost_claim_idx
  ON activity_submissions (ghost_claim_id) WHERE ghost_claim_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS territory_claims_parent_claim_idx
  ON territory_claims (parent_claim_id) WHERE parent_claim_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS territory_claims_released_to_claim_idx
  ON territory_claims (released_to_claim_id) WHERE released_to_claim_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS territory_claim_takeovers_taken_claim_idx
  ON territory_claim_takeovers (taken_claim_id) WHERE taken_claim_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS territory_claim_takeovers_taken_by_claim_idx
  ON territory_claim_takeovers (taken_by_claim_id) WHERE taken_by_claim_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS territory_claim_attempts_defending_claim_idx
  ON territory_claim_attempts (defending_claim_id) WHERE defending_claim_id IS NOT NULL;
