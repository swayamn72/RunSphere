-- Bind every queued import to the exact grant that authorised it, and keep a
-- short-lived, sealed sign-in result until the authenticated app confirms it.
--
-- Rollback: disable wearable routes first, then drop wearable_connect_completions
-- and grant_id. Do not roll back while import jobs for a replaced grant exist.

ALTER TABLE wearable_connections
  ADD COLUMN IF NOT EXISTS grant_id uuid NOT NULL DEFAULT gen_random_uuid();

CREATE TABLE IF NOT EXISTS wearable_connect_completions (
  handle_hash text PRIMARY KEY CHECK (char_length(handle_hash) = 64),
  account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  provider text NOT NULL
    CHECK (provider IN ('garmin', 'polar', 'coros', 'suunto', 'wahoo')),
  result text NOT NULL
    CHECK (result IN ('connected', 'denied', 'consent', 'expired', 'failed')),
  provider_user_id text,
  tokens bytea,
  scopes text[] NOT NULL DEFAULT '{}',
  expires_at timestamptz NOT NULL,
  CHECK (
    (result = 'connected' AND provider_user_id IS NOT NULL AND tokens IS NOT NULL)
    OR (result <> 'connected' AND provider_user_id IS NULL AND tokens IS NULL)
  )
);

CREATE INDEX IF NOT EXISTS wearable_connect_completions_expires_idx
  ON wearable_connect_completions (expires_at);
