-- Sign in with Google (ADR-0018). A Google account is linked to a RunSphere
-- account by Google's stable subject id (`sub`), never by email: an address
-- can change hands, the subject cannot.
--
-- A runner who signs up with Google has no password, so `password_hash`
-- becomes nullable. Every reader handles NULL explicitly: login answers it like
-- a wrong password (after the same argon2 cost), and in-app deletion takes a
-- fresh Google sign-in instead. A password reset adds one.
--
-- `account_identities` cascades with the account, so erasure (ADR-0012,
-- `convergeAccountDeletion` deletes the account row) removes the link too.
--
-- Rollback: DROP TABLE account_identities; then, only once every account has a
-- password (set one for each Google-only account through a reset, or erase
-- them), ALTER TABLE accounts ALTER COLUMN password_hash SET NOT NULL.

CREATE TABLE IF NOT EXISTS account_identities (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  provider text NOT NULL CHECK (provider IN ('google')),
  provider_subject text NOT NULL CHECK (length(provider_subject) BETWEEN 1 AND 255),
  linked_at timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT account_identities_provider_subject_unique UNIQUE (provider, provider_subject),
  -- One Google account per RunSphere account keeps "which Google account is
  -- this?" a single answer on the deletion screen.
  CONSTRAINT account_identities_account_provider_unique UNIQUE (account_id, provider)
);

ALTER TABLE accounts ALTER COLUMN password_hash DROP NOT NULL;
