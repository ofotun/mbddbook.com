-- MbDD gate D1 schema (free plan). Max row size 2 MB: store files as chunks.
-- For an existing database, apply migrations in order:
--   migrations/001_asset_version_and_downloads.sql
--   migrations/002_safe_asset_replacement.sql
--   migrations/003_login_token_purpose.sql
--   migrations/004_membership_grants.sql
--   migrations/005_grants_no_plaintext_email.sql

CREATE TABLE IF NOT EXISTS login_tokens (
  token_hash TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  email_hash TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  consumed_at INTEGER,
  created_at INTEGER NOT NULL,
  first_name TEXT,
  purpose TEXT,
  referrer TEXT
);

CREATE INDEX IF NOT EXISTS idx_login_tokens_email_hash ON login_tokens(email_hash);
CREATE INDEX IF NOT EXISTS idx_login_tokens_expires ON login_tokens(expires_at);

CREATE TABLE IF NOT EXISTS sessions (
  session_hash TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  email_hash TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  revoked_at INTEGER,
  kit_subscriber_id INTEGER
);

-- Plaintext email is not retained on grants (hash + Kit id + form + time only).
-- The empty `email` column remains for databases created via migration 004;
-- new writes always store ''.
CREATE TABLE IF NOT EXISTS membership_grants (
  email_hash TEXT PRIMARY KEY,
  email TEXT NOT NULL DEFAULT '',
  kit_subscriber_id INTEGER NOT NULL,
  form_id TEXT NOT NULL,
  granted_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_membership_grants_subscriber
  ON membership_grants(kit_subscriber_id);

CREATE INDEX IF NOT EXISTS idx_sessions_email_hash ON sessions(email_hash);
CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);

CREATE TABLE IF NOT EXISTS rate_limits (
  bucket_key TEXT PRIMARY KEY,
  count INTEGER NOT NULL,
  window_start INTEGER NOT NULL
);

-- Legacy tables kept for migration compatibility and older tooling.
CREATE TABLE IF NOT EXISTS assets (
  asset_key TEXT PRIMARY KEY,
  object_key TEXT NOT NULL,
  filename TEXT NOT NULL,
  content_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  chunk_count INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  version TEXT,
  display_label TEXT
);

CREATE TABLE IF NOT EXISTS asset_chunks (
  asset_key TEXT NOT NULL,
  chunk_index INTEGER NOT NULL,
  bytes BLOB NOT NULL,
  PRIMARY KEY (asset_key, chunk_index)
);

-- Content-addressed private files. Upload stages under a new content_id,
-- then a single asset_live update promotes it without deleting the previous file.
CREATE TABLE IF NOT EXISTS asset_contents (
  content_id TEXT PRIMARY KEY,
  logical_key TEXT NOT NULL,
  object_key TEXT NOT NULL,
  filename TEXT NOT NULL,
  content_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  chunk_count INTEGER NOT NULL,
  version TEXT,
  display_label TEXT,
  created_at INTEGER NOT NULL,
  ready INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_asset_contents_logical
  ON asset_contents(logical_key);

CREATE TABLE IF NOT EXISTS asset_content_chunks (
  content_id TEXT NOT NULL,
  chunk_index INTEGER NOT NULL,
  bytes BLOB NOT NULL,
  PRIMARY KEY (content_id, chunk_index)
);

CREATE TABLE IF NOT EXISTS asset_live (
  logical_key TEXT PRIMARY KEY,
  content_id TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS download_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL,
  email_hash TEXT NOT NULL,
  asset_key TEXT NOT NULL,
  version TEXT NOT NULL,
  filename TEXT NOT NULL,
  downloaded_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_download_events_email_hash
  ON download_events(email_hash);
CREATE INDEX IF NOT EXISTS idx_download_events_asset
  ON download_events(asset_key);
CREATE INDEX IF NOT EXISTS idx_download_events_downloaded
  ON download_events(downloaded_at);
