/**
 * Public MbDD contact address for mbddbook.com.
 *
 * Public enquiries use mbdd@bisonel.com (Zoho alias of hello@bisonel.com).
 * Worker sign-in delivery uses FROM_EMAIL separately (currently hello@bisonel.com)
 * so the technical sender stays easy to change (for example to a bisonel.net
 * mailbox later). REPLY_TO_EMAIL should match this public contact.
 *
 * Keep this file as the single JS source of truth for visible mailto links and
 * contact labels. Static JSON-LD / meta tags on each page should use the same
 * address. See README.md ("MbDD contact and sender").
 */
window.MBDD_SITE_CONTACT = Object.freeze({
  /** Public enquiries, consulting, privacy, and mailto targets. */
  EMAIL: "mbdd@bisonel.com",

  /** Display name for newsletter and sign-in branding (not the mailbox local-part). */
  DISPLAY_NAME: "MbDD"
});
