# MbDD Gate Worker

Cloudflare Worker for MbDD subscriber access on the **free** Cloudflare plan:

- Kit Free newsletter under **Bisonel Ltd** (subscription activated after our verified access link)
- Passwordless access links via **Zoho Mail EU** (one email confirms address and signs in)
- Sessions, rate limits, download records, and private file chunks in **Cloudflare D1**
- Live `workers.dev` URL: `workers_dev = true` and `preview_urls = false` in `wrangler.toml` (public URL `https://mbdd-gate.bisonel.workers.dev`; no custom DNS)

Public GitHub Pages shows the one-step access form on `/downloads/` (email, first name, consent). The Mode and Innovation Tax Tool runs as a static page at `/tool/`; Book Preview and sample templates stream from this Worker after the reader confirms the access link and a session is created. Legacy `/api/tool/panel` and `/api/tool/app.js` remain for compatibility while the public tool lives in the site tree.

This Worker lives under `_workers/` so Jekyll on GitHub Pages does not publish it. Do not add `.nojekyll` back, or the Worker tree becomes public again.

## Fixed private object keys

| Option | Asset key | Object key (logical) | Notes |
|--------|-----------|----------------------|-------|
| Book Preview | `book-preview` | `early-access/MbDD Book Preview v1.4.pdf` | Version lives in D1 `asset_contents` (live via `asset_live`). Do not commit the PDF. |
| Sample templates | `sample-templates` | `early-access/MbDD - Starter Download Bundle - v1.7.zip` | Do not commit the ZIP. |
| Tool app | `wizard-app` | `early-access/wizard-app.js` | Private D1 only. Internal key kept for compatibility. |
| Tool panel | `wizard-panel` | `early-access/wizard-panel.html` | Private D1 only. Internal key kept for compatibility. |

## Routes

| Method | Path | Auth | Purpose |
|--------|------|------|---------|
| `POST` | `/api/access/request` | none | One-step access. Requires email, first name, consent. Emails Zoho magic link. Generic response. |
| `POST` | `/api/subscribe` | none | Alias of `/api/access/request` (legacy). |
| `POST` | `/api/login/request` | none | Alias of `/api/access/request` (legacy path). Still requires email, first name, and consent. |
| `GET` | `/login?token=` | none | Confirmation page only. Does **not** consume the token. |
| `POST` | `/api/login/confirm` | none | Consumes token; activates Kit subscription if needed; creates session; redirects to `/downloads/#access_token=...&mbdd_status=...` or `/tool/#access_token=...&mbdd_status=...` based on the token referrer. |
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

- `version` e.g. `1.4`
- `display_label` e.g. `MbDD Book Preview v1.4`
- `filename` e.g. `MbDD Book Preview v1.4.pdf`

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
  --file "/secure/path/MbDD Book Preview v1.4.pdf" \
  --version 1.4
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
npx wrangler d1 execute mbdd-gate --remote --file=./migrations/003_login_token_purpose.sql
npx wrangler d1 execute mbdd-gate --remote --file=./migrations/004_membership_grants.sql
npx wrangler d1 execute mbdd-gate --remote --file=./migrations/005_grants_no_plaintext_email.sql
```

- `001` adds `version` / `display_label` on legacy `assets` plus `download_events`.
- `002` adds `asset_contents`, `asset_content_chunks`, and `asset_live`, then copies existing rows so current files keep working. It does not delete legacy tables.
- `003` adds `first_name`, `purpose`, and `referrer` on `login_tokens` for one-step verify-and-sign-in.
- `004` adds `membership_grants` and `sessions.kit_subscriber_id` so access does not depend on eventually consistent Kit list reads right after create.
- `005` clears any plaintext email previously stored on `membership_grants` (hash + Kit id + form + time only).

If a statement fails because a column or table already exists, skip that step and continue. Existing assets, tokens and sessions are preserved. Chunk SQL stays under the 100,000-byte statement limit (40,000-byte raw chunks).

## Kit subscription after verified access link

Kit Free cannot change an existing subscriber's `state` via API upsert. List endpoints are eventually consistent (median ~30 seconds, up to 5 minutes); write responses and `GET /v4/subscribers/:id` are strongly consistent.

Reliable free-plan path:

1. Do **not** create a Kit subscriber on form submit.
2. Email one Zoho access link (single-use, 15 minutes).
3. On confirm: `POST /v4/subscribers` with `state: "active"` for new readers (never recreate actives as inactive), then `POST /v4/forms/{KIT_FORM_ID}/subscribers`.
4. Trust those write responses (do not re-query list endpoints). Store a D1 `membership_grants` row (email hash, Kit subscriber id, form id, grant time, no plaintext email) and open a session with `kit_subscriber_id`.
5. Ongoing session checks use `GET /v4/subscribers/:id`. If state is no longer `active` (unsubscribe), revoke the session and grant.
6. Form membership trusts a fresh grant only for `GRANT_GRACE_SECONDS` (default 600) so newly confirmed readers are not blocked by list lag. After that window, form list membership is re-checked; readers removed from the form lose access.

**Cancelled** readers: Kit's documented resubscribe path is adding them to a form again after explicit consent. With confirmation email off on this form, that can restore `active` without a second Kit email.

**Inactive** (legacy unconfirmed) readers: Kit Free has no API to flip `inactive` → `active`, and re-adding someone already on the form does not resend Kit's confirmation incentive. Deleting their Kit record so they can re-signup is destructive and is not done by this Worker. Safe self-serve without deleting the record is not available via the public API; ops can use Kit's UI "resend confirmation" if needed. The Worker keeps the email-`mbdd@bisonel.com` fallback after the activate link fails with `inactive_unrecoverable`.

**Bounced / complained:** never reactivated; access request stays generic and sends no link.

**Deploy lag (Pages vs Worker):** Every access-link endpoint (`/api/access/request`, `/api/subscribe`, `/api/login/request`) requires email, first name, and consent. An old cached sign-in form that posts email only gets a clear 400 asking the reader to refresh and use the combined form; no link is sent without consent.

### Required Kit form settings (form `10384909`)

1. Turn **Send confirmation email OFF**. Kit still sends its confirmation email for API-created active subscribers when this stays on, which would be a second email after Zoho.
2. Do **not** embed or publish this form on other public pages without DOI. Our Worker is the only intake; Zoho verification is the email ownership check.
3. Auto-confirm alone is not enough: with Send confirmation still on, Kit can still email a confirmation message.

Form membership list pagination remains a fallback for older sessions without a grant. Fail closed on Kit errors.

Kit reply / public contact: **mbdd@bisonel.com**. Display name **MbDD**. Kit send-from may still use the mailbox Zoho/Kit can deliver from until the alias is allowed as From.

## Zoho Mail EU

- `FROM_EMAIL`: Zoho sender alias (`mbdd@bisonel.com`)
- `REPLY_TO_EMAIL`: public contact (`mbdd@bisonel.com`); also used in the sign-in email footer
- Subject/body keep the **MbDD** display name
- After confirm, redirect goes to `/downloads/` or `/tool/` depending on where the access request started (`referrer` on the login token)

## CORS

Exact HTTPS origins only:

- `https://mbddbook.com`
- `https://www.mbddbook.com`

Exposed response headers (for download filename/version UI): `Content-Disposition`, `X-MbDD-Asset-Version`, `X-MbDD-Asset-Label`.

## Exact setup checklist for Fikayo

### 1. Kit (Free)

1. Weekly MbDD Newsletter form `10384909`: **Send confirmation email OFF**. Do not embed this form publicly without DOI. Reply `mbdd@bisonel.com` (display name MbDD). Set Kit from to an address Zoho/Kit can send from (`mbdd@bisonel.com` when the alias is authorised).
2. Kit v4 API key; Form ID already stored as Worker secret; public `js/kit-config.js` matches.
3. Apply D1 migrations `003` to `005` before deploying the one-step Worker (`005` clears plaintext emails from grants).

### 2. Zoho Mail EU

Confirm `mbdd@bisonel.com` can send with display name MbDD and receives replies on the same alias.

### 3. Cloudflare Worker + D1

```bash
cd _workers/mbdd-gate
# database_id already set for mbdd-gate
npx wrangler d1 execute mbdd-gate --remote --file=./schema.sql
# or, for an existing DB with data, apply migrations in order:
npx wrangler d1 execute mbdd-gate --remote --file=./migrations/001_asset_version_and_downloads.sql
npx wrangler d1 execute mbdd-gate --remote --file=./migrations/002_safe_asset_replacement.sql
npx wrangler d1 execute mbdd-gate --remote --file=./migrations/003_login_token_purpose.sql
npx wrangler d1 execute mbdd-gate --remote --file=./migrations/004_membership_grants.sql
npx wrangler d1 execute mbdd-gate --remote --file=./migrations/005_grants_no_plaintext_email.sql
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
  --file "/secure/path/MbDD Book Preview v1.4.pdf" \
  --version 1.4
npx wrangler d1 execute mbdd-gate --remote --file=/tmp/mbdd-d1-uploads/book-preview-....sql

node scripts/upload-asset.mjs \
  --key sample-templates \
  --file "/secure/path/MbDD - Starter Download Bundle - v1.7.zip" \
  --filename "MbDD - Starter Download Bundle - v1.7.zip" \
  --version 1.7 \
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

1. Submit the one-step form (personal email ok); open the Zoho access link; confirm on the page.
2. Confirm Kit shows the subscriber as active on the MbDD form (without a separate Kit confirmation email).
3. Download Book Preview; confirm filename includes the version; confirm a download record exists.
4. Run the MbDD Tool.
5. Sign out; confirm the tool UI clears.
6. Submit again as a returning subscriber; receive a sign-in link and open resources.
7. Unsubscribe in Kit; access fails closed until they opt in again via the form.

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
  result. `js/tool-page.js` listens for this event from the public tool and is
  until that script is updated.

## Security notes

- Store only hashes of login and session tokens.
- Consume login tokens atomically; GET `/login` never consumes.
- Rate-limit subscribe and login requests.
- Fail closed when Kit/Zoho/D1 configuration is missing.
- Tool questions, scoring, and panel HTML are not in the git tree.
- Download records are private and required before serving gated files.
