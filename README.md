# mbddbook.com

Site for **MbDD: Modernisation by Default, Modernisation by Design** by Fikayo Otun. Subtitle: *A Leadership Decision Framework for Continuous Technology Modernisation*. Published by **Bisonel Press** (imprint of Bisonel Ltd). Static HTML/CSS/JS, ready for GitHub Pages.

Public contact: **mbdd@bisonel.com** (Zoho alias of hello@bisonel.com). Technical sign-in From address remains configurable separately. Company number `14557664`. ICO registration `ZC271129`.

Status shown on the site: **First edition, published 1 January 2027**. Companion field guides: Coming 2027. First edition: 218 pages, 6" x 9" full-colour, with Kindle, paperback and hardcover ISBNs on the home page (no public prices). Order now buttons live on the home page hero and in the `#order` formats section; store URLs are configured in `js/store-links.js` (empty until each retailer link is ready).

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
| `tool/index.html` | Mode and Innovation Tax Tool: one-step access form (`/tool/`) |
| `diagnostic/index.html` | Static redirect to `/tool/` (preserves query and hash) |
| `master-template/index.html` | Master Template companion overview |
| `author/index.html` | Author (`/author/`) |
| `contact/index.html` | Contact and updates: newsletter signup path and direct enquiries (`/contact/`) |
| `privacy/index.html` | Privacy Policy and company notice (`/privacy/`) |
| `js/kit-config.js` | Live Worker endpoint (`PLACEHOLDER_MODE` false; `KIT_FORM_ID` set) |
| `js/site-contact.js` | Public contact email (`EMAIL`) for mailto labels |
| `js/store-links.js` | Retailer URLs for Order now buttons (`kindle`, `paperback`, `hardcover`) |
| `js/tool-access.js` | Public one-step access / download client |
| `js/analytics-config.js` | GA4 Measurement ID + consent storage settings (public identifiers, no secrets) |
| `js/analytics-consent.js` | Consent banner logic, Consent Mode defaults, cookie cleanup on withdrawal |
| `js/analytics.js` | Manual `page_view`, scroll/engagement tracking, click classification, `window.mbddTrack(...)` |
| `_workers/mbdd-gate/` | Cloudflare Worker + D1 (Kit subscription after verified link, Zoho magic links, private tool/files). Not published by Pages. |
| `_config.yml` | Jekyll config; excludes `_workers/` |
| `404.html` | Custom not-found page |
| `sitemap.xml` / `robots.txt` | Sitemap and crawler rules |
| `css/styles.css` | Site styles |
| `js/main.js` | Nav, reveal motion, applies `MBDD_SITE_CONTACT` and `MBDD_STORE_LINKS` |
| `fonts/` | Self-hosted Instrument Serif + Outfit |
| `favicon.*` / `apple-touch-icon.png` | Brand mark favicons |
| `assets/covers/` | Book and companion cover WebP (480 / 800) |
| `assets/og-cover.png` | Legacy Open Graph image |
| `assets/mbdd-mark.png` | Brand mark |

No build step required for the site. Google Analytics 4 is used for aggregate usage analytics, but only after a visitor accepts the cookie consent banner; see "Analytics" below. No advertising or third-party marketing trackers. Mode and Innovation Tax Tool questions, scoring, panel HTML, Book Preview PDF, and sample template ZIP binaries are **not** in the public tree; see `_workers/mbdd-gate/README.md` for Kit + Zoho + D1 go-live, Book Preview version updates, and migration steps (use `--remote` for production D1).

## MbDD contact and sender

Current state:

- **Public contact** (site, JSON-LD, mailto, privacy, Kit reply, Worker `REPLY_TO_EMAIL`): `mbdd@bisonel.com`
- **Technical access-link From** (Worker `FROM_EMAIL`): `hello@bisonel.com`
- Access email footer shows the **public contact** (`REPLY_TO_EMAIL`), not the technical From address
- Newsletter and access display name stays **MbDD**

`mbdd@bisonel.com` is set up as a Zoho alias of `hello@bisonel.com`. Keep `FROM_EMAIL` easy to change if delivery later moves (for example to a bisonel.net mailbox) without rewriting public contact copy.

To change the **public** contact address later:

1. Set `EMAIL` in `js/site-contact.js`.
2. Replace static addresses in HTML JSON-LD / meta / mailto fallbacks.
3. Set `REPLY_TO_EMAIL` in `_workers/mbdd-gate/wrangler.toml` to match, then redeploy the Worker.
4. Align Kit newsletter reply-to (and from, if Kit can send from that address) with display name MbDD.

To change only the **technical sender**:

1. Set `FROM_EMAIL` in `_workers/mbdd-gate/wrangler.toml` (leave `REPLY_TO_EMAIL` as the public contact).
2. Confirm Zoho can send from that From address with display name MbDD, then redeploy.

Visible mailto links use `data-mbdd-*` attributes filled from `js/site-contact.js` via `js/main.js`.

## Order now / store links

The home page shows an **Order now** button in the hero and one per format in the `#order` section (`https://mbddbook.com/#order`). Format names and ISBNs stay in the HTML; book prices are not shown publicly. Only the retailer URLs live in config.

1. Open `js/store-links.js`.
2. Set the URL for each format that is live, for example:

   ```js
   window.MBDD_STORE_LINKS = Object.freeze({
     kindle: "https://www.amazon.co.uk/dp/EXAMPLE",
     paperback: "https://www.amazon.co.uk/dp/EXAMPLE",
     hardcover: ""
   });
   ```

3. Leave a format as `""` until its product page exists. That format's Order now control stays visible but **disabled** (no navigation, no `book_purchase_click`).
4. When a URL is set, `js/main.js` turns that control into an active link with `data-mbdd-purchase` (and `target="_blank"`). The hero Order now becomes a link to `#order` once **any** format URL is set; it does not fire purchase analytics.
5. Commit and push. No other files need editing for a new retailer link.

## Analytics

Google Analytics 4 (Measurement ID `G-GZRBHMDDHV`, property 571732813) runs on
mbddbook.com only, with its own UK GDPR / PECR consent banner, separate from
newsletter consent.

- GA4 (`gtag.js`) is never requested from the browser before a visitor clicks
  **Accept analytics**. Rejecting, or leaving the banner unanswered, means no
  Google request and no analytics cookie, ever.
- Consent Mode defaults, and stays, fully denied for `ad_storage`,
  `ad_user_data`, and `ad_personalization`. `allow_google_signals` and
  `allow_ad_personalization_signals` are always `false`, and no `user_id` is
  ever sent: this site does not use Google Ads, remarketing, or ad
  personalisation.
- The consent choice is stored in `localStorage` (`mbdd_analytics_consent`,
  see `js/analytics-config.js`) for about 6 months, separately from the
  newsletter subscription consent checkbox. **Manage analytics consent** in
  the footer of every page reopens the banner at any time. Withdrawing stops
  collection immediately and deletes the `_ga*` cookies for this site.
- `page_location`, `page_referrer`, and every link destination sent to Google
  have their query string and hash removed before sending, so a sign-in
  link's one-time `#access_token=...` fragment can never reach Google,
  regardless of script load order (the page's own JS also consumes and
  clears that fragment on load).
- Click tracking (`js/analytics.js`) classifies every link automatically, by
  destination, into one event: `navigation_click`, `resources_menu_select`,
  `cross_site_click` (links to bisonel.com / otunfikayo.com),
  `outbound_click`, `contact_click`, `consulting_enquiry_click` (a `mailto:`
  link whose subject mentions "consulting"), or `book_resource_click` (links
  to `/tool/` or `/master-template/` outside the Resources menu). Active
  Order now store links (from `js/store-links.js`) carry
  `data-mbdd-purchase` and send `book_purchase_click`; disabled Order now
  buttons do not. It is never recorded as a GA4 purchase.
- `js/tool-access.js` sends the subscriber-journey events. The combined
  access form cannot tell a new subscriber from a returning one without
  probing membership, so it maps onto the existing event names without
  double counting:
  - Missing email, first name, or consent: `exception` (validation) with
    context `access_form`.
  - Valid submit: `newsletter_subscribe_attempt`, then on success
    `newsletter_request_accepted` only.
  - The former separate `sign_in_request` / `sign_in_request_accepted`
    events are not fired from this form (that would double-count the same
    submission). Completing the magic link still fires `login`.
  - Also: `logout`, `download_click`, `file_download`, `tool_loaded`,
    `tool_start`, and fixed `exception` categories for HTTP/session
    failures. `file_download` reads the file version from the
    `X-MbDD-Asset-Version` response header rather than a hard-coded value.

### Known limitations (not implemented here)

- **`newsletter_confirmed` is not sent.** Kit's confirmation email link
  returns the visitor to `/tool/?confirmed=1`, but that query parameter is
  not proof that the email was confirmed (anyone can add it to a URL), so it
  is not used as a tracking signal. Reliably detecting a new, confirmed
  subscription would need the Kit confirmation link to redirect through the
  Worker first, so the Worker can verify the subscription with Kit and issue
  its own signed confirmation marker. **That is a Worker (`_workers/mbdd-gate`)
  change and is out of scope for this PR; it has not been made or deployed.**
- **`tool_complete` is not sent either**, for the same reason the private
  tool's questions and scoring are not in this repository: there is no
  reliable, inventable signal from the public client. `js/tool-access.js`
  does listen for a `mbdd:tool-complete` custom event dispatched on
  `#ea-tool-host` with `{ detail: { completion_seconds } }`, but it stays
  inert until the privately hosted tool script (served from Cloudflare, not
  in this repository) is updated to actually dispatch it. That update is a
  remaining step outside this public repository, not a Worker routing
  change.

### Required GA4 Admin steps (outside this repository)

These cannot be set from code and must be done in the GA4 Admin UI for
property 571732813 before relying on the data:

1. Under the `G-GZRBHMDDHV` web data stream, open **Enhanced measurement**
   and turn off automatic **Page changes based on browser history events**,
   **Scrolls**, **Outbound clicks**, **Site search**, **Video engagement**,
   and **File downloads**. This site sends its own `scroll_depth`,
   `outbound_click`, `cross_site_click`, and `file_download` events manually
   to avoid duplicate or URL-leaking automatic events.
2. Review the event-level data retention setting (currently the GA4 default
   of 2 months). Do not change it to 14 months until that period is actually
   confirmed as the intended setting; the privacy policy only states the
   retention period actually in effect.

## Links

- Book site email / consulting: mbdd@bisonel.com
- Author site: https://otunfikayo.com
- LinkedIn: https://linkedin.com/in/ofotun
- Privacy: https://mbddbook.com/privacy/
