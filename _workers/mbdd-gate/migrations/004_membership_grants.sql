-- Additive: local form membership grants and strongly consistent Kit IDs.
-- Kit list endpoints are eventually consistent (median ~30s, up to 5 minutes).
-- Write responses and GET /v4/subscribers/:id are strongly consistent.
-- We store a grant after a successful form add so new readers keep access
-- immediately, while ongoing GET-by-id checks still revoke on unsubscribe.
-- Safe to re-run if a column already exists (skip that ALTER and continue).

CREATE TABLE IF NOT EXISTS membership_grants (
  email_hash TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  kit_subscriber_id INTEGER NOT NULL,
  form_id TEXT NOT NULL,
  granted_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_membership_grants_subscriber
  ON membership_grants(kit_subscriber_id);

ALTER TABLE sessions ADD COLUMN kit_subscriber_id INTEGER;
