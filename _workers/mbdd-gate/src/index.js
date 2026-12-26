/**
 * MbDD gate Worker
 * Kit Free DOI + Zoho Mail EU magic links + D1 sessions/files.
 * Mode & Innovation Tax Tool panel/app and gated binaries load from private D1.
 * Legacy 72-hour unauthenticated download routes are removed.
 */

import {
  ASSET_KEYS,
  DEFAULT_BOOK_PREVIEW_VERSION,
  getAssetMeta,
  readAssetBytes,
  readAssetText,
  recordDownloadEvent,
  resolveDownloadAssetKey
} from "./assets.js";
import {
  consumeLoginToken,
  createLoginToken,
  createSession,
  requireAuthenticatedSession,
  revokeSession,
  revokeSessionsForEmail
} from "./auth.js";
import { corsPreflight, html, json, withCors } from "./cors.js";
import { isValidEmail, normaliseEmail, nowSeconds } from "./crypto.js";
import {
  subscribeWithDoubleOptIn,
  verifyConfirmedFormMember
} from "./kit.js";
import { renderLoginPage } from "./login-page.js";
import { checkRateLimit, clientIp } from "./rate-limit.js";
import { sendSignInEmail } from "./zoho.js";

const GENERIC_SUBSCRIBE =
  "If that address can be subscribed, you will receive a Kit confirmation email shortly. Confirm the email before requesting sign-in.";
const GENERIC_LOGIN =
  "If that address is eligible, a sign-in link has been sent. The link expires in 15 minutes and is single-use.";

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const origin = request.headers.get("Origin") || "";

    if (request.method === "OPTIONS") {
      return corsPreflight(env, origin);
    }

    try {
      const response = await route(request, env, ctx, url);
      return withCors(env, origin, response);
    } catch (err) {
      console.error("mbdd-gate error", err && err.code ? err.code : "internal");
      return withCors(
        env,
        origin,
        json({ error: "Request failed." }, 500)
      );
    }
  }
};

async function route(request, env, ctx, url) {
  const path = url.pathname.replace(/\/+$/, "") || "/";
  const method = request.method;

  if (method === "GET" && (path === "/" || path === "/health")) {
    return json({
      ok: true,
      service: "mbdd-gate",
      configured: isConfigured(env)
    });
  }

  if (method === "POST" && path === "/api/subscribe") {
    return handleSubscribe(request, env);
  }
  if (method === "POST" && path === "/api/login/request") {
    return handleLoginRequest(request, env, url);
  }
  if (method === "GET" && path === "/login") {
    return handleLoginGet(url);
  }
  if (method === "POST" && path === "/api/login/confirm") {
    return handleLoginConfirm(request, env);
  }
  if (method === "POST" && path === "/api/logout") {
    return handleLogout(request, env);
  }
  if (method === "GET" && path === "/api/session") {
    return handleSession(request, env);
  }
  if (method === "GET" && path === "/api/tool/app.js") {
    return handleToolJs(request, env);
  }
  if (method === "GET" && path === "/api/tool/panel") {
    return handleToolPanel(request, env);
  }
  if (method === "GET" && path.startsWith("/api/download/")) {
    return handleDownload(request, env, path);
  }

  // Explicitly reject legacy unauthenticated download / webhook bypass routes.
  if (
    path === "/api/download" ||
    path === "/api/kit-webhook" ||
    path.startsWith("/api/download?")
  ) {
    return json(
      {
        error:
          "This route is disabled. Downloads require a confirmed newsletter subscription and an active signed-in session."
      },
      410
    );
  }

  return json({ error: "Not found" }, 404);
}

function isConfigured(env) {
  return !!(
    env.DB &&
    env.KIT_API_KEY &&
    env.KIT_FORM_ID &&
    env.TOKEN_PEPPER &&
    env.ZOHO_CLIENT_ID &&
    env.ZOHO_CLIENT_SECRET &&
    env.ZOHO_REFRESH_TOKEN &&
    env.ZOHO_ACCOUNT_ID
  );
}

function requireDb(env) {
  if (!env.DB) {
    const err = new Error("db_unconfigured");
    err.code = "db_unconfigured";
    throw err;
  }
  return env.DB;
}

async function handleSubscribe(request, env) {
  if (!isConfigured(env)) {
    return json(
      {
        error: "Subscriber access is not configured yet.",
        message: GENERIC_SUBSCRIBE
      },
      503
    );
  }
  const db = requireDb(env);
  const ip = clientIp(request);
  const limited = await checkRateLimit(
    db,
    "sub:ip:" + ip,
    Number(env.RATE_LIMIT_SUBSCRIBE_PER_IP || 20),
    Number(env.RATE_LIMIT_WINDOW_SECONDS || 3600)
  );
  if (!limited.ok) {
    return json({ message: GENERIC_SUBSCRIBE }, 200);
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return json({ message: GENERIC_SUBSCRIBE }, 200);
  }

  const email = normaliseEmail(body.email);
  const firstName = String(body.first_name || body.firstName || "").trim();
  const consent = body.consent === true || body.consent === "yes";
  const referrer = String(body.referrer || "").trim() || null;

  if (!isValidEmail(email) || !firstName || !consent) {
    return json(
      {
        error:
          "Work email, first name, and UK GDPR consent are required to subscribe."
      },
      400
    );
  }

  try {
    await subscribeWithDoubleOptIn(env, email, firstName, referrer);
  } catch (err) {
    console.error("subscribe failed", err && err.code ? err.code : "error");
    // Still generic externally when Kit fails after validation.
    return json({ message: GENERIC_SUBSCRIBE }, 200);
  }

  return json({ status: "pending_confirmation", message: GENERIC_SUBSCRIBE }, 200);
}

async function handleLoginRequest(request, env, url) {
  if (!isConfigured(env)) {
    return json({ message: GENERIC_LOGIN }, 503);
  }
  const db = requireDb(env);
  const ip = clientIp(request);

  let body;
  try {
    body = await request.json();
  } catch {
    return json({ message: GENERIC_LOGIN }, 200);
  }
  const email = normaliseEmail(body.email);
  if (!isValidEmail(email)) {
    return json({ message: GENERIC_LOGIN }, 200);
  }

  const ipLimit = await checkRateLimit(
    db,
    "login:ip:" + ip,
    Number(env.RATE_LIMIT_LOGIN_PER_IP || 20),
    Number(env.RATE_LIMIT_WINDOW_SECONDS || 3600)
  );
  const emailLimit = await checkRateLimit(
    db,
    "login:email:" + email,
    Number(env.RATE_LIMIT_LOGIN_PER_EMAIL || 5),
    Number(env.RATE_LIMIT_WINDOW_SECONDS || 3600)
  );
  if (!ipLimit.ok || !emailLimit.ok) {
    return json({ message: GENERIC_LOGIN }, 200);
  }

  let membership;
  try {
    membership = await verifyConfirmedFormMember(env, email);
  } catch (err) {
    console.error("kit verify failed", err && err.code ? err.code : "error");
    return json({ error: "Unable to verify subscription right now." }, 503);
  }

  if (!membership.ok) {
    if (
      membership.reason === "kit_unconfigured" ||
      membership.reason === "kit_unavailable" ||
      membership.reason === "kit_error"
    ) {
      return json({ error: "Unable to verify subscription right now." }, 503);
    }
    // Unsubscribed / unconfirmed / unknown: revoke anything local and stay generic.
    if (membership.reason === "not_active" || membership.state === "cancelled") {
      await revokeSessionsForEmail(db, env, email);
    }
    return json({ message: GENERIC_LOGIN }, 200);
  }

  try {
    const token = await createLoginToken(db, env, email);
    const loginUrl = new URL("/login", url.origin);
    loginUrl.searchParams.set("token", token.rawToken);
    await sendSignInEmail(env, email, loginUrl.toString());
  } catch (err) {
    console.error("login email failed", err && err.code ? err.code : "error");
    return json({ error: "Unable to send sign-in email right now." }, 503);
  }

  return json({ message: GENERIC_LOGIN }, 200);
}

function handleLoginGet(url) {
  const token = url.searchParams.get("token") || "";
  return html(renderLoginPage({ token: token, siteOrigin: "https://mbddbook.com" }));
}

async function handleLoginConfirm(request, env) {
  if (!isConfigured(env)) {
    return json({ error: "Sign-in is not configured yet." }, 503);
  }
  const db = requireDb(env);
  const contentType = request.headers.get("Content-Type") || "";
  let token = "";
  let format = "json";

  if (contentType.includes("application/json")) {
    const body = await request.json().catch(function () {
      return {};
    });
    token = String(body.token || "");
    format = String(body.format || "json");
  } else {
    const form = await request.formData();
    token = String(form.get("token") || "");
    format = String(form.get("format") || "redirect");
  }

  const consumed = await consumeLoginToken(db, env, token);
  if (!consumed.ok) {
    const message =
      consumed.reason === "expired_token"
        ? "This sign-in link has expired. Request a new one from the MbDD Tool page."
        : consumed.reason === "reused_token"
          ? "This sign-in link has already been used. Request a new one from the MbDD Tool page."
          : "This sign-in link is not valid. Request a new one from the MbDD Tool page.";
    if (format === "redirect") {
      return html(
        renderLoginPage({
          token: "",
          error: message,
          siteOrigin: env.SITE_ORIGIN || "https://mbddbook.com"
        }),
        400
      );
    }
    return json({ error: message }, 400);
  }

  const membership = await verifyConfirmedFormMember(env, consumed.email);
  if (!membership.ok) {
    await revokeSessionsForEmail(db, env, consumed.email);
    const message =
      "Your newsletter subscription could not be verified. Confirm your Kit email, then try again.";
    if (format === "redirect") {
      return html(
        renderLoginPage({
          token: "",
          error: message,
          siteOrigin: env.SITE_ORIGIN || "https://mbddbook.com"
        }),
        403
      );
    }
    return json({ error: message }, 403);
  }

  const session = await createSession(db, env, consumed.email);
  const site = env.SITE_ORIGIN || "https://mbddbook.com";
  if (format === "redirect") {
    const dest =
      site.replace(/\/$/, "") +
      "/tool/#access_token=" +
      encodeURIComponent(session.sessionToken);
    return html(
      `<!DOCTYPE html><html lang="en-GB"><head><meta charset="utf-8" /><meta http-equiv="refresh" content="0;url=${dest}" /><title>Signed in</title></head><body><p>Signed in. Continuing to MbDD...</p><script>location.replace(${JSON.stringify(dest)});</script></body></html>`
    );
  }

  return json({
    status: "signed_in",
    session_token: session.sessionToken,
    expires_at: session.expiresAt,
    email: session.email
  });
}

async function handleLogout(request, env) {
  if (!env.DB || !env.TOKEN_PEPPER) {
    return json({ status: "signed_out" }, 200);
  }
  const header = request.headers.get("Authorization") || "";
  const match = header.match(/^Bearer\s+(.+)$/i);
  if (match) {
    await revokeSession(env.DB, env, match[1].trim());
  }
  return json({ status: "signed_out" }, 200);
}

async function handleSession(request, env) {
  if (!isConfigured(env)) {
    return json({ error: "Not configured." }, 503);
  }
  const auth = await requireAuthenticatedSession(env.DB, env, request);
  if (!auth.ok) {
    return json({ authenticated: false, error: auth.reason }, auth.status);
  }

  const assets = {};
  const book = await getAssetMeta(
    env.DB,
    env.ASSET_BOOK_PREVIEW || ASSET_KEYS.BOOK_PREVIEW
  );
  if (book) {
    assets["book-preview"] = {
      version: book.version,
      label: book.display_label,
      filename: book.filename
    };
  }
  const samples = await getAssetMeta(
    env.DB,
    env.ASSET_SAMPLE_TEMPLATES || ASSET_KEYS.SAMPLE_TEMPLATES
  );
  if (samples) {
    assets["sample-templates"] = {
      version: samples.version,
      label: samples.display_label,
      filename: samples.filename
    };
  }

  return json({
    authenticated: true,
    email: auth.email,
    checked_at: nowSeconds(),
    assets: assets
  });
}

async function handleToolJs(request, env) {
  if (!isConfigured(env)) {
    return json({ error: "Not configured." }, 503);
  }
  const auth = await requireAuthenticatedSession(env.DB, env, request);
  if (!auth.ok) {
    return json({ error: "Unauthorised." }, auth.status);
  }
  const asset = await readAssetText(
    env.DB,
    env.ASSET_WIZARD_APP || ASSET_KEYS.WIZARD_APP
  );
  if (!asset) {
    return json(
      {
        error:
          "The MbDD Tool application is not uploaded yet. Ask the publisher to load the private tool app into D1."
      },
      404
    );
  }
  return new Response(asset.text, {
    status: 200,
    headers: {
      "Content-Type": "application/javascript; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Robots-Tag": "noindex, nofollow"
    }
  });
}

async function handleToolPanel(request, env) {
  if (!isConfigured(env)) {
    return json({ error: "Not configured." }, 503);
  }
  const auth = await requireAuthenticatedSession(env.DB, env, request);
  if (!auth.ok) {
    return json({ error: "Unauthorised." }, auth.status);
  }
  const asset = await readAssetText(
    env.DB,
    env.ASSET_WIZARD_PANEL || ASSET_KEYS.WIZARD_PANEL
  );
  if (!asset) {
    return json(
      {
        error:
          "The MbDD Tool panel is not uploaded yet. Ask the publisher to load the private tool panel into D1."
      },
      404
    );
  }
  return html(asset.text);
}

async function handleDownload(request, env, path) {
  if (!isConfigured(env)) {
    return json({ error: "Not configured." }, 503);
  }
  const auth = await requireAuthenticatedSession(env.DB, env, request);
  if (!auth.ok) {
    return json({ error: "Unauthorised." }, auth.status);
  }

  const name = path.slice("/api/download/".length);
  const assetKey = resolveDownloadAssetKey(env, name);
  if (!assetKey) {
    return json({ error: "Unknown asset." }, 404);
  }

  let asset;
  try {
    asset = await readAssetBytes(env.DB, assetKey);
  } catch (err) {
    if (err && err.code === "asset_incomplete") {
      console.error("download incomplete asset", assetKey);
      return json(
        {
          error:
            "This file is temporarily unavailable. The publisher may be replacing it. Please try again shortly."
        },
        503
      );
    }
    throw err;
  }
  if (!asset) {
    return json(
      {
        error:
          "This file is not uploaded yet. Ask the publisher to load it into D1."
      },
      404
    );
  }

  const filename = asset.meta.filename || assetKey;
  const version =
    asset.meta.version ||
    (assetKey === ASSET_KEYS.BOOK_PREVIEW
      ? DEFAULT_BOOK_PREVIEW_VERSION
      : "unknown");

  try {
    await recordDownloadEvent(env.DB, env, {
      email: auth.email,
      asset_key: assetKey,
      version: version,
      filename: filename
    });
  } catch (err) {
    console.error(
      "download record failed",
      err && err.code ? err.code : "error"
    );
    return json(
      {
        error:
          "Unable to record this download right now. The file was not sent. Please try again shortly."
      },
      503
    );
  }

  return new Response(asset.bytes, {
    status: 200,
    headers: {
      "Content-Type": asset.meta.content_type || "application/octet-stream",
      "Content-Disposition":
        'attachment; filename="' + String(filename).replace(/"/g, "") + '"',
      "Cache-Control": "no-store",
      "X-Robots-Tag": "noindex, nofollow",
      "X-MbDD-Asset-Version": String(version),
      "X-MbDD-Asset-Label": String(asset.meta.display_label || filename)
    }
  });
}

// Exported for unit tests.
export const __test = {
  handleSubscribe,
  handleLoginRequest,
  handleLoginConfirm,
  handleDownload,
  isConfigured,
  GENERIC_LOGIN,
  GENERIC_SUBSCRIBE
};
