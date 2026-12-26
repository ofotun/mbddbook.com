#!/usr/bin/env node
/**
 * Upload a private early-access file into D1 as chunked BLOBs.
 *
 * D1 execute SQL statements are limited to 100,000 bytes. This script uses
 * 40,000-byte raw chunks (80,000 hex characters) so each INSERT stays safely
 * under that limit. The book preview is about 1,450,178 bytes (~37 chunks).
 *
 * Generated SQL defaults to a path OUTSIDE the repository:
 *   /tmp/mbdd-d1-uploads/<asset-key>-<timestamp>.sql
 *
 * Production upload (remote D1):
 *   node scripts/upload-asset.mjs --key book-preview --file /secure/path/preview.pdf
 *   npx wrangler d1 execute mbdd-gate --remote --file=/tmp/mbdd-d1-uploads/....sql
 *
 * Local/dev D1:
 *   npx wrangler d1 execute mbdd-gate --file=/tmp/mbdd-d1-uploads/....sql
 *
 * Never commit binaries or generated SQL.
 */

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";

import {
  D1_SQL_CHUNK_BYTES,
  DEFAULT_FILENAMES,
  DEFAULT_OBJECT_KEYS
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
      " --file /path/to/bin [--object-key ...] [--filename ...] [--content-type ...] [--out /abs/path.sql] [--chunk-bytes 40000]"
  );
  process.exit(1);
}

if (allowedKeys.indexOf(args.key) === -1) {
  console.error("Unknown --key. Use one of: " + allowedKeys.join(", "));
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

const chunkCount = Math.max(1, Math.ceil(bytes.length / chunkSize));
const objectKey = args["object-key"] || DEFAULT_OBJECT_KEYS[args.key];
const filename = args.filename || DEFAULT_FILENAMES[args.key] || basename(args.file);
const contentType =
  args["content-type"] ||
  guessContentType(args.key, filename);
const now = Math.floor(Date.now() / 1000);

const lines = [];
lines.push(`DELETE FROM asset_chunks WHERE asset_key = '${esc(args.key)}';`);
lines.push(`DELETE FROM assets WHERE asset_key = '${esc(args.key)}';`);
lines.push(
  `INSERT INTO assets (asset_key, object_key, filename, content_type, size_bytes, chunk_count, updated_at) VALUES ('${esc(args.key)}', '${esc(objectKey)}', '${esc(filename)}', '${esc(contentType)}', ${bytes.length}, ${chunkCount}, ${now});`
);

let maxStatement = 0;
for (let i = 0; i < chunkCount; i++) {
  const slice = bytes.subarray(
    i * chunkSize,
    Math.min(bytes.length, (i + 1) * chunkSize)
  );
  const hex = Buffer.from(slice).toString("hex");
  const statement =
    `INSERT INTO asset_chunks (asset_key, chunk_index, bytes) VALUES ('${esc(args.key)}', ${i}, X'${hex}');`;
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

const outDir = join(tmpdir(), "mbdd-d1-uploads");
mkdirSync(outDir, { recursive: true });
const out =
  args.out ||
  join(outDir, args.key + "-" + now + ".sql");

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
    `bytes=${bytes.length} chunks=${chunkCount} chunk_bytes=${chunkSize} max_sql_bytes=${maxStatement}`,
    "Apply to production D1:",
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
