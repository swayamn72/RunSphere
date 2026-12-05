-- Connections to watch brands' clouds (ADR-0020, plan phases 3 and 4).
--
-- A runner connects a brand (Polar, Garmin, …) by signing in to it; the
-- brand's tokens for that runner are kept here, encrypted with AES-256-GCM
-- under `WEARABLE_TOKEN_KEY` (decision 7): `tokens` is the IV, the tag and the
-- ciphertext of a small JSON document, never plain text and never logged.
-- Health Connect isn't here: its permission lives on the phone.
--
-- Disconnecting deletes the row, so revoked tokens are gone at once rather
-- than kept with a "revoked" mark (decision 7). One brand account belongs to
-- one TURFR account at a time, so the brand's notices about a new run always
-- reach exactly one runner. Rows go with the account (ADR-0012).
--
-- `wearable_connect_states` holds a sign-in in progress for about ten
-- minutes: the SHA-256 of the random `state` sent to the brand (never the
-- state itself) and, for brands that use PKCE, the encrypted verifier. A
-- state is used once; expired ones are cleared as new sign-ins start.
--
-- Rollback: DROP TABLE wearable_connect_states, wearable_connections; and
-- redeploy the API from before this migration. Stored brand tokens are lost,
-- so runners connect again.

CREATE TABLE IF NOT EXISTS wearable_connections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  provider text NOT NULL
    CHECK (provider IN ('garmin', 'polar', 'coros', 'suunto', 'wahoo')),
  provider_user_id text NOT NULL
    CHECK (char_length(provider_user_id) BETWEEN 1 AND 200),
  tokens bytea NOT NULL,
  scopes text[] NOT NULL DEFAULT '{}',
  connected_at timestamptz NOT NULL DEFAULT now(),
  last_synced_at timestamptz,
  last_error text CHECK (last_error IS NULL OR char_length(last_error) <= 500),
  CONSTRAINT wearable_connections_account_provider_key UNIQUE (account_id, provider)
);

CREATE UNIQUE INDEX IF NOT EXISTS wearable_connections_provider_user_idx
  ON wearable_connections (provider, provider_user_id);

CREATE TABLE IF NOT EXISTS wearable_connect_states (
  state_hash text PRIMARY KEY CHECK (char_length(state_hash) = 64),
  account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  provider text NOT NULL
    CHECK (provider IN ('garmin', 'polar', 'coros', 'suunto', 'wahoo')),
  code_verifier bytea,
  expires_at timestamptz NOT NULL
);

CREATE INDEX IF NOT EXISTS wearable_connect_states_expires_idx
  ON wearable_connect_states (expires_at);
