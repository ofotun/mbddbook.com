import {
  hashEmail,
  hashToken,
  normaliseEmail,
  nowSeconds,
  randomToken
} from "./crypto.js";
import {
  getMembershipGrant,
  isMembershipGrantFresh,
  revokeMembershipGrant,
  upsertMembershipGrant
} from "./grants.js";
import { verifyConfirmedFormMember } from "./kit.js";

/**
 * Create a single-use magic-link token.
 * purpose: "signin" (already confirmed member) or "activate" (verify + subscribe).
 */
export async function createLoginToken(db, env, email, options) {
  const opts = options || {};
  const raw = randomToken(32);
  const tokenHash = await hashToken(raw, env.TOKEN_PEPPER);
  const emailNorm = normaliseEmail(email);
  const emailHash = await hashEmail(emailNorm, env.TOKEN_PEPPER);
  const ttl = Number(env.LOGIN_TTL_SECONDS || 900);
  const now = nowSeconds();
  const firstName = String(opts.firstName || "").trim() || null;
  const purpose = opts.purpose === "activate" ? "activate" : "signin";
  const referrer = String(opts.referrer || "").trim() || null;
  await db
    .prepare(
      "INSERT INTO login_tokens (token_hash, email, email_hash, expires_at, consumed_at, created_at, first_name, purpose, referrer) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
    )
    .bind(
      tokenHash,
      emailNorm,
      emailHash,
      now + ttl,
      null,
      now,
      firstName,
      purpose,
      referrer
    )
    .run();
  return { rawToken: raw, expiresAt: now + ttl, purpose: purpose };
}

/**
 * Look up a login token without consuming it (for GET /login destination UX).
 * Returns { ok, referrer } when valid, or { ok: false, reason, referrer? }.
 */
export async function peekLoginToken(db, env, rawToken) {
  if (!rawToken) return { ok: false, reason: "missing_token" };
  const tokenHash = await hashToken(rawToken, env.TOKEN_PEPPER);
  const now = nowSeconds();
  const row = await db
    .prepare(
      "SELECT expires_at, consumed_at, referrer FROM login_tokens WHERE token_hash = ?"
    )
    .bind(tokenHash)
    .first();

  if (!row) return { ok: false, reason: "invalid_token" };
  const referrer = row.referrer || null;
  if (row.consumed_at) {
    return { ok: false, reason: "reused_token", referrer: referrer };
  }
  if (Number(row.expires_at) < now) {
    return { ok: false, reason: "expired_token", referrer: referrer };
  }
  return { ok: true, referrer: referrer };
}

/**
 * Atomically consume a login token (single-use).
 * Returns { ok, email, firstName, purpose } or { ok:false, reason }.
 */
export async function consumeLoginToken(db, env, rawToken) {
  if (!rawToken) return { ok: false, reason: "missing_token" };
  const tokenHash = await hashToken(rawToken, env.TOKEN_PEPPER);
  const now = nowSeconds();
  const row = await db
    .prepare(
      "SELECT email, expires_at, consumed_at, first_name, purpose, referrer FROM login_tokens WHERE token_hash = ?"
    )
    .bind(tokenHash)
    .first();

  if (!row) return { ok: false, reason: "invalid_token" };
  if (row.consumed_at) return { ok: false, reason: "reused_token" };
  if (Number(row.expires_at) < now) return { ok: false, reason: "expired_token" };

  const result = await db
    .prepare(
      "UPDATE login_tokens SET consumed_at = ? WHERE token_hash = ? AND consumed_at IS NULL AND expires_at >= ?"
    )
    .bind(now, tokenHash, now)
    .run();

  const changed =
    (result && result.meta && Number(result.meta.changes)) ||
    (result && result.changes) ||
    0;
  if (!changed) {
    return { ok: false, reason: "reused_token" };
  }

  return {
    ok: true,
    email: row.email,
    firstName: row.first_name || "",
    purpose: row.purpose === "activate" ? "activate" : "signin",
    referrer: row.referrer || null
  };
}

export async function createSession(db, env, email, options) {
  const opts = options || {};
  const raw = randomToken(32);
  const sessionHash = await hashToken(raw, env.TOKEN_PEPPER);
  const emailNorm = normaliseEmail(email);
  const emailHash = await hashEmail(emailNorm, env.TOKEN_PEPPER);
  const ttl = Number(env.SESSION_TTL_SECONDS || 43200);
  const now = nowSeconds();
  const kitSubscriberId =
    opts.kitSubscriberId != null ? Number(opts.kitSubscriberId) : null;
  await db
    .prepare(
      "INSERT INTO sessions (session_hash, email, email_hash, expires_at, created_at, revoked_at, kit_subscriber_id) VALUES (?, ?, ?, ?, ?, ?, ?)"
    )
    .bind(
      sessionHash,
      emailNorm,
      emailHash,
      now + ttl,
      now,
      null,
      kitSubscriberId
    )
    .run();
  return {
    sessionToken: raw,
    expiresAt: now + ttl,
    email: emailNorm,
    kitSubscriberId: kitSubscriberId
  };
}

export async function revokeSessionsForEmail(db, env, email) {
  const emailHash = await hashEmail(normaliseEmail(email), env.TOKEN_PEPPER);
  const now = nowSeconds();
  await db
    .prepare(
      "UPDATE sessions SET revoked_at = ? WHERE email_hash = ? AND revoked_at IS NULL"
    )
    .bind(now, emailHash)
    .run();
  await db
    .prepare(
      "UPDATE login_tokens SET consumed_at = COALESCE(consumed_at, ?) WHERE email_hash = ? AND consumed_at IS NULL"
    )
    .bind(now, emailHash)
    .run();
  await revokeMembershipGrant(db, env, email);
}

export async function revokeSession(db, env, rawSession) {
  if (!rawSession) return;
  const sessionHash = await hashToken(rawSession, env.TOKEN_PEPPER);
  const now = nowSeconds();
  await db
    .prepare(
      "UPDATE sessions SET revoked_at = ? WHERE session_hash = ? AND revoked_at IS NULL"
    )
    .bind(now, sessionHash)
    .run();
}

/**
 * Record a local form grant after a successful Kit write, then open a session.
 * Avoids eventually consistent list reads for newly confirmed readers.
 */
export async function grantAccessAndCreateSession(db, env, email, kitSubscriberId) {
  await upsertMembershipGrant(db, env, email, kitSubscriberId);
  return createSession(db, env, email, { kitSubscriberId: kitSubscriberId });
}

/**
 * Validate bearer session and re-check Kit membership on every protected call.
 * Uses strongly consistent GET /subscribers/:id when the session stores an id.
 * Form membership trusts a fresh D1 grant only during GRANT_GRACE_SECONDS after
 * activation (covers Kit list lag); after that, form membership is re-checked.
 * Fail closed if Kit is unavailable or subscriber is no longer eligible.
 */
export async function requireAuthenticatedSession(db, env, request, kitVerify) {
  const verify = kitVerify || verifyConfirmedFormMember;
  const header = request.headers.get("Authorization") || "";
  const match = header.match(/^Bearer\s+(.+)$/i);
  if (!match) {
    return { ok: false, status: 401, reason: "missing_session" };
  }
  const rawSession = match[1].trim();
  if (!rawSession) {
    return { ok: false, status: 401, reason: "missing_session" };
  }

  if (!env.TOKEN_PEPPER || !db) {
    return { ok: false, status: 503, reason: "misconfigured" };
  }

  const sessionHash = await hashToken(rawSession, env.TOKEN_PEPPER);
  const now = nowSeconds();
  const row = await db
    .prepare(
      "SELECT email, expires_at, revoked_at, kit_subscriber_id FROM sessions WHERE session_hash = ?"
    )
    .bind(sessionHash)
    .first();

  if (!row) return { ok: false, status: 401, reason: "invalid_session" };
  if (row.revoked_at) return { ok: false, status: 401, reason: "revoked_session" };
  if (Number(row.expires_at) < now) {
    return { ok: false, status: 401, reason: "expired_session" };
  }

  const grant = await getMembershipGrant(db, env, row.email);
  const grantFresh = isMembershipGrantFresh(grant, env);
  const kitSubscriberId =
    row.kit_subscriber_id != null
      ? Number(row.kit_subscriber_id)
      : grant && grant.kitSubscriberId;

  const membership = await verify(env, row.email, {
    kitSubscriberId: kitSubscriberId || null,
    hasFormGrant: grantFresh
  });
  if (!membership.ok) {
    await revokeSessionsForEmail(db, env, row.email);
    if (
      membership.reason === "kit_unconfigured" ||
      membership.reason === "kit_unavailable" ||
      membership.reason === "kit_error"
    ) {
      return { ok: false, status: 503, reason: "kit_unavailable" };
    }
    return { ok: false, status: 403, reason: "not_eligible" };
  }

  // Backfill grant/session id for older sessions that still pass list checks.
  // Refreshing granted_at here would wrongly extend the grace window forever,
  // so only create a grant when none exists.
  if (membership.subscriberId && !grant) {
    try {
      await upsertMembershipGrant(db, env, row.email, membership.subscriberId);
    } catch (err) {
      /* non-fatal: access already verified */
    }
  }

  return {
    ok: true,
    email: row.email,
    sessionToken: rawSession,
    kitSubscriberId: membership.subscriberId || kitSubscriberId || null
  };
}
