-- Non-destructive migration for mbdd-gate D1.
-- Preserves assets, chunks, login tokens, sessions and rate limits.
-- Safe to re-run: ADD COLUMN fails only if already present; use IF NOT EXISTS where supported.
-- Apply with:
--   npx wrangler d1 execute mbdd-gate --remote --file=./migrations/001_asset_version_and_downloads.sql
--
-- Note: Cloudflare D1 / SQLite does not support IF NOT EXISTS on ADD COLUMN.
-- If a column already exists, skip that statement and continue with the rest.

ALTER TABLE assets ADD COLUMN version TEXT;
ALTER TABLE assets ADD COLUMN display_label TEXT;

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

-- Seed / normalise book-preview version metadata when a row already exists.
-- Does not rewrite asset bytes. Replace the PDF separately via upload-asset.mjs.
UPDATE assets
SET
  version = COALESCE(NULLIF(version, ''), '1.1'),
  display_label = COALESCE(
    NULLIF(display_label, ''),
    'MbDD Book Preview v' || COALESCE(NULLIF(version, ''), '1.1')
  ),
  filename = CASE
    WHEN asset_key = 'book-preview' THEN
      'MbDD Book Preview v' || COALESCE(NULLIF(version, ''), '1.1') || '.pdf'
    ELSE filename
  END,
  object_key = CASE
    WHEN asset_key = 'book-preview' THEN
      'early-access/MbDD Book Preview v' || COALESCE(NULLIF(version, ''), '1.1') || '.pdf'
    ELSE object_key
  END
WHERE asset_key = 'book-preview';
