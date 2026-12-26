import { hashEmail, nowSeconds } from "./crypto.js";

/**
 * Fixed private asset keys (content lives in D1 chunks, never in git).
 * Tool panel + app are private D1 text assets (keys keep wizard-* for compatibility).
 */
export const ASSET_KEYS = {
  BOOK_PREVIEW: "book-preview",
  SAMPLE_TEMPLATES: "sample-templates",
  WIZARD_APP: "wizard-app",
  WIZARD_PANEL: "wizard-panel"
};

/** Current defaults. Book Preview version must match the privately stored file. */
export const DEFAULT_BOOK_PREVIEW_VERSION = "1.1";

export function bookPreviewLabel(version) {
  return "MbDD Book Preview v" + String(version || DEFAULT_BOOK_PREVIEW_VERSION);
}

export function bookPreviewFilename(version) {
  return bookPreviewLabel(version) + ".pdf";
}

export function bookPreviewObjectKey(version) {
  return "early-access/" + bookPreviewFilename(version);
}

export const DEFAULT_OBJECT_KEYS = {
  "book-preview": bookPreviewObjectKey(DEFAULT_BOOK_PREVIEW_VERSION),
  "sample-templates":
    "early-access/MbDD - Starter Download Bundle - v1.4.zip",
  "wizard-app": "early-access/wizard-app.js",
  "wizard-panel": "early-access/wizard-panel.html"
};

export const DEFAULT_FILENAMES = {
  "book-preview": bookPreviewFilename(DEFAULT_BOOK_PREVIEW_VERSION),
  "sample-templates": "MbDD - Starter Download Bundle - v1.4.zip",
  "wizard-app": "wizard-app.js",
  "wizard-panel": "wizard-panel.html"
};

export const DEFAULT_DISPLAY_LABELS = {
  "book-preview": bookPreviewLabel(DEFAULT_BOOK_PREVIEW_VERSION),
  "sample-templates": "MbDD Starter Download Bundle v1.4"
};

/** Safe SQL hex chunk size: 40000 raw bytes => 80000 hex chars (+ SQL wrapper) < 100 KB. */
export const D1_SQL_CHUNK_BYTES = 40000;

export function resolveAssetKey(env, name) {
  const book = env.ASSET_BOOK_PREVIEW || ASSET_KEYS.BOOK_PREVIEW;
  const samples = env.ASSET_SAMPLE_TEMPLATES || ASSET_KEYS.SAMPLE_TEMPLATES;
  const wizardApp = env.ASSET_WIZARD_APP || ASSET_KEYS.WIZARD_APP;
  const wizardPanel = env.ASSET_WIZARD_PANEL || ASSET_KEYS.WIZARD_PANEL;
  if (name === book || name === "book-preview") return book;
  if (name === samples || name === "sample-templates") return samples;
  if (name === wizardApp || name === "wizard-app") return wizardApp;
  if (name === wizardPanel || name === "wizard-panel") return wizardPanel;
  return null;
}

export function resolveDownloadAssetKey(env, name) {
  const key = resolveAssetKey(env, name);
  if (key === ASSET_KEYS.BOOK_PREVIEW || key === ASSET_KEYS.SAMPLE_TEMPLATES) {
    return key;
  }
  if (name === "book-preview" || name === "sample-templates") {
    return resolveAssetKey(env, name);
  }
  return null;
}

export function normaliseAssetMeta(row) {
  if (!row) return null;
  const assetKey = row.asset_key;
  let version = row.version ? String(row.version) : "";
  let displayLabel = row.display_label ? String(row.display_label) : "";
  let filename = row.filename ? String(row.filename) : "";

  if (assetKey === ASSET_KEYS.BOOK_PREVIEW) {
    if (!version) version = DEFAULT_BOOK_PREVIEW_VERSION;
    if (!displayLabel) displayLabel = bookPreviewLabel(version);
    if (!filename || /Early Access/i.test(filename)) {
      filename = bookPreviewFilename(version);
    }
  } else if (!displayLabel) {
    displayLabel = DEFAULT_DISPLAY_LABELS[assetKey] || filename || assetKey;
  }

  return {
    asset_key: assetKey,
    object_key: row.object_key,
    filename: filename,
    content_type: row.content_type,
    size_bytes: row.size_bytes,
    chunk_count: row.chunk_count,
    version: version || null,
    display_label: displayLabel
  };
}

export async function getAssetMeta(db, assetKey) {
  const row = await db
    .prepare(
      "SELECT asset_key, object_key, filename, content_type, size_bytes, chunk_count, version, display_label FROM assets WHERE asset_key = ?"
    )
    .bind(assetKey)
    .first();
  return normaliseAssetMeta(row);
}

export async function readAssetBytes(db, assetKey) {
  const meta = await getAssetMeta(db, assetKey);
  if (!meta) return null;
  const rows = await db
    .prepare(
      "SELECT chunk_index, bytes FROM asset_chunks WHERE asset_key = ? ORDER BY chunk_index ASC"
    )
    .bind(assetKey)
    .all();
  const chunks = (rows && rows.results) || rows || [];
  if (!chunks.length) return null;

  const parts = chunks.map(function (c) {
    return c.bytes;
  });
  const total = parts.reduce(function (sum, part) {
    return sum + (part.byteLength || part.length || 0);
  }, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (let i = 0; i < parts.length; i++) {
    const part =
      parts[i] instanceof Uint8Array ? parts[i] : new Uint8Array(parts[i]);
    out.set(part, offset);
    offset += part.byteLength;
  }
  return { meta: meta, bytes: out };
}

export async function readAssetText(db, assetKey) {
  const asset = await readAssetBytes(db, assetKey);
  if (!asset) return null;
  return {
    meta: asset.meta,
    text: new TextDecoder("utf-8").decode(asset.bytes)
  };
}

/**
 * Upsert a private asset as D1 chunks.
 * Book Preview: pass meta.version so label, filename and download records stay aligned.
 */
export async function putAssetChunks(db, meta, bytes, chunkSize) {
  const size = chunkSize || D1_SQL_CHUNK_BYTES;
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const chunkCount = Math.max(1, Math.ceil(data.byteLength / size) || 1);
  const now = nowSeconds();
  const version = meta.version != null ? String(meta.version) : null;
  let filename = meta.filename;
  let displayLabel = meta.display_label;
  let objectKey = meta.object_key;

  if (meta.asset_key === ASSET_KEYS.BOOK_PREVIEW) {
    const ver = version || DEFAULT_BOOK_PREVIEW_VERSION;
    displayLabel = displayLabel || bookPreviewLabel(ver);
    filename = filename || bookPreviewFilename(ver);
    objectKey = objectKey || bookPreviewObjectKey(ver);
  }

  await db
    .prepare("DELETE FROM asset_chunks WHERE asset_key = ?")
    .bind(meta.asset_key)
    .run();
  await db
    .prepare(
      "INSERT INTO assets (asset_key, object_key, filename, content_type, size_bytes, chunk_count, updated_at, version, display_label) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(asset_key) DO UPDATE SET object_key = excluded.object_key, filename = excluded.filename, content_type = excluded.content_type, size_bytes = excluded.size_bytes, chunk_count = excluded.chunk_count, updated_at = excluded.updated_at, version = excluded.version, display_label = excluded.display_label"
    )
    .bind(
      meta.asset_key,
      objectKey,
      filename,
      meta.content_type,
      data.byteLength,
      chunkCount,
      now,
      version,
      displayLabel || null
    )
    .run();

  for (let i = 0; i < chunkCount; i++) {
    const slice = data.subarray(
      i * size,
      Math.min(data.byteLength, (i + 1) * size)
    );
    await db
      .prepare(
        "INSERT INTO asset_chunks (asset_key, chunk_index, bytes) VALUES (?, ?, ?)"
      )
      .bind(meta.asset_key, i, slice)
      .run();
  }
  return {
    chunkCount: chunkCount,
    sizeBytes: data.byteLength,
    version: version,
    filename: filename,
    display_label: displayLabel
  };
}

/**
 * Record an authorised download. Caller must not serve the file if this throws.
 */
export async function recordDownloadEvent(db, env, opts) {
  const email = String(opts.email || "").toLowerCase();
  const assetKey = String(opts.asset_key || "");
  const version = String(opts.version || "");
  const filename = String(opts.filename || "");
  if (!email || !assetKey || !version || !filename) {
    const err = new Error("download_record_incomplete");
    err.code = "download_record_incomplete";
    throw err;
  }
  const hash = await hashEmail(email, env.TOKEN_PEPPER);
  await db
    .prepare(
      "INSERT INTO download_events (email, email_hash, asset_key, version, filename, downloaded_at) VALUES (?, ?, ?, ?, ?, ?)"
    )
    .bind(email, hash, assetKey, version, filename, nowSeconds())
    .run();
}
