-- Make a derived run and its Quest check durable in the same transaction.
-- Rollback after reverting the worker: drop the trigger and function below,
-- delete outbox rows for quest.completion_requested, then drop the index.

CREATE UNIQUE INDEX IF NOT EXISTS outbox_events_quest_completion_once_idx
  ON outbox_events (topic, aggregate_id) WHERE topic = 'quest.completion_requested';

CREATE OR REPLACE FUNCTION runsphere_enqueue_quest_completion()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO outbox_events (topic, aggregate_id, payload)
  VALUES ('quest.completion_requested', NEW.id, '{}'::jsonb)
  ON CONFLICT (topic, aggregate_id) WHERE topic = 'quest.completion_requested' DO NOTHING;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS activity_submission_quest_completion_trigger ON activity_submissions;
CREATE TRIGGER activity_submission_quest_completion_trigger
  AFTER UPDATE OF status ON activity_submissions
  FOR EACH ROW
  WHEN (OLD.status = 'validating' AND NEW.status = 'derived' AND NEW.deleted_at IS NULL
    AND (NEW.run_mode IS NULL OR NEW.run_mode = 'quest'))
  EXECUTE FUNCTION runsphere_enqueue_quest_completion();

-- Recover checks missed by older workers while the original GPS trace is retained.
INSERT INTO outbox_events (topic, aggregate_id, payload)
SELECT 'quest.completion_requested', submission.id, '{}'::jsonb
FROM activity_submissions submission
WHERE submission.status = 'derived' AND submission.deleted_at IS NULL
  AND submission.raw_trace_purged_at IS NULL
  AND (submission.raw_trace_retention_until IS NULL OR submission.raw_trace_retention_until > now())
  AND (submission.run_mode IS NULL OR submission.run_mode = 'quest')
  AND EXISTS (SELECT 1 FROM activity_chunks chunk WHERE chunk.activity_id = submission.id)
  AND EXISTS (
    SELECT 1 FROM quest_acceptances acceptance
    JOIN published_quest_versions quest ON quest.id = acceptance.quest_version_id
    WHERE acceptance.account_id = submission.account_id AND acceptance.abandoned_at IS NULL
      AND (submission.run_mode IS NULL OR acceptance.quest_version_id = submission.quest_version_id)
      AND NOT EXISTS (
        SELECT 1 FROM quest_completions completion
        WHERE completion.account_id = acceptance.account_id
          AND completion.quest_version_id = acceptance.quest_version_id
      )
  )
ON CONFLICT (topic, aggregate_id) WHERE topic = 'quest.completion_requested' DO NOTHING;
