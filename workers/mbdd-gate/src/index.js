/**
 * MbDD gated delivery Worker (DEC-01 / DEC-04)
 *
 * Routes:
 *   POST /api/subscribe     - validate consent, Kit double opt-in subscribe + tags
 *   GET  /api/download      - verify HMAC token, stream private R2 object
 *   POST /api/kit-webhook   - on confirmed subscription, mint 72h signed download URL
 *
 * Never returns a download URL from /api/subscribe. Downloads only after
 * double opt-in confirmation (webhook) and a valid signed token.
 */

const KIT_API = "https://api.kit.com/v4";
const DEFAULT_TTL = 72 * 60 * 60; // 72 hours

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const origin = request.headers.get("Origin") || "";

    if (request.method === "OPTIONS") {
      return corsPreflight(env, origin);
    }

    try {
      if (request.method === "POST" && url.pathname === "/api/subscribe") {
        return withCors(env, origin, await handleSubscribe(request, env));
      }
      if (request.method === "GET" && url.pathname === "/api/download") {
        return withCors(env, origin, await handleDownload(request, env, url));
      }
      if (request.method === "POST" && url.pathname === "/api/kit-webhook") {
        return withCors(env, origin, await handleKitWebhook(request, env, ctx));
      }
      if (request.method === "GET" && url.pathname === "/health") {
        return withCors(
          env,
          origin,
          json({ ok: true, service: "mbdd-gate" }, 200)
        );
      }
      return withCors(env, origin, json({ error: "Not found" }, 404));
    } catch (err) {
      console.error("mbdd-gate error", err);
      return withCors(
        env,
        origin,
        json({ error: "Internal error", message: "Request failed." }, 500)
      );
    }
  }
};

async function handleSubscribe(request, env) {
  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: "Invalid JSON payload" }, 400);
  }

  const email = String(body.email || "")
    .trim()
    .toLowerCase();
  const firstName = String(body.first_name || body.firstName || "").trim();
  const role = String(body.role || "").trim();
  const consent = body.consent === true || body.consent === "yes";
  const mode = String(body.mode || "").trim();
  const taxBand = String(body.tax_band || body.taxBand || "").trim();
  const tags = Array.isArray(body.tags) ? body.tags.map(String) : [];
  const referrer = String(body.referrer || "").trim() || null;

  if (!email || !isValidEmail(email)) {
    return json({ error: "Valid work email is required." }, 400);
  }
  if (!firstName) {
    return json({ error: "First name is required." }, 400);
  }
  if (!consent) {
    return json(
      {
        error:
          "UK GDPR consent is required. Subscribe to the weekly MbDD Newsletter to receive your Diagnostic Report and 3-Template Starter Pack."
      },
      400
    );
  }
  if (!env.KIT_API_KEY || !env.KIT_FORM_ID) {
    return json(
      {
        error: "Kit is not configured on this Worker yet.",
        message: "Set KIT_API_KEY and KIT_FORM_ID Worker secrets."
      },
      503
    );
  }

  // 1) Create / upsert subscriber as inactive so double opt-in stays required.
  await kitPost(env, "/subscribers", {
    email_address: email,
    first_name: firstName,
    state: "inactive",
    fields: {
      role: role || null,
      mbdd_mode: mode || null,
      mbdd_tax_band: taxBand || null
    }
  });

  // 2) Add to form (Kit form settings must send confirmation email).
  await kitPost(env, `/forms/${env.KIT_FORM_ID}/subscribers`, {
    email_address: email,
    referrer
  });

  // 3) Apply lead-scoring tags (create-by-name if needed, then tag subscriber).
  const tagNames = uniqueTags(tags, mode, taxBand, role);
  for (const tagName of tagNames) {
    try {
      await ensureTagAndSubscribe(env, tagName, email);
    } catch (tagErr) {
      console.warn("tag apply failed", tagName, tagErr);
    }
  }

  // Hard rule: never return a download URL from subscribe.
  return json(
    {
      status: "pending_confirmation",
      message:
        "Check your inbox to confirm your subscription. Your Diagnostic Report and 3-Template Starter Pack will be available after you confirm. No download link is returned from this endpoint."
    },
    200
  );
}

async function handleDownload(request, env, url) {
  const token = url.searchParams.get("token") || "";
  if (!token) {
    return json({ error: "Missing download token." }, 400);
  }
  if (!env.DOWNLOAD_SIGNING_SECRET) {
    return json({ error: "Download signing is not configured." }, 503);
  }
  if (!env.MBDD_PRIVATE_ASSETS) {
    return json({ error: "Private asset bucket is not bound." }, 503);
  }

  const verified = await verifyDownloadToken(token, env.DOWNLOAD_SIGNING_SECRET);
  if (!verified.ok) {
    return json({ error: verified.error }, 403);
  }

  const objectKey =
    verified.payload.key ||
    env.STARTER_PACK_OBJECT_KEY ||
    "starter-pack/mbdd-3-template-starter-pack.zip";

  const object = await env.MBDD_PRIVATE_ASSETS.get(objectKey);
  if (!object) {
    return json({ error: "Gated file not found." }, 404);
  }

  const filename =
    objectKey.split("/").pop() || "mbdd-3-template-starter-pack.zip";
  const headers = new Headers();
  object.writeHttpMetadata(headers);
  headers.set("etag", object.httpEtag);
  headers.set(
    "Content-Disposition",
    `attachment; filename="${filename.replace(/"/g, "")}"`
  );
  headers.set("X-Robots-Tag", "noindex, nofollow");
  headers.set("Cache-Control", "private, no-store");

  return new Response(object.body, { status: 200, headers });
}

/**
 * Kit webhook (or Automations webhook) after subscriber confirms.
 * Expected JSON shapes (tolerant):
 *   { subscriber: { email_address, state }, event: "subscriber.subscriber_activate" }
 *   { email_address, state: "active" }
 *   { email: "...", confirmed: true }
 *
 * On confirmation, mint a 72-hour HMAC-signed download URL. In production,
 * send that URL via a Kit broadcast / automation sequence (or transactional
 * email). This endpoint returns the URL to the webhook caller for wiring;
 * it never exposes the R2 object publicly.
 */
async function handleKitWebhook(request, env, ctx) {
  if (env.KIT_WEBHOOK_SECRET) {
    const provided =
      request.headers.get("X-Kit-Webhook-Secret") ||
      request.headers.get("X-Webhook-Secret") ||
      "";
    if (provided !== env.KIT_WEBHOOK_SECRET) {
      return json({ error: "Unauthorised webhook." }, 401);
    }
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: "Invalid JSON payload" }, 400);
  }

  const email = extractWebhookEmail(body);
  const state = extractWebhookState(body);
  const confirmed =
    state === "active" ||
    body.confirmed === true ||
    /activate|confirm|subscribe/i.test(String(body.event || body.type || ""));

  if (!email || !isValidEmail(email)) {
    return json({ error: "Webhook missing subscriber email." }, 400);
  }
  if (!confirmed) {
    return json(
      {
        status: "ignored",
        message: "Subscriber not confirmed yet. No download URL minted."
      },
      200
    );
  }
  if (!env.DOWNLOAD_SIGNING_SECRET) {
    return json({ error: "DOWNLOAD_SIGNING_SECRET is not set." }, 503);
  }

  const ttl = Number(env.DOWNLOAD_TTL_SECONDS || DEFAULT_TTL);
  const objectKey =
    env.STARTER_PACK_OBJECT_KEY ||
    "starter-pack/mbdd-3-template-starter-pack.zip";
  const exp = Math.floor(Date.now() / 1000) + ttl;
  const token = await signDownloadToken(
    { email, key: objectKey, exp },
    env.DOWNLOAD_SIGNING_SECRET
  );

  const downloadUrl = new URL(request.url);
  downloadUrl.pathname = "/api/download";
  downloadUrl.search = `?token=${encodeURIComponent(token)}`;

  // Optional: persist / forward for Kit automation personalisation.
  // ctx.waitUntil can call an outbound notifier if you add one later.
  ctx && ctx.waitUntil && ctx.waitUntil(Promise.resolve());

  return json(
    {
      status: "confirmed",
      email,
      expires_at: new Date(exp * 1000).toISOString(),
      download_url: downloadUrl.toString(),
      message:
        "Signed 72-hour download URL minted after double opt-in confirmation. Deliver this URL by email only. Do not expose it on the public diagnostic page."
    },
    200
  );
}

function uniqueTags(tags, mode, taxBand, role) {
  const out = ["mbdd-wizard"];
  tags.forEach(function (t) {
    if (t) out.push(String(t));
  });
  if (mode) out.push("Mode-" + mode);
  if (taxBand) {
    const taxTag =
      taxBand === "Critical"
        ? "CriticalTax"
        : taxBand === "Elevated"
          ? "ElevatedTax"
          : "LowTax";
    out.push(taxTag);
  }
  if (role) {
    // Role string may already be a display label; keep a coarse tier if present in tags.
  }
  return Array.from(new Set(out.map(function (t) {
    return String(t).trim();
  }).filter(Boolean)));
}

async function ensureTagAndSubscribe(env, tagName, email) {
  // List tags and find by name; create if missing.
  const listed = await kitGet(env, "/tags?per_page=500");
  const existing = (listed.tags || []).find(function (t) {
    return String(t.name).toLowerCase() === String(tagName).toLowerCase();
  });
  let tagId = existing && existing.id;
  if (!tagId) {
    const created = await kitPost(env, "/tags", { name: tagName });
    tagId = created.tag && created.tag.id;
  }
  if (!tagId) throw new Error("Unable to resolve tag " + tagName);
  await kitPost(env, `/tags/${tagId}/subscribers`, {
    email_address: email
  });
}

async function kitPost(env, path, body) {
  const res = await fetch(KIT_API + path, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
      "X-Kit-Api-Key": env.KIT_API_KEY
    },
    body: JSON.stringify(body)
  });
  const data = await res.json().catch(function () {
    return {};
  });
  if (!res.ok) {
    const message =
      (data.errors && data.errors.join(", ")) ||
      data.message ||
      "Kit API error " + res.status;
    const err = new Error(message);
    err.status = res.status;
    throw err;
  }
  return data;
}

async function kitGet(env, path) {
  const res = await fetch(KIT_API + path, {
    method: "GET",
    headers: {
      Accept: "application/json",
      "X-Kit-Api-Key": env.KIT_API_KEY
    }
  });
  const data = await res.json().catch(function () {
    return {};
  });
  if (!res.ok) {
    throw new Error("Kit API GET failed " + res.status);
  }
  return data;
}

async function signDownloadToken(payload, secret) {
  const body = base64UrlEncode(JSON.stringify(payload));
  const sig = await hmacSha256(secret, body);
  return body + "." + sig;
}

async function verifyDownloadToken(token, secret) {
  const parts = String(token).split(".");
  if (parts.length !== 2) {
    return { ok: false, error: "Malformed token." };
  }
  const body = parts[0];
  const sig = parts[1];
  const expected = await hmacSha256(secret, body);
  if (!timingSafeEqual(sig, expected)) {
    return { ok: false, error: "Invalid token signature." };
  }
  let payload;
  try {
    payload = JSON.parse(base64UrlDecode(body));
  } catch {
    return { ok: false, error: "Invalid token payload." };
  }
  const now = Math.floor(Date.now() / 1000);
  if (!payload.exp || now > Number(payload.exp)) {
    return { ok: false, error: "Download link has expired." };
  }
  return { ok: true, payload };
}

async function hmacSha256(secret, message) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const signature = await crypto.subtle.sign("HMAC", key, enc.encode(message));
  return base64UrlEncodeBytes(new Uint8Array(signature));
}

function base64UrlEncode(str) {
  const bytes = new TextEncoder().encode(str);
  return base64UrlEncodeBytes(bytes);
}

function base64UrlEncodeBytes(bytes) {
  let binary = "";
  bytes.forEach(function (b) {
    binary += String.fromCharCode(b);
  });
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function base64UrlDecode(str) {
  const padded = str.replace(/-/g, "+").replace(/_/g, "/");
  const pad = padded.length % 4 === 0 ? "" : "=".repeat(4 - (padded.length % 4));
  const binary = atob(padded + pad);
  const bytes = Uint8Array.from(binary, function (c) {
    return c.charCodeAt(0);
  });
  return new TextDecoder().decode(bytes);
}

function timingSafeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) {
    return false;
  }
  let out = 0;
  for (let i = 0; i < a.length; i++) {
    out |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return out === 0;
}

function extractWebhookEmail(body) {
  return (
    (body.subscriber &&
      (body.subscriber.email_address || body.subscriber.email)) ||
    body.email_address ||
    body.email ||
    ""
  )
    .toString()
    .trim()
    .toLowerCase();
}

function extractWebhookState(body) {
  return (
    (body.subscriber && body.subscriber.state) ||
    body.state ||
    ""
  )
    .toString()
    .trim()
    .toLowerCase();
}

function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function json(data, status) {
  return new Response(JSON.stringify(data), {
    status: status || 200,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "X-Robots-Tag": "noindex, nofollow"
    }
  });
}

function corsHeaders(env, origin) {
  const allowed = env.ALLOWED_ORIGIN || "https://mbddbook.com";
  let allow = allowed;
  if (origin) {
    try {
      const host = new URL(origin).host;
      if (origin === allowed || host === "mbddbook.com" || host.endsWith(".mbddbook.com")) {
        allow = origin;
      }
    } catch {
      allow = allowed;
    }
  }
  return {
    "Access-Control-Allow-Origin": allow,
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Accept, X-Kit-Webhook-Secret, X-Webhook-Secret",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin"
  };
}

function withCors(env, origin, response) {
  const headers = new Headers(response.headers);
  const cors = corsHeaders(env, origin);
  Object.keys(cors).forEach(function (key) {
    headers.set(key, cors[key]);
  });
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers
  });
}

function corsPreflight(env, origin) {
  return new Response(null, {
    status: 204,
    headers: corsHeaders(env, origin)
  });
}
