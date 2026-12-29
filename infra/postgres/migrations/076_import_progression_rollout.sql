-- Queue successful imports at the database boundary during worker rollouts.
-- Pin the rule for a closed week so newcomers use the same version as the
-- runners whose activity was counted at close.
-- Rollback: drop the trigger, its function and index, and the rule column.
-- Keep grants already in the XP ledger.

CREATE UNIQUE INDEX IF NOT EXISTS outbox_events_late_import_progression_once_idx
  ON outbox_events (topic, aggregate_id) WHERE topic = 'progression.late_import';

CREATE FUNCTION runsphere_enqueue_late_import_progression()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO outbox_events (topic, aggregate_id, payload)
  VALUES ('progression.late_import', NEW.id, '{}'::jsonb)
  ON CONFLICT (topic, aggregate_id) WHERE topic = 'progression.late_import' DO NOTHING;
  RETURN NEW;
END;
$$;

CREATE TRIGGER activity_submission_late_import_progression_trigger
  AFTER UPDATE OF status ON activity_submissions
  FOR EACH ROW
  WHEN (OLD.status = 'validating' AND NEW.status = 'derived'
    AND NEW.source <> 'phone' AND NEW.deleted_at IS NULL)
  EXECUTE FUNCTION runsphere_enqueue_late_import_progression();

-- Include imports derived after the first backfill and before this trigger.
INSERT INTO outbox_events (topic, aggregate_id, payload)
SELECT 'progression.late_import', submission.id, '{}'::jsonb
FROM activity_submissions submission
WHERE submission.source <> 'phone'
  AND submission.status = 'derived'
  AND submission.deleted_at IS NULL
  AND submission.run_started_at <
    (date_trunc('week', now() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata')
ON CONFLICT (topic, aggregate_id) WHERE topic = 'progression.late_import' DO NOTHING;

ALTER TABLE weekly_periods ADD COLUMN IF NOT EXISTS progression_rule_version integer;

-- Earlier worker and sync paths may already have awarded XP for the period.
-- Use the initial activity grant to pin its recorded rule.
WITH first_grant AS (
  SELECT DISTINCT ON (entry.period_start) entry.period_start, rule.version
  FROM xp_entries entry
  JOIN rule_versions rule ON rule.kind = 'progression' AND rule.version::text = entry.rule_version
  WHERE entry.source IN ('active_minutes', 'active_day_consistency')
  ORDER BY entry.period_start, entry.created_at, entry.id
)
UPDATE weekly_periods period
SET progression_rule_version = first_grant.version
FROM first_grant
WHERE period.period_start = first_grant.period_start AND period.progression_rule_version IS NULL;
