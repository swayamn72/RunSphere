-- An erased account's Turf records retain their measurements, not its name.
-- Rollback: no automatic rollback; erased names must not be restored.
UPDATE territory_claim_hall_of_fame
SET display_name = 'Deleted runner'
WHERE account_id IS NULL AND display_name <> 'Deleted runner';
