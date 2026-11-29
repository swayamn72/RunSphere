-- Erasing an account that had signed a published route or a model promotion
-- failed on every attempt: the signature is a foreign key that erasure empties
-- (ON DELETE SET NULL), and each table's CHECK required it to stay. ADR-0012
-- promises erasure within minutes. Found 2026-11-29 deleting a route
-- reviewer's account on the iOS Simulator.
--
-- The rules keep their meaning where it matters: nothing is published or
-- promoted without a signer at that moment (the triggers). After the signer is
-- erased, when it was signed remains.
--
-- Rollback: drop both triggers and their functions, then recreate the two
-- constraints from 041 and 044 (possible only while no signer has been erased).

ALTER TABLE curated_routes DROP CONSTRAINT IF EXISTS curated_routes_published_is_reviewed;
ALTER TABLE curated_routes ADD CONSTRAINT curated_routes_published_is_reviewed CHECK (
  status <> 'published' OR (reviewed_at IS NOT NULL AND published_at IS NOT NULL)
);

CREATE OR REPLACE FUNCTION curated_routes_require_reviewer() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status = 'published' AND NEW.reviewed_by_account_id IS NULL THEN
    IF TG_OP = 'INSERT' OR OLD.status <> 'published' THEN
      RAISE EXCEPTION 'curated_routes_published_is_reviewed: publishing a route needs a reviewer'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END
$$;

DROP TRIGGER IF EXISTS curated_routes_reviewer_required ON curated_routes;
CREATE TRIGGER curated_routes_reviewer_required
  BEFORE INSERT OR UPDATE ON curated_routes
  FOR EACH ROW EXECUTE FUNCTION curated_routes_require_reviewer();

ALTER TABLE ml_models DROP CONSTRAINT IF EXISTS ml_models_promotion_is_signed;
ALTER TABLE ml_models ADD CONSTRAINT ml_models_promotion_is_signed CHECK (
  promoted_by_account_id IS NULL OR promoted_at IS NOT NULL
);

CREATE OR REPLACE FUNCTION ml_models_require_promoter() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.promoted_at IS NOT NULL AND NEW.promoted_by_account_id IS NULL THEN
    IF TG_OP = 'INSERT' OR OLD.promoted_at IS NULL THEN
      RAISE EXCEPTION 'ml_models_promotion_is_signed: a promotion needs the person who made it'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END
$$;

DROP TRIGGER IF EXISTS ml_models_promoter_required ON ml_models;
CREATE TRIGGER ml_models_promoter_required
  BEFORE INSERT OR UPDATE ON ml_models
  FOR EACH ROW EXECUTE FUNCTION ml_models_require_promoter();
