-- A public deletion request names the account it was made for, not only the
-- address (B53). Confirmation used to look up whoever held the address at
-- confirmation time, so an address that moved to another account in between
-- deleted that account instead. Requests from before this have no account and
-- are refused at confirmation; they expire within a day and can be made again.
-- Numbered 073 because 070-072 are taken on feat/wearables.
-- Rollback: drop public_deletion_requests.account_id after deploying an API
-- that no longer reads or writes it.
ALTER TABLE public_deletion_requests
  ADD COLUMN IF NOT EXISTS account_id uuid REFERENCES accounts(id) ON DELETE CASCADE;
