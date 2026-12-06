-- File runs can earn cosmetic XP, but only activity from eligible sources can
-- count toward an achievement, including achievements based on level (ADR-0020).
-- Keep the eligible share of closed-week activity XP independently.
-- Rollback: redeploy the previous API and worker before dropping this table.

CREATE TABLE IF NOT EXISTS progression_achievement_weeks (
  account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  period_start date NOT NULL REFERENCES weekly_periods(period_start),
  amount bigint NOT NULL CHECK (amount >= 0),
  PRIMARY KEY (account_id, period_start)
);
