/**
 * Zoho Mail EU API for passwordless sign-in emails.
 * Refresh: POST https://accounts.zoho.eu/oauth/v2/token
 * Send:    POST https://mail.zoho.eu/api/accounts/{accountId}/messages
 */

const ZOHO_ACCOUNTS = "https://accounts.zoho.eu/oauth/v2/token";
const ZOHO_MAIL = "https://mail.zoho.eu/api/accounts";

let cachedAccessToken = null;
let cachedExpiresAt = 0;

export async function getZohoAccessToken(env, fetchImpl) {
  const fetchFn = fetchImpl || fetch;
  const now = Date.now();
  if (cachedAccessToken && now < cachedExpiresAt - 30000) {
    return cachedAccessToken;
  }

  if (
    !env.ZOHO_CLIENT_ID ||
    !env.ZOHO_CLIENT_SECRET ||
    !env.ZOHO_REFRESH_TOKEN
  ) {
    const err = new Error("zoho_unconfigured");
    err.code = "zoho_unconfigured";
    throw err;
  }

  const body = new URLSearchParams({
    refresh_token: env.ZOHO_REFRESH_TOKEN,
    client_id: env.ZOHO_CLIENT_ID,
    client_secret: env.ZOHO_CLIENT_SECRET,
    grant_type: "refresh_token"
  });

  const res = await fetchFn(ZOHO_ACCOUNTS, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body
  });
  const data = await res.json().catch(function () {
    return {};
  });
  if (!res.ok || !data.access_token) {
    const err = new Error("zoho_token_error");
    err.code = "zoho_token_error";
    throw err;
  }

  cachedAccessToken = data.access_token;
  cachedExpiresAt = now + (Number(data.expires_in) || 3600) * 1000;
  return cachedAccessToken;
}

/** Test helper to clear token cache between cases. */
export function clearZohoTokenCache() {
  cachedAccessToken = null;
  cachedExpiresAt = 0;
}

export async function sendSignInEmail(env, toEmail, signInUrl, fetchImpl) {
  const fetchFn = fetchImpl || fetch;
  if (!env.ZOHO_ACCOUNT_ID) {
    const err = new Error("zoho_unconfigured");
    err.code = "zoho_unconfigured";
    throw err;
  }

  const accessToken = await getZohoAccessToken(env, fetchFn);
  // FROM_EMAIL is the technical sender (easy to change). REPLY_TO_EMAIL is the
  // public MbDD contact shown in the footer and used for replies.
  // Keep the newsletter and sign-in display name as MbDD (subject + body).
  const from = env.FROM_EMAIL || "hello@bisonel.com";
  const replyTo = env.REPLY_TO_EMAIL || "mbdd@bisonel.com";
  const contact = replyTo;

  const content = [
    "<p>Your MbDD Tool sign-in link is ready.</p>",
    "<p>This link is single-use and expires in 15 minutes. Open it, then confirm sign-in on the page (email scanners cannot complete sign-in by fetching the link alone).</p>",
    '<p><a href="' + escapeHtml(signInUrl) + '">Confirm sign-in</a></p>',
    "<p>If you did not request this, you can ignore this email.</p>",
    "<p>MbDD · Bisonel Press · Bisonel Ltd<br/>" +
      escapeHtml(contact) +
      "</p>"
  ].join("");

  const payload = {
    fromAddress: from,
    toAddress: toEmail,
    subject: "Your MbDD sign-in link",
    content: content,
    mailFormat: "html"
  };
  // Reply-to matches the public MbDD enquiry mailbox.
  if (replyTo) {
    payload.replyTo = replyTo;
  }

  const res = await fetchFn(
    ZOHO_MAIL + "/" + env.ZOHO_ACCOUNT_ID + "/messages",
    {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        Authorization: "Zoho-oauthtoken " + accessToken
      },
      body: JSON.stringify(payload)
    }
  );

  if (!res.ok) {
    const err = new Error("zoho_send_error");
    err.code = "zoho_send_error";
    err.status = res.status;
    throw err;
  }
  return true;
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
