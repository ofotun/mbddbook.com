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
      REPLY_TO_EMAIL: "hello@bisonel.com",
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
    "MbDD Book Preview v1.1.pdf"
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

test("upload-asset.mjs keeps each SQL statement under 100KB and writes outside repo", function () {
  const dir = mkdtempSync(join(tmpdir(), "mbdd-upload-"));
  const binPath = join(dir, "preview.bin");
  // Simulate a multi-chunk preview (~120KB => 3 chunks at 40KB).
  writeFileSync(binPath, randomBytes(120000));
  const script = fileURLToPath(
    new URL("../scripts/upload-asset.mjs", import.meta.url)
  );
  const result = spawnSync(
    process.execPath,
    [script, "--key", "book-preview", "--file", binPath],
    { encoding: "utf8" }
  );
  assert.equal(result.status, 0, result.stderr || result.stdout);
  const match = (result.stdout || "").match(/Wrote (.+\.sql)/);
  assert.ok(match, "expected SQL path in output");
  const sqlPath = match[1];
  assert.equal(sqlPath.startsWith(tmpdir()), true);
  const sql = readFileSync(sqlPath, "utf8");
  const statements = sql.split(";\n").filter(Boolean);
  for (const statement of statements) {
    assert.ok(
      Buffer.byteLength(statement + ";", "utf8") < 100000,
      "statement too large"
    );
  }
  assert.match(result.stdout, /--remote/);
});

test("CORS allows only exact mbddbook.com HTTPS origins", function () {
  const env = envBase();
  assert.deepEqual(allowedOrigins(env), [
    "https://mbddbook.com",
    "https://www.mbddbook.com"
  ]);
  const ok = corsHeaders(env, "https://mbddbook.com");
  assert.equal(ok["Access-Control-Allow-Origin"], "https://mbddbook.com");
  const www = corsHeaders(env, "https://www.mbddbook.com");
  assert.equal(www["Access-Control-Allow-Origin"], "https://www.mbddbook.com");
  const evil = corsHeaders(env, "https://evil.mbddbook.com");
  assert.equal(evil["Access-Control-Allow-Origin"], "https://mbddbook.com");
  const http = corsHeaders(env, "http://mbddbook.com");
  assert.equal(http["Access-Control-Allow-Origin"], "https://mbddbook.com");
});

test("Zoho send uses EU endpoints and configured FROM/REPLY (hello@ temporary)", async function () {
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
      assert.equal(body.replyTo, "hello@bisonel.com");
      assert.match(body.subject, /^Your MbDD /);
      assert.match(body.content, /MbDD/);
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

test("Zoho FROM_EMAIL and REPLY_TO_EMAIL vars override the temporary default", async function () {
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
      FROM_EMAIL: "mbdd@bisonel.com",
      REPLY_TO_EMAIL: "mbdd@bisonel.com"
    }),
    "reader@example.com",
    "https://mbdd-gate.example.workers.dev/login?token=abc",
    fetchImpl
  );
  assert.equal(body.fromAddress, "mbdd@bisonel.com");
  assert.equal(body.replyTo, "mbdd@bisonel.com");
});

test("public site contact config points at hello@ until mbdd@ receives mail", function () {
  const contact = readFileSync(
    fileURLToPath(new URL("../../../js/site-contact.js", import.meta.url)),
    "utf8"
  );
  assert.match(contact, /EMAIL:\s*"hello@bisonel\.com"/);
  assert.match(contact, /FUTURE_EMAIL:\s*"mbdd@bisonel\.com"/);
  assert.match(contact, /DISPLAY_NAME:\s*"MbDD"/);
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

test("launch asset object keys use Book Preview v1.1 and templates v1.4", function () {
  assert.equal(DEFAULT_BOOK_PREVIEW_VERSION, "1.1");
  assert.equal(DEFAULT_FILENAMES["book-preview"], "MbDD Book Preview v1.1.pdf");
  assert.equal(
    DEFAULT_FILENAMES["sample-templates"],
    "MbDD - Starter Download Bundle - v1.4.zip"
  );
  assert.equal(bookPreviewLabel("1.2"), "MbDD Book Preview v1.2");
  assert.equal(bookPreviewFilename("1.2"), "MbDD Book Preview v1.2.pdf");
  assert.match(DEFAULT_OBJECT_KEYS["book-preview"], /MbDD Book Preview v1\.1\.pdf$/);
  assert.match(DEFAULT_OBJECT_KEYS["sample-templates"], /v1\.4\.zip$/);
  assert.equal(/Early Access/i.test(DEFAULT_FILENAMES["book-preview"]), false);
});

test("public tool client clears tool UI on logout and invalid session", function () {
  const client = readFileSync(
    fileURLToPath(new URL("../../../js/early-access.js", import.meta.url)),
    "utf8"
  );
  assert.match(client, /function clearWizard\s*\(/);
  assert.match(client, /function invalidateSession\s*\(/);
  assert.match(client, /clearWizard\(\)/);
  assert.match(client, /ea-logout[\s\S]*clearWizard\(\)/);
  assert.match(client, /invalidateSession\(/);
  assert.match(client, /mbddbook\.com\/tool\//);
  assert.equal(client.includes("wizard/diagnostic"), false);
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

test("kit-config keeps PLACEHOLDER_MODE true with Kit form id set", function () {
  const config = readFileSync(
    fileURLToPath(new URL("../../../js/kit-config.js", import.meta.url)),
    "utf8"
  );
  assert.match(config, /KIT_FORM_ID:\s*"10384909"/);
  assert.match(config, /PLACEHOLDER_MODE:\s*true/);
  assert.match(config, /mbddbook\.com\/tool\//);
});
