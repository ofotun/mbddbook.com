/**
 * Public Google Analytics 4 configuration for mbddbook.com.
 *
 * The GA4 Measurement ID is a public identifier (it is sent from every
 * visitor's browser once consent is granted), so it is safe to commit here.
 * Never add API secrets, client secrets, or service account keys to this file.
 *
 * See README.md ("Analytics") for how consent, event tracking, and the GA4
 * Admin settings this code depends on fit together.
 */
window.MBDD_ANALYTICS_CONFIG = Object.freeze({
  /** GA4 Measurement ID for the mbddbook.com property. Public dimension/metric. */
  MEASUREMENT_ID: "G-GZRBHMDDHV",

  /** localStorage key for the analytics consent choice (separate from newsletter consent). */
  CONSENT_STORAGE_KEY: "mbdd_analytics_consent",

  /** How long a stored consent choice lasts before the banner reappears (~6 months). */
  CONSENT_MAX_AGE_MS: 182 * 24 * 60 * 60 * 1000
});
