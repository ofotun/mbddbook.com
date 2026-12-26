#!/usr/bin/env node
/**
 * Upload a private early-access file into D1 as chunked BLOBs.
 *
 * Usage:
 *   node scripts/upload-asset.mjs --key book-preview --file ./local/preview.pdf \
 *     --object-key early-access/mbdd-book-preview-v4.4.pdf \
 *     --filename mbdd-book-preview-v4.4.pdf \
 *     --content-type application/pdf
 *
 * Then apply the generated SQL with:
 *   npx wrangler d1 execute mbdd-gate --file=./.upload-asset.sql
 *
 * Never commit the binary or the generated SQL if it embeds file bytes in-repo
 * history carelessly; keep binaries outside git.
 */

import { readFileSync, writeFileSync } from "node:fs";
import { basename } from "node:path";

const args = parseArgs(process.argv.slice(2));
if (!args.key || !args.file) {
  console.error(
    "Required: --key book-preview|sample-templates --file /path/to/bin [--object-key ...] [--filename ...] [--content-type ...]"
  );
  process.exit(1);
}

const bytes = readFileSync(args.file);
const chunkSize = 1500000;
const chunkCount = Math.max(1, Math.ceil(bytes.length / chunkSize));
const objectKey =
  args["object-key"] ||
  (args.key === "book-preview"
    ? "early-access/mbdd-book-preview-v4.4.pdf"
    : "early-access/mbdd-sample-templates-v1.1.zip");
const filename = args.filename || basename(args.file);
const contentType =
  args["content-type"] ||
  (filename.endsWith(".pdf")
    ? "application/pdf"
    : "application/zip");
const now = Math.floor(Date.now() / 1000);

const lines = [];
lines.push(`DELETE FROM asset_chunks WHERE asset_key = '${esc(args.key)}';`);
lines.push(`DELETE FROM assets WHERE asset_key = '${esc(args.key)}';`);
lines.push(
  `INSERT INTO assets (asset_key, object_key, filename, content_type, size_bytes, chunk_count, updated_at) VALUES ('${esc(args.key)}', '${esc(objectKey)}', '${esc(filename)}', '${esc(contentType)}', ${bytes.length}, ${chunkCount}, ${now});`
);

for (let i = 0; i < chunkCount; i++) {
  const slice = bytes.subarray(i * chunkSize, Math.min(bytes.length, (i + 1) * chunkSize));
  const hex = Buffer.from(slice).toString("hex");
  lines.push(
    `INSERT INTO asset_chunks (asset_key, chunk_index, bytes) VALUES ('${esc(args.key)}', ${i}, X'${hex}');`
  );
}

const out = args.out || ".upload-asset.sql";
writeFileSync(out, lines.join("\n") + "\n");
console.log(
  `Wrote ${out} (${bytes.length} bytes, ${chunkCount} chunk(s)). Run: npx wrangler d1 execute mbdd-gate --file=${out}`
);

function esc(value) {
  return String(value).replace(/'/g, "''");
}

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) {
      const key = a.slice(2);
      out[key] = argv[i + 1];
      i += 1;
    }
  }
  return out;
}
