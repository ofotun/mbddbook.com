-- Non-destructive migration: safe Book Preview (and other asset) replacement.
-- Keeps existing assets/chunks readable while adding content-addressed staging.
-- Apply with:
--   npx wrangler d1 execute mbdd-gate --remote --file=./migrations/002_safe_asset_replacement.sql
--
-- If CREATE / INSERT already ran, skip duplicate steps and continue.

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

-- Copy existing logical assets into content rows (content_id = legacy asset_key).
INSERT OR IGNORE INTO asset_contents (
  content_id,
  logical_key,
  object_key,
  filename,
  content_type,
  size_bytes,
  chunk_count,
  version,
  display_label,
  created_at,
  ready
)
SELECT
  asset_key,
  asset_key,
  object_key,
  filename,
  content_type,
  size_bytes,
  chunk_count,
  version,
  display_label,
  updated_at,
  1
FROM assets;

-- Copy existing chunks under the same content_id.
INSERT OR IGNORE INTO asset_content_chunks (content_id, chunk_index, bytes)
SELECT asset_key, chunk_index, bytes
FROM asset_chunks;

-- Point live keys at the migrated content (do not overwrite if already set).
INSERT OR IGNORE INTO asset_live (logical_key, content_id)
SELECT asset_key, asset_key
FROM assets;
