# MbDD Gate Worker (early access)

Cloudflare Worker for MbDD early access on the **free** Cloudflare plan:

- Kit Free newsletter (double opt-in) under **Bisonel Ltd**
- Passwordless sign-in links via **Zoho Mail EU**
- Sessions, rate limits, and private file chunks in **Cloudflare D1** (not R2)
- Free `*.workers.dev` URL (no DNS change)

Public GitHub Pages only shows subscription and sign-in. The diagnostic wizard, book preview, and sample templates are served from this Worker after a confirmed subscription and signed-in session.

## Fixed private object keys

| Early-access option | Asset key | Object key (logical) | Notes |
|---------------------|-----------|----------------------|-------|
| Book preview | `book-preview` | `early-access/mbdd-book-preview-v4.4.pdf` | Prepared separately from manuscript v4.4. Do not commit the PDF. |
| Sample templates | `sample-templates` | `early-access/mbdd-sample-templates-v1.1.zip` | ~533 KB ZIP. Do not commit the ZIP. |
| Diagnostic wizard | (Worker bundle) | served at `GET /api/wizard/*` | Source lives in `src/wizard/diagnostic.client.js`, not D1. |

## Routes

| Method | Path | Auth | Purpose |
|--------|------|------|---------|
| `POST` | `/api/subscribe` | none | Kit DOI subscribe (`inactive` then form add). Generic response. |
| `POST` | `/api/login/request` | none | If active + on form, email Zoho magic link. Generic response. |
| `GET` | `/login?token=` | none | Confirmation page only. **Does not** consume the token. |
| `POST` | `/api/login/confirm` | none | Atomically consumes token; creates session; redirects to site hash. |
| `POST` | `/api/logout` | bearer | Revokes session. |
| `GET` | `/api/session` | bearer | Re-checks Kit; fail closed if Kit unavailable. |
| `GET` | `/api/wizard/panel` | bearer | Private wizard HTML fragment. |
| `GET` | `/api/wizard/app.js` | bearer | Private wizard JavaScript. |
| `GET` | `/api/download/book-preview` | bearer | Streams D1 chunks. |
| `GET` | `/api/download/sample-templates` | bearer | Streams D1 chunks. |
| `GET` | `/health` | none | Liveness. |

Legacy unauthenticated `/api/download?token=` and `/api/kit-webhook` routes return **410** and are not used. Free Kit plan has no Automations dependency.

## Kit double opt-in (required)

Official Kit behaviour: API-created subscribers are **confirmed by default**. To preserve DOI:

1. `POST https://api.kit.com/v4/subscribers` with `"state": "inactive"`
2. `POST https://api.kit.com/v4/forms/{KIT_FORM_ID}/subscribers`

Form settings in Kit:

- Send confirmation email: **ON**
- Auto-confirm new subscribers: **OFF**
- Sender / reply-to identity: **mbdd@bisonel.com** (Bisonel Ltd)

Access checks require:

1. Subscriber `state === active`
2. Subscriber present on the MbDD form with active status

Unsubscribed (`cancelled`) users lose access; sessions and outstanding login links are revoked on the next check.

## Zoho Mail EU (sign-in email)

- Refresh token: `POST https://accounts.zoho.eu/oauth/v2/token`
- Send mail: `POST https://mail.zoho.eu/api/accounts/{ZOHO_ACCOUNT_ID}/messages`
- Scope: `ZohoMail.messages.CREATE` (or `ALL`)
- `fromAddress` / reply-to: `mbdd@bisonel.com`

## Exact setup checklist for Fikayo

### 1. Kit (Free)

1. Create the weekly MbDD Newsletter form under Bisonel Ltd.
2. Confirmation email ON, auto-confirm OFF; from/reply `mbdd@bisonel.com`.
3. Create a Kit **v4** API key (`subscribers:read`, `subscribers:write`).
4. Note the numeric Form ID.

### 2. Zoho Mail EU

1. Create a self-client / OAuth client in Zoho EU.
2. Authorise with offline access; store the refresh token.
3. Read `accountId` from `GET https://mail.zoho.eu/api/accounts`.
4. Confirm `mbdd@bisonel.com` can send.

### 3. Cloudflare Worker + D1 (free)

```bash
cd workers/mbdd-gate
npx wrangler d1 create mbdd-gate
# paste database_id into wrangler.toml
npx wrangler d1 execute mbdd-gate --file=./schema.sql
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

### 4. Upload private binaries to D1

Keep files outside git. Example:

```bash
node scripts/upload-asset.mjs \
  --key book-preview \
  --file /secure/path/mbdd-book-preview-v4.4.pdf \
  --object-key early-access/mbdd-book-preview-v4.4.pdf \
  --filename mbdd-book-preview-v4.4.pdf \
  --content-type application/pdf

npx wrangler d1 execute mbdd-gate --file=./.upload-asset.sql
```

Repeat for `sample-templates` with the v1.1 ZIP (~533 KB).

### 5. Wire the public site

Edit `js/kit-config.js`:

```js
WORKER_ENDPOINT: "https://mbdd-gate.<your-subdomain>.workers.dev",
KIT_FORM_ID: "1234567",
PLACEHOLDER_MODE: false,
```

CORS allows `https://mbddbook.com`. Sessions use `Authorization: Bearer` stored in `sessionStorage` (no third-party cookies).

### 6. Smoke test

1. Subscribe with a real inbox; receive Kit confirmation; confirm.
2. Request sign-in; open link; **confirm on the page** (GET alone must not sign you in).
3. Download book preview and sample templates.
4. Run the wizard.
5. Unsubscribe in Kit; refresh; access should fail closed.
6. Reuse an old login link; expect failure.
7. Wait 15+ minutes; expired link fails.

## Local tests

```bash
cd workers/mbdd-gate
npm test
```

Mocks cover unconfirmed, confirmed, unsubscribed, expired and reused login links, Kit outage fail-closed, Zoho EU send, and the three early-access options.

## Security notes

- Store only hashes of login and session tokens (`TOKEN_PEPPER` + SHA-256).
- Consume login tokens atomically; GET `/login` never consumes.
- Rate-limit subscribe and login requests.
- Generic responses for subscribe/login request (do not reveal subscription state).
- Never log raw tokens, API keys, or Zoho secrets.
- `Cache-Control: no-store` on authenticated responses.
- Fail closed when Kit/Zoho/D1 configuration is missing.
