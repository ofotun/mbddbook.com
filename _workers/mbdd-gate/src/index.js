/**
 * MbDD gate Worker
 * Kit Free newsletter + Zoho Mail EU magic links + D1 sessions/files.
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
  grantAccessAndCreateSession,
  requireAuthenticatedSession,
  revokeSession,
  revokeSessionsForEmail
} from "./auth.js";
import { corsPreflight, html, json, withCors } from "./cors.js";
import { isValidEmail, normaliseEmail, nowSeconds } from "./crypto.js";
import { getMembershipGrant, isMembershipGrantFresh } from "./grants.js";
import {
  activateConfirmedSubscriber,
  classifySubscriber,
  verifyConfirmedFormMember
} from "./kit.js";
import { renderLoginPage } from "./login-page.js";
import { checkRateLimit, clientIp } from "./rate-limit.js";
import { sendSignInEmail } from "./zoho.js";

/** Same on-screen response for every valid submission (new or returning). */
const GENERIC_ACCESS =
  "Check your inbox. If that address can receive email from us, we have sent a single-use access link from hello@bisonel.com. The link expires after 15 minutes. Clicking it confirms your email, activates your newsletter subscription if needed, and signs you in.";
const GENERIC_SUBSCRIBE = GENERIC_ACCESS;
const GENERIC_LOGIN = GENERIC_ACCESS;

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

  if (
    method === "POST" &&
    (path === "/api/access/request" || path === "/api/subscribe")
  ) {
    return handleAccessRequest(request, env, url);
  }
  // Legacy Pages sign-in form may still POST email-only during deploy lag.
  if (method === "POST" && path === "/api/login/request") {
    return handleLegacyLoginRequest(request, env, url);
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
          "This download link is no longer active. Please sign in on the MbDD Tool page to access your subscriber downloads."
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

/**
 * Legacy `/api/login/request` compatibility while GitHub Pages catches up.
 * Old sign-in forms send email only (no first name or consent).
 * - Email-only: send a sign-in link only for already confirmed form members;
 *   otherwise return the generic success copy without sending (same as before).
 * - If first name + consent are present (new form): same as `/api/access/request`.
 * Does not weaken the new one-step requirements on `/api/access/request`.
 */
async function handleLegacyLoginRequest(request, env, url) {
  if (!isConfigured(env)) {
    return json(
      {
        error:
          "Subscriber access is temporarily unavailable. Please try again shortly.",
        message: GENERIC_ACCESS
      },
      503
    );
  }
  const db = requireDb(env);
  const ip = clientIp(request);

  const ipLimit = await checkRateLimit(
    db,
    "access:ip:" + ip,
    Number(env.RATE_LIMIT_SUBSCRIBE_PER_IP || 20),
    Number(env.RATE_LIMIT_WINDOW_SECONDS || 3600)
  );
  if (!ipLimit.ok) {
    return json({ message: GENERIC_ACCESS }, 200);
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return json({ message: GENERIC_ACCESS }, 200);
  }

  const email = normaliseEmail(body.email);
  const firstName = String(body.first_name || body.firstName || "").trim();
  const consent = body.consent === true || body.consent === "yes";
  const referrer = String(body.referrer || "").trim() || null;

  // Cached new form may still hit the legacy path with full fields.
  if (firstName && consent) {
    if (!isValidEmail(email)) {
      return json(
        {
          error:
            "Please enter a valid email address, your first name, and tick the consent box to continue."
        },
        400
      );
    }
    return processAccessRequest(env, url, db, email, firstName, referrer);
  }

  if (!isValidEmail(email)) {
    return json(
      {
        error: "Please enter a valid email address to continue."
      },
      400
    );
  }

  const emailLimit = await checkRateLimit(
    db,
    "access:email:" + email,
    Number(env.RATE_LIMIT_LOGIN_PER_EMAIL || 5),
    Number(env.RATE_LIMIT_WINDOW_SECONDS || 3600)
  );
  if (!emailLimit.ok) {
    return json({ message: GENERIC_ACCESS }, 200);
  }

  let classified;
  try {
    classified = await classifySubscriber(env, email);
  } catch (err) {
    console.error("kit classify failed", err && err.code ? err.code : "error");
    return json(
      {
        error:
          "We are temporarily unable to process access requests. Please try again in a few minutes."
      },
      503
    );
  }

  if (classified.kind === "error") {
    if (
      classified.reason === "kit_unconfigured" ||
      classified.reason === "kit_unavailable" ||
      classified.reason === "kit_error"
    ) {
      return json(
        {
          error:
            "We are temporarily unable to process access requests. Please try again in a few minutes."
        },
        503
      );
    }
    return json({ message: GENERIC_ACCESS }, 200);
  }

  // Returning confirmed members only — do not activate or create accounts
  // without the new form's first name + consent.
  if (classified.kind === "active_member") {
    try {
      const token = await createLoginToken(db, env, email, {
        purpose: "signin",
        referrer: referrer || "https://mbddbook.com/tool/"
      });
      const loginUrl = new URL("/login", url.origin);
      loginUrl.searchParams.set("token", token.rawToken);
      await sendSignInEmail(env, email, loginUrl.toString());
    } catch (err) {
      console.error("legacy login email failed", err && err.code ? err.code : "error");
      return json(
        {
          error:
            "We could not send the access email just now. Please try again in a few minutes."
        },
        503
      );
    }
  }

  return json({ status: "link_sent", message: GENERIC_ACCESS }, 200);
}

/**
 * One-step access: email + first name + consent.
 * Existing confirmed members get a sign-in link only.
 * Everyone else gets an activate link that verifies email, subscribes, and signs in.
 * Always returns the same generic success copy so visitors cannot probe membership.
 */
async function handleAccessRequest(request, env, url) {
  if (!isConfigured(env)) {
    return json(
      {
        error:
          "Subscriber access is temporarily unavailable. Please try again shortly.",
        message: GENERIC_ACCESS
      },
      503
    );
  }
  const db = requireDb(env);
  const ip = clientIp(request);

  // IP rate limit before body validation (abuse protection).
  const ipLimit = await checkRateLimit(
    db,
    "access:ip:" + ip,
    Number(env.RATE_LIMIT_SUBSCRIBE_PER_IP || 20),
    Number(env.RATE_LIMIT_WINDOW_SECONDS || 3600)
  );
  if (!ipLimit.ok) {
    return json({ message: GENERIC_ACCESS }, 200);
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return json({ message: GENERIC_ACCESS }, 200);
  }

  const email = normaliseEmail(body.email);
  const firstName = String(body.first_name || body.firstName || "").trim();
  const consent = body.consent === true || body.consent === "yes";
  const referrer = String(body.referrer || "").trim() || null;

  if (!isValidEmail(email) || !firstName || !consent) {
    return json(
      {
        error:
          "Please enter a valid email address, your first name, and tick the consent box to continue."
      },
      400
    );
  }

  return processAccessRequest(env, url, db, email, firstName, referrer);
}

/** Shared classify + email send after IP limit and field validation. */
async function processAccessRequest(env, url, db, email, firstName, referrer) {
  const emailLimit = await checkRateLimit(
    db,
    "access:email:" + email,
    Number(env.RATE_LIMIT_LOGIN_PER_EMAIL || 5),
    Number(env.RATE_LIMIT_WINDOW_SECONDS || 3600)
  );
  if (!emailLimit.ok) {
    return json({ message: GENERIC_ACCESS }, 200);
  }

  let classified;
  try {
    classified = await classifySubscriber(env, email);
  } catch (err) {
    console.error("kit classify failed", err && err.code ? err.code : "error");
    return json(
      {
        error:
          "We are temporarily unable to process access requests. Please try again in a few minutes."
      },
      503
    );
  }

  if (classified.kind === "error") {
    if (
      classified.reason === "kit_unconfigured" ||
      classified.reason === "kit_unavailable" ||
      classified.reason === "kit_error"
    ) {
      return json(
        {
          error:
            "We are temporarily unable to process access requests. Please try again in a few minutes."
        },
        503
      );
    }
    return json({ message: GENERIC_ACCESS }, 200);
  }

  // Bounced / complained cannot be reactivated via Kit. Stay generic and silent.
  if (classified.kind === "blocked") {
    await revokeSessionsForEmail(db, env, email);
    return json({ message: GENERIC_ACCESS }, 200);
  }

  // Cancelled / inactive readers lose local sessions until they complete the link.
  if (classified.kind === "needs_activation") {
    await revokeSessionsForEmail(db, env, email);
  }

  const purpose =
    classified.kind === "active_member" ? "signin" : "activate";

  try {
    const token = await createLoginToken(db, env, email, {
      firstName: firstName,
      purpose: purpose,
      referrer: referrer || "https://mbddbook.com/tool/"
    });
    const loginUrl = new URL("/login", url.origin);
    loginUrl.searchParams.set("token", token.rawToken);
    await sendSignInEmail(env, email, loginUrl.toString());
  } catch (err) {
    console.error("access email failed", err && err.code ? err.code : "error");
    return json(
      {
        error:
          "We could not send your access email right now. Please try again in a moment."
      },
      503
    );
  }

  return json({ status: "link_sent", message: GENERIC_ACCESS }, 200);
}

function handleLoginGet(url) {
  const token = url.searchParams.get("token") || "";
  return html(renderLoginPage({ token: token, siteOrigin: "https://mbddbook.com" }));
}

async function handleLoginConfirm(request, env) {
  if (!isConfigured(env)) {
    return json(
      {
        error:
          "Subscriber access is temporarily unavailable. Please try again shortly."
      },
      503
    );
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
        ? "This access link has expired (links stay valid for 15 minutes). Request a fresh link on the MbDD Tool page."
        : consumed.reason === "reused_token"
          ? "This access link has already been used. Each link works once, so please request a fresh link on the MbDD Tool page."
          : "This access link is not valid. Please request a fresh link on the MbDD Tool page.";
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

  let membership;
  if (consumed.purpose === "activate") {
    membership = await activateConfirmedSubscriber(
      env,
      consumed.email,
      consumed.firstName,
      consumed.referrer || "https://mbddbook.com/tool/"
    );
  } else {
    const existingGrant = await getMembershipGrant(db, env, consumed.email);
    membership = await verifyConfirmedFormMember(env, consumed.email, {
      kitSubscriberId: existingGrant && existingGrant.kitSubscriberId,
      hasFormGrant: isMembershipGrantFresh(existingGrant, env)
    });
  }

  if (!membership.ok) {
    await revokeSessionsForEmail(db, env, consumed.email);
    const message = confirmFailureMessage(membership.reason);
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

  let session;
  try {
    session = await grantAccessAndCreateSession(
      db,
      env,
      consumed.email,
      membership.subscriberId
    );
  } catch (err) {
    console.error("session create failed", err && err.code ? err.code : "error");
    return json(
      {
        error:
          "We could not complete sign-in right now. Please request a fresh access link in a moment."
      },
      503
    );
  }

  const site = env.SITE_ORIGIN || "https://mbddbook.com";
  if (format === "redirect") {
    const dest =
      site.replace(/\/$/, "") +
      "/tool/#access_token=" +
      encodeURIComponent(session.sessionToken);
    return html(
      `<!DOCTYPE html><html lang="en-GB"><head><meta charset="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1" /><meta http-equiv="refresh" content="0;url=${dest}" /><title>Signing you in | MbDD</title><style>body{font-family:"Outfit","Avenir Next","Segoe UI",sans-serif;background:#eef1f4;color:#16181c;margin:0;padding:2rem;display:flex;align-items:center;justify-content:center;min-height:100vh}main{max-width:28rem;text-align:center}p{line-height:1.55;color:#3a3f47}</style></head><body><main><p>You are signed in. Taking you to your MbDD resources now...</p></main><script>location.replace(${JSON.stringify(dest)});</script></body></html>`
    );
  }

  return json({
    status: "signed_in",
    session_token: session.sessionToken,
    expires_at: session.expiresAt,
    email: session.email
  });
}

function confirmFailureMessage(reason) {
  if (reason === "blocked_state") {
    return "We could not activate this email address for the newsletter. Please email mbdd@bisonel.com and we will help.";
  }
  if (reason === "inactive_unrecoverable") {
    return "This email address still needs a manual confirmation in our newsletter system. Please email mbdd@bisonel.com and we will help. Submitting the form again will not complete activation by itself.";
  }
  return "We could not confirm an active newsletter subscription for this email address. Please request a fresh access link on the MbDD Tool page, or email mbdd@bisonel.com if the problem continues.";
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
    return json(
      {
        error:
          "Subscriber access is temporarily unavailable. Please try again shortly."
      },
      503
    );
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
    return json(
      {
        error:
          "Subscriber access is temporarily unavailable. Please try again shortly."
      },
      503
    );
  }
  const auth = await requireAuthenticatedSession(env.DB, env, request);
  if (!auth.ok) {
    return json(
      {
        error:
          "Please sign in again to continue. Request a fresh sign-in link on the MbDD Tool page."
      },
      auth.status
    );
  }
  const asset = await readAssetText(
    env.DB,
    env.ASSET_WIZARD_APP || ASSET_KEYS.WIZARD_APP
  );
  if (!asset) {
    return json(
      {
        error:
          "This resource is temporarily unavailable. Please try again shortly or email mbdd@bisonel.com if the issue continues."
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
    return json(
      {
        error:
          "Subscriber access is temporarily unavailable. Please try again shortly."
      },
      503
    );
  }
  const auth = await requireAuthenticatedSession(env.DB, env, request);
  if (!auth.ok) {
    return json(
      {
        error:
          "Please sign in again to continue. Request a fresh sign-in link on the MbDD Tool page."
      },
      auth.status
    );
  }
  const asset = await readAssetText(
    env.DB,
    env.ASSET_WIZARD_PANEL || ASSET_KEYS.WIZARD_PANEL
  );
  if (!asset) {
    return json(
      {
        error:
          "This resource is temporarily unavailable. Please try again shortly or email mbdd@bisonel.com if the issue continues."
      },
      404
    );
  }
  return html(asset.text);
}

async function handleDownload(request, env, path) {
  if (!isConfigured(env)) {
    return json(
      {
        error:
          "Subscriber access is temporarily unavailable. Please try again shortly."
      },
      503
    );
  }
  const auth = await requireAuthenticatedSession(env.DB, env, request);
  if (!auth.ok) {
    return json(
      {
        error:
          "Please sign in again to continue. Request a fresh sign-in link on the MbDD Tool page."
      },
      auth.status
    );
  }

  const name = path.slice("/api/download/".length);
  const assetKey = resolveDownloadAssetKey(env, name);
  if (!assetKey) {
    return json(
      {
        error:
          "That download is not available. Please try again from the MbDD Tool page."
      },
      404
    );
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
            "This file is currently being updated. Please try again in a few minutes."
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
          "This resource is temporarily unavailable. Please try again shortly or email mbdd@bisonel.com if the issue continues."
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
          "We could not complete your download right now, so the file was not sent. Please try again in a moment."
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
  handleAccessRequest,
  handleLegacyLoginRequest,
  handleLoginConfirm,
  handleDownload,
  isConfigured,
  GENERIC_ACCESS,
  GENERIC_LOGIN,
  GENERIC_SUBSCRIBE
};
