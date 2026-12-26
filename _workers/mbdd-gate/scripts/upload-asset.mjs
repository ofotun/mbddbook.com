#!/usr/bin/env node
/**
 * Stage a private gated file into D1, then promote it atomically.
 *
 * Replacement is safe for concurrent downloads:
 * 1. INSERT asset_contents with ready=0 under a new content_id
 * 2. INSERT all asset_content_chunks for that content_id
 * 3. UPDATE ready=1 once every chunk exists
 * 4. UPSERT asset_live.logical_key -> content_id (the only promote step)
 *
 * The previously live content_id is never deleted or rewritten, so readers
 * mid-download keep a complete file under the version they pinned.
 *
 * D1 execute SQL statements are limited to 100,000 bytes. This script uses
 * 40,000-byte raw chunks (80,000 hex characters) so each INSERT stays safely
 * under that limit.
 *
 * Book Preview versioning (single source of truth):
 *   node scripts/upload-asset.mjs \
 *     --key book-preview \
 *     --file "/secure/path/MbDD Book Preview v1.3.pdf" \
 *     --version 1.3
 *
 * Generated SQL defaults outside the repository:
 *   /tmp/mbdd-d1-uploads/<asset-key>-<timestamp>.sql
 *
 * Production (apply the whole file; do not reorder or skip the final promote):
 *   npx wrangler d1 execute mbdd-gate --remote --file=/tmp/mbdd-d1-uploads/....sql
 *
 * Prerequisite: migrations/002_safe_asset_replacement.sql applied once.
 *
 * Never commit binaries or generated SQL.
 */

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { randomBytes } from "node:crypto";

import {
  D1_SQL_CHUNK_BYTES,
  DEFAULT_BOOK_PREVIEW_VERSION,
  DEFAULT_DISPLAY_LABELS,
  DEFAULT_FILENAMES,
  DEFAULT_OBJECT_KEYS,
  bookPreviewFilename,
  bookPreviewLabel,
  bookPreviewObjectKey
} from "../src/assets.js";

const args = parseArgs(process.argv.slice(2));
const allowedKeys = [
  "book-preview",
  "sample-templates",
  "wizard-app",
  "wizard-panel"
];

if (!args.key || !args.file) {
  console.error(
    "Required: --key " +
      allowedKeys.join("|") +
      " --file /path/to/bin [--version 1.3] [--object-key ...] [--filename ...] [--display-label ...] [--content-type ...] [--out /abs/path.sql] [--chunk-bytes 40000]\n" +
      "Book Preview requires --version."
  );
  process.exit(1);
}

if (allowedKeys.indexOf(args.key) === -1) {
  console.error("Unknown --key. Use one of: " + allowedKeys.join(", "));
  process.exit(1);
}

if (args.key === "book-preview" && !args.version) {
  console.error(
    "Book Preview uploads require an explicit --version (for example --version 1.3). Refusing to default."
  );
  process.exit(1);
}

const bytes = readFileSync(args.file);
const chunkSize = Math.min(
  Number(args["chunk-bytes"] || D1_SQL_CHUNK_BYTES),
  D1_SQL_CHUNK_BYTES
);
if (!Number.isFinite(chunkSize) || chunkSize < 1000) {
  console.error("Invalid --chunk-bytes");
  process.exit(1);
}

const chunkCount = Math.max(1, Math.ceil(bytes.length / chunkSize) || 1);
const version = args.version || null;

let objectKey = args["object-key"];
let filename = args.filename;
let displayLabel = args["display-label"];

if (args.key === "book-preview") {
  const ver = version || DEFAULT_BOOK_PREVIEW_VERSION;
  displayLabel = displayLabel || bookPreviewLabel(ver);
  filename = filename || bookPreviewFilename(ver);
  objectKey = objectKey || bookPreviewObjectKey(ver);
} else if (args.key === "sample-templates" && version) {
  filename =
    filename ||
    "MbDD - Starter Download Bundle - v" + version + ".zip";
  displayLabel =
    displayLabel || "MbDD Starter Download Bundle v" + version;
  objectKey = objectKey || "early-access/" + filename;
} else {
  objectKey = objectKey || DEFAULT_OBJECT_KEYS[args.key];
  filename = filename || DEFAULT_FILENAMES[args.key] || basename(args.file);
  displayLabel = displayLabel || DEFAULT_DISPLAY_LABELS[args.key] || filename;
}

const contentType =
  args["content-type"] || guessContentType(args.key, filename);
const now = Math.floor(Date.now() / 1000);
const contentId =
  args.key +
  "#" +
  String(version || "na").replace(/[^A-Za-z0-9._-]+/g, "_") +
  "#" +
  String(now) +
  "#" +
  randomBytes(4).toString("hex");

const lines = [];
lines.push(
  "-- Safe asset replacement: stage under content_id, then promote asset_live."
);
lines.push("-- Do not delete the previous live content. Apply this file in order.");
lines.push(
  `INSERT INTO asset_contents (content_id, logical_key, object_key, filename, content_type, size_bytes, chunk_count, version, display_label, created_at, ready) VALUES ('${esc(contentId)}', '${esc(args.key)}', '${esc(objectKey)}', '${esc(filename)}', '${esc(contentType)}', ${bytes.length}, ${chunkCount}, ${sqlText(version)}, '${esc(displayLabel)}', ${now}, 0);`
);

let maxStatement = 0;
for (let i = 0; i < chunkCount; i++) {
  const slice = bytes.subarray(
    i * chunkSize,
    Math.min(bytes.length, (i + 1) * chunkSize)
  );
  const hex = Buffer.from(slice).toString("hex");
  const statement =
    `INSERT INTO asset_content_chunks (content_id, chunk_index, bytes) VALUES ('${esc(contentId)}', ${i}, X'${hex}');`;
  maxStatement = Math.max(maxStatement, Buffer.byteLength(statement, "utf8"));
  if (maxStatement >= 100000) {
    console.error(
      "Refusing to write: a SQL statement would be " +
        maxStatement +
        " bytes (D1 limit 100000). Reduce --chunk-bytes."
    );
    process.exit(1);
  }
  lines.push(statement);
}

lines.push(
  `UPDATE asset_contents SET ready = 1 WHERE content_id = '${esc(contentId)}';`
);
lines.push(
  `INSERT INTO asset_live (logical_key, content_id) VALUES ('${esc(args.key)}', '${esc(contentId)}') ON CONFLICT(logical_key) DO UPDATE SET content_id = excluded.content_id;`
);

const outDir = join(tmpdir(), "mbdd-d1-uploads");
mkdirSync(outDir, { recursive: true });
const out = args.out || join(outDir, args.key + "-" + now + ".sql");

if (isInsideRepo(out)) {
  console.error(
    "Refusing to write generated SQL inside the repository: " +
      out +
      "\nPass an absolute --out path under /tmp (or another path outside git)."
  );
  process.exit(1);
}

writeFileSync(out, lines.join("\n") + "\n");
console.log(
  [
    `Wrote ${out}`,
    `content_id=${contentId}`,
    `bytes=${bytes.length} chunks=${chunkCount} chunk_bytes=${chunkSize} max_sql_bytes=${maxStatement}`,
    `version=${version || "(none)"} label=${displayLabel} filename=${filename}`,
    "Apply migration 002 once if this D1 has not been upgraded yet:",
    "  npx wrangler d1 execute mbdd-gate --remote --file=./migrations/002_safe_asset_replacement.sql",
    "Apply this upload to production D1 (whole file, in order):",
    `  npx wrangler d1 execute mbdd-gate --remote --file=${out}`,
    "Apply to local D1:",
    `  npx wrangler d1 execute mbdd-gate --file=${out}`
  ].join("\n")
);

function guessContentType(key, name) {
  if (key === "wizard-app" || name.endsWith(".js")) {
    return "application/javascript; charset=utf-8";
  }
  if (key === "wizard-panel" || name.endsWith(".html")) {
    return "text/html; charset=utf-8";
  }
  if (name.endsWith(".pdf")) return "application/pdf";
  if (name.endsWith(".zip")) return "application/zip";
  return "application/octet-stream";
}

function esc(value) {
  return String(value).replace(/'/g, "''");
}

function sqlText(value) {
  if (value == null || value === "") return "NULL";
  return "'" + esc(value) + "'";
}

function isInsideRepo(filePath) {
  const repoRoot = resolve(fileURLToPath(new URL("../../..", import.meta.url)));
  const resolved = resolve(filePath);
  return resolved === repoRoot || resolved.startsWith(repoRoot + "/");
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
