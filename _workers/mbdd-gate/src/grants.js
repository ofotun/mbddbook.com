import { hashEmail, normaliseEmail, nowSeconds } from "./crypto.js";

/** Default short window where a fresh grant covers form-list lag (Kit P99 ~5 min). */
export const DEFAULT_GRANT_GRACE_SECONDS = 600;

/**
 * Upsert a local form-membership grant after a successful Kit write.
 * Stores email_hash only (no plaintext email). The legacy `email` column from
 * migration 004 is written as '' so existing NOT NULL constraints still pass.
 */
export async function upsertMembershipGrant(db, env, email, kitSubscriberId) {
  if (!db || !env.TOKEN_PEPPER || !kitSubscriberId || !env.KIT_FORM_ID) {
    const err = new Error("grant_unconfigured");
    err.code = "grant_unconfigured";
    throw err;
  }
  const emailNorm = normaliseEmail(email);
  const emailHash = await hashEmail(emailNorm, env.TOKEN_PEPPER);
  const now = nowSeconds();
  await db
    .prepare(
      "INSERT INTO membership_grants (email_hash, email, kit_subscriber_id, form_id, granted_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(email_hash) DO UPDATE SET email = excluded.email, kit_subscriber_id = excluded.kit_subscriber_id, form_id = excluded.form_id, granted_at = excluded.granted_at"
    )
    .bind(emailHash, "", Number(kitSubscriberId), String(env.KIT_FORM_ID), now)
    .run();
  return {
    kitSubscriberId: Number(kitSubscriberId),
    formId: String(env.KIT_FORM_ID),
    grantedAt: now
  };
}

export async function getMembershipGrant(db, env, email) {
  if (!db || !env.TOKEN_PEPPER) return null;
  const emailHash = await hashEmail(normaliseEmail(email), env.TOKEN_PEPPER);
  const row = await db
    .prepare(
      "SELECT kit_subscriber_id, form_id, granted_at FROM membership_grants WHERE email_hash = ?"
    )
    .bind(emailHash)
    .first();
  if (!row) return null;
  return {
    kitSubscriberId: Number(row.kit_subscriber_id),
    formId: String(row.form_id),
    grantedAt: Number(row.granted_at)
  };
}

/**
 * True only while the grant is recent enough to cover Kit form-list lag.
 * After the grace window, callers must re-check form membership so readers
 * removed from the form lose access even if a grant row remains.
 */
export function isMembershipGrantFresh(grant, env) {
  if (!grant || !env || !env.KIT_FORM_ID) return false;
  if (String(grant.formId) !== String(env.KIT_FORM_ID)) return false;
  const grace = Number(
    env.GRANT_GRACE_SECONDS != null
      ? env.GRANT_GRACE_SECONDS
      : DEFAULT_GRANT_GRACE_SECONDS
  );
  if (!Number.isFinite(grace) || grace < 0) return false;
  const age = nowSeconds() - Number(grant.grantedAt);
  return Number.isFinite(age) && age >= 0 && age <= grace;
}

export async function revokeMembershipGrant(db, env, email) {
  if (!db || !env.TOKEN_PEPPER) return;
  const emailHash = await hashEmail(normaliseEmail(email), env.TOKEN_PEPPER);
  await db
    .prepare("DELETE FROM membership_grants WHERE email_hash = ?")
    .bind(emailHash)
    .run();
}
