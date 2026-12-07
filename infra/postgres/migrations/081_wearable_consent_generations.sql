-- Bind every queued import to the exact grant that authorised it, and keep a
-- short-lived, sealed sign-in result until the authenticated app confirms it.
--
-- Rollback: disable wearable routes first, then drop wearable_connect_completions
-- and grant_id. Do not roll back while import jobs for a replaced grant exist.

ALTER TABLE wearable_connections
  ADD COLUMN IF NOT EXISTS grant_id uuid NOT NULL DEFAULT gen_random_uuid();

-- Never silently acknowledge an event produced before it carried its consent
-- generation. Operators must pause producers and drain that queue on the
-- pre-081 deployment; assigning today's grant would authorise a replacement.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM outbox_events
    WHERE topic = 'wearable.import' AND processed_at IS NULL
      AND NOT (payload ? 'grantId')
  ) THEN
    RAISE EXCEPTION 'cannot apply 081 while legacy wearable.import events remain; pause producers and drain them first';
  END IF;
END $$;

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
