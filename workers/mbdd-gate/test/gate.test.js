import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import test from "node:test";

import { putAssetChunks, readAssetBytes, resolveAssetKey } from "../src/assets.js";
import {
  consumeLoginToken,
  createLoginToken,
  createSession,
  requireAuthenticatedSession,
  revokeSessionsForEmail
} from "../src/auth.js";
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
      FROM_EMAIL: "mbdd@bisonel.com",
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
    const key = method + " " + url.replace("https://api.kit.com/v4", "");
    if (!handlers[key]) {
      const err = new Error("unexpected " + key);
      throw err;
    }
    return handlers[key](options);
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
    "https://mbddbook.com/diagnostic/"
  );
  assert.equal(calls.length, 2);
  assert.equal(calls[0][0], "create");
  assert.equal(calls[1][0], "form");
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

test("confirmed form member is allowed", async function () {
  globalThis.fetch = mockKit({
    "GET /subscribers?email_address=ok%40example.com&status=all&per_page=1&slim=true":
      function () {
        return jsonResponse(
          {
            subscribers: [
              { id: 3, email_address: "ok@example.com", state: "active" }
            ]
          },
          200
        );
      },
    "GET /forms/12345/subscribers?email_address=ok%40example.com&status=active&per_page=10&slim=true":
      function () {
        return jsonResponse(
          {
            subscribers: [
              { id: 3, email_address: "ok@example.com", state: "active" }
            ]
          },
          200
        );
      }
  });
  const result = await verifyConfirmedFormMember(envBase(), "ok@example.com");
  assert.equal(result.ok, true);
});

test("active but not on MbDD form is denied", async function () {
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
    "GET /forms/12345/subscribers?email_address=other%40example.com&status=active&per_page=10&slim=true":
      function () {
        return jsonResponse({ subscribers: [] }, 200);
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
            subscribers: [
              { id: 5, email_address: email, state: "cancelled" }
            ]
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
  // Force expiry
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

test("protected session denied when unsubscribed", async function () {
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
      return { ok: false, reason: "not_active", state: "cancelled" };
    }
  );
  assert.equal(auth.ok, false);
  assert.equal(auth.status, 403);
  assert.ok(db._tables.sessions[0].revoked_at);
});

test("book preview and sample templates stream from D1; wizard requires auth session", async function () {
  const db = createMemoryDb();
  const env = envBase();
  const keys = ["book-preview", "sample-templates"];
  for (const key of keys) {
    const resolved = resolveAssetKey(env, key);
    assert.ok(resolved);
    const payload = new TextEncoder().encode("fake-bytes-for-" + key);
    await putAssetChunks(
      db,
      {
        asset_key: resolved,
        object_key: "early-access/" + key,
        filename: key + ".bin",
        content_type: "application/octet-stream"
      },
      payload,
      100
    );
    const read = await readAssetBytes(db, resolved);
    assert.ok(read);
    assert.equal(new TextDecoder().decode(read.bytes), "fake-bytes-for-" + key);
  }

  // Wizard access is not a D1 download asset; it is an authenticated Worker route.
  assert.equal(resolveAssetKey(env, "wizard"), null);

  const session = await createSession(db, env, "wizard@example.com");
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
      return { ok: true, state: "active" };
    }
  );
  assert.equal(auth.ok, true);
  assert.equal(auth.email, "wizard@example.com");
});

test("Zoho send uses EU endpoints and mbdd@bisonel.com", async function () {
  clearZohoTokenCache();
  const calls = [];
  const fetchImpl = async function (url, options) {
    calls.push({ url: url, options: options });
    if (String(url).includes("accounts.zoho.eu")) {
      return jsonResponse({ access_token: "atok", expires_in: 3600 }, 200);
    }
    if (String(url).includes("mail.zoho.eu")) {
      const body = JSON.parse(options.body);
      assert.equal(body.fromAddress, "mbdd@bisonel.com");
      assert.equal(body.replyTo, "mbdd@bisonel.com");
      assert.match(body.content, /15 minutes/);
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
  assert.match(calls[1].url, /mail\.zoho\.eu\/api\/accounts\/acct\/messages/);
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

// Keep crypto import used for coverage of node crypto availability in CI.
test("node crypto available for upload tooling", function () {
  const hex = createHash("sha256").update(randomBytes(8)).digest("hex");
  assert.equal(hex.length, 64);
});
