-- A refresh token replaced by a retry inside the reuse window (M1.2).
--
-- A client whose refresh response was lost retries with the token it already
-- spent, and gets a new one. That used to leave the successor issued by the
-- first use alive too, so a copied token replayed inside the window forked the
-- session: two working token chains, and reuse detection never fired. Now the
-- retry marks that unused successor superseded, and presenting a superseded
-- token revokes the session, the same as any other reuse.
--
-- Rollback: ALTER TABLE refresh_tokens DROP COLUMN superseded_at; and redeploy
-- the API from before this migration.

ALTER TABLE refresh_tokens ADD COLUMN IF NOT EXISTS superseded_at timestamptz;
