-- Queue badge evaluation in the same transaction as successful run validation.
CREATE UNIQUE INDEX outbox_events_achievement_sync_once_idx
  ON outbox_events (topic, aggregate_id) WHERE topic = 'achievement.sync_requested';

CREATE FUNCTION runsphere_enqueue_achievement_sync()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO outbox_events (topic, aggregate_id, payload)
  VALUES ('achievement.sync_requested', NEW.id, '{}'::jsonb)
  ON CONFLICT (topic, aggregate_id) WHERE topic = 'achievement.sync_requested' DO NOTHING;
  RETURN NEW;
END;
$$;

CREATE TRIGGER activity_submission_achievement_sync_trigger
  AFTER UPDATE OF status ON activity_submissions
  FOR EACH ROW
  WHEN (OLD.status = 'validating' AND NEW.status = 'derived' AND NEW.deleted_at IS NULL)
  EXECUTE FUNCTION runsphere_enqueue_achievement_sync();
