/** Login confirmation page. GET never consumes the token; POST does. */

export function renderLoginPage(opts) {
  const site = opts.siteOrigin || "https://mbddbook.com";
  const token = opts.token || "";
  const error = opts.error || "";
  return `<!DOCTYPE html>
<html lang="en-GB">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta name="robots" content="noindex, nofollow" />
  <title>Confirm MbDD sign-in</title>
  <style>
    body { font-family: Georgia, serif; background: #eef1f4; color: #16181c; margin: 0; padding: 2rem; }
    main { max-width: 32rem; margin: 3rem auto; }
    h1 { font-weight: 400; font-size: 1.8rem; }
    p { line-height: 1.5; color: #3a3f47; }
    button { background: #2f5f6b; color: #fff; border: 0; padding: 0.75rem 1.25rem; border-radius: 0.3rem; font-size: 1rem; cursor: pointer; }
    .err { color: #8a2f2f; }
  </style>
</head>
<body>
  <main>
    <h1>Confirm sign-in</h1>
    <p>Email security scanners may open links automatically. Sign-in only completes when you confirm below.</p>
    ${error ? '<p class="err" role="alert">' + escapeHtml(error) + "</p>" : ""}
    <form method="post" action="/api/login/confirm">
      <input type="hidden" name="token" value="${escapeAttr(token)}" />
      <input type="hidden" name="format" value="redirect" />
      <button type="submit">Confirm sign-in and continue</button>
    </form>
    <p><a href="${escapeAttr(site)}/diagnostic/">Return to MbDD diagnostic</a></p>
  </main>
</body>
</html>`;
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function escapeAttr(str) {
  return escapeHtml(str).replace(/'/g, "&#39;");
}
