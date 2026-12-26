/**
 * MbDD Tool Worker configuration.
 *
 * WORKER_ENDPOINT must match the deployed Worker (no trailing slash).
 * KIT_FORM_ID matches the Worker KIT_FORM_ID secret.
 * Never put Kit or Zoho secrets in this file.
 */
window.MBDD_KIT_CONFIG = Object.freeze({
  /** Cloudflare Worker base URL (no trailing slash). */
  WORKER_ENDPOINT: "https://mbdd-gate.bisonel.workers.dev",

  /** Public Kit form ID (Worker secret KIT_FORM_ID must match). */
  KIT_FORM_ID: "10384909",

  /**
   * When true, the public page never calls the Worker. Shows an honest preview
   * message instead. Set false once the Worker endpoint is live.
   */
  PLACEHOLDER_MODE: false,

  REFERRER: "https://mbddbook.com/tool/",

  SESSION_STORAGE_KEY: "mbdd_tool_session"
});
