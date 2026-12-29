-- An unsubscribe link for every campaign email, not only the first.
--
-- `email_unsubscribe_tokens` keeps one token per account, stored hashed. The
-- worker could only build the link when it minted that token, so every later
-- campaign (and a retry of a failed first send) went out with no one-click
-- unsubscribe. A hash can't be turned back into a link, and rotating the token
-- would break links already sent, so each send now mints its own token here.
-- Old links keep working: the API checks both tables.
--
-- Rows go with the account (ON DELETE CASCADE), like the tokens table.
--
-- Rollback: DROP TABLE email_unsubscribe_links. Links in mail already sent
-- would stop working, so only do that before any campaign has gone out.
CREATE TABLE IF NOT EXISTS email_unsubscribe_links (
  token_hash text PRIMARY KEY CHECK (token_hash ~ '^[a-f0-9]{64}$'),
  account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  campaign_id uuid REFERENCES email_campaigns(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz
);

CREATE INDEX IF NOT EXISTS email_unsubscribe_links_account_idx
  ON email_unsubscribe_links (account_id);
