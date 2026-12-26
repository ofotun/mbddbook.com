import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  D1_SQL_CHUNK_BYTES,
  DEFAULT_BOOK_PREVIEW_VERSION,
  DEFAULT_FILENAMES,
  DEFAULT_OBJECT_KEYS,
  bookPreviewFilename,
  bookPreviewLabel,
  getContentMeta,
  getLiveContentId,
  putAssetChunks,
  readAssetBytes,
  recordDownloadEvent,
  resolveDownloadAssetKey,
  resolveAssetKey
} from "../src/assets.js";
import {
  consumeLoginToken,
  createLoginToken,
  createSession,
  requireAuthenticatedSession,
  revokeSessionsForEmail
} from "../src/auth.js";
import { allowedOrigins, corsHeaders } from "../src/cors.js";
import { hashToken, normaliseEmail } from "../src/crypto.js";
import {
  createInactiveSubscriber,
  subscribeWithDoubleOptIn,
  verifyConfirmedFormMember
} from "../src/kit.js";
import { clearZohoTokenCache, sendSignInEmail } from "../src/zoho.js";
import { __test } from "../src/index.js";
import { createMemoryDb } from "./memory-db.js";

const PEPPER = "test-pepper-mbdd";

function envBase(overrides) {
  return Object.assign(
    {
      TOKEN_PEPPER: PEPPER,
      KIT_API_KEY: "kit_test",
      KIT_FORM_ID: "12345",
      LOGIN_TTL_SECONDS: "900",
      SESSION_TTL_SECONDS: "43200",
      FROM_EMAIL: "hello@bisonel.com",
      REPLY_TO_EMAIL: "mbdd@bisonel.com",
      ZOHO_CLIENT_ID: "cid",
      ZOHO_CLIENT_SECRET: "csecret",
      ZOHO_REFRESH_TOKEN: "refresh",
      ZOHO_ACCOUNT_ID: "acct"
    },
    overrides || {}
  );
}

function mockKit(handlers) {
  return async function (url, options) {
    const method = (options && options.method) || "GET";
    const full = String(url);
    const path = full.replace("https://api.kit.com/v4", "");
    const key = method + " " + path;
    // Allow prefix match for paginated form paths.
    if (handlers[key]) return handlers[key](options, path);
    const prefix = Object.keys(handlers).find(function (k) {
      return key.startsWith(k);
    });
    if (prefix) return handlers[prefix](options, path);
    throw new Error("unexpected " + key);
  };
}

function jsonResponse(data, status) {
  return {
    ok: status < 400,
    status: status,
    json: async function () {
      return data;
    }
  };
}

test("subscribe creates inactive subscriber then adds to form (DOI)", async function () {
  const calls = [];
  globalThis.fetch = mockKit({
    "POST /subscribers": function (options) {
      const body = JSON.parse(options.body);
      calls.push(["create", body]);
      assert.equal(body.state, "inactive");
      return jsonResponse({ subscriber: { id: 1, state: "inactive" } }, 201);
    },
    "POST /forms/12345/subscribers": function (options) {
      const body = JSON.parse(options.body);
      calls.push(["form", body]);
      return jsonResponse({ subscriber: { id: 1 } }, 201);
    }
  });

  await subscribeWithDoubleOptIn(
    envBase(),
    "leader@example.com",
    "Ada",
    "https://mbddbook.com/tool/"
  );
  assert.equal(calls.length, 2);
});

test("createInactiveSubscriber never defaults to active", async function () {
  let body;
  globalThis.fetch = mockKit({
    "POST /subscribers": function (options) {
      body = JSON.parse(options.body);
      return jsonResponse({ subscriber: { id: 2, state: "inactive" } }, 200);
    }
  });
  await createInactiveSubscriber(envBase(), "a@b.com", "A");
  assert.equal(body.state, "inactive");
});

test("unconfirmed (inactive) subscriber is denied", async function () {
  globalThis.fetch = mockKit({
    "GET /subscribers?email_address=pending%40example.com&status=all&per_page=1&slim=true":
      function () {
        return jsonResponse(
          {
            subscribers: [
              {
                id: 9,
                email_address: "pending@example.com",
                state: "inactive"
              }
            ]
          },
          200
        );
      }
  });
  const result = await verifyConfirmedFormMember(
    envBase(),
    "pending@example.com"
  );
  assert.equal(result.ok, false);
  assert.equal(result.reason, "not_active");
});

test("form membership paginates beyond 10 subscribers (no email filter)", async function () {
  const pages = [];
  globalThis.fetch = mockKit({
    "GET /subscribers?email_address=member20%40example.com&status=all&per_page=1&slim=true":
      function () {
        return jsonResponse(
          {
            subscribers: [
              {
                id: 20,
                email_address: "member20@example.com",
                state: "active"
              }
            ]
          },
          200
        );
      },
    "GET /forms/12345/subscribers": function (_options, path) {
      pages.push(path);
      assert.equal(path.includes("email_address="), false);
      assert.match(path, /per_page=1000/);
      if (!path.includes("after=")) {
        const subscribers = [];
        for (let i = 1; i <= 1000; i++) {
          subscribers.push({
            id: i,
            email_address: "user" + i + "@example.com",
            state: "active"
          });
        }
        return jsonResponse(
          {
            subscribers: subscribers,
            pagination: {
              has_next_page: true,
              end_cursor: "CURSOR_PAGE_1"
            }
          },
          200
        );
      }
      assert.match(path, /after=CURSOR_PAGE_1/);
      return jsonResponse(
        {
          subscribers: [
            {
              id: 1001,
              email_address: "member20@example.com",
              state: "active"
            }
          ],
          pagination: { has_next_page: false, end_cursor: null }
        },
        200
      );
    }
  });

  const result = await verifyConfirmedFormMember(
    envBase(),
    "member20@example.com"
  );
  assert.equal(result.ok, true);
  assert.equal(pages.length, 2);
});

test("active but not on MbDD form is denied after full pagination", async function () {
  globalThis.fetch = mockKit({
    "GET /subscribers?email_address=other%40example.com&status=all&per_page=1&slim=true":
      function () {
        return jsonResponse(
          {
            subscribers: [
              { id: 4, email_address: "other@example.com", state: "active" }
            ]
          },
          200
        );
      },
    "GET /forms/12345/subscribers": function () {
      return jsonResponse(
        {
          subscribers: [
            { id: 1, email_address: "a@example.com", state: "active" }
          ],
          pagination: { has_next_page: false }
        },
        200
      );
    }
  });
  const result = await verifyConfirmedFormMember(
    envBase(),
    "other@example.com"
  );
  assert.equal(result.ok, false);
  assert.equal(result.reason, "not_on_form");
});

test("cancelled / unsubscribed subscriber is denied and sessions revoked", async function () {
  const db = createMemoryDb();
  const env = envBase();
  const email = "gone@example.com";
  await createSession(db, env, email);

  globalThis.fetch = mockKit({
    "GET /subscribers?email_address=gone%40example.com&status=all&per_page=1&slim=true":
      function () {
        return jsonResponse(
          {
            subscribers: [{ id: 5, email_address: email, state: "cancelled" }]
          },
          200
        );
      }
  });

  const membership = await verifyConfirmedFormMember(env, email);
  assert.equal(membership.ok, false);
  assert.equal(membership.reason, "not_active");
  await revokeSessionsForEmail(db, env, email);
  assert.ok(db._tables.sessions[0].revoked_at);
});

test("login link expires after TTL", async function () {
  const db = createMemoryDb();
  const env = envBase({ LOGIN_TTL_SECONDS: "1" });
  const created = await createLoginToken(db, env, "ttl@example.com");
  db._tables.login_tokens[0].expires_at = Math.floor(Date.now() / 1000) - 10;
  const consumed = await consumeLoginToken(db, env, created.rawToken);
  assert.equal(consumed.ok, false);
  assert.equal(consumed.reason, "expired_token");
});

test("login link cannot be reused", async function () {
  const db = createMemoryDb();
  const env = envBase();
  const created = await createLoginToken(db, env, "once@example.com");
  const first = await consumeLoginToken(db, env, created.rawToken);
  assert.equal(first.ok, true);
  const second = await consumeLoginToken(db, env, created.rawToken);
  assert.equal(second.ok, false);
  assert.equal(second.reason, "reused_token");
});

test("protected session fails closed when Kit unavailable", async function () {
  const db = createMemoryDb();
  const env = envBase();
  const session = await createSession(db, env, "user@example.com");
  const request = {
    headers: {
      get: function (name) {
        if (name === "Authorization") return "Bearer " + session.sessionToken;
        return null;
      }
    }
  };
  const auth = await requireAuthenticatedSession(
    db,
    env,
    request,
    async function () {
      return { ok: false, reason: "kit_unavailable" };
    }
  );
  assert.equal(auth.ok, false);
  assert.equal(auth.status, 503);
});

test("book preview and sample templates stream from D1; tool keys are not downloads", async function () {
  const db = createMemoryDb();
  const env = envBase();
  const keys = ["book-preview", "sample-templates"];
  for (const key of keys) {
    const resolved = resolveDownloadAssetKey(env, key);
    assert.ok(resolved);
    const payload = new TextEncoder().encode("fake-bytes-for-" + key);
    const meta =
      key === "book-preview"
        ? {
            asset_key: resolved,
            version: "1.1",
            content_type: "application/pdf"
          }
        : {
            asset_key: resolved,
            object_key: "early-access/" + key,
            filename: key + ".bin",
            content_type: "application/octet-stream"
          };
    await putAssetChunks(db, meta, payload, D1_SQL_CHUNK_BYTES);
    const read = await readAssetBytes(db, resolved);
    assert.ok(read);
    assert.equal(new TextDecoder().decode(read.bytes), "fake-bytes-for-" + key);
    if (key === "book-preview") {
      assert.equal(read.meta.version, "1.1");
      assert.equal(read.meta.display_label, bookPreviewLabel("1.1"));
      assert.equal(read.meta.filename, bookPreviewFilename("1.1"));
    }
  }

  assert.equal(resolveDownloadAssetKey(env, "wizard-app"), null);
  assert.equal(resolveAssetKey(env, "wizard-app"), "wizard-app");
  assert.equal(resolveAssetKey(env, "wizard-panel"), "wizard-panel");
});

test("authorised downloads are recorded with exact version before serving", async function () {
  const db = createMemoryDb();
  const env = envBase();
  await recordDownloadEvent(db, env, {
    email: "reader@example.com",
    asset_key: "book-preview",
    version: "1.1",
    filename: bookPreviewFilename("1.1")
  });
  assert.equal(db._tables.download_events.length, 1);
  assert.equal(db._tables.download_events[0].version, "1.1");
  assert.equal(
    db._tables.download_events[0].filename,
    bookPreviewFilename("1.1")
  );
  await recordDownloadEvent(db, env, {
    email: "reader@example.com",
    asset_key: "book-preview",
    version: "1.2",
    filename: bookPreviewFilename("1.2")
  });
  assert.equal(db._tables.download_events.length, 2);
  assert.equal(db._tables.download_events[1].version, "1.2");
});

test("download recording fails closed when fields are incomplete", async function () {
  const db = createMemoryDb();
  const env = envBase();
  await assert.rejects(async function () {
    await recordDownloadEvent(db, env, {
      email: "reader@example.com",
      asset_key: "book-preview",
      version: "",
      filename: "x.pdf"
    });
  });
  assert.equal(db._tables.download_events.length, 0);
});

test("upload-asset.mjs requires --version for book-preview", function () {
  const dir = mkdtempSync(join(tmpdir(), "mbdd-upload-"));
  const binPath = join(dir, "preview.bin");
  writeFileSync(binPath, randomBytes(1000));
  const script = fileURLToPath(
    new URL("../scripts/upload-asset.mjs", import.meta.url)
  );
  const missing = spawnSync(
    process.execPath,
    [script, "--key", "book-preview", "--file", binPath],
    { encoding: "utf8" }
  );
  assert.notEqual(missing.status, 0);
  assert.match(missing.stderr || "", /explicit --version/i);
});

test("upload-asset.mjs stages then promotes without deleting live content", function () {
  const dir = mkdtempSync(join(tmpdir(), "mbdd-upload-"));
  const binPath = join(dir, "preview.bin");
  // Simulate a multi-chunk preview (~120KB => 3 chunks at 40KB).
  writeFileSync(binPath, randomBytes(120000));
  const script = fileURLToPath(
    new URL("../scripts/upload-asset.mjs", import.meta.url)
  );
  const result = spawnSync(
    process.execPath,
    [
      script,
      "--key",
      "book-preview",
      "--file",
      binPath,
      "--version",
      "1.2"
    ],
    { encoding: "utf8" }
  );
  assert.equal(result.status, 0, result.stderr || result.stdout);
  const match = (result.stdout || "").match(/Wrote (.+\.sql)/);
  assert.ok(match, "expected SQL path in output");
  const sqlPath = match[1];
  assert.equal(sqlPath.startsWith(tmpdir()), true);
  const sql = readFileSync(sqlPath, "utf8");
  assert.match(sql, /INSERT INTO asset_contents/);
  assert.match(sql, /INSERT INTO asset_content_chunks/);
  assert.match(sql, /UPDATE asset_contents SET ready = 1/);
  assert.match(sql, /INSERT INTO asset_live/);
  assert.equal(/DELETE FROM asset_chunks/i.test(sql), false);
  assert.equal(/DELETE FROM assets/i.test(sql), false);
  assert.equal(/DELETE FROM asset_contents/i.test(sql), false);
  const statements = sql
    .split("\n")
    .filter(function (line) {
      return line && !line.startsWith("--");
    })
    .join("\n")
    .split(";\n")
    .filter(Boolean);
  for (const statement of statements) {
    assert.ok(
      Buffer.byteLength(statement + ";", "utf8") < 100000,
      "statement too large"
    );
  }
  assert.match(result.stdout, /--remote/);
  assert.match(result.stdout, /content_id=/);
});

test("replacement keeps previous complete file available until promote", async function () {
  const db = createMemoryDb();
  const v1 = new TextEncoder().encode("preview-bytes-v1.1");
  const v2 = new TextEncoder().encode("preview-bytes-v1.2-longer");
  await putAssetChunks(
    db,
    {
      asset_key: "book-preview",
      version: "1.1",
      content_type: "application/pdf"
    },
    v1,
    8
  );
  const liveBefore = await getLiveContentId(db, "book-preview");
  assert.ok(liveBefore);

  // Stage incomplete replacement: content row + partial chunks, not ready, not live.
  const stagingId = "book-preview#1.2#staging";
  await db
    .prepare(
      "INSERT INTO asset_contents (content_id, logical_key, object_key, filename, content_type, size_bytes, chunk_count, version, display_label, created_at, ready) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)"
    )
    .bind(
      stagingId,
      "book-preview",
      "early-access/MbDD Book Preview v1.2.pdf",
      "MbDD Book Preview v1.2.pdf",
      "application/pdf",
      v2.byteLength,
      2,
      "1.2",
      "MbDD Book Preview v1.2",
      Math.floor(Date.now() / 1000)
    )
    .run();
  await db
    .prepare(
      "INSERT INTO asset_content_chunks (content_id, chunk_index, bytes) VALUES (?, ?, ?)"
    )
    .bind(stagingId, 0, v2.subarray(0, 8))
    .run();

  const during = await readAssetBytes(db, "book-preview");
  assert.ok(during);
  assert.equal(during.meta.version, "1.1");
  assert.equal(new TextDecoder().decode(during.bytes), "preview-bytes-v1.1");
  assert.equal(await getLiveContentId(db, "book-preview"), liveBefore);

  await putAssetChunks(
    db,
    {
      asset_key: "book-preview",
      version: "1.2",
      content_type: "application/pdf"
    },
    v2,
    8
  );
  const after = await readAssetBytes(db, "book-preview");
  assert.equal(after.meta.version, "1.2");
  assert.equal(
    new TextDecoder().decode(after.bytes),
    "preview-bytes-v1.2-longer"
  );
  assert.notEqual(await getLiveContentId(db, "book-preview"), liveBefore);
  // Previous content remains intact for any reader that pinned it.
  const pinned = await getContentMeta(db, liveBefore);
  assert.ok(pinned);
  assert.equal(pinned.version, "1.1");
});

test("download pins content_id so a mid-read promote cannot mix versions", async function () {
  const db = createMemoryDb();
  const v1 = new TextEncoder().encode("AAAAAAAA");
  const v2 = new TextEncoder().encode("BBBBBBBBBBBB");
  await putAssetChunks(
    db,
    {
      asset_key: "book-preview",
      version: "1.1",
      content_type: "application/pdf"
    },
    v1,
    4
  );

  const pinnedId = await getLiveContentId(db, "book-preview");
  const pinnedMeta = await getContentMeta(db, pinnedId);
  const firstHalf = await db
    .prepare(
      "SELECT chunk_index, bytes FROM asset_content_chunks WHERE content_id = ? ORDER BY chunk_index ASC"
    )
    .bind(pinnedId)
    .all();
  assert.equal(firstHalf.results.length, 2);

  // Promote a replacement while the download still holds the old content_id.
  await putAssetChunks(
    db,
    {
      asset_key: "book-preview",
      version: "1.2",
      content_type: "application/pdf"
    },
    v2,
    4
  );

  const rest = await db
    .prepare(
      "SELECT chunk_index, bytes FROM asset_content_chunks WHERE content_id = ? ORDER BY chunk_index ASC"
    )
    .bind(pinnedId)
    .all();
  assert.equal(rest.results.length, pinnedMeta.chunk_count);
  const parts = rest.results.map(function (c) {
    return c.bytes;
  });
  const total = parts.reduce(function (sum, part) {
    return sum + part.byteLength;
  }, 0);
  assert.equal(total, pinnedMeta.size_bytes);
  const out = new Uint8Array(total);
  let offset = 0;
  for (let i = 0; i < parts.length; i++) {
    out.set(parts[i], offset);
    offset += parts[i].byteLength;
  }
  assert.equal(new TextDecoder().decode(out), "AAAAAAAA");
  assert.equal(pinnedMeta.version, "1.1");
  assert.equal(pinnedMeta.filename, bookPreviewFilename("1.1"));

  const live = await readAssetBytes(db, "book-preview");
  assert.equal(live.meta.version, "1.2");
  assert.equal(new TextDecoder().decode(live.bytes), "BBBBBBBBBBBB");
});

test("incomplete chunk sets fail closed", async function () {
  const db = createMemoryDb();
  const contentId = "book-preview#broken";
  await db
    .prepare(
      "INSERT INTO asset_contents (content_id, logical_key, object_key, filename, content_type, size_bytes, chunk_count, version, display_label, created_at, ready) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)"
    )
    .bind(
      contentId,
      "book-preview",
      "early-access/broken.pdf",
      "broken.pdf",
      "application/pdf",
      10,
      2,
      "9.9",
      "broken",
      Math.floor(Date.now() / 1000)
    )
    .run();
  await db
    .prepare(
      "INSERT INTO asset_content_chunks (content_id, chunk_index, bytes) VALUES (?, ?, ?)"
    )
    .bind(contentId, 0, new Uint8Array([1, 2, 3, 4, 5]))
    .run();
  await db
    .prepare("UPDATE asset_contents SET ready = 1 WHERE content_id = ?")
    .bind(contentId)
    .run();
  await db
    .prepare(
      "INSERT INTO asset_live (logical_key, content_id) VALUES (?, ?) ON CONFLICT(logical_key) DO UPDATE SET content_id = excluded.content_id"
    )
    .bind("book-preview", contentId)
    .run();

  await assert.rejects(async function () {
    await readAssetBytes(db, "book-preview");
  }, /asset_incomplete/);
});

test("e2e download records and names the exact version served during replacement", async function () {
  const db = createMemoryDb();
  const env = envBase({ DB: db });
  const email = "reader@example.com";
  const session = await createSession(db, env, email);

  await putAssetChunks(
    db,
    {
      asset_key: "book-preview",
      version: DEFAULT_BOOK_PREVIEW_VERSION,
      content_type: "application/pdf"
    },
    new TextEncoder().encode("%PDF-1.3-live"),
    D1_SQL_CHUNK_BYTES
  );

  globalThis.fetch = mockKit({
    "GET /subscribers?email_address=reader%40example.com&status=all&per_page=1&slim=true":
      function () {
        return jsonResponse(
          {
            subscribers: [{ id: 1, email_address: email, state: "active" }]
          },
          200
        );
      },
    "GET /forms/12345/subscribers": function () {
      return jsonResponse(
        {
          subscribers: [{ email_address: email }],
          pagination: { has_next_page: false }
        },
        200
      );
    }
  });

  const requestV1 = {
    headers: {
      get: function (name) {
        if (name === "Authorization") return "Bearer " + session.sessionToken;
        return null;
      }
    }
  };
  const resV1 = await __test.handleDownload(
    requestV1,
    env,
    "/api/download/book-preview"
  );
  assert.equal(resV1.status, 200);
  assert.equal(resV1.headers.get("X-MbDD-Asset-Version"), "1.3");
  assert.equal(
    resV1.headers.get("Content-Disposition"),
    'attachment; filename="MbDD Book Preview v1.3.pdf"'
  );
  assert.equal(await resV1.text(), "%PDF-1.3-live");
  assert.equal(db._tables.download_events[0].version, "1.3");

  // Replace while another client could still be finishing a pinned earlier read.
  const pinnedId = db._tables.download_events.length;
  await putAssetChunks(
    db,
    {
      asset_key: "book-preview",
      version: "1.4",
      content_type: "application/pdf"
    },
    new TextEncoder().encode("%PDF-1.4-new"),
    D1_SQL_CHUNK_BYTES
  );
  assert.ok(pinnedId >= 1);

  const resV2 = await __test.handleDownload(
    requestV1,
    env,
    "/api/download/book-preview"
  );
  assert.equal(resV2.status, 200);
  assert.equal(resV2.headers.get("X-MbDD-Asset-Version"), "1.4");
  assert.equal(
    resV2.headers.get("X-MbDD-Asset-Label"),
    "MbDD Book Preview v1.4"
  );
  assert.equal(
    resV2.headers.get("Content-Disposition"),
    'attachment; filename="MbDD Book Preview v1.4.pdf"'
  );
  assert.equal(await resV2.text(), "%PDF-1.4-new");
  assert.equal(db._tables.download_events.length, 2);
  assert.equal(db._tables.download_events[1].version, "1.4");
  assert.equal(
    db._tables.download_events[1].filename,
    "MbDD Book Preview v1.4.pdf"
  );
});

test("CORS allows only exact mbddbook.com HTTPS origins and exposes asset version headers", function () {
  const env = envBase();
  assert.deepEqual(allowedOrigins(env), [
    "https://mbddbook.com",
    "https://www.mbddbook.com"
  ]);
  const ok = corsHeaders(env, "https://mbddbook.com");
  assert.equal(ok["Access-Control-Allow-Origin"], "https://mbddbook.com");
  assert.match(
    ok["Access-Control-Expose-Headers"],
    /X-MbDD-Asset-Version/
  );
  assert.match(ok["Access-Control-Expose-Headers"], /X-MbDD-Asset-Label/);
  assert.match(ok["Access-Control-Expose-Headers"], /Content-Disposition/);
  const www = corsHeaders(env, "https://www.mbddbook.com");
  assert.equal(www["Access-Control-Allow-Origin"], "https://www.mbddbook.com");
  const evil = corsHeaders(env, "https://evil.mbddbook.com");
  assert.equal(evil["Access-Control-Allow-Origin"], "https://mbddbook.com");
  const http = corsHeaders(env, "http://mbddbook.com");
  assert.equal(http["Access-Control-Allow-Origin"], "https://mbddbook.com");
});

test("Zoho send uses hello@ From, mbdd@ reply-to, and public contact in footer", async function () {
  clearZohoTokenCache();
  const calls = [];
  const fetchImpl = async function (url, options) {
    calls.push({ url: url, options: options });
    if (String(url).includes("accounts.zoho.eu")) {
      return jsonResponse({ access_token: "atok", expires_in: 3600 }, 200);
    }
    if (String(url).includes("mail.zoho.eu")) {
      const body = JSON.parse(options.body);
      assert.equal(body.fromAddress, "hello@bisonel.com");
      assert.equal(body.replyTo, "mbdd@bisonel.com");
      assert.match(body.subject, /^Your MbDD /);
      assert.match(body.content, /MbDD/);
      assert.match(body.content, /mbdd@bisonel\.com/);
      assert.equal(body.content.includes("hello@bisonel.com"), false);
      return jsonResponse({ status: { code: 200 } }, 200);
    }
    throw new Error("unexpected url " + url);
  };

  await sendSignInEmail(
    envBase(),
    "reader@example.com",
    "https://mbdd-gate.example.workers.dev/login?token=abc",
    fetchImpl
  );
  assert.equal(calls[0].url, "https://accounts.zoho.eu/oauth/v2/token");
});

test("Zoho FROM_EMAIL and REPLY_TO_EMAIL vars override defaults", async function () {
  clearZohoTokenCache();
  let body;
  const fetchImpl = async function (url, options) {
    if (String(url).includes("accounts.zoho.eu")) {
      return jsonResponse({ access_token: "atok", expires_in: 3600 }, 200);
    }
    body = JSON.parse(options.body);
    return jsonResponse({ status: { code: 200 } }, 200);
  };
  await sendSignInEmail(
    envBase({
      FROM_EMAIL: "mail@bisonel.net",
      REPLY_TO_EMAIL: "mbdd@bisonel.com"
    }),
    "reader@example.com",
    "https://mbdd-gate.example.workers.dev/login?token=abc",
    fetchImpl
  );
  assert.equal(body.fromAddress, "mail@bisonel.net");
  assert.equal(body.replyTo, "mbdd@bisonel.com");
  assert.match(body.content, /mbdd@bisonel\.com/);
  assert.equal(body.content.includes("mail@bisonel.net"), false);
});

test("public site contact config points at mbdd@", function () {
  const contact = readFileSync(
    fileURLToPath(new URL("../../../js/site-contact.js", import.meta.url)),
    "utf8"
  );
  assert.match(contact, /EMAIL:\s*"mbdd@bisonel\.com"/);
  assert.match(contact, /DISPLAY_NAME:\s*"MbDD"/);
  assert.equal(contact.includes("FUTURE_EMAIL"), false);
});

test("token hashes are stored, not raw tokens", async function () {
  const db = createMemoryDb();
  const env = envBase();
  const created = await createLoginToken(db, env, "hash@example.com");
  const expected = await hashToken(created.rawToken, PEPPER);
  assert.equal(db._tables.login_tokens[0].token_hash, expected);
  assert.notEqual(db._tables.login_tokens[0].token_hash, created.rawToken);
});

test("normaliseEmail lowercases", function () {
  assert.equal(normaliseEmail(" Ada@Example.COM "), "ada@example.com");
});

test("node crypto available for upload tooling", function () {
  const hex = createHash("sha256").update(randomBytes(8)).digest("hex");
  assert.equal(hex.length, 64);
});

test("D1_SQL_CHUNK_BYTES stays within SQL limit when hex-encoded", function () {
  assert.equal(D1_SQL_CHUNK_BYTES, 40000);
  const overhead = 120;
  assert.ok(D1_SQL_CHUNK_BYTES * 2 + overhead < 100000);
});

test("launch asset object keys use Book Preview v1.3 and templates v1.6", function () {
  assert.equal(DEFAULT_BOOK_PREVIEW_VERSION, "1.3");
  assert.equal(DEFAULT_FILENAMES["book-preview"], "MbDD Book Preview v1.3.pdf");
  assert.equal(
    DEFAULT_FILENAMES["sample-templates"],
    "MbDD - Starter Download Bundle - v1.6.zip"
  );
  assert.equal(bookPreviewLabel("1.3"), "MbDD Book Preview v1.3");
  assert.equal(bookPreviewFilename("1.3"), "MbDD Book Preview v1.3.pdf");
  assert.match(DEFAULT_OBJECT_KEYS["book-preview"], /MbDD Book Preview v1\.3\.pdf$/);
  assert.match(DEFAULT_OBJECT_KEYS["sample-templates"], /v1\.6\.zip$/);
  assert.equal(/Early Access/i.test(DEFAULT_FILENAMES["book-preview"]), false);
});

test("public tool client clears tool UI on logout and invalid session", function () {
  const client = readFileSync(
    fileURLToPath(new URL("../../../js/tool-access.js", import.meta.url)),
    "utf8"
  );
  assert.match(client, /function clearTool\s*\(/);
  assert.match(client, /function invalidateSession\s*\(/);
  assert.match(client, /clearTool\(\)/);
  assert.match(client, /ea-logout[\s\S]*clearTool\(\)/);
  assert.match(client, /invalidateSession\(/);
  assert.match(client, /\/api\/tool\/panel/);
  assert.match(client, /\/api\/tool\/app\.js/);
  assert.match(client, /mbddbook\.com\/tool\//);
  assert.match(client, /showConfirmedBanner/);
  assert.match(client, /showInboxChecklist/);
  assert.match(client, /confirmed/);
  assert.match(client, /friendlyError/);
  assert.match(client, /ea-login-status/);
  assert.match(client, /out\.data\.error/);
  assert.equal(client.includes("/api/wizard/"), false);
  assert.equal(client.includes("wizard/diagnostic"), false);
  assert.equal(client.includes("PLACEHOLDER_MODE)"), false);
  assert.equal(/Ask the publisher|GitHub Pages|Kit double opt-in/.test(client), false);
  /* Placeholder mode must not open the check-your-inbox checklist. */
  assert.match(
    client,
    /isPlaceholder\(c\)[\s\S]*?showStatus\([\s\S]*?preview[\s\S]*?return;\s*\}[\s\S]*?api\("\/api\/subscribe"/
  );
});

test("approved public copy messages avoid internal infrastructure terms", function () {
  assert.match(__test.GENERIC_SUBSCRIBE, /Check your inbox/);
  assert.equal(/Kit confirmation|D1|GitHub Pages/.test(__test.GENERIC_SUBSCRIBE), false);
  assert.match(__test.GENERIC_LOGIN, /hello@bisonel\.com/);
  assert.equal(/eligible/.test(__test.GENERIC_LOGIN), false);

  const toolPage = readFileSync(
    fileURLToPath(new URL("../../../tool/index.html", import.meta.url)),
    "utf8"
  );
  assert.match(toolPage, /id="ea-confirmed-banner"/);
  assert.match(toolPage, /id="ea-subscribe-checklist"/);
  assert.match(toolPage, /id="ea-guest-returning"/);
  assert.match(toolPage, /id="ea-guest-hero-pitch"/);
  assert.match(toolPage, /resource-workspace/);
  assert.match(toolPage, /Jump straight to sign in/);
  assert.match(toolPage, /Download Starter Download Bundle v1\.6 \(ZIP\)/);
  assert.equal(toolPage.includes("About three minutes."), false);
  assert.equal(/GitHub Pages|Ask the publisher|Kit double/.test(toolPage), false);

  const home = readFileSync(
    fileURLToPath(new URL("../../../index.html", import.meta.url)),
    "utf8"
  );
  assert.match(home, /20 chapters and 6 parts/);
  assert.equal(home.includes("19 chapters"), false);

  const loginPage = readFileSync(
    fileURLToPath(new URL("../src/login-page.js", import.meta.url)),
    "utf8"
  );
  assert.match(loginPage, /Confirm your sign-in \| MbDD/);
  assert.match(loginPage, /Continue to your MbDD resources/);
  assert.match(loginPage, /Finish signing in to MbDD/);
  assert.match(loginPage, /canContinue/);
  assert.match(loginPage, /Request a new sign-in link/);
  assert.match(loginPage, /fonts\/fonts\.css/);
  assert.match(loginPage, /tool\/#sign-in/);
});

test("reader-facing Worker errors avoid terse technical phrases", function () {
  const src = readFileSync(
    fileURLToPath(new URL("../src/index.js", import.meta.url)),
    "utf8"
  );
  assert.equal(src.includes('"Not configured."'), false);
  assert.equal(src.includes('"Unauthorised."'), false);
  assert.equal(src.includes('"Unknown asset."'), false);
  assert.match(src, /Please sign in again to continue/);
  assert.match(src, /That download is not available/);
});

test("public site redirects /diagnostic/ to /tool/", function () {
  const redirect = readFileSync(
    fileURLToPath(new URL("../../../diagnostic/index.html", import.meta.url)),
    "utf8"
  );
  assert.match(redirect, /url=\.\.\/tool\//);
  assert.match(redirect, /location\.replace/);
  assert.match(redirect, /location\.search/);
  assert.match(redirect, /location\.hash/);
});

test("kit-config points at live Worker with PLACEHOLDER_MODE false", function () {
  const config = readFileSync(
    fileURLToPath(new URL("../../../js/kit-config.js", import.meta.url)),
    "utf8"
  );
  assert.match(
    config,
    /WORKER_ENDPOINT:\s*"https:\/\/mbdd-gate\.bisonel\.workers\.dev"/
  );
  assert.equal(/WORKER_ENDPOINT:\s*"[^"]+\/"/.test(config), false);
  assert.match(config, /KIT_FORM_ID:\s*"10384909"/);
  assert.match(config, /PLACEHOLDER_MODE:\s*false/);
  assert.match(config, /mbddbook\.com\/tool\//);
});

test("site header groups tool and templates under Resources", function () {
  const pages = [
    "../../../index.html",
    "../../../tool/index.html",
    "../../../master-template/index.html",
    "../../../author/index.html",
    "../../../contact/index.html",
    "../../../privacy/index.html"
  ];
  for (const rel of pages) {
    const html = readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");
    assert.match(html, /nav-item--has-submenu/);
    assert.match(html, />\s*Resources\s*/);
    assert.match(html, /Mode &amp; Innovation Tax Tool/);
    assert.match(html, /Master Template/);
    assert.match(html, /id="nav-resources-menu"/);
    assert.match(html, /aria-controls="nav-resources-menu"/);
    assert.match(html, /Get the Preview &amp; Tool/);
    assert.equal(html.includes("Get notified"), false);
    assert.match(html, /an imprint of BISONEL LTD/);
    assert.match(html, /Consulting \(bisonel\.com\)/);
    const nav = html.match(/<ul class="nav-list" id="site-nav">[\s\S]*?<\/ul>/);
    assert.ok(nav, "expected site-nav list");
    assert.equal(/>\s*MbDD Tool\s*</.test(nav[0]), false);
  }
  const mainJs = readFileSync(
    fileURLToPath(new URL("../../../js/main.js", import.meta.url)),
    "utf8"
  );
  assert.match(mainJs, /nav-submenu-toggle/);
  assert.match(mainJs, /ArrowDown/);
  assert.match(mainJs, /Escape/);
  assert.match(mainJs, /setSubmenuOpen/);
  assert.match(mainJs, /aria-expanded/);
  assert.match(mainJs, /mouseenter/);
  assert.match(mainJs, /mouseleave/);
  assert.match(mainJs, /focusout/);
  assert.match(mainJs, /event\.detail\s*>\s*0/);

  const styles = readFileSync(
    fileURLToPath(new URL("../../../css/styles.css", import.meta.url)),
    "utf8"
  );
  assert.match(styles, /\.nav-item--has-submenu\.is-open\s*>\s*\.nav-submenu/);
  assert.equal(
    /\.nav-item--has-submenu:hover\s*>\s*\.nav-submenu/.test(styles),
    false,
    "desktop submenu must not open from :hover alone"
  );
  assert.equal(
    /\.nav-item--has-submenu:focus-within\s*>\s*\.nav-submenu/.test(styles),
    false,
    "desktop submenu must not open from :focus-within alone"
  );
});
