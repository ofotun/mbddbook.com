/**
 * MbDD early-access Worker configuration.
 *
 * Fikayo: set WORKER_ENDPOINT to your *.workers.dev URL, set KIT_FORM_ID to the
 * public Kit form id (must match the Worker KIT_FORM_ID secret), then set
 * PLACEHOLDER_MODE to false. Never put Kit or Zoho secrets in this file.
 */
window.MBDD_KIT_CONFIG = Object.freeze({
  /** Cloudflare Worker base URL (no trailing slash), e.g. https://mbdd-gate.user.workers.dev */
  WORKER_ENDPOINT: "https://YOUR_WORKER.workers.dev",

  /** Public Kit form ID (Worker secret KIT_FORM_ID must match). */
  KIT_FORM_ID: "YOUR_KIT_FORM_ID",

  /**
   * When true, the public page never calls the Worker. Shows an honest preview
   * message instead. Keep true until Kit, Zoho Mail EU, and D1 are configured.
   */
  PLACEHOLDER_MODE: true,

  REFERRER: "https://mbddbook.com/diagnostic/",

  SESSION_STORAGE_KEY: "mbdd_early_access_session"
});
