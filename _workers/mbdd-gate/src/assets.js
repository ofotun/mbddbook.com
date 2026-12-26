import { nowSeconds } from "./crypto.js";

/**
 * Fixed early-access asset keys (content lives in D1 chunks, never in git).
 * Wizard panel + app are private D1 text assets, not Worker bundle files.
 */
export const ASSET_KEYS = {
  BOOK_PREVIEW: "book-preview",
  SAMPLE_TEMPLATES: "sample-templates",
  WIZARD_APP: "wizard-app",
  WIZARD_PANEL: "wizard-panel"
};

export const DEFAULT_OBJECT_KEYS = {
  "book-preview":
    "early-access/MbDD - Early Access Book Preview - v1.0.pdf",
  "sample-templates":
    "early-access/MbDD - Starter Download Bundle - v1.2.zip",
  "wizard-app": "early-access/wizard-app.js",
  "wizard-panel": "early-access/wizard-panel.html"
};

export const DEFAULT_FILENAMES = {
  "book-preview": "MbDD - Early Access Book Preview - v1.0.pdf",
  "sample-templates": "MbDD - Starter Download Bundle - v1.2.zip",
  "wizard-app": "wizard-app.js",
  "wizard-panel": "wizard-panel.html"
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
  // Wizard assets are not downloadable attachments.
  if (name === "book-preview" || name === "sample-templates") {
    return resolveAssetKey(env, name);
  }
  return null;
}

export async function getAssetMeta(db, assetKey) {
  return db
    .prepare(
      "SELECT asset_key, object_key, filename, content_type, size_bytes, chunk_count FROM assets WHERE asset_key = ?"
    )
    .bind(assetKey)
    .first();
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
 * Default chunk size keeps wrangler SQL hex statements under the 100 KB limit.
 */
export async function putAssetChunks(db, meta, bytes, chunkSize) {
  const size = chunkSize || D1_SQL_CHUNK_BYTES;
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const chunkCount = Math.max(1, Math.ceil(data.byteLength / size) || 1);
  const now = nowSeconds();

  await db
    .prepare("DELETE FROM asset_chunks WHERE asset_key = ?")
    .bind(meta.asset_key)
    .run();
  await db
    .prepare(
      "INSERT INTO assets (asset_key, object_key, filename, content_type, size_bytes, chunk_count, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(asset_key) DO UPDATE SET object_key = excluded.object_key, filename = excluded.filename, content_type = excluded.content_type, size_bytes = excluded.size_bytes, chunk_count = excluded.chunk_count, updated_at = excluded.updated_at"
    )
    .bind(
      meta.asset_key,
      meta.object_key,
      meta.filename,
      meta.content_type,
      data.byteLength,
      chunkCount,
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
        "INSERT INTO asset_chunks (asset_key, chunk_index, bytes) VALUES (?, ?, ?)"
      )
      .bind(meta.asset_key, i, slice)
      .run();
  }
  return { chunkCount: chunkCount, sizeBytes: data.byteLength };
}
