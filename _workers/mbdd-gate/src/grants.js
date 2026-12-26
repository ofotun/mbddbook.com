import { hashEmail, normaliseEmail, nowSeconds } from "./crypto.js";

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
    .bind(emailHash, emailNorm, Number(kitSubscriberId), String(env.KIT_FORM_ID), now)
    .run();
  return {
    email: emailNorm,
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
      "SELECT email, kit_subscriber_id, form_id, granted_at FROM membership_grants WHERE email_hash = ?"
    )
    .bind(emailHash)
    .first();
  if (!row) return null;
  return {
    email: row.email,
    kitSubscriberId: Number(row.kit_subscriber_id),
    formId: String(row.form_id),
    grantedAt: Number(row.granted_at)
  };
}

export async function revokeMembershipGrant(db, env, email) {
  if (!db || !env.TOKEN_PEPPER) return;
  const emailHash = await hashEmail(normaliseEmail(email), env.TOKEN_PEPPER);
  await db
    .prepare("DELETE FROM membership_grants WHERE email_hash = ?")
    .bind(emailHash)
    .run();
}
