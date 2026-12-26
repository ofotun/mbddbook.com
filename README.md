# mbddbook.com

Site for **MbDD: Modernisation by Default, Modernisation by Design** by Fikayo Otun. Subtitle: *A Leadership Decision Framework for Continuous Technology Modernisation*. Published by **Bisonel Press** (imprint of Bisonel Ltd). Static HTML/CSS/JS, ready for GitHub Pages.

Contact (temporary): **hello@bisonel.com**. Intended long-term MbDD address: `mbdd@bisonel.com` (not receiving mail yet). Company number `14557664`. ICO registration `ZC271129`.

Status shown on the site: **First edition, ready from 1 February 2027**. Companion field guides: Coming 2027. First edition: 218 pages, 6" x 9" full-colour, with Kindle, paperback and hardcover ISBNs and launch pricing on the home page.

## Preview locally

```bash
python3 -m http.server 8080
```

Then visit `http://localhost:8080`.

To mimic the GitHub Pages project URL (`/mbddbook.com/`):

```bash
mkdir -p /tmp/mbdd-preview/mbddbook.com
rsync -a --exclude .git ./ /tmp/mbdd-preview/mbddbook.com/
python3 -m http.server 8080 --directory /tmp/mbdd-preview
```

Then visit `http://localhost:8080/mbddbook.com/`.

## GitHub Pages setup

1. Repo **Settings → Pages**.
2. Source: **Deploy from a branch**.
3. Branch: `main`, folder: **/ (root)**.
4. Save. Project site URL:

   `https://ofotun.github.io/mbddbook.com/`

5. A `CNAME` for `mbddbook.com` is already in the repo. Set the custom domain in Pages settings if needed, point DNS at GitHub Pages, and enable **Enforce HTTPS** once the certificate provisions.

Jekyll processes the site on GitHub Pages (no `.nojekyll`). `_config.yml` excludes `_workers/` so the Cloudflare Worker source is not published. Do not re-add `.nojekyll`. Internal links use relative paths so the site works under `/mbddbook.com/` and later at the domain root. Canonical URLs and the sitemap use `https://mbddbook.com/`.

## Structure

| Path | Purpose |
|------|---------|
| `index.html` | Book overview (`/`) |
| `tool/index.html` | Mode and Innovation Tax Tool: subscribe + sign-in (`/tool/`) |
| `diagnostic/index.html` | Static redirect to `/tool/` (preserves query and hash) |
| `master-template/index.html` | Master Template companion overview |
| `author/index.html` | Author (`/author/`) |
| `contact/index.html` | Get notified / email updates (`/contact/`) |
| `privacy/index.html` | Privacy Policy and company notice (`/privacy/`) |
| `js/kit-config.js` | Worker endpoint placeholders (`PLACEHOLDER_MODE`; `KIT_FORM_ID` set) |
| `js/site-contact.js` | Public contact email (`EMAIL`) for mailto labels |
| `js/tool-access.js` | Public subscribe / sign-in / download client |
| `_workers/mbdd-gate/` | Cloudflare Worker + D1 (Kit DOI, Zoho magic links, private tool/files). Not published by Pages. |
| `_config.yml` | Jekyll config; excludes `_workers/` |
| `404.html` | Custom not-found page |
| `sitemap.xml` / `robots.txt` | Sitemap and crawler rules |
| `css/styles.css` | Site styles |
| `js/main.js` | Nav, reveal motion, applies `MBDD_SITE_CONTACT` |
| `fonts/` | Self-hosted Instrument Serif + Outfit |
| `favicon.*` / `apple-touch-icon.png` | Brand mark favicons |
| `assets/covers/` | Book and companion cover WebP (480 / 800) |
| `assets/og-cover.png` | Legacy Open Graph image |
| `assets/mbdd-mark.png` | Brand mark |

No build step required for the site. No analytics or trackers. Mode and Innovation Tax Tool questions, scoring, panel HTML, Book Preview PDF, and sample template ZIP binaries are **not** in the public tree; see `_workers/mbdd-gate/README.md` for Kit + Zoho + D1 go-live, Book Preview version updates, and migration steps (use `--remote` for production D1).

## Switching the MbDD contact email

`mbdd@bisonel.com` is the intended MbDD address but does not receive mail yet. The site and Worker temporarily use `hello@bisonel.com`. Newsletter and sign-in display name stays **MbDD**.

When `mbdd@bisonel.com` can receive mail:

1. Set `EMAIL` in `js/site-contact.js` to `mbdd@bisonel.com`.
2. Replace remaining static `hello@bisonel.com` in HTML JSON-LD / meta descriptions (and any bare fallback mailto text) with `mbdd@bisonel.com`.
3. In `_workers/mbdd-gate/wrangler.toml`, set `FROM_EMAIL` and `REPLY_TO_EMAIL` to `mbdd@bisonel.com`, then redeploy the Worker (still on free `*.workers.dev`; no DNS change).
4. In Kit, set newsletter from/reply to `mbdd@bisonel.com` (display name MbDD).
5. Confirm Zoho can send from `mbdd@bisonel.com` with display name MbDD.

Visible mailto links use `data-mbdd-*` attributes filled from `js/site-contact.js` via `js/main.js`.

## Links

- Book site email / consulting (temporary): hello@bisonel.com
- Author site: https://otunfikayo.com
- LinkedIn: https://linkedin.com/in/ofotun
- Privacy: https://mbddbook.com/privacy/
