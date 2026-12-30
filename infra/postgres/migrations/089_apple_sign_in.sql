-- Sign in with Apple (ADR-0032). Same table and rules as Google (066): an Apple
-- account is linked by Apple's stable subject id (`sub`), never by email.
--
-- Apple also requires an app to revoke its tokens when the account is deleted.
-- That needs the refresh token Apple issued at sign-in, so it is kept here
-- sealed with AES-256-GCM under `APPLE_TOKEN_KEY` (IV, tag, ciphertext), never
-- in plain text and never logged. Always NULL for Google, which has nothing
-- to revoke. The row still cascades with the account (ADR-0012); erasure
-- first copies the sealed token into an `apple.revoke` outbox job.
--
-- Safe before the new API rolls out: the older one only writes 'google' rows.
--
-- Rollback: redeploy the API from before this migration; delete the 'apple'
-- rows (those runners sign in with a password reset by email); drop the
-- column and restore CHECK (provider IN ('google')).

ALTER TABLE account_identities DROP CONSTRAINT IF EXISTS account_identities_provider_check;
ALTER TABLE account_identities ADD CONSTRAINT account_identities_provider_check
  CHECK (provider IN ('google', 'apple'));

ALTER TABLE account_identities ADD COLUMN IF NOT EXISTS sealed_refresh_token bytea;
ALTER TABLE account_identities DROP CONSTRAINT IF EXISTS account_identities_token_is_apple;
ALTER TABLE account_identities ADD CONSTRAINT account_identities_token_is_apple
  CHECK (sealed_refresh_token IS NULL OR provider = 'apple');
