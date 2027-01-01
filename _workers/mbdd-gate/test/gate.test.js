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
  grantAccessAndCreateSession,
  peekLoginToken,
  requireAuthenticatedSession,
  revokeSessionsForEmail
} from "../src/auth.js";
import { allowedOrigins, corsHeaders } from "../src/cors.js";
import { hashToken, normaliseEmail, nowSeconds } from "../src/crypto.js";
import {
  activateConfirmedSubscriber,
  classifySubscriber,
  createActiveSubscriber,
  getSubscriberById,
  verifyConfirmedFormMember
} from "../src/kit.js";
import { upsertMembershipGrant } from "../src/grants.js";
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

test("activateConfirmedSubscriber trusts write responses without list re-read", async function () {
  const calls = [];
  globalThis.fetch = mockKit({
    "GET /subscribers?email_address=leader%40example.com&status=all&per_page=1&slim=true":
      function () {
        calls.push("lookup");
        return jsonResponse({ subscribers: [] }, 200);
      },
    "POST /subscribers": function (options) {
      const body = JSON.parse(options.body);
      calls.push(["create", body]);
      assert.equal(body.state, "active");
      return jsonResponse(
        {
          subscriber: {
            id: 1,
            email_address: "leader@example.com",
            state: "active"
          }
        },
        201
      );
    },
    "POST /forms/12345/subscribers": function (options) {
      const body = JSON.parse(options.body);
      calls.push(["form", body]);
      return jsonResponse(
        {
          subscriber: {
            id: 1,
            email_address: "leader@example.com",
            state: "active",
            added_at: "2026-01-01T00:00:00Z"
          }
        },
        201
      );
    },
    "GET /forms/12345/subscribers": function () {
      throw new Error("must not re-read form list after activate writes");
    }
  });

  const result = await activateConfirmedSubscriber(
    envBase(),
    "leader@example.com",
    "Ada",
    "https://mbddbook.com/tool/"
  );
  assert.equal(result.ok, true);
  assert.equal(result.subscriberId, 1);
  assert.equal(result.source, "write_trust");
  assert.equal(calls.filter(function (c) {
    return c === "lookup";
  }).length, 1);
});

test("createActiveSubscriber never creates inactive", async function () {
  let body;
  globalThis.fetch = mockKit({
    "POST /subscribers": function (options) {
      body = JSON.parse(options.body);
      return jsonResponse({ subscriber: { id: 2, state: "active" } }, 200);
    }
  });
  await createActiveSubscriber(envBase(), "a@b.com", "A");
  assert.equal(body.state, "active");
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

test("classifySubscriber distinguishes new, active, pending, and cancelled", async function () {
  const env = envBase();

  globalThis.fetch = mockKit({
    "GET /subscribers?email_address=new%40gmail.com&status=all&per_page=1&slim=true":
      function () {
        return jsonResponse({ subscribers: [] }, 200);
      }
  });
  assert.equal((await classifySubscriber(env, "new@gmail.com")).kind, "new");

  globalThis.fetch = mockKit({
    "GET /subscribers?email_address=pending%40example.com&status=all&per_page=1&slim=true":
      function () {
        return jsonResponse(
          {
            subscribers: [
              { id: 2, email_address: "pending@example.com", state: "inactive" }
            ]
          },
          200
        );
      }
  });
  const pending = await classifySubscriber(env, "pending@example.com");
  assert.equal(pending.kind, "needs_activation");
  assert.equal(pending.state, "inactive");

  globalThis.fetch = mockKit({
    "GET /subscribers?email_address=gone%40example.com&status=all&per_page=1&slim=true":
      function () {
        return jsonResponse(
          {
            subscribers: [
              { id: 3, email_address: "gone@example.com", state: "cancelled" }
            ]
          },
          200
        );
      }
  });
  assert.equal(
    (await classifySubscriber(env, "gone@example.com")).kind,
    "needs_activation"
  );

  globalThis.fetch = mockKit({
    "GET /subscribers?email_address=member%40example.com&status=all&per_page=1&slim=true":
      function () {
        return jsonResponse(
          {
            subscribers: [
              { id: 4, email_address: "member@example.com", state: "active" }
            ]
          },
          200
        );
      },
    "GET /forms/12345/subscribers": function () {
      return jsonResponse(
        {
          subscribers: [{ email_address: "member@example.com" }],
          pagination: { has_next_page: false }
        },
        200
      );
    }
  });
  assert.equal(
    (await classifySubscriber(env, "member@example.com")).kind,
    "active_member"
  );
});

function jsonRequest(body, extras) {
  const headers = Object.assign(
    {
      "Content-Type": "application/json",
      get: function (name) {
        if (name === "Content-Type") return "application/json";
        if (name === "CF-Connecting-IP") return "203.0.113.10";
        if (extras && extras.headers && extras.headers[name]) {
          return extras.headers[name];
        }
        return null;
      }
    },
    extras && extras.headers ? {} : {}
  );
  return {
    headers: {
      get: function (name) {
        if (name === "Content-Type") return "application/json";
        if (name === "CF-Connecting-IP") return "203.0.113.10";
        if (name === "Authorization" && extras && extras.auth) {
          return extras.auth;
        }
        return null;
      }
    },
    json: async function () {
      return body;
    }
  };
}

test("access request rejects missing consent", async function () {
  const db = createMemoryDb();
  const env = envBase({ DB: db });
  const res = await __test.handleAccessRequest(
    jsonRequest({
      email: "reader@gmail.com",
      first_name: "Ada",
      consent: false
    }),
    env,
    new URL("https://mbdd-gate.example.workers.dev/api/access/request")
  );
  assert.equal(res.status, 400);
  const data = await res.json();
  assert.match(data.error, /consent/i);
});

test("access request accepts personal email and sends activate link for new readers", async function () {
  const db = createMemoryDb();
  const env = envBase({ DB: db });
  const emails = [];
  clearZohoTokenCache();

  globalThis.fetch = async function (url, options) {
    const full = String(url);
    if (full.includes("accounts.zoho.eu")) {
      return jsonResponse({ access_token: "atok", expires_in: 3600 }, 200);
    }
    if (full.includes("mail.zoho.eu")) {
      emails.push(JSON.parse(options.body));
      return jsonResponse({ status: { code: 200 } }, 200);
    }
    if (full.includes("api.kit.com/v4/subscribers?email_address=")) {
      return jsonResponse({ subscribers: [] }, 200);
    }
    throw new Error("unexpected " + full);
  };

  const res = await __test.handleAccessRequest(
    jsonRequest({
      email: "ada.lovelace@gmail.com",
      first_name: "Ada",
      consent: true,
      referrer: "https://mbddbook.com/tool/"
    }),
    env,
    new URL("https://mbdd-gate.example.workers.dev/api/access/request")
  );
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.message, __test.GENERIC_ACCESS);
  assert.equal(emails.length, 1);
  assert.equal(db._tables.login_tokens.length, 1);
  assert.equal(db._tables.login_tokens[0].purpose, "activate");
  assert.equal(db._tables.login_tokens[0].first_name, "Ada");
  assert.match(emails[0].content, /Your single-use link for MbDD is ready/);
  assert.match(emails[0].content, /Confirm email and continue/);
});

test("access request sends signin link for existing confirmed members", async function () {
  const db = createMemoryDb();
  const env = envBase({ DB: db });
  clearZohoTokenCache();
  const email = "member@example.com";

  globalThis.fetch = async function (url, options) {
    const full = String(url);
    if (full.includes("accounts.zoho.eu")) {
      return jsonResponse({ access_token: "atok", expires_in: 3600 }, 200);
    }
    if (full.includes("mail.zoho.eu")) {
      return jsonResponse({ status: { code: 200 } }, 200);
    }
    if (full.includes("email_address=member%40example.com")) {
      return jsonResponse(
        {
          subscribers: [{ id: 9, email_address: email, state: "active" }]
        },
        200
      );
    }
    if (full.includes("/forms/12345/subscribers")) {
      return jsonResponse(
        {
          subscribers: [{ email_address: email }],
          pagination: { has_next_page: false }
        },
        200
      );
    }
    throw new Error("unexpected " + full);
  };

  const res = await __test.handleAccessRequest(
    jsonRequest({
      email: email,
      first_name: "Mo",
      consent: true
    }),
    env,
    new URL("https://mbdd-gate.example.workers.dev/api/access/request")
  );
  assert.equal(res.status, 200);
  assert.equal((await res.json()).message, __test.GENERIC_ACCESS);
  assert.equal(db._tables.login_tokens[0].purpose, "signin");
});

test("access request for cancelled readers uses activate purpose and revokes sessions", async function () {
  const db = createMemoryDb();
  const env = envBase({ DB: db });
  const email = "gone@example.com";
  await createSession(db, env, email);
  clearZohoTokenCache();

  globalThis.fetch = async function (url) {
    const full = String(url);
    if (full.includes("accounts.zoho.eu")) {
      return jsonResponse({ access_token: "atok", expires_in: 3600 }, 200);
    }
    if (full.includes("mail.zoho.eu")) {
      return jsonResponse({ status: { code: 200 } }, 200);
    }
    if (full.includes("email_address=gone%40example.com")) {
      return jsonResponse(
        {
          subscribers: [{ id: 5, email_address: email, state: "cancelled" }]
        },
        200
      );
    }
    throw new Error("unexpected " + full);
  };

  const res = await __test.handleAccessRequest(
    jsonRequest({
      email: email,
      first_name: "Gone",
      consent: true
    }),
    env,
    new URL("https://mbdd-gate.example.workers.dev/api/access/request")
  );
  assert.equal(res.status, 200);
  assert.equal(db._tables.login_tokens[0].purpose, "activate");
  assert.ok(db._tables.sessions[0].revoked_at);
});

test("access request for pending inactive readers uses activate purpose", async function () {
  const db = createMemoryDb();
  const env = envBase({ DB: db });
  clearZohoTokenCache();

  globalThis.fetch = async function (url) {
    const full = String(url);
    if (full.includes("accounts.zoho.eu")) {
      return jsonResponse({ access_token: "atok", expires_in: 3600 }, 200);
    }
    if (full.includes("mail.zoho.eu")) {
      return jsonResponse({ status: { code: 200 } }, 200);
    }
    if (full.includes("email_address=pending%40example.com")) {
      return jsonResponse(
        {
          subscribers: [
            {
              id: 8,
              email_address: "pending@example.com",
              state: "inactive"
            }
          ]
        },
        200
      );
    }
    throw new Error("unexpected " + full);
  };

  const res = await __test.handleAccessRequest(
    jsonRequest({
      email: "pending@example.com",
      first_name: "Pat",
      consent: true
    }),
    env,
    new URL("https://mbdd-gate.example.workers.dev/api/access/request")
  );
  assert.equal(res.status, 200);
  assert.equal(db._tables.login_tokens[0].purpose, "activate");
});

test("login confirm activates new subscriber then creates session and grant", async function () {
  const db = createMemoryDb();
  const env = envBase({ DB: db });
  const email = "new@gmail.com";
  const created = await createLoginToken(db, env, email, {
    firstName: "New",
    purpose: "activate",
    referrer: "https://mbddbook.com/tool/"
  });

  globalThis.fetch = mockKit({
    "GET /subscribers?email_address=new%40gmail.com&status=all&per_page=1&slim=true":
      function () {
        return jsonResponse({ subscribers: [] }, 200);
      },
    "POST /subscribers": function (options) {
      const body = JSON.parse(options.body);
      assert.equal(body.state, "active");
      assert.equal(body.first_name, "New");
      return jsonResponse(
        {
          subscriber: {
            id: 11,
            email_address: email,
            state: "active"
          }
        },
        201
      );
    },
    "POST /forms/12345/subscribers": function () {
      return jsonResponse(
        {
          subscriber: {
            id: 11,
            email_address: email,
            state: "active",
            added_at: "2026-01-01T00:00:00Z"
          }
        },
        201
      );
    },
    "GET /forms/12345/subscribers": function () {
      throw new Error("must not depend on form list after activate");
    }
  });

  const res = await __test.handleLoginConfirm(
    {
      headers: {
        get: function (name) {
          if (name === "Content-Type") return "application/json";
          return null;
        }
      },
      json: async function () {
        return { token: created.rawToken, format: "json" };
      }
    },
    env
  );
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.status, "signed_in");
  assert.equal(data.email, email);
  assert.equal(db._tables.sessions.length, 1);
  assert.equal(db._tables.sessions[0].kit_subscriber_id, 11);
  assert.equal(db._tables.membership_grants.length, 1);
  assert.equal(db._tables.membership_grants[0].kit_subscriber_id, 11);
});

test("login confirm for signin purpose does not recreate Kit subscriber as inactive", async function () {
  const db = createMemoryDb();
  const env = envBase({ DB: db });
  const email = "member@example.com";
  const created = await createLoginToken(db, env, email, {
    firstName: "Mo",
    purpose: "signin"
  });
  const kitCalls = [];

  globalThis.fetch = mockKit({
    "GET /subscribers?email_address=member%40example.com&status=all&per_page=1&slim=true":
      function () {
        kitCalls.push("lookup");
        return jsonResponse(
          {
            subscribers: [{ id: 9, email_address: email, state: "active" }]
          },
          200
        );
      },
    "GET /forms/12345/subscribers": function () {
      kitCalls.push("form");
      return jsonResponse(
        {
          subscribers: [{ email_address: email }],
          pagination: { has_next_page: false }
        },
        200
      );
    },
    "POST /subscribers": function () {
      kitCalls.push("create");
      return jsonResponse({ subscriber: { id: 9, state: "active" } }, 200);
    }
  });

  const res = await __test.handleLoginConfirm(
    {
      headers: {
        get: function (name) {
          if (name === "Content-Type") return "application/json";
          return null;
        }
      },
      json: async function () {
        return { token: created.rawToken, format: "json" };
      }
    },
    env
  );
  assert.equal(res.status, 200);
  assert.equal(kitCalls.includes("create"), false);
  assert.equal(db._tables.membership_grants.length, 1);
});

test("session survives delayed Kit list reads using grant and GET by id", async function () {
  const db = createMemoryDb();
  const env = envBase({ DB: db });
  const email = "fresh@gmail.com";
  const session = await grantAccessAndCreateSession(db, env, email, 42);
  let listHits = 0;

  globalThis.fetch = mockKit({
    "GET /subscribers/42": function () {
      return jsonResponse(
        {
          subscriber: {
            id: 42,
            email_address: email,
            state: "active"
          }
        },
        200
      );
    },
    "GET /subscribers?email_address=": function () {
      listHits += 1;
      return jsonResponse({ subscribers: [] }, 200);
    },
    "GET /forms/12345/subscribers": function () {
      listHits += 1;
      return jsonResponse(
        { subscribers: [], pagination: { has_next_page: false } },
        200
      );
    }
  });

  const auth = await requireAuthenticatedSession(db, env, {
    headers: {
      get: function (name) {
        if (name === "Authorization") return "Bearer " + session.sessionToken;
        return null;
      }
    }
  });
  assert.equal(auth.ok, true);
  assert.equal(auth.email, email);
  assert.equal(listHits, 0);
});

test("unsubscribe via strongly consistent GET by id revokes session and grant", async function () {
  const db = createMemoryDb();
  const env = envBase({ DB: db });
  const email = "leaving@example.com";
  const session = await grantAccessAndCreateSession(db, env, email, 77);
  assert.equal(db._tables.membership_grants.length, 1);

  globalThis.fetch = mockKit({
    "GET /subscribers/77": function () {
      return jsonResponse(
        {
          subscriber: {
            id: 77,
            email_address: email,
            state: "cancelled"
          }
        },
        200
      );
    }
  });

  const auth = await requireAuthenticatedSession(db, env, {
    headers: {
      get: function (name) {
        if (name === "Authorization") return "Bearer " + session.sessionToken;
        return null;
      }
    }
  });
  assert.equal(auth.ok, false);
  assert.equal(auth.status, 403);
  assert.ok(db._tables.sessions[0].revoked_at);
  assert.equal(db._tables.membership_grants.length, 0);
});

test("membership grants store hashed email only (no plaintext address)", async function () {
  const db = createMemoryDb();
  const env = envBase({ DB: db });
  await upsertMembershipGrant(db, env, "secret.reader@example.com", 101);
  assert.equal(db._tables.membership_grants.length, 1);
  assert.equal(db._tables.membership_grants[0].email, "");
  assert.ok(db._tables.membership_grants[0].email_hash);
  assert.equal(
    db._tables.membership_grants[0].email_hash.includes("@"),
    false
  );
  assert.equal(db._tables.membership_grants[0].kit_subscriber_id, 101);
});

test("stale grant no longer skips form check; removed form member loses access", async function () {
  const db = createMemoryDb();
  const env = envBase({ DB: db, GRANT_GRACE_SECONDS: "60" });
  const email = "stale@example.com";
  const session = await grantAccessAndCreateSession(db, env, email, 88);
  db._tables.membership_grants[0].granted_at = nowSeconds() - 120;
  let formHits = 0;

  globalThis.fetch = mockKit({
    "GET /subscribers/88": function () {
      return jsonResponse(
        {
          subscriber: {
            id: 88,
            email_address: email,
            state: "active"
          }
        },
        200
      );
    },
    "GET /forms/12345/subscribers": function () {
      formHits += 1;
      return jsonResponse(
        { subscribers: [], pagination: { has_next_page: false } },
        200
      );
    }
  });

  const auth = await requireAuthenticatedSession(db, env, {
    headers: {
      get: function (name) {
        if (name === "Authorization") return "Bearer " + session.sessionToken;
        return null;
      }
    }
  });
  assert.equal(auth.ok, false);
  assert.equal(auth.status, 403);
  assert.ok(formHits >= 1);
  assert.ok(db._tables.sessions[0].revoked_at);
  assert.equal(db._tables.membership_grants.length, 0);
});

test("fresh grant still skips form list during grace window", async function () {
  const db = createMemoryDb();
  const env = envBase({ DB: db, GRANT_GRACE_SECONDS: "600" });
  const email = "grace@example.com";
  const session = await grantAccessAndCreateSession(db, env, email, 89);
  let formHits = 0;

  globalThis.fetch = mockKit({
    "GET /subscribers/89": function () {
      return jsonResponse(
        {
          subscriber: {
            id: 89,
            email_address: email,
            state: "active"
          }
        },
        200
      );
    },
    "GET /forms/12345/subscribers": function () {
      formHits += 1;
      return jsonResponse(
        { subscribers: [], pagination: { has_next_page: false } },
        200
      );
    }
  });

  const auth = await requireAuthenticatedSession(db, env, {
    headers: {
      get: function (name) {
        if (name === "Authorization") return "Bearer " + session.sessionToken;
        return null;
      }
    }
  });
  assert.equal(auth.ok, true);
  assert.equal(formHits, 0);
});

test("login/request email-only asks reader to refresh; no link without consent", async function () {
  const db = createMemoryDb();
  const env = envBase({ DB: db });
  clearZohoTokenCache();
  let zohoMails = 0;
  let kitHits = 0;

  globalThis.fetch = async function (url) {
    const full = String(url);
    if (full.includes("accounts.zoho.eu") || full.includes("mail.zoho.eu")) {
      zohoMails += 1;
      return jsonResponse({ access_token: "atok", expires_in: 3600 }, 200);
    }
    if (full.includes("api.kit.com")) {
      kitHits += 1;
      return jsonResponse({ subscribers: [] }, 200);
    }
    throw new Error("unexpected " + full);
  };

  const res = await __test.handleAccessRequest(
    jsonRequest({ email: "legacy.member@example.com" }),
    env,
    new URL("https://mbdd-gate.example.workers.dev/api/login/request")
  );
  assert.equal(res.status, 400);
  const data = await res.json();
  assert.match(data.error, /refresh/i);
  assert.match(data.error, /combined access form/i);
  assert.match(data.error, /consent/i);
  assert.equal(zohoMails, 0);
  assert.equal(kitHits, 0);
  assert.equal(db._tables.login_tokens.length, 0);
});

test("access/request still requires first name and consent", async function () {
  const db = createMemoryDb();
  const env = envBase({ DB: db });
  const res = await __test.handleAccessRequest(
    jsonRequest({ email: "only.email@example.com" }),
    env,
    new URL("https://mbdd-gate.example.workers.dev/api/access/request")
  );
  assert.equal(res.status, 400);
  assert.match((await res.json()).error, /refresh|first name|consent/i);
});

test("cancelled reader can reactivate through form add write response", async function () {
  globalThis.fetch = mockKit({
    "GET /subscribers?email_address=back%40example.com&status=all&per_page=1&slim=true":
      function () {
        return jsonResponse(
          {
            subscribers: [
              {
                id: 55,
                email_address: "back@example.com",
                state: "cancelled"
              }
            ]
          },
          200
        );
      },
    "POST /subscribers": function () {
      return jsonResponse(
        {
          subscriber: {
            id: 55,
            email_address: "back@example.com",
            state: "cancelled"
          }
        },
        200
      );
    },
    "POST /forms/12345/subscribers": function () {
      return jsonResponse(
        {
          subscriber: {
            id: 55,
            email_address: "back@example.com",
            state: "active",
            added_at: "2026-01-01T00:00:00Z"
          }
        },
        201
      );
    },
    "GET /subscribers/55": function () {
      return jsonResponse(
        {
          subscriber: {
            id: 55,
            email_address: "back@example.com",
            state: "active"
          }
        },
        200
      );
    }
  });

  const result = await activateConfirmedSubscriber(
    envBase(),
    "back@example.com",
    "Back",
    "https://mbddbook.com/tool/"
  );
  assert.equal(result.ok, true);
  assert.equal(result.subscriberId, 55);
});

test("inactive unrecoverable readers are not told to resubmit a doomed loop", async function () {
  const db = createMemoryDb();
  const env = envBase({ DB: db });
  const email = "stuck@example.com";
  const created = await createLoginToken(db, env, email, {
    firstName: "Stuck",
    purpose: "activate"
  });

  globalThis.fetch = mockKit({
    "GET /subscribers?email_address=stuck%40example.com&status=all&per_page=1&slim=true":
      function () {
        return jsonResponse(
          {
            subscribers: [
              { id: 66, email_address: email, state: "inactive" }
            ]
          },
          200
        );
      },
    "POST /subscribers": function () {
      return jsonResponse(
        {
          subscriber: { id: 66, email_address: email, state: "inactive" }
        },
        200
      );
    },
    "POST /forms/12345/subscribers": function () {
      return jsonResponse(
        {
          subscriber: {
            id: 66,
            email_address: email,
            state: "inactive",
            added_at: "2026-01-01T00:00:00Z"
          }
        },
        200
      );
    },
    "GET /subscribers/66": function () {
      return jsonResponse(
        {
          subscriber: { id: 66, email_address: email, state: "inactive" }
        },
        200
      );
    }
  });

  const res = await __test.handleLoginConfirm(
    {
      headers: {
        get: function (name) {
          if (name === "Content-Type") return "application/json";
          return null;
        }
      },
      json: async function () {
        return { token: created.rawToken, format: "json" };
      }
    },
    env
  );
  assert.equal(res.status, 403);
  const data = await res.json();
  assert.match(data.error, /mbdd@bisonel\.com/);
  assert.equal(/submit the form again/i.test(data.error), false);
});

test("bounced addresses are classified blocked and access request sends no email", async function () {
  const db = createMemoryDb();
  const env = envBase({ DB: db });
  clearZohoTokenCache();
  let zohoHits = 0;

  globalThis.fetch = async function (url) {
    const full = String(url);
    if (full.includes("accounts.zoho.eu") || full.includes("mail.zoho.eu")) {
      zohoHits += 1;
      return jsonResponse({ access_token: "atok", expires_in: 3600 }, 200);
    }
    if (full.includes("email_address=bounce%40example.com")) {
      return jsonResponse(
        {
          subscribers: [
            {
              id: 88,
              email_address: "bounce@example.com",
              state: "bounced"
            }
          ]
        },
        200
      );
    }
    throw new Error("unexpected " + full);
  };

  assert.equal(
    (await classifySubscriber(env, "bounce@example.com")).kind,
    "blocked"
  );

  const res = await __test.handleAccessRequest(
    jsonRequest({
      email: "bounce@example.com",
      first_name: "Bo",
      consent: true
    }),
    env,
    new URL("https://mbdd-gate.example.workers.dev/api/access/request")
  );
  assert.equal(res.status, 200);
  assert.equal((await res.json()).message, __test.GENERIC_ACCESS);
  assert.equal(db._tables.login_tokens.length, 0);
  assert.equal(zohoHits, 0);
});

test("getSubscriberById is used for strong consistency checks", async function () {
  globalThis.fetch = mockKit({
    "GET /subscribers/99": function () {
      return jsonResponse(
        {
          subscriber: {
            id: 99,
            email_address: "id@example.com",
            state: "active"
          }
        },
        200
      );
    }
  });
  const sub = await getSubscriberById(envBase(), 99);
  assert.equal(sub.id, 99);
  assert.equal(sub.state, "active");
});

test("IP rate limit runs before body validation", async function () {
  const src = readFileSync(
    fileURLToPath(new URL("../src/index.js", import.meta.url)),
    "utf8"
  );
  const accessFn = src.slice(src.indexOf("async function handleAccessRequest"));
  const ipLimitAt = accessFn.indexOf('checkRateLimit(\n    db,\n    "access:ip:"');
  const bodyAt = accessFn.indexOf("await request.json()");
  const validateAt = accessFn.indexOf("!isValidEmail(email)");
  assert.ok(ipLimitAt > 0);
  assert.ok(bodyAt > ipLimitAt);
  assert.ok(validateAt > bodyAt);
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

test("peekLoginToken reads referrer without consuming", async function () {
  const db = createMemoryDb();
  const env = envBase({ DB: db });
  const created = await createLoginToken(db, env, "peek@example.com", {
    referrer: "https://mbddbook.com/downloads/"
  });
  const peek = await peekLoginToken(db, env, created.rawToken);
  assert.equal(peek.ok, true);
  assert.equal(peek.referrer, "https://mbddbook.com/downloads/");
  const consumed = await consumeLoginToken(db, env, created.rawToken);
  assert.equal(consumed.ok, true);
});

test("login confirm redirect sends downloads URLs with mbdd_status from referrer", async function () {
  const db = createMemoryDb();
  const env = envBase({ DB: db, SITE_ORIGIN: "https://mbddbook.com" });
  const email = "dl@example.com";
  const created = await createLoginToken(db, env, email, {
    firstName: "Dl",
    purpose: "activate",
    referrer: "https://mbddbook.com/downloads/"
  });

  globalThis.fetch = mockKit({
    "GET /subscribers?email_address=dl%40example.com&status=all&per_page=1&slim=true":
      function () {
        return jsonResponse({ subscribers: [] }, 200);
      },
    "POST /subscribers": function () {
      return jsonResponse(
        { subscriber: { id: 3, email_address: email, state: "active" } },
        201
      );
    },
    "POST /forms/12345/subscribers": function () {
      return jsonResponse(
        {
          subscriber: {
            id: 3,
            email_address: email,
            state: "active",
            added_at: "2026-01-01T00:00:00Z"
          }
        },
        201
      );
    }
  });

  const res = await __test.handleLoginConfirm(
    {
      headers: {
        get: function (name) {
          if (name === "Content-Type") return "application/x-www-form-urlencoded";
          return null;
        }
      },
      formData: async function () {
        const fd = new Map();
        fd.get = function (k) {
          return k === "token"
            ? created.rawToken
            : k === "format"
              ? "redirect"
              : null;
        };
        return fd;
      }
    },
    env
  );
  assert.equal(res.status, 200);
  const body = await res.text();
  assert.match(body, /mbddbook\.com\/downloads\/#access_token=/);
  assert.match(body, /mbdd_status=new/);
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
    "GET /subscribers/1": function () {
      return jsonResponse(
        {
          subscriber: { id: 1, email_address: email, state: "active" }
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
  assert.equal(resV1.headers.get("X-MbDD-Asset-Version"), "1.4");
  assert.equal(
    resV1.headers.get("Content-Disposition"),
    'attachment; filename="MbDD Book Preview v1.4.pdf"'
  );
  assert.equal(await resV1.text(), "%PDF-1.3-live");
  assert.equal(db._tables.download_events[0].version, "1.4");

  // Replace while another client could still be finishing a pinned earlier read.
  const pinnedId = db._tables.download_events.length;
  await putAssetChunks(
    db,
    {
      asset_key: "book-preview",
      version: "1.5",
      content_type: "application/pdf"
    },
    new TextEncoder().encode("%PDF-1.5-new"),
    D1_SQL_CHUNK_BYTES
  );
  assert.ok(pinnedId >= 1);

  const resV2 = await __test.handleDownload(
    requestV1,
    env,
    "/api/download/book-preview"
  );
  assert.equal(resV2.status, 200);
  assert.equal(resV2.headers.get("X-MbDD-Asset-Version"), "1.5");
  assert.equal(
    resV2.headers.get("X-MbDD-Asset-Label"),
    "MbDD Book Preview v1.5"
  );
  assert.equal(
    resV2.headers.get("Content-Disposition"),
    'attachment; filename="MbDD Book Preview v1.5.pdf"'
  );
  assert.equal(await resV2.text(), "%PDF-1.5-new");
  assert.equal(db._tables.download_events.length, 2);
  assert.equal(db._tables.download_events[1].version, "1.5");
  assert.equal(
    db._tables.download_events[1].filename,
    "MbDD Book Preview v1.5.pdf"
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

test("Zoho send uses mbdd@ From, mbdd@ reply-to, and public contact in footer", async function () {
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
      assert.match(body.subject, /^Your MbDD access link/);
      assert.match(body.content, /MbDD/);
      assert.match(body.content, /confirms your email/);
      assert.match(body.content, /weekly MbDD Newsletter subscription if needed/);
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

test("launch asset object keys use Book Preview v1.4 and templates v1.7", function () {
  assert.equal(DEFAULT_BOOK_PREVIEW_VERSION, "1.4");
  assert.equal(DEFAULT_FILENAMES["book-preview"], "MbDD Book Preview v1.4.pdf");
  assert.equal(
    DEFAULT_FILENAMES["sample-templates"],
    "MbDD - Starter Download Bundle - v1.7.zip"
  );
  assert.equal(bookPreviewLabel("1.4"), "MbDD Book Preview v1.4");
  assert.equal(bookPreviewFilename("1.4"), "MbDD Book Preview v1.4.pdf");
  // Dynamic helpers still accept an explicit older or newer version.
  assert.equal(bookPreviewLabel("1.3"), "MbDD Book Preview v1.3");
  assert.equal(bookPreviewFilename("1.5"), "MbDD Book Preview v1.5.pdf");
  assert.match(DEFAULT_OBJECT_KEYS["book-preview"], /MbDD Book Preview v1\.4\.pdf$/);
  assert.match(DEFAULT_OBJECT_KEYS["sample-templates"], /v1\.7\.zip$/);
  assert.equal(/Early Access/i.test(DEFAULT_FILENAMES["book-preview"]), false);
});

test("downloads client wires access form, session, and downloads API", function () {
  const client = readFileSync(
    fileURLToPath(new URL("../../../js/downloads-access.js", import.meta.url)),
    "utf8"
  );
  assert.match(client, /function invalidateSession\s*\(/);
  assert.match(client, /invalidateSession\(/);
  assert.match(client, /showInboxChecklist/);
  assert.match(client, /ea-access-status/);
  assert.match(client, /\/api\/access\/request/);
  assert.match(client, /\/api\/download\//);
  assert.match(client, /\/api\/session/);
  assert.match(client, /form_location:\s*"downloads"/);
  assert.equal(client.includes("/api/tool/panel"), false);
  assert.equal(/Ask the publisher|GitHub Pages|Kit double opt-in/.test(client), false);
  assert.match(
    client,
    /isPlaceholder\(c\)[\s\S]*?showStatus\([\s\S]*?preview[\s\S]*?return;\s*\}[\s\S]*?api\("\/api\/access\/request"/
  );
});

test("tool page client loads static tool without legacy panel fetch", function () {
  const client = readFileSync(
    fileURLToPath(new URL("../../../js/tool-page.js", import.meta.url)),
    "utf8"
  );
  assert.match(client, /MBDD_TOOL/);
  assert.match(client, /mbdd_tool_pending/);
  assert.match(client, /forwardLegacyHashes/);
  assert.match(client, /downloads\/#subscribe/);
  assert.equal(client.includes("/api/tool/panel"), false);
  assert.equal(client.includes("ea-access-form"), false);
});

test("approved public copy messages avoid internal infrastructure terms", function () {
  assert.match(__test.GENERIC_ACCESS, /Check your inbox/);
  assert.match(__test.GENERIC_ACCESS, /mbdd@bisonel\.com/);
  assert.equal(/Kit confirmation|D1|GitHub Pages/.test(__test.GENERIC_ACCESS), false);
  assert.equal(__test.GENERIC_SUBSCRIBE, __test.GENERIC_ACCESS);
  assert.equal(__test.GENERIC_LOGIN, __test.GENERIC_ACCESS);
  assert.equal(/eligible/.test(__test.GENERIC_LOGIN), false);

  const toolPage = readFileSync(
    fileURLToPath(new URL("../../../tool/index.html", import.meta.url)),
    "utf8"
  );
  assert.equal(toolPage.includes('id="ea-access-form"'), false);
  assert.match(toolPage, /downloads/);
  assert.match(toolPage, /ea-tool-host/);
  assert.equal(toolPage.includes("ea-subscribe-form"), false);
  assert.equal(toolPage.includes("ea-login-form"), false);
  assert.equal(/GitHub Pages|Ask the publisher|Kit double|Wizard/.test(toolPage), false);

  const downloadsPath = fileURLToPath(
    new URL("../../../downloads/index.html", import.meta.url)
  );
  try {
    const downloadsPage = readFileSync(downloadsPath, "utf8");
    assert.match(downloadsPage, /id="ea-access-form"/);
    assert.match(downloadsPage, /id="ea-access-checklist"/);
    assert.match(downloadsPage, /id="ea-access-consent"/);
    assert.match(downloadsPage, /id="subscribe"/);
    assert.match(downloadsPage, /Starter Download Bundle v1\.7/);
    assert.match(downloadsPage, /MbDD Book Preview v1\.4/);
  } catch (err) {
    if (err && err.code === "ENOENT") {
      assert.ok(
        true,
        "TODO: downloads/index.html not in repo yet; assert access form ids when added"
      );
    } else {
      throw err;
    }
  }

  const home = readFileSync(
    fileURLToPath(new URL("../../../index.html", import.meta.url)),
    "utf8"
  );
  assert.match(home, /20 chapters and 6 parts/);
  assert.equal(home.includes("19 chapters"), false);
  assert.match(home, /Published 1 January 2027/);
  assert.match(home, /"datePublished":\s*"2027-01-01"/);
  assert.match(home, /id="order"/);
  assert.match(home, /data-mbdd-order="hero"/);
  assert.match(home, /data-mbdd-order="kindle"/);
  assert.match(home, /data-mbdd-order="paperback"/);
  assert.match(home, /data-mbdd-order="hardcover"/);
  assert.equal(home.includes("1 February 2027"), false);
  assert.equal(home.includes("Purchase links will be published"), false);
  assert.equal(home.includes("before the book launches"), false);
  assert.equal(home.includes("Launch price"), false);
  assert.equal(home.includes("Price £"), false);
  assert.equal(home.includes('"price"'), false);
  assert.equal(home.includes("priceCurrency"), false);
  assert.equal(home.includes('"@type": "Offer"'), false);
  assert.equal(home.includes('"offers"'), false);
  assert.equal(home.includes("£8.99"), false);
  assert.equal(home.includes("£18.99"), false);
  assert.equal(home.includes("£32.99"), false);
  assert.equal(home.includes("$9.99"), false);
  assert.equal(home.includes("$24.99"), false);
  assert.equal(home.includes("$42.99"), false);
  assert.match(home, /ISBN 978-1-0657184-2-0/);
  assert.match(home, /ISBN 978-1-0657184-0-6/);
  assert.match(home, /ISBN 978-1-0657184-1-3/);
  assert.match(home, /Order now/);

  const loginPage = readFileSync(
    fileURLToPath(new URL("../src/login-page.js", import.meta.url)),
    "utf8"
  );
  assert.match(loginPage, /Confirm your MbDD access \| MbDD/);
  assert.match(loginPage, />Continue</);
  assert.match(loginPage, /Finish opening your results/);
  assert.match(loginPage, /Finish opening your downloads/);
  assert.match(loginPage, /destinationKind/);
  assert.match(loginPage, /Email me a new link/);
  assert.match(loginPage, /downloads\/#subscribe/);
  assert.match(loginPage, /fonts\/fonts\.css/);
  assert.match(loginPage, /Published 1 January 2027/);
  assert.equal(loginPage.includes("1 February 2027"), false);
});

test("store links config leaves Order now inactive until URLs are set", function () {
  const store = readFileSync(
    fileURLToPath(new URL("../../../js/store-links.js", import.meta.url)),
    "utf8"
  );
  assert.match(store, /MBDD_STORE_LINKS/);
  assert.match(store, /kindle:\s*""/);
  assert.match(store, /paperback:\s*""/);
  assert.match(store, /hardcover:\s*""/);

  const mainJs = readFileSync(
    fileURLToPath(new URL("../../../js/main.js", import.meta.url)),
    "utf8"
  );
  assert.match(mainJs, /applyStoreLinks/);
  assert.match(mainJs, /data-mbdd-purchase/);
  assert.match(mainJs, /#order/);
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
  assert.match(
    src,
    /Please sign in again to continue\. Request a fresh sign-in link on the Downloads page\./
  );
  assert.match(
    src,
    /That download is not available\. Please try again from the Downloads page\./
  );
  assert.equal(
    /Request a fresh sign-in link on the MbDD Tool page/.test(
      src.slice(src.indexOf("async function handleDownload"))
    ),
    false
  );
  assert.equal(
    /Please try again from the MbDD Tool page/.test(
      src.slice(src.indexOf("async function handleDownload"))
    ),
    false
  );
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

test("privacy policy describes D1 grants, sessions, and retention without claiming hash-only storage", function () {
  const privacy = readFileSync(
    fileURLToPath(new URL("../../../privacy/index.html", import.meta.url)),
    "utf8"
  );
  assert.equal(/store only hashed access tokens/i.test(privacy), false);
  assert.equal(/short-lived membership/i.test(privacy), false);
  assert.match(privacy, /membership grant/i);
  assert.match(privacy, /Kit subscriber ID/i);
  assert.match(privacy, /hashed email/i);
  assert.match(privacy, /short grace/i);
  assert.match(privacy, /not a plaintext email address/i);
  assert.match(privacy, /Signing out\s+ends that browser session only/i);
  assert.match(privacy, /grant row remains until a\s+membership check fails/i);
  assert.match(privacy, /Signed-in sessions/i);
  assert.match(privacy, /Download records/i);
  assert.equal(/\u2014/.test(privacy), false);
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

test("downloads page keeps Sign out clear of the download buttons", function () {
  const downloadsPage = readFileSync(
    fileURLToPath(new URL("../../../downloads/index.html", import.meta.url)),
    "utf8"
  );
  assert.match(downloadsPage, /class="download-sign-out"/);
  assert.match(
    downloadsPage,
    /class="download-sign-out"[\s\S]*?id="ea-logout"/
  );
  assert.match(downloadsPage, /id="ea-download-sample-templates"/);
  const zipCta = downloadsPage.match(
    /id="ea-download-sample-templates"[\s\S]*?<\/div>/
  );
  assert.ok(zipCta, "expected ZIP button cta-row");
  assert.equal(zipCta[0].includes('id="ea-logout"'), false);
  assert.match(downloadsPage, /Download Starter Download Bundle v1\.7 \(ZIP\)/);
});

test("desktop Resources submenu includes a hover bridge across the gap", function () {
  const styles = readFileSync(
    fileURLToPath(new URL("../../../css/styles.css", import.meta.url)),
    "utf8"
  );
  assert.match(styles, /\.nav-submenu::before/);
  assert.match(styles, /top:\s*-0\.65rem/);
  const mainJs = readFileSync(
    fileURLToPath(new URL("../../../js/main.js", import.meta.url)),
    "utf8"
  );
  assert.match(mainJs, /closeTimer/);
  assert.match(mainJs, /180/);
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
    assert.match(html, /Get the downloads/);
    assert.match(html, /Downloads/);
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
