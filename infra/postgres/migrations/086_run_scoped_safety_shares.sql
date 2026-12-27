-- ADR-0026. Existing shares cannot identify their recording. End them on
-- upgrade and erase their tiles. Rollback requires dropping both triggers,
-- functions, the index and the recording_id column. Erasure is irreversible.
SET LOCAL lock_timeout = '10s';
LOCK TABLE activity_submissions IN SHARE ROW EXCLUSIVE MODE;
ALTER TABLE safety_share_sessions ADD COLUMN IF NOT EXISTS recording_id uuid;
CREATE INDEX IF NOT EXISTS safety_shares_by_recording
  ON safety_share_sessions (account_id, recording_id) WHERE status = 'active';

UPDATE safety_share_sessions SET status = 'revoked', revoked_at = now()
WHERE status = 'active' AND recording_id IS NULL;
DELETE FROM safety_share_updates u USING safety_share_sessions s
WHERE s.id = u.share_session_id AND s.status <> 'active';

-- Prevent an older API instance from creating another unbound share during rollout.
ALTER TABLE safety_share_sessions DROP CONSTRAINT IF EXISTS active_share_requires_recording;
ALTER TABLE safety_share_sessions ADD CONSTRAINT active_share_requires_recording
  CHECK (status <> 'active' OR (recording_id IS NOT NULL AND expires_at <= created_at + interval '60 minutes'));

-- All existing stops (including a block, account removal and worker expiry)
-- remove delivered and still-delayed tiles in the very same transaction.
CREATE OR REPLACE FUNCTION erase_ended_safety_tiles() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM safety_share_updates WHERE share_session_id = NEW.id;
  RETURN NEW;
END;
$$;
CREATE OR REPLACE TRIGGER erase_ended_safety_tiles
AFTER UPDATE OF status ON safety_share_sessions
FOR EACH ROW WHEN (OLD.status = 'active' AND NEW.status <> 'active')
EXECUTE FUNCTION erase_ended_safety_tiles();

-- A phone creates the remote submission only after finishing. This also
-- closes a share if upload reaches us before a queued stop does.
CREATE OR REPLACE FUNCTION close_uploaded_run_shares() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE safety_share_sessions
  SET status = 'revoked', revoked_at = now(), activity_id = NEW.id
  WHERE account_id = NEW.account_id AND status = 'active'
    AND recording_id::text = NEW.idempotency_key;
  RETURN NEW;
END;
$$;
CREATE OR REPLACE TRIGGER close_uploaded_run_shares
AFTER INSERT ON activity_submissions
FOR EACH ROW WHEN (NEW.source = 'phone')
EXECUTE FUNCTION close_uploaded_run_shares();
