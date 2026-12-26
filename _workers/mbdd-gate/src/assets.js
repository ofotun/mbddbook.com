import { hashEmail, nowSeconds } from "./crypto.js";

/**
 * Fixed private asset keys (content lives in D1 chunks, never in git).
 * Tool panel + app are private D1 text assets (keys keep wizard-* for compatibility).
 *
 * Replacement model:
 * - Bytes live under a unique content_id in asset_contents / asset_content_chunks.
 * - asset_live.logical_key -> content_id is the only promote step.
 * - Staging never deletes or rewrites the currently live content_id.
 */
export const ASSET_KEYS = {
  BOOK_PREVIEW: "book-preview",
  SAMPLE_TEMPLATES: "sample-templates",
  WIZARD_APP: "wizard-app",
  WIZARD_PANEL: "wizard-panel"
};

/** Current defaults. Book Preview version must match the privately stored file. */
export const DEFAULT_BOOK_PREVIEW_VERSION = "1.3";
export const DEFAULT_SAMPLE_TEMPLATES_VERSION = "1.6";

export function bookPreviewLabel(version) {
  return "MbDD Book Preview v" + String(version || DEFAULT_BOOK_PREVIEW_VERSION);
}

export function bookPreviewFilename(version) {
  return bookPreviewLabel(version) + ".pdf";
}

export function bookPreviewObjectKey(version) {
  return "early-access/" + bookPreviewFilename(version);
}

export function sampleTemplatesFilename(version) {
  return (
    "MbDD - Starter Download Bundle - v" +
    String(version || DEFAULT_SAMPLE_TEMPLATES_VERSION) +
    ".zip"
  );
}

export function sampleTemplatesLabel(version) {
  return (
    "MbDD Starter Download Bundle v" +
    String(version || DEFAULT_SAMPLE_TEMPLATES_VERSION)
  );
}

export function sampleTemplatesObjectKey(version) {
  return "early-access/" + sampleTemplatesFilename(version);
}

export const DEFAULT_OBJECT_KEYS = {
  "book-preview": bookPreviewObjectKey(DEFAULT_BOOK_PREVIEW_VERSION),
  "sample-templates": sampleTemplatesObjectKey(
    DEFAULT_SAMPLE_TEMPLATES_VERSION
  ),
  "wizard-app": "early-access/wizard-app.js",
  "wizard-panel": "early-access/wizard-panel.html"
};

export const DEFAULT_FILENAMES = {
  "book-preview": bookPreviewFilename(DEFAULT_BOOK_PREVIEW_VERSION),
  "sample-templates": sampleTemplatesFilename(
    DEFAULT_SAMPLE_TEMPLATES_VERSION
  ),
  "wizard-app": "wizard-app.js",
  "wizard-panel": "wizard-panel.html"
};

export const DEFAULT_DISPLAY_LABELS = {
  "book-preview": bookPreviewLabel(DEFAULT_BOOK_PREVIEW_VERSION),
  "sample-templates": sampleTemplatesLabel(DEFAULT_SAMPLE_TEMPLATES_VERSION)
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

export function makeContentId(logicalKey, version) {
  const ver = String(version || "na").replace(/[^A-Za-z0-9._-]+/g, "_");
  const rand = Math.random().toString(16).slice(2, 10);
  return (
    String(logicalKey) +
    "#" +
    ver +
    "#" +
    String(nowSeconds()) +
    "#" +
    rand
  );
}

export function normaliseAssetMeta(row) {
  if (!row) return null;
  const logicalKey = row.logical_key || row.asset_key;
  let version = row.version ? String(row.version) : "";
  let displayLabel = row.display_label ? String(row.display_label) : "";
  let filename = row.filename ? String(row.filename) : "";

  if (logicalKey === ASSET_KEYS.BOOK_PREVIEW) {
    if (!version) version = DEFAULT_BOOK_PREVIEW_VERSION;
    if (!displayLabel) displayLabel = bookPreviewLabel(version);
    if (!filename || /Early Access/i.test(filename)) {
      filename = bookPreviewFilename(version);
    }
  } else if (!displayLabel) {
    displayLabel = DEFAULT_DISPLAY_LABELS[logicalKey] || filename || logicalKey;
  }

  return {
    asset_key: logicalKey,
    content_id: row.content_id || null,
    object_key: row.object_key,
    filename: filename,
    content_type: row.content_type,
    size_bytes: Number(row.size_bytes),
    chunk_count: Number(row.chunk_count),
    version: version || null,
    display_label: displayLabel,
    ready: row.ready == null ? 1 : Number(row.ready)
  };
}

export async function getLiveContentId(db, logicalKey) {
  const live = await db
    .prepare("SELECT content_id FROM asset_live WHERE logical_key = ?")
    .bind(logicalKey)
    .first();
  if (live && live.content_id) return String(live.content_id);
  // Legacy fallback before migration 002: content_id == asset_key.
  const legacy = await db
    .prepare("SELECT asset_key FROM assets WHERE asset_key = ?")
    .bind(logicalKey)
    .first();
  return legacy ? String(logicalKey) : null;
}

export async function getContentMeta(db, contentId) {
  if (!contentId) return null;
  const row = await db
    .prepare(
      "SELECT content_id, logical_key, object_key, filename, content_type, size_bytes, chunk_count, version, display_label, ready FROM asset_contents WHERE content_id = ?"
    )
    .bind(contentId)
    .first();
  const meta = normaliseAssetMeta(row);
  if (!meta || Number(meta.ready) !== 1) return null;
  return meta;
}

export async function getAssetMeta(db, logicalKey) {
  const contentId = await getLiveContentId(db, logicalKey);
  if (!contentId) return null;

  const contentMeta = await getContentMeta(db, contentId);
  if (contentMeta) return contentMeta;

  // Legacy assets table fallback (pre-migration 002 only).
  const row = await db
    .prepare(
      "SELECT asset_key AS logical_key, asset_key AS content_id, object_key, filename, content_type, size_bytes, chunk_count, version, display_label, 1 AS ready FROM assets WHERE asset_key = ?"
    )
    .bind(logicalKey)
    .first();
  return normaliseAssetMeta(row);
}

function assembleChunks(meta, chunks) {
  if (!meta) {
    const err = new Error("asset_missing");
    err.code = "asset_missing";
    throw err;
  }
  if (!chunks || !chunks.length) {
    const err = new Error("asset_incomplete");
    err.code = "asset_incomplete";
    throw err;
  }
  if (chunks.length !== Number(meta.chunk_count)) {
    const err = new Error("asset_incomplete");
    err.code = "asset_incomplete";
    throw err;
  }
  for (let i = 0; i < chunks.length; i++) {
    if (Number(chunks[i].chunk_index) !== i) {
      const err = new Error("asset_incomplete");
      err.code = "asset_incomplete";
      throw err;
    }
  }

  const parts = chunks.map(function (c) {
    return c.bytes instanceof Uint8Array ? c.bytes : new Uint8Array(c.bytes);
  });
  const total = parts.reduce(function (sum, part) {
    return sum + part.byteLength;
  }, 0);
  if (total !== Number(meta.size_bytes)) {
    const err = new Error("asset_incomplete");
    err.code = "asset_incomplete";
    throw err;
  }

  const out = new Uint8Array(total);
  let offset = 0;
  for (let i = 0; i < parts.length; i++) {
    out.set(parts[i], offset);
    offset += parts[i].byteLength;
  }
  return { meta: meta, bytes: out };
}

/**
 * Read the currently live complete asset for a logical key.
 * Pins to one content_id for the whole read so a concurrent promote cannot
 * mix old metadata with new bytes (or vice versa).
 * Throws err.code = asset_incomplete when chunk count / size do not match.
 */
export async function readAssetBytes(db, logicalKey) {
  const contentId = await getLiveContentId(db, logicalKey);
  if (!contentId) return null;

  let meta = await getContentMeta(db, contentId);
  let chunks = [];

  if (meta) {
    const rows = await db
      .prepare(
        "SELECT chunk_index, bytes FROM asset_content_chunks WHERE content_id = ? ORDER BY chunk_index ASC"
      )
      .bind(contentId)
      .all();
    chunks = (rows && rows.results) || rows || [];
  } else {
    // Legacy fallback: content_id equals the logical asset_key.
    const row = await db
      .prepare(
        "SELECT asset_key AS logical_key, asset_key AS content_id, object_key, filename, content_type, size_bytes, chunk_count, version, display_label, 1 AS ready FROM assets WHERE asset_key = ?"
      )
      .bind(logicalKey)
      .first();
    meta = normaliseAssetMeta(row);
    if (!meta) return null;
    const rows = await db
      .prepare(
        "SELECT chunk_index, bytes FROM asset_chunks WHERE asset_key = ? ORDER BY chunk_index ASC"
      )
      .bind(logicalKey)
      .all();
    chunks = (rows && rows.results) || rows || [];
  }

  return assembleChunks(meta, chunks);
}

export async function readAssetText(db, logicalKey) {
  const asset = await readAssetBytes(db, logicalKey);
  if (!asset) return null;
  return {
    meta: asset.meta,
    text: new TextDecoder("utf-8").decode(asset.bytes)
  };
}

/**
 * Stage a new complete content set, then atomically promote it to live.
 * Never deletes or rewrites the previous live content_id.
 */
export async function putAssetChunks(db, meta, bytes, chunkSize) {
  const size = chunkSize || D1_SQL_CHUNK_BYTES;
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const chunkCount = Math.max(1, Math.ceil(data.byteLength / size) || 1);
  const now = nowSeconds();
  const logicalKey = meta.asset_key;
  const version = meta.version != null ? String(meta.version) : null;
  let filename = meta.filename;
  let displayLabel = meta.display_label;
  let objectKey = meta.object_key;

  if (logicalKey === ASSET_KEYS.BOOK_PREVIEW) {
    const ver = version || DEFAULT_BOOK_PREVIEW_VERSION;
    displayLabel = displayLabel || bookPreviewLabel(ver);
    filename = filename || bookPreviewFilename(ver);
    objectKey = objectKey || bookPreviewObjectKey(ver);
  }

  const contentId =
    meta.content_id || makeContentId(logicalKey, version || "na");

  await db
    .prepare(
      "INSERT INTO asset_contents (content_id, logical_key, object_key, filename, content_type, size_bytes, chunk_count, version, display_label, created_at, ready) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)"
    )
    .bind(
      contentId,
      logicalKey,
      objectKey,
      filename,
      meta.content_type,
      data.byteLength,
      chunkCount,
      version,
      displayLabel || null,
      now
    )
    .run();

  for (let i = 0; i < chunkCount; i++) {
    const slice = data.subarray(
      i * size,
      Math.min(data.byteLength, (i + 1) * size)
    );
    await db
      .prepare(
        "INSERT INTO asset_content_chunks (content_id, chunk_index, bytes) VALUES (?, ?, ?)"
      )
      .bind(contentId, i, slice)
      .run();
  }

  // Mark ready only after every chunk row exists, then promote in one pointer write.
  await db
    .prepare("UPDATE asset_contents SET ready = 1 WHERE content_id = ?")
    .bind(contentId)
    .run();
  await db
    .prepare(
      "INSERT INTO asset_live (logical_key, content_id) VALUES (?, ?) ON CONFLICT(logical_key) DO UPDATE SET content_id = excluded.content_id"
    )
    .bind(logicalKey, contentId)
    .run();

  // Do not rewrite legacy assets / asset_chunks here. Those tables stay as
  // the pre-migration snapshot; live traffic uses asset_live + content_id.

  return {
    contentId: contentId,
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
