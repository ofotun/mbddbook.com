# MbDD Gate Worker (Kit double opt-in + R2 downloads)

Production-ready Cloudflare Worker blueprint for DEC-01 / DEC-04.

Public diagnostic page never hosts gated `.xlsx` / `.pdf` files. After a reader confirms Kit double opt-in, this Worker mints a **72-hour HMAC-SHA256 signed** download URL and serves the file from a **private R2 bucket**.

## Endpoints

| Method | Path | Purpose |
|--------|------|---------|
| `POST` | `/api/subscribe` | Validate payload + UK GDPR consent, create Kit subscriber as `inactive`, add to form (confirmation email), apply lead-scoring tags. Returns check-your-inbox status. **Never returns a download URL.** |
| `GET` | `/api/download?token=...` | Verify signed token + expiry, stream private R2 object with `Content-Disposition: attachment` and `X-Robots-Tag: noindex, nofollow`. |
| `POST` | `/api/kit-webhook` | On confirmed subscription, mint the signed download URL for email delivery. |
| `GET` | `/health` | Liveness check. |

## Exact setup checklist for Fikayo

### 1. Kit form (double opt-in)

1. In Kit, create (or open) the **weekly MbDD Newsletter** form used for the Diagnostic Report + 3-Template Starter Pack.
2. Form settings:
   - **Send confirmation email**: ON
   - **Auto-confirm new subscribers**: OFF
3. Copy the numeric **Form ID**.
4. Put that ID in two places:
   - Cloudflare Worker secret `KIT_FORM_ID`
   - Site config `js/kit-config.js` → `KIT_FORM_ID`

### 2. Kit API key (v4)

1. Kit → Settings → Developer → create a **V4** API key (`subscribers:write`, tags write).
2. Store it only as Worker secret `KIT_API_KEY` (never in the GitHub Pages repo).

### 3. Kit tags (lead scoring)

The Worker creates tags by name if missing, then tags the subscriber. Expected names include:

- `mbdd-wizard`
- Role tier: `Tier1-Exec`, `Tier2-ArchLead`, `Tier3-Practitioner`
- Mode: `Mode-Default`, `Mode-Design`, `Mode-Mixed`
- Tax: `CriticalTax`, `ElevatedTax`, `LowTax`
- Combined examples: `Tier1-Exec-CriticalTax`

You can pre-create these tags in Kit for cleaner reporting.

### 4. Private R2 bucket + object keys

1. Cloudflare dashboard → R2 → create bucket `mbdd-private-assets` (private, no public access).
2. Upload the gated starter pack object, for example:
   - Object key: `starter-pack/mbdd-3-template-starter-pack.zip`
3. Confirm `wrangler.toml` binding:
   - binding name: `MBDD_PRIVATE_ASSETS`
   - `bucket_name`: `mbdd-private-assets`
4. Confirm `[vars].STARTER_PACK_OBJECT_KEY` matches the uploaded key.
5. Do **not** commit the raw `.xlsx` / `.pdf` / zip contents to the public site repo.

### 5. Worker secrets

From `workers/mbdd-gate/`:

```bash
npx wrangler secret put KIT_API_KEY
npx wrangler secret put KIT_FORM_ID
npx wrangler secret put DOWNLOAD_SIGNING_SECRET
npx wrangler secret put KIT_WEBHOOK_SECRET
```

Generate a long random value for `DOWNLOAD_SIGNING_SECRET` (and the webhook secret).

Optional non-secret vars in `wrangler.toml`:

- `STARTER_PACK_OBJECT_KEY`
- `DOWNLOAD_TTL_SECONDS` (default `259200` = 72 hours)
- `ALLOWED_ORIGIN` (`https://mbddbook.com`)

### 6. Deploy Worker + custom domain route

```bash
cd workers/mbdd-gate
npx wrangler deploy
```

Then either:

- Use the `*.workers.dev` URL temporarily, or
- Attach a custom route such as `gate.mbddbook.com/*` (uncomment / set `routes` in `wrangler.toml`, add DNS).

### 7. Wire the public site config

Edit `js/kit-config.js`:

```js
WORKER_ENDPOINT: "https://gate.mbddbook.com", // or your workers.dev URL
KIT_FORM_ID: "1234567",
PLACEHOLDER_MODE: false,
```

While `PLACEHOLDER_MODE` is `true`, the diagnostic form shows an honest preview confirmation and never calls the Worker.

### 8. Kit confirmation → signed download email

1. Point a Kit Automation / webhook (subscriber becomes active / confirms) to:

   `POST https://gate.mbddbook.com/api/kit-webhook`

2. Send header `X-Kit-Webhook-Secret: <same as KIT_WEBHOOK_SECRET>`.

3. The Worker responds with `{ download_url, expires_at }` after confirmation.

4. Deliver that URL only by email (Kit automation personalisation, Transactional, or your mail flow). The public `/diagnostic/` page must never show it before confirmation.

### 9. Smoke test

1. Run the diagnostic on https://mbddbook.com/diagnostic/
2. Submit the gate form with a real inbox you control.
3. Confirm you receive Kit's confirmation email (not a download yet).
4. Click confirm → webhook mints URL → email delivers signed link.
5. Open `/api/download?token=...` within 72 hours → attachment downloads.
6. Re-test after expiry → expect 403.

## Local notes

This folder is a blueprint. Deploying requires a Cloudflare account with R2 and Workers enabled. The GitHub Pages site remains static; only this Worker holds secrets and private assets.

## Security reminders

- Never commit `KIT_API_KEY`, signing secrets, or gated binary templates to the public repo.
- `/api/subscribe` must not return download URLs.
- Download responses must keep `Content-Disposition: attachment` and `X-Robots-Tag: noindex, nofollow`.
