/**
 * UK GDPR / PECR analytics consent for mbddbook.com.
 *
 * - Google Analytics (gtag.js) is never requested from the browser until the
 *   visitor clicks "Accept analytics". Rejecting, or taking no action, means
 *   no Google request is ever made and no analytics cookie is ever set.
 * - Consent Mode defaults start (and stay, unless accepted) fully denied.
 *   ad_storage / ad_user_data / ad_personalization are always denied: this
 *   site never uses Google Ads, remarketing, or personalisation signals.
 * - The consent choice is stored separately from newsletter subscription
 *   consent (see js/downloads-access.js and js/tool-page.js) in its own localStorage key, for a
 *   limited period (see js/analytics-config.js), with a permanent footer
 *   control to change or withdraw it at any time.
 * - Withdrawing consent stops collection immediately and deletes the GA
 *   cookies for this site.
 *
 * Exposes window.MbddConsent = { getStatus, accept, reject, openBanner, onChange }
 * for js/analytics.js and the banner markup in each page to use.
 */
(function () {
  "use strict";

  var cfg = window.MBDD_ANALYTICS_CONFIG || {};
  var STORAGE_KEY = cfg.CONSENT_STORAGE_KEY || "mbdd_analytics_consent";
  var MAX_AGE_MS = cfg.CONSENT_MAX_AGE_MS || 182 * 24 * 60 * 60 * 1000;
  var MEASUREMENT_ID = cfg.MEASUREMENT_ID || "";

  var status = "unknown"; /* "unknown" | "accepted" | "rejected" */
  var gaScriptRequested = false;
  var listeners = [];

  function now() {
    return Date.now();
  }

  function readStored() {
    try {
      var raw = window.localStorage.getItem(STORAGE_KEY);
      if (!raw) return null;
      var data = JSON.parse(raw);
      if (!data || (data.choice !== "accepted" && data.choice !== "rejected")) {
        return null;
      }
      if (typeof data.timestamp !== "number") return null;
      if (now() - data.timestamp > MAX_AGE_MS) return null;
      return data;
    } catch (e) {
      return null;
    }
  }

  function writeStored(choice) {
    try {
      window.localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({ choice: choice, timestamp: now() })
      );
    } catch (e) {
      /* Private browsing / storage disabled: consent still applies for this page view. */
    }
  }

  function clearStored() {
    try {
      window.localStorage.removeItem(STORAGE_KEY);
    } catch (e) {
      /* ignore */
    }
  }

  function ensureGtag() {
    window.dataLayer = window.dataLayer || [];
    if (!window.gtag) {
      window.gtag = function () {
        window.dataLayer.push(arguments);
      };
    }
  }

  function setConsentMode(analyticsGranted) {
    ensureGtag();
    window.gtag("consent", "default", {
      ad_storage: "denied",
      ad_user_data: "denied",
      ad_personalization: "denied",
      analytics_storage: analyticsGranted ? "granted" : "denied"
    });
    window.gtag("consent", "update", {
      ad_storage: "denied",
      ad_user_data: "denied",
      ad_personalization: "denied",
      analytics_storage: analyticsGranted ? "granted" : "denied"
    });
  }

  function deleteAnalyticsCookies() {
    var names = [];
    try {
      (document.cookie || "").split(";").forEach(function (part) {
        var name = part.split("=")[0].trim();
        if (name && /^_ga/.test(name)) names.push(name);
      });
    } catch (e) {
      return;
    }
    var host = window.location.hostname;
    var apex = host.replace(/^www\./, "");
    names.forEach(function (name) {
      var expire = name + "=; Max-Age=0; path=/;";
      document.cookie = expire;
      document.cookie = expire + " domain=" + host + ";";
      if (apex !== host) {
        document.cookie = expire + " domain=" + apex + ";";
        document.cookie = expire + " domain=." + apex + ";";
      }
    });
  }

  function loadGaScript() {
    if (gaScriptRequested || !MEASUREMENT_ID) return;
    gaScriptRequested = true;
    ensureGtag();
    window.gtag("js", new Date());
    window.gtag("config", MEASUREMENT_ID, {
      send_page_view: false,
      allow_google_signals: false,
      allow_ad_personalization_signals: false
    });
    var script = document.createElement("script");
    script.async = true;
    script.src =
      "https://www.googletagmanager.com/gtag/js?id=" +
      encodeURIComponent(MEASUREMENT_ID);
    document.head.appendChild(script);
  }

  function notify() {
    listeners.forEach(function (fn) {
      try {
        fn(status);
      } catch (e) {
        /* ignore listener errors */
      }
    });
  }

  function applyStatus(nextStatus) {
    status = nextStatus;
    if (nextStatus === "accepted") {
      setConsentMode(true);
      loadGaScript();
    } else if (nextStatus === "rejected") {
      setConsentMode(false);
      deleteAnalyticsCookies();
    } else {
      setConsentMode(false);
    }
    notify();
  }

  function $(selector) {
    return document.querySelector(selector);
  }

  function showBanner() {
    var banner = $("#mbdd-consent-banner");
    if (banner) banner.hidden = false;
  }

  function hideBanner() {
    var banner = $("#mbdd-consent-banner");
    if (banner) banner.hidden = true;
  }

  function accept() {
    writeStored("accepted");
    applyStatus("accepted");
    hideBanner();
  }

  function reject() {
    writeStored("rejected");
    applyStatus("rejected");
    hideBanner();
  }

  function openBanner() {
    showBanner();
    var banner = $("#mbdd-consent-banner");
    if (banner) {
      var firstButton = banner.querySelector("button");
      if (firstButton) firstButton.focus();
    }
  }

  function bindBanner() {
    var acceptBtn = $("#mbdd-consent-accept");
    var rejectBtn = $("#mbdd-consent-reject");
    var manageLinks = document.querySelectorAll("[data-mbdd-consent-manage]");
    if (acceptBtn) acceptBtn.addEventListener("click", accept);
    if (rejectBtn) rejectBtn.addEventListener("click", reject);
    manageLinks.forEach(function (el) {
      el.addEventListener("click", function (event) {
        event.preventDefault();
        openBanner();
      });
    });
  }

  function init() {
    /* Denied-by-default, before any other script on the page can run GA. */
    setConsentMode(false);

    var stored = readStored();
    bindBanner();

    if (stored) {
      applyStatus(stored.choice);
      hideBanner();
    } else {
      showBanner();
    }
  }

  window.MbddConsent = {
    getStatus: function () {
      return status;
    },
    accept: accept,
    reject: reject,
    openBanner: openBanner,
    onChange: function (fn) {
      if (typeof fn === "function") listeners.push(fn);
    }
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
