/** Login confirmation page. GET never consumes the token; POST does. */

export function renderLoginPage(opts) {
  const options = opts || {};
  const site = options.siteOrigin || "https://mbddbook.com";
  const token = options.token || "";
  const error = options.error || "";
  const destinationKind =
    options.destinationKind === "downloads" ? "downloads" : "tool";
  const canContinue = Boolean(token);
  const siteBase = site.replace(/\/$/, "");
  const newLinkHref =
    destinationKind === "downloads"
      ? siteBase + "/downloads/#subscribe"
      : siteBase + "/tool/";

  const continueH1 =
    destinationKind === "downloads"
      ? "Finish opening your downloads"
      : "Finish opening your results";

  const bodyContent = canContinue
    ? `<h1>${continueH1}</h1>
    <p>Click the button below to confirm your email and continue. This quick step protects your single-use link from automated email checks.</p>
    <form method="post" action="/api/login/confirm">
      <input type="hidden" name="token" value="${escapeAttr(token)}" />
      <input type="hidden" name="format" value="redirect" />
      <button type="submit">Continue</button>
    </form>`
    : `<h1>Access link needs renewing</h1>
    ${
      error
        ? '<p class="err" role="alert">' + escapeHtml(error) + "</p>"
        : "<p>This access link is missing or no longer valid.</p>"
    }
    <p><a class="cta" href="${escapeAttr(newLinkHref)}">Email me a new link</a></p>`;

  return `<!DOCTYPE html>
<html lang="en-GB">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta name="robots" content="noindex, nofollow" />
  <title>${canContinue ? "Confirm your MbDD access | MbDD" : "Access link needs renewing | MbDD"}</title>
  <link rel="stylesheet" href="https://mbddbook.com/fonts/fonts.css" />
  <style>
    :root {
      --ink: #16181c;
      --ink-soft: #3a3f47;
      --muted: #6b7280;
      --line: #d8dde3;
      --accent: #2f5f6b;
      --accent-hover: #254c56;
      --font-display: "Instrument Serif", "Iowan Old Style", Georgia, serif;
      --font-body: "Outfit", "Avenir Next", "Segoe UI", sans-serif;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 100vh;
      font-family: var(--font-body);
      color: var(--ink);
      background:
        radial-gradient(ellipse 90% 55% at 8% -10%, rgba(47, 95, 107, 0.09), transparent 55%),
        linear-gradient(180deg, #f7f8fa 0%, #eef1f4 50%, #e4e9ef 100%);
      padding: 2rem 1.25rem;
    }
    main {
      max-width: 32rem;
      margin: 3rem auto;
    }
    .brand {
      display: inline-flex;
      align-items: baseline;
      gap: 0.35rem;
      text-decoration: none;
      color: var(--ink);
      margin-bottom: 2rem;
    }
    .brand-mark {
      font-family: var(--font-display);
      font-size: 1.65rem;
      font-weight: 400;
      letter-spacing: -0.02em;
    }
    .brand-tagline {
      font-size: 0.78rem;
      color: var(--muted);
      font-weight: 500;
    }
    h1 {
      font-family: var(--font-display);
      font-weight: 400;
      font-size: clamp(1.75rem, 4vw, 2.15rem);
      line-height: 1.2;
      margin: 0 0 0.85rem;
    }
    p {
      line-height: 1.55;
      color: var(--ink-soft);
      margin: 0 0 1.25rem;
    }
    button,
    .cta {
      display: inline-flex;
      align-items: center;
      background: var(--accent);
      color: #fff;
      border: 0;
      padding: 0.8rem 1.35rem;
      border-radius: 0.3rem;
      font-family: var(--font-body);
      font-size: 1rem;
      font-weight: 500;
      cursor: pointer;
      text-decoration: none;
    }
    button:hover,
    .cta:hover { background: var(--accent-hover); color: #fff; }
    button:focus-visible,
    .cta:focus-visible {
      outline: 2px solid var(--accent);
      outline-offset: 3px;
    }
    .err {
      color: #8a2f2f;
      border-top: 1px solid var(--line);
      border-bottom: 1px solid var(--line);
      padding: 0.85rem 0;
    }
    .back {
      display: inline-block;
      margin-top: 0.5rem;
      color: var(--accent);
      text-decoration: none;
      font-weight: 500;
    }
    .back:hover { color: var(--accent-hover); }
  </style>
</head>
<body>
  <main>
    <a class="brand" href="${escapeAttr(site)}/">
      <span class="brand-mark">MbDD</span>
      <span class="brand-tagline">Book · Published 1 January 2027</span>
    </a>
    ${bodyContent}
  </main>
</body>
</html>`;
}

/** Exported for tests and index.js link error copy. */
export function loginLinkErrorMessage(reason, destinationKind) {
  const kind = destinationKind === "downloads" ? "downloads" : "tool";
  const suffix =
    kind === "downloads" ? "to open your downloads." : "to see your results.";
  if (reason === "expired_token") {
    return (
      "This link has expired. Links last 15 minutes. Ask for a new link " + suffix
    );
  }
  if (reason === "reused_token") {
    return (
      "This link has already been used. Ask for a new link " + suffix
    );
  }
  return "This link is not valid. Ask for a new link " + suffix;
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