-- Two indexes for reads that had none.
--
-- The cluster map (`GET /v1/territory/claims/clusters`) filters live claims by
-- `centroid && envelope`, but only `boundary` had a spatial index, so every
-- zoomed-out pan scanned the whole month's claims. Partial on live claims, like
-- `territory_claims_live_boundary_idx` (031).
--
-- The worker's `session_prune` deletes sessions that expired or were revoked
-- over a week ago, every maintenance sweep; without these it scanned
-- `refresh_token_families` each time.
--
-- Plain CREATE INDEX (migrations run in a transaction, so not CONCURRENTLY):
-- both tables are small at this stage and the build takes moments.
--
-- Rollback: DROP INDEX territory_claims_live_centroid_idx,
-- refresh_token_families_expires_idx, refresh_token_families_revoked_idx;

CREATE INDEX IF NOT EXISTS territory_claims_live_centroid_idx
  ON territory_claims USING gist (centroid)
  WHERE released_at IS NULL;

CREATE INDEX IF NOT EXISTS refresh_token_families_expires_idx
  ON refresh_token_families (expires_at);

CREATE INDEX IF NOT EXISTS refresh_token_families_revoked_idx
  ON refresh_token_families (revoked_at)
  WHERE revoked_at IS NOT NULL;
