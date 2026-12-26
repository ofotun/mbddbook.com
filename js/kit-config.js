/**
 * MbDD Tool Worker configuration.
 *
 * Fikayo: set WORKER_ENDPOINT to your *.workers.dev URL (must match the
 * deployed Worker). KIT_FORM_ID matches the Worker KIT_FORM_ID secret.
 * Keep PLACEHOLDER_MODE true until the Worker endpoint is ready.
 * Never put Kit or Zoho secrets in this file.
 */
window.MBDD_KIT_CONFIG = Object.freeze({
  /** Cloudflare Worker base URL (no trailing slash), e.g. https://mbdd-gate.user.workers.dev */
  WORKER_ENDPOINT: "https://YOUR_WORKER.workers.dev",

  /** Public Kit form ID (Worker secret KIT_FORM_ID must match). */
  KIT_FORM_ID: "10384909",

  /**
   * When true, the public page never calls the Worker. Shows an honest preview
   * message instead. Keep true until the Worker endpoint is configured.
   */
  PLACEHOLDER_MODE: true,

  REFERRER: "https://mbddbook.com/tool/",

  SESSION_STORAGE_KEY: "mbdd_early_access_session"
});
