import { nowSeconds } from "./crypto.js";

/**
 * Simple fixed-window rate limit in D1.
 * Returns { ok: true } or { ok: false }.
 */
export async function checkRateLimit(db, bucketKey, limit, windowSeconds) {
  if (!db) return { ok: false, error: "database_unavailable" };
  const now = nowSeconds();
  const row = await db
    .prepare("SELECT count, window_start FROM rate_limits WHERE bucket_key = ?")
    .bind(bucketKey)
    .first();

  if (!row || now - Number(row.window_start) >= windowSeconds) {
    await db
      .prepare(
        "INSERT INTO rate_limits (bucket_key, count, window_start) VALUES (?, 1, ?) ON CONFLICT(bucket_key) DO UPDATE SET count = 1, window_start = excluded.window_start"
      )
      .bind(bucketKey, now)
      .run();
    return { ok: true, remaining: limit - 1 };
  }

  const count = Number(row.count) || 0;
  if (count >= limit) {
    return { ok: false, remaining: 0 };
  }

  await db
    .prepare("UPDATE rate_limits SET count = count + 1 WHERE bucket_key = ?")
    .bind(bucketKey)
    .run();
  return { ok: true, remaining: limit - count - 1 };
}

export function clientIp(request) {
  return (
    request.headers.get("CF-Connecting-IP") ||
    request.headers.get("X-Forwarded-For") ||
    "unknown"
  );
}
