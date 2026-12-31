-- How a quest looks in the app (ADR-0037): its picture and the crew member who
-- stands on its card, both set by staff and both optional. The app has its own
-- backdrops for a quest without a picture.
--
-- Kept by `quest_key`, not by version, so importing a corrected version of a
-- quest keeps its picture. The picture lives in the database because there are
-- few of them, they are small (512 KB at most; the console sends about 150),
-- and it needs no storage service. It is only ever read by its hash, and never
-- in the quest list. JPEG doesn't shrink further, so it is stored as it is.
--
-- Safe before the new API rolls out: the older one never reads this table.
--
-- Rollback: DROP TABLE quest_looks. The app goes back to its own backdrops.

CREATE TABLE IF NOT EXISTS quest_looks (
  quest_key text PRIMARY KEY CHECK (char_length(quest_key) BETWEEN 1 AND 160),
  mascot text CHECK (mascot IS NULL OR mascot IN ('rho', 'mira', 'coda', 'bram', 'zuri', 'kavi')),
  picture bytea CHECK (picture IS NULL OR octet_length(picture) BETWEEN 1 AND 524288),
  picture_sha256 text CHECK (picture_sha256 IS NULL OR picture_sha256 ~ '^[0-9a-f]{64}$'),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT quest_looks_picture_has_its_hash CHECK ((picture IS NULL) = (picture_sha256 IS NULL))
);
ALTER TABLE quest_looks ALTER COLUMN picture SET STORAGE EXTERNAL;
