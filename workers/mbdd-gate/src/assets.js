import { nowSeconds } from "./crypto.js";

/** Fixed early-access asset keys (binaries live in D1 chunks, never in git). */
export const ASSET_KEYS = {
  BOOK_PREVIEW: "book-preview",
  SAMPLE_TEMPLATES: "sample-templates"
};

export function resolveAssetKey(env, name) {
  const book = env.ASSET_BOOK_PREVIEW || ASSET_KEYS.BOOK_PREVIEW;
  const samples = env.ASSET_SAMPLE_TEMPLATES || ASSET_KEYS.SAMPLE_TEMPLATES;
  if (name === book || name === "book-preview") return book;
  if (name === samples || name === "sample-templates") return samples;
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
    const part = parts[i] instanceof Uint8Array ? parts[i] : new Uint8Array(parts[i]);
    out.set(part, offset);
    offset += part.byteLength;
  }
  return { meta: meta, bytes: out };
}

/**
 * Upsert a private asset as D1 chunks (max ~1.5 MB per row under the 2 MB limit).
 * Used by scripts/upload-asset.mjs via wrangler d1 execute / Worker admin is out of scope;
 * this helper is for tests and documented upload tooling.
 */
export async function putAssetChunks(db, meta, bytes, chunkSize) {
  const size = chunkSize || 1500000;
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
    const slice = data.subarray(i * size, Math.min(data.byteLength, (i + 1) * size));
    await db
      .prepare(
        "INSERT INTO asset_chunks (asset_key, chunk_index, bytes) VALUES (?, ?, ?)"
      )
      .bind(meta.asset_key, i, slice)
      .run();
  }
  return { chunkCount: chunkCount, sizeBytes: data.byteLength };
}
