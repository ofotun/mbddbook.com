/** Strict CORS: exact HTTPS origins only. No third-party cookie reliance. */

const DEFAULT_ALLOWED = [
  "https://mbddbook.com",
  "https://www.mbddbook.com"
];

export function allowedOrigins(env) {
  const fromEnv = String(env.ALLOWED_ORIGINS || "")
    .split(",")
    .map(function (s) {
      return s.trim();
    })
    .filter(Boolean);
  if (fromEnv.length) return fromEnv;
  const single = env.ALLOWED_ORIGIN ? [String(env.ALLOWED_ORIGIN).trim()] : [];
  if (single.length && single[0] === "https://mbddbook.com") {
    return DEFAULT_ALLOWED.slice();
  }
  return single.length ? single : DEFAULT_ALLOWED.slice();
}

export function corsHeaders(env, origin) {
  const allowed = allowedOrigins(env);
  const primary = allowed[0] || "https://mbddbook.com";
  const allow = origin && allowed.indexOf(origin) !== -1 ? origin : primary;
  return {
    "Access-Control-Allow-Origin": allow,
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Accept, Authorization",
    "Access-Control-Max-Age": "86400",
    "Access-Control-Expose-Headers":
      "Content-Disposition, X-MbDD-Asset-Version, X-MbDD-Asset-Label",
    Vary: "Origin"
  };
}

export function withCors(env, origin, response) {
  const headers = new Headers(response.headers);
  const cors = corsHeaders(env, origin);
  Object.keys(cors).forEach(function (key) {
    headers.set(key, cors[key]);
  });
  if (!headers.has("Cache-Control")) {
    headers.set("Cache-Control", "no-store");
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers
  });
}

export function corsPreflight(env, origin) {
  const allowed = allowedOrigins(env);
  if (origin && allowed.indexOf(origin) === -1) {
    return new Response(null, {
      status: 403,
      headers: { "Cache-Control": "no-store" }
    });
  }
  return new Response(null, {
    status: 204,
    headers: Object.assign(
      { "Cache-Control": "no-store" },
      corsHeaders(env, origin)
    )
  });
}

export function json(data, status) {
  return new Response(JSON.stringify(data), {
    status: status || 200,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Robots-Tag": "noindex, nofollow"
    }
  });
}

export function html(body, status) {
  return new Response(body, {
    status: status || 200,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Robots-Tag": "noindex, nofollow"
    }
  });
}
