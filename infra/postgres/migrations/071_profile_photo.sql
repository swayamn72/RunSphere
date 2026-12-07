-- One small JPEG per profile. Removing a profile also removes its photo.
-- Rollback: drop profiles.photo_jpeg after deploying an API that no longer reads it.
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS photo_jpeg bytea
  CHECK (octet_length(photo_jpeg) <= 98304);
