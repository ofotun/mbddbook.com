/**
 * MbDD Kit gate configuration (DEC-01 / DEC-04).
 *
 * Fikayo: replace the placeholders below, then set PLACEHOLDER_MODE to false.
 * Never put Kit API keys in this file. Keys live only as Cloudflare Worker secrets.
 */
window.MBDD_KIT_CONFIG = Object.freeze({
  /** Cloudflare Worker base URL that exposes /api/subscribe (no trailing slash). */
  WORKER_ENDPOINT: "https://YOUR_WORKER.workers.dev",

  /** Public Kit form ID used by the Worker (must match the Worker KIT_FORM_ID secret). */
  KIT_FORM_ID: "YOUR_KIT_FORM_ID",

  /**
   * When true, the form never calls the Worker. It shows an honest preview
   * confirmation instead. Keep true until Kit + Worker secrets are live.
   */
  PLACEHOLDER_MODE: true,

  /** Optional override for referrer tracking sent with subscribe payloads. */
  REFERRER: "https://mbddbook.com/diagnostic/"
});
