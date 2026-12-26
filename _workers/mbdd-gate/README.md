# MbDD Gate Worker (early access)

Cloudflare Worker for MbDD early access on the **free** Cloudflare plan:

- Kit Free newsletter (double opt-in) under **Bisonel Ltd**
- Passwordless sign-in links via **Zoho Mail EU**
- Sessions, rate limits, and private file chunks in **Cloudflare D1** (not R2)
- Free `*.workers.dev` URL (no DNS change)

Public GitHub Pages only shows subscription and sign-in. The diagnostic wizard, book preview, and sample templates are served from this Worker after a confirmed subscription and signed-in session.

This Worker lives under `_workers/` so Jekyll on GitHub Pages does not publish it. Do not add `.nojekyll` back, or the Worker tree becomes public again.

## Fixed private object keys

| Early-access option | Asset key | Object key (logical) | Notes |
|---------------------|-----------|----------------------|-------|
| Book preview | `book-preview` | `early-access/MbDD - Early Access Book Preview - v1.0.pdf` | 15 pages from book v4.4. Do not commit the PDF. |
| Sample templates | `sample-templates` | `early-access/MbDD - Starter Download Bundle - v1.3.zip` | Final starter bundle. Do not commit the ZIP. |
| Wizard app | `wizard-app` | `early-access/wizard-app.js` | Private D1 only. Not in git. |
| Wizard panel | `wizard-panel` | `early-access/wizard-panel.html` | Private D1 only. Not in git. |

## Routes

| Method | Path | Auth | Purpose |
|--------|------|------|---------|
| `POST` | `/api/subscribe` | none | Kit DOI subscribe (`inactive` then form add). Generic response. |
| `POST` | `/api/login/request` | none | If active + on form, email Zoho magic link. Generic response. |
| `GET` | `/login?token=` | none | Confirmation page only. **Does not** consume the token. |
| `POST` | `/api/login/confirm` | none | Atomically consumes token; creates session; redirects to site hash. |
| `POST` | `/api/logout` | bearer | Revokes session. |
| `GET` | `/api/session` | bearer | Re-checks Kit; fail closed if Kit unavailable. |
| `GET` | `/api/wizard/panel` | bearer | Private wizard HTML from D1. |
| `GET` | `/api/wizard/app.js` | bearer | Private wizard JavaScript from D1. |
| `GET` | `/api/download/book-preview` | bearer | Streams D1 chunks. |
| `GET` | `/api/download/sample-templates` | bearer | Streams D1 chunks. |
| `GET` | `/health` | none | Liveness. |

Legacy unauthenticated `/api/download?token=` and `/api/kit-webhook` routes return **410**. Free Kit plan has no Automations dependency.

## Kit double opt-in (required)

Official Kit behaviour: API-created subscribers are **confirmed by default**. To preserve DOI:

1. `POST https://api.kit.com/v4/subscribers` with `"state": "inactive"`
2. `POST https://api.kit.com/v4/forms/{KIT_FORM_ID}/subscribers`

Form settings in Kit:

- Send confirmation email: **ON**
- Auto-confirm new subscribers: **OFF**
- Sender / reply-to identity: **hello@bisonel.com** temporarily (Bisonel Ltd). Display name: **MbDD**. Switch to `mbdd@bisonel.com` when that mailbox receives mail.

Access checks require:

1. Subscriber `state === active` via `GET /v4/subscribers?email_address=...&status=all`
2. Subscriber found while paginating `GET /v4/forms/{id}/subscribers?status=active&per_page=1000` with `after` cursors

Note: the form subscribers endpoint does **not** support an `email_address` filter. The Worker paginates and stops early when the email is found. Fail closed on Kit errors.

Unsubscribed (`cancelled`) users lose access; sessions and outstanding login links are revoked on the next check.

## Zoho Mail EU (sign-in email)

- Refresh token: `POST https://accounts.zoho.eu/oauth/v2/token`
- Send mail: `POST https://mail.zoho.eu/api/accounts/{ZOHO_ACCOUNT_ID}/messages`
- Scope: `ZohoMail.messages.CREATE` (or `ALL`)
- `fromAddress` / reply-to: Worker vars `FROM_EMAIL` and `REPLY_TO_EMAIL` (temporary default `hello@bisonel.com`)
- Subject and body keep the **MbDD** display name regardless of mailbox local-part
- Switch both vars to `mbdd@bisonel.com` when that address receives mail (see root README)

## CORS

Only these exact HTTPS origins are allowed:

- `https://mbddbook.com`
- `https://www.mbddbook.com`

## Exact setup checklist for Fikayo

### 1. Kit (Free)

1. Create the weekly MbDD Newsletter form under Bisonel Ltd.
2. Confirmation email ON, auto-confirm OFF; from/reply `hello@bisonel.com` for now (display name MbDD). Switch to `mbdd@bisonel.com` later.
3. Create a Kit **v4** API key (`subscribers:read`, `subscribers:write`).
4. Note the numeric Form ID.

### 2. Zoho Mail EU

1. Create a self-client / OAuth client in Zoho EU.
2. Authorise with offline access; store the refresh token.
3. Read `accountId` from `GET https://mail.zoho.eu/api/accounts`.
4. Confirm `hello@bisonel.com` can send (display name MbDD). When ready, switch `FROM_EMAIL` / `REPLY_TO_EMAIL` to `mbdd@bisonel.com`.

### 3. Cloudflare Worker + D1 (free)

```bash
cd _workers/mbdd-gate
# database_id is already set in wrangler.toml for D1 database mbdd-gate
npx wrangler d1 execute mbdd-gate --remote --file=./schema.sql
npx wrangler secret put KIT_API_KEY
npx wrangler secret put KIT_FORM_ID
npx wrangler secret put TOKEN_PEPPER
npx wrangler secret put ZOHO_CLIENT_ID
npx wrangler secret put ZOHO_CLIENT_SECRET
npx wrangler secret put ZOHO_REFRESH_TOKEN
npx wrangler secret put ZOHO_ACCOUNT_ID
npx wrangler deploy
```

Use the printed `*.workers.dev` URL. No custom domain required.

### 4. Upload private binaries and wizard assets to D1

Keep files outside git. The upload script writes SQL under `/tmp/mbdd-d1-uploads/` (never into the repo). Chunk size is 40,000 raw bytes so each SQL statement stays under D1's 100 KB limit.

Book preview example (~1.45 MB):

```bash
node scripts/upload-asset.mjs \
  --key book-preview \
  --file "/secure/path/MbDD - Early Access Book Preview - v1.0.pdf" \
  --filename "MbDD - Early Access Book Preview - v1.0.pdf" \
  --content-type application/pdf

npx wrangler d1 execute mbdd-gate --remote --file=/tmp/mbdd-d1-uploads/book-preview-....sql
```

Sample templates v1.3:

```bash
node scripts/upload-asset.mjs \
  --key sample-templates \
  --file "/secure/path/MbDD - Starter Download Bundle - v1.3.zip" \
  --filename "MbDD - Starter Download Bundle - v1.3.zip" \
  --content-type application/zip

npx wrangler d1 execute mbdd-gate --remote --file=/tmp/mbdd-d1-uploads/sample-templates-....sql
```

Wizard (use your saved private copies; not in this repository):

```bash
node scripts/upload-asset.mjs --key wizard-panel --file /secure/path/wizard-panel.html
npx wrangler d1 execute mbdd-gate --remote --file=/tmp/mbdd-d1-uploads/wizard-panel-....sql

node scripts/upload-asset.mjs --key wizard-app --file /secure/path/wizard-app.js
npx wrangler d1 execute mbdd-gate --remote --file=/tmp/mbdd-d1-uploads/wizard-app-....sql
```

Always use `--remote` for production D1 uploads.

### 5. Wire the public site

Edit `js/kit-config.js`:

```js
WORKER_ENDPOINT: "https://mbdd-gate.<your-subdomain>.workers.dev",
KIT_FORM_ID: "1234567",
PLACEHOLDER_MODE: false,
```

Sessions use `Authorization: Bearer` stored in `sessionStorage` (no third-party cookies).

### 6. Smoke test

1. Subscribe; confirm Kit email.
2. Request sign-in; open link; confirm on the page (GET alone must not sign you in).
3. Download book preview and sample templates.
4. Run the wizard.
5. Sign out and confirm the wizard UI clears.
6. Unsubscribe in Kit; refresh; access should fail closed and the wizard should clear.
7. Reuse an old login link; expect failure.
8. Wait 15+ minutes; expired link fails.

## Local tests

```bash
cd _workers/mbdd-gate
npm test
```

## Security notes

- Store only hashes of login and session tokens (`TOKEN_PEPPER` + SHA-256).
- Consume login tokens atomically; GET `/login` never consumes.
- Rate-limit subscribe and login requests.
- Generic responses for subscribe/login request.
- Never log raw tokens, API keys, or Zoho secrets.
- `Cache-Control: no-store` on authenticated responses.
- Fail closed when Kit/Zoho/D1 configuration is missing.
- Wizard questions, scoring, and panel HTML are not in the git tree.
