/**
 * Public MbDD contact address for mbddbook.com.
 *
 * TEMPORARY: hello@bisonel.com receives mail today; mbdd@bisonel.com does not
 * yet. When mbdd@bisonel.com is ready to receive mail, switch back with the
 * short procedure in README.md (section "Switching the MbDD contact email").
 *
 * Keep this file as the single JS source of truth for visible mailto links and
 * contact labels. Static JSON-LD / meta tags on each page should use the same
 * address. Worker sign-in sender/reply-to are separate: FROM_EMAIL and
 * REPLY_TO_EMAIL in _workers/mbdd-gate/wrangler.toml.
 */
window.MBDD_SITE_CONTACT = Object.freeze({
  /** Public enquiries, consulting, privacy, and mailto targets. */
  EMAIL: "hello@bisonel.com",

  /** Intended long-term MbDD address (not receiving yet). */
  FUTURE_EMAIL: "mbdd@bisonel.com",

  /** Display name for newsletter and sign-in branding (not the mailbox local-part). */
  DISPLAY_NAME: "MbDD"
});
