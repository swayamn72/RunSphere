-- A safety contact is bound to the account that accepted it, not to an email
-- address. Reads used to find the contact by matching `safety_contacts.email`
-- against `accounts.email` on every request, so a contact who changed their
-- address silently lost the share, and whoever verified that address next on
-- another account inherited it: a live location feed, handed to a stranger.
--
-- `contact_account_id` is set when the invitation is accepted, and every read
-- of a share joins on it. The email stays as the invitation's address (what the
-- owner typed, and what acceptance checks). Existing accepted contacts are bound
-- to the account that holds their address today, which is who reads them now.
--
-- SET NULL rather than CASCADE: the owner's contact list keeps the row when the
-- contact's account is erased, and a NULL binding reads as nobody.
--
-- Rollback: DROP INDEX safety_contacts_contact_account_idx; ALTER TABLE
-- safety_contacts DROP COLUMN contact_account_id; and redeploy the API from
-- before this migration (which matches by email again).

ALTER TABLE safety_contacts
  ADD COLUMN IF NOT EXISTS contact_account_id uuid REFERENCES accounts(id) ON DELETE SET NULL;

UPDATE safety_contacts safety_contact
SET contact_account_id = account.id
FROM accounts account
WHERE safety_contact.status = 'accepted'
  AND safety_contact.contact_account_id IS NULL
  AND lower(account.email) = lower(safety_contact.email)
  AND account.deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS safety_contacts_contact_account_idx
  ON safety_contacts (contact_account_id)
  WHERE contact_account_id IS NOT NULL;
