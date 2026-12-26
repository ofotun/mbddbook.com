/** Strict CORS for the public site origin. No third-party cookie reliance. */

export function corsHeaders(env, origin) {
  const allowed = env.ALLOWED_ORIGIN || "https://mbddbook.com";
  let allow = allowed;
  if (origin) {
    try {
      const host = new URL(origin).host;
      if (
        origin === allowed ||
        host === "mbddbook.com" ||
        host === "www.mbddbook.com" ||
        host.endsWith(".mbddbook.com")
      ) {
        allow = origin;
      }
    } catch {
      allow = allowed;
    }
  }
  return {
    "Access-Control-Allow-Origin": allow,
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Accept, Authorization",
    "Access-Control-Max-Age": "86400",
    "Access-Control-Expose-Headers": "Content-Disposition",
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
