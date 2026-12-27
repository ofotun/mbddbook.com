# MbDD Gate Worker

Cloudflare Worker for MbDD subscriber access on the **free** Cloudflare plan:

- Kit Free newsletter (double opt-in) under **Bisonel Ltd**
- Passwordless sign-in links via **Zoho Mail EU**
- Sessions, rate limits, download records, and private file chunks in **Cloudflare D1**
- Live `workers.dev` URL: `workers_dev = true` and `preview_urls = false` in `wrangler.toml` (public URL `https://mbdd-gate.bisonel.workers.dev`; no custom DNS)

Public GitHub Pages only shows subscription and sign-in at `/tool/`. The Mode and Innovation Tax Tool (MbDD Tool), Book Preview, and sample templates are served from this Worker after a confirmed subscription and signed-in session.

This Worker lives under `_workers/` so Jekyll on GitHub Pages does not publish it. Do not add `.nojekyll` back, or the Worker tree becomes public again.

## Fixed private object keys

| Option | Asset key | Object key (logical) | Notes |
|--------|-----------|----------------------|-------|
| Book Preview | `book-preview` | `early-access/MbDD Book Preview v1.3.pdf` | Version lives in D1 `asset_contents` (live via `asset_live`). Do not commit the PDF. |
| Sample templates | `sample-templates` | `early-access/MbDD - Starter Download Bundle - v1.6.zip` | Do not commit the ZIP. |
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
| `GET` | `/api/tool/panel` | bearer | Private tool HTML from D1. |
| `GET` | `/api/tool/app.js` | bearer | Private tool JavaScript from D1. |
| `GET` | `/api/download/book-preview` | bearer | Records download, then streams D1 chunks. |
| `GET` | `/api/download/sample-templates` | bearer | Records download, then streams D1 chunks. |
| `GET` | `/health` | none | Liveness. |

Legacy unauthenticated `/api/download?token=` and `/api/kit-webhook` routes return **410**.

## Book Preview versioning (single source of truth)

Version, public label, download filename, and download records all come from the **live** `asset_contents` row for `book-preview` (pointed to by `asset_live`):

- `version` e.g. `1.3`
- `display_label` e.g. `MbDD Book Preview v1.3`
- `filename` e.g. `MbDD Book Preview v1.3.pdf`

Book Preview uploads require an explicit `--version`. Do **not** claim a newer version on the site until that file is uploaded with matching `--version`.

### Safe replacement model

Uploads never delete or rewrite the currently live file. Each upload:

1. Inserts a new `asset_contents` row with `ready = 0` under a unique `content_id`
2. Inserts all `asset_content_chunks` for that `content_id`
3. Sets `ready = 1` only after every chunk exists
4. Upserts `asset_live.logical_key -> content_id` (the only promote step)

Downloads pin one `content_id` for the whole read, validate chunk count and byte size, and fail closed (503) on incomplete data. A download that started on the old version keeps a complete old file even if a promote lands mid-transfer. An interrupted upload leaves `ready = 0` and is never promoted, so the previous live file stays available.

Response headers `X-MbDD-Asset-Version` and `X-MbDD-Asset-Label` are CORS-exposed so the frontend can show the exact filename/version served.

### Update procedure (example: replace Book Preview with a new version)

1. Ensure migration `002_safe_asset_replacement.sql` has been applied once (see below).
2. Obtain the new PDF outside git.
3. Generate SQL (writes under `/tmp/mbdd-d1-uploads/`, never into the repo). `--version` is required for Book Preview:

```bash
cd _workers/mbdd-gate
node scripts/upload-asset.mjs \
  --key book-preview \
  --file "/secure/path/MbDD Book Preview v1.3.pdf" \
  --version 1.3
```

4. Apply the **whole** generated SQL file to production D1, in order. Do not reorder, split, or skip the final `asset_live` promote. Do not hand-write `DELETE` against live content.

```bash
npx wrangler d1 execute mbdd-gate --remote --file=/tmp/mbdd-d1-uploads/book-preview-....sql
```

5. Optionally set `BOOK_PREVIEW_VERSION` in `wrangler.toml` to match (D1 meta remains authoritative for served files).
6. Smoke-test: sign in, confirm the download button shows the new label, download once, and verify a matching `download_events` row.

Each authorised download inserts into `download_events` (email, asset key, version, filename, timestamp) **before** bytes are returned. If recording fails, or the live content fails chunk/size validation, the Worker returns 503 and does not send the file.

## Existing D1 migrations

Apply in order on the already-created `mbdd-gate` database:

```bash
cd _workers/mbdd-gate
npx wrangler d1 execute mbdd-gate --remote --file=./migrations/001_asset_version_and_downloads.sql
npx wrangler d1 execute mbdd-gate --remote --file=./migrations/002_safe_asset_replacement.sql
```

- `001` adds `version` / `display_label` on legacy `assets` plus `download_events`.
- `002` adds `asset_contents`, `asset_content_chunks`, and `asset_live`, then copies existing rows so current files keep working. It does not delete legacy tables.

If a statement fails because a column or table already exists, skip that step and continue. Existing assets, tokens and sessions are preserved. Chunk SQL stays under the 100,000-byte statement limit (40,000-byte raw chunks).

## Kit double opt-in

1. `POST /v4/subscribers` with `state: "inactive"`
2. `POST /v4/forms/{KIT_FORM_ID}/subscribers`

Form membership paginates `GET /v4/forms/{id}/subscribers` (`per_page=1000`, cursor). Fail closed on Kit errors.

Kit reply / public contact: **mbdd@bisonel.com**. Display name **MbDD**. Kit send-from may still use the mailbox Zoho/Kit can deliver from until the alias is allowed as From.

## Zoho Mail EU

- `FROM_EMAIL`: technical sender (currently `hello@bisonel.com`; easy to change)
- `REPLY_TO_EMAIL`: public contact (`mbdd@bisonel.com`); also used in the sign-in email footer
- Subject/body keep the **MbDD** display name
- Sign-in redirect target: `https://mbddbook.com/tool/`

## CORS

Exact HTTPS origins only:

- `https://mbddbook.com`
- `https://www.mbddbook.com`

Exposed response headers (for download filename/version UI): `Content-Disposition`, `X-MbDD-Asset-Version`, `X-MbDD-Asset-Label`.

## Exact setup checklist for Fikayo

### 1. Kit (Free)

1. Weekly MbDD Newsletter form; confirmation ON; auto-confirm OFF; reply `mbdd@bisonel.com` (display name MbDD). Set Kit from to an address Zoho/Kit can send from (currently `hello@bisonel.com` if the alias cannot send yet).
2. Kit v4 API key; Form ID `10384909` (already stored as Worker secret; public `js/kit-config.js` matches).

### 2. Zoho Mail EU

Confirm `hello@bisonel.com` can send with display name MbDD, and that `mbdd@bisonel.com` receives replies as an alias.

### 3. Cloudflare Worker + D1

```bash
cd _workers/mbdd-gate
# database_id already set for mbdd-gate
npx wrangler d1 execute mbdd-gate --remote --file=./schema.sql
# or, for an existing DB with data, apply migrations in order:
npx wrangler d1 execute mbdd-gate --remote --file=./migrations/001_asset_version_and_downloads.sql
npx wrangler d1 execute mbdd-gate --remote --file=./migrations/002_safe_asset_replacement.sql
npx wrangler secret put KIT_API_KEY
# KIT_FORM_ID and TOKEN_PEPPER already saved
npx wrangler secret put ZOHO_CLIENT_ID
npx wrangler secret put ZOHO_CLIENT_SECRET
npx wrangler secret put ZOHO_REFRESH_TOKEN
npx wrangler secret put ZOHO_ACCOUNT_ID
# Deploy when ready. wrangler.toml enables workers_dev, keeps preview_urls off,
# and leaves secrets untouched (vars only).
# npx wrangler deploy
```

### 4. Upload private files

Apply migration `002` before the first safe upload. Each generated SQL file stages under a new `content_id` and promotes via `asset_live` only; apply the whole file remotely.

```bash
node scripts/upload-asset.mjs \
  --key book-preview \
  --file "/secure/path/MbDD Book Preview v1.3.pdf" \
  --version 1.3
npx wrangler d1 execute mbdd-gate --remote --file=/tmp/mbdd-d1-uploads/book-preview-....sql

node scripts/upload-asset.mjs \
  --key sample-templates \
  --file "/secure/path/MbDD - Starter Download Bundle - v1.6.zip" \
  --filename "MbDD - Starter Download Bundle - v1.6.zip" \
  --version 1.6 \
  --content-type application/zip
npx wrangler d1 execute mbdd-gate --remote --file=/tmp/mbdd-d1-uploads/sample-templates-....sql

node scripts/upload-asset.mjs --key wizard-panel --file /secure/path/wizard-panel.html
npx wrangler d1 execute mbdd-gate --remote --file=/tmp/mbdd-d1-uploads/wizard-panel-....sql

node scripts/upload-asset.mjs --key wizard-app --file /secure/path/wizard-app.js
npx wrangler d1 execute mbdd-gate --remote --file=/tmp/mbdd-d1-uploads/wizard-app-....sql
```

Always use `--remote` for production D1 uploads. Never delete live `asset_contents` / chunks while subscribers may be downloading.

### 5. Wire the public site

```js
WORKER_ENDPOINT: "https://mbdd-gate.bisonel.workers.dev",
KIT_FORM_ID: "10384909",
PLACEHOLDER_MODE: false,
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

## Analytics (documentation only - no code here has changed)

The public site's GA4 event tracking (see the root `README.md` "Analytics"
section) needs two signals this Worker does not currently provide. Neither
has been implemented or deployed; this is a design note for a future change:

- **Reliable `newsletter_confirmed`.** Today, Kit's confirmation email takes
  the subscriber straight to `/tool/?confirmed=1`; that query parameter is
  not verifiable client-side. A future `GET /confirm` route could receive the
  Kit confirmation redirect first, call `verifyConfirmedFormMember` (already
  used by `handleLoginRequest`), and only then redirect to
  `/tool/?confirmed=1` with a short-lived signed marker the public client can
  check before sending `newsletter_confirmed`. This needs a Kit confirmation
  redirect URL change and a new Worker route; it is out of scope here.
- **`tool_complete`.** This Worker only serves the private tool's static
  panel/script (`/api/tool/panel`, `/api/tool/app.js`); the tool's actual
  interactivity executes entirely from that fetched script in the visitor's
  browser. For `tool_complete` to fire, the private tool script itself
  (maintained outside this public repository) needs to dispatch a
  `mbdd:tool-complete` custom DOM event on `#ea-tool-host` with
  `{ detail: { completion_seconds } }` once it actually displays a completed
  result. `js/tool-access.js` already listens for this event and is inert
  until that script is updated.

## Security notes

- Store only hashes of login and session tokens.
- Consume login tokens atomically; GET `/login` never consumes.
- Rate-limit subscribe and login requests.
- Fail closed when Kit/Zoho/D1 configuration is missing.
- Tool questions, scoring, and panel HTML are not in the git tree.
- Download records are private and required before serving gated files.
