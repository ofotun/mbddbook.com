# MbDD Gate Worker

Cloudflare Worker for MbDD subscriber access on the **free** Cloudflare plan:

- Kit Free newsletter (double opt-in) under **Bisonel Ltd**
- Passwordless sign-in links via **Zoho Mail EU**
- Sessions, rate limits, download records, and private file chunks in **Cloudflare D1**
- Free `*.workers.dev` URL (no DNS change)

Public GitHub Pages only shows subscription and sign-in at `/tool/`. The Mode and Innovation Tax Tool (MbDD Tool), Book Preview, and sample templates are served from this Worker after a confirmed subscription and signed-in session.

This Worker lives under `_workers/` so Jekyll on GitHub Pages does not publish it. Do not add `.nojekyll` back, or the Worker tree becomes public again.

## Fixed private object keys

| Option | Asset key | Object key (logical) | Notes |
|--------|-----------|----------------------|-------|
| Book Preview | `book-preview` | `early-access/MbDD Book Preview v1.1.pdf` | Version lives in D1 `assets.version` / `display_label` / `filename`. Do not commit the PDF. |
| Sample templates | `sample-templates` | `early-access/MbDD - Starter Download Bundle - v1.4.zip` | Do not commit the ZIP. |
| Tool app | `wizard-app` | `early-access/wizard-app.js` | Private D1 only. Internal key kept for compatibility. |
| Tool panel | `wizard-panel` | `early-access/wizard-panel.html` | Private D1 only. Internal key kept for compatibility. |

## Routes

| Method | Path | Auth | Purpose |
|--------|------|------|---------|
| `POST` | `/api/subscribe` | none | Kit DOI subscribe. Generic response. |
| `POST` | `/api/login/request` | none | If active + on form, email Zoho magic link. |
| `GET` | `/login?token=` | none | Confirmation page only. Does **not** consume the token. |
| `POST` | `/api/login/confirm` | none | Consumes token; creates session; redirects to `/tool/#access_token=...`. |
| `POST` | `/api/logout` | bearer | Revokes session. |
| `GET` | `/api/session` | bearer | Re-checks Kit; returns Book Preview version meta. Fail closed. |
| `GET` | `/api/wizard/panel` | bearer | Private tool HTML from D1. |
| `GET` | `/api/wizard/app.js` | bearer | Private tool JavaScript from D1. |
| `GET` | `/api/download/book-preview` | bearer | Records download, then streams D1 chunks. |
| `GET` | `/api/download/sample-templates` | bearer | Records download, then streams D1 chunks. |
| `GET` | `/health` | none | Liveness. |

Legacy unauthenticated `/api/download?token=` and `/api/kit-webhook` routes return **410**.

## Book Preview versioning (single source of truth)

Version, public label, download filename, and download records all come from the D1 `assets` row for `book-preview`:

- `version` e.g. `1.1`
- `display_label` e.g. `MbDD Book Preview v1.1`
- `filename` e.g. `MbDD Book Preview v1.1.pdf`

Do **not** claim a newer version on the site until that file is uploaded with matching `--version`.

### Update procedure (example: move from v1.1 to v1.2)

1. Obtain the new PDF outside git.
2. Generate SQL (writes under `/tmp/mbdd-d1-uploads/`, never into the repo):

```bash
cd _workers/mbdd-gate
node scripts/upload-asset.mjs \
  --key book-preview \
  --file "/secure/path/MbDD Book Preview v1.2.pdf" \
  --version 1.2
```

3. Apply to production D1:

```bash
npx wrangler d1 execute mbdd-gate --remote --file=/tmp/mbdd-d1-uploads/book-preview-....sql
```

4. Optionally set `BOOK_PREVIEW_VERSION = "1.2"` in `wrangler.toml` to match (D1 meta remains authoritative for served files).
5. Smoke-test: sign in, confirm the download button shows `MbDD Book Preview v1.2`, download once, and verify a `download_events` row with `version = 1.2`.

Each authorised download inserts into `download_events` (email, asset key, version, filename, timestamp) **before** bytes are returned. If recording fails, the Worker returns 503 and does not send the file.

## Existing D1 migration

Non-destructive migration for the already-created `mbdd-gate` database:

```bash
cd _workers/mbdd-gate
npx wrangler d1 execute mbdd-gate --remote --file=./migrations/001_asset_version_and_downloads.sql
```

If a statement fails because a column already exists, skip that `ALTER TABLE` line and continue with `CREATE TABLE` / `UPDATE`. Existing assets, tokens and sessions are preserved. Chunk SQL stays under the 100,000-byte statement limit (40,000-byte raw chunks).

## Kit double opt-in

1. `POST /v4/subscribers` with `state: "inactive"`
2. `POST /v4/forms/{KIT_FORM_ID}/subscribers`

Form membership paginates `GET /v4/forms/{id}/subscribers` (`per_page=1000`, cursor). Fail closed on Kit errors.

Kit from/reply: temporary **hello@bisonel.com**, display name **MbDD**.

## Zoho Mail EU

- `FROM_EMAIL` / `REPLY_TO_EMAIL` Worker vars (temporary `hello@bisonel.com`)
- Subject/body keep the **MbDD** display name
- Sign-in redirect target: `https://mbddbook.com/tool/`

## CORS

Exact HTTPS origins only:

- `https://mbddbook.com`
- `https://www.mbddbook.com`

## Exact setup checklist for Fikayo

### 1. Kit (Free)

1. Weekly MbDD Newsletter form; confirmation ON; auto-confirm OFF; from/reply `hello@bisonel.com` (display name MbDD).
2. Kit v4 API key; Form ID `10384909` (already stored as Worker secret; public `js/kit-config.js` matches).

### 2. Zoho Mail EU

Confirm `hello@bisonel.com` can send with display name MbDD.

### 3. Cloudflare Worker + D1

```bash
cd _workers/mbdd-gate
# database_id already set for mbdd-gate
npx wrangler d1 execute mbdd-gate --remote --file=./schema.sql
# or, for an existing DB with data:
npx wrangler d1 execute mbdd-gate --remote --file=./migrations/001_asset_version_and_downloads.sql
npx wrangler secret put KIT_API_KEY
# KIT_FORM_ID and TOKEN_PEPPER already saved
npx wrangler secret put ZOHO_CLIENT_ID
npx wrangler secret put ZOHO_CLIENT_SECRET
npx wrangler secret put ZOHO_REFRESH_TOKEN
npx wrangler secret put ZOHO_ACCOUNT_ID
npx wrangler deploy
```

### 4. Upload private files

```bash
node scripts/upload-asset.mjs \
  --key book-preview \
  --file "/secure/path/MbDD Book Preview v1.1.pdf" \
  --version 1.1
npx wrangler d1 execute mbdd-gate --remote --file=/tmp/mbdd-d1-uploads/book-preview-....sql

node scripts/upload-asset.mjs \
  --key sample-templates \
  --file "/secure/path/MbDD - Starter Download Bundle - v1.4.zip" \
  --filename "MbDD - Starter Download Bundle - v1.4.zip" \
  --content-type application/zip
npx wrangler d1 execute mbdd-gate --remote --file=/tmp/mbdd-d1-uploads/sample-templates-....sql

node scripts/upload-asset.mjs --key wizard-panel --file /secure/path/wizard-panel.html
npx wrangler d1 execute mbdd-gate --remote --file=/tmp/mbdd-d1-uploads/wizard-panel-....sql

node scripts/upload-asset.mjs --key wizard-app --file /secure/path/wizard-app.js
npx wrangler d1 execute mbdd-gate --remote --file=/tmp/mbdd-d1-uploads/wizard-app-....sql
```

Always use `--remote` for production D1 uploads.

### 5. Wire the public site

```js
WORKER_ENDPOINT: "https://mbdd-gate.<your-subdomain>.workers.dev",
KIT_FORM_ID: "10384909",
PLACEHOLDER_MODE: false, // only after the Worker URL works
```

### 6. Smoke test

1. Subscribe; confirm Kit email.
2. Request sign-in; confirm on the page.
3. Download Book Preview; confirm filename includes the version; confirm a download record exists.
4. Run the MbDD Tool.
5. Sign out; confirm the tool UI clears.
6. Unsubscribe; access fails closed.

## Local tests

```bash
cd _workers/mbdd-gate
npm test
```

## Security notes

- Store only hashes of login and session tokens.
- Consume login tokens atomically; GET `/login` never consumes.
- Rate-limit subscribe and login requests.
- Fail closed when Kit/Zoho/D1 configuration is missing.
- Tool questions, scoring, and panel HTML are not in the git tree.
- Download records are private and required before serving gated files.
