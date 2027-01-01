/**
 * GA4 event tracking for mbddbook.com. Depends on js/analytics-consent.js
 * (window.MbddConsent) having loaded first.
 *
 * All tracking is a no-op until window.MbddConsent.getStatus() === "accepted".
 * No event here ever includes an email address, name, login token, form
 * content, tool answer/result, or a raw error message, stack trace, or URL
 * containing a query string, hash, or other potentially private data.
 *
 * Exposes:
 *   window.mbddTrack(eventName, params)          - send a custom GA4 event
 *   window.mbddTrackException(type, context)      - send a fixed-category "exception" event
 */
(function () {
  "use strict";

  function hasConsent() {
    return !!(window.MbddConsent && window.MbddConsent.getStatus() === "accepted");
  }

  function currentHost() {
    return (window.location.hostname || "").toLowerCase();
  }

  function hostsMatch(a, b) {
    if (!a || !b) return false;
    return a.replace(/^www\./, "") === b.replace(/^www\./, "");
  }

  /** Strip query string and hash. Keeps only scheme + host + path. */
  function sanitizeUrl(href) {
    try {
      var u = new URL(href, window.location.href);
      u.search = "";
      u.hash = "";
      return u.toString();
    } catch (e) {
      return "";
    }
  }

  /** Same as sanitizeUrl but returns just the path for same-site links. */
  function sanitizeDestination(href) {
    try {
      var u = new URL(href, window.location.href);
      u.search = "";
      u.hash = "";
      if (!hostsMatch(u.hostname.toLowerCase(), currentHost())) {
        return u.origin + "/";
      }
      return u.pathname || "/";
    } catch (e) {
      return "";
    }
  }

  function send(name, params) {
    if (!hasConsent()) return;
    if (!window.gtag) return;
    window.gtag("event", name, params || {});
  }
  window.mbddTrack = send;

  /**
   * Fixed exception categories only: validation, network, server,
   * authentication, download. error_context is a short fixed, non-personal
   * tag such as "subscribe_form" or "asset_download" - never a raw message.
   */
  function trackException(type, context) {
    send("exception", { error_type: type, error_context: context });
  }
  window.mbddTrackException = trackException;

  /* ---------------------------------------------------------------------
   * page_view (manual, once per load, after consent; skipped on redirect
   * pages such as /diagnostic/ which never include this script)
   * ------------------------------------------------------------------- */
  var pageViewSent = false;
  function sendPageView() {
    if (pageViewSent || !hasConsent()) return;
    pageViewSent = true;
    send("page_view", {
      page_location: sanitizeUrl(window.location.href),
      page_referrer: sanitizeUrl(document.referrer || ""),
      page_title: document.title
    });
    if (document.body && document.body.getAttribute("data-mbdd-page") === "404") {
      send("page_not_found", {});
    }
  }

  if (window.MbddConsent) {
    if (window.MbddConsent.getStatus() === "accepted") sendPageView();
    window.MbddConsent.onChange(function (status) {
      if (status === "accepted") sendPageView();
    });
  }

  /* ---------------------------------------------------------------------
   * scroll_depth: 25 / 50 / 75 / 100 percent_scrolled, once each per page
   * ------------------------------------------------------------------- */
  (function () {
    var thresholds = [25, 50, 75, 100];
    var fired = {};
    var ticking = false;

    function percentScrolled() {
      var doc = document.documentElement;
      var scrollTop = window.scrollY || doc.scrollTop || 0;
      var scrollable = Math.max(doc.scrollHeight - doc.clientHeight, 1);
      return Math.min(100, Math.max(0, Math.round((scrollTop / scrollable) * 100)));
    }

    function check() {
      ticking = false;
      var pct = percentScrolled();
      thresholds.forEach(function (t) {
        if (pct >= t && !fired[t]) {
          fired[t] = true;
          send("scroll_depth", { percent_scrolled: t });
        }
      });
    }

    window.addEventListener(
      "scroll",
      function () {
        if (ticking) return;
        ticking = true;
        window.requestAnimationFrame(check);
      },
      { passive: true }
    );
    window.addEventListener("load", check);
  })();

  /* ---------------------------------------------------------------------
   * engagement_milestone: 15 / 30 / 60 / 120 active_seconds, counting only
   * time the page is actually visible (Page Visibility API)
   * ------------------------------------------------------------------- */
  (function () {
    var thresholds = [15, 30, 60, 120];
    var fired = {};
    var activeSeconds = 0;
    var timer = null;

    function allFired() {
      return thresholds.every(function (t) {
        return fired[t];
      });
    }

    function tick() {
      activeSeconds += 1;
      thresholds.forEach(function (t) {
        if (activeSeconds >= t && !fired[t]) {
          fired[t] = true;
          send("engagement_milestone", { active_seconds: t });
        }
      });
      if (allFired() && timer) {
        window.clearInterval(timer);
        timer = null;
      }
    }

    function start() {
      if (timer || allFired() || document.visibilityState !== "visible") return;
      timer = window.setInterval(tick, 1000);
    }

    function stop() {
      if (timer) {
        window.clearInterval(timer);
        timer = null;
      }
    }

    document.addEventListener("visibilitychange", function () {
      if (document.visibilityState === "visible") start();
      else stop();
    });
    if (document.visibilityState === "visible") start();
  })();

  /* ---------------------------------------------------------------------
   * Click classification: navigation_click, resources_menu_select,
   * cross_site_click, outbound_click, contact_click,
   * consulting_enquiry_click, book_resource_click, book_purchase_click.
   *
   * resources_menu_open is fired from js/main.js (it owns the open/close
   * state and can deduplicate repeated openings there).
   * ------------------------------------------------------------------- */
  var CROSS_SITE_ENQUIRY_TYPE = {
    "bisonel.com": "consulting",
    "otunfikayo.com": "advisory"
  };

  function placementFor(el) {
    if (el.closest(".site-header")) return "header";
    if (el.closest(".site-footer")) return "footer";
    if (el.closest("#mbdd-consent-banner")) return "consent_banner";
    if (el.closest(".hero, .hero-copy")) return "hero";
    if (el.closest("#subscribe, #sign-in, .gate-panel")) return "gate_panel";
    if (el.closest(".contact-channels")) return "contact_channels";
    if (el.closest(".resource-workspace")) return "resource_workspace";
    return "content";
  }

  function classifyLink(a) {
    var href = a.getAttribute("href") || "";
    if (!href || href.indexOf("javascript:") === 0) return null;

    if (a.hasAttribute("data-mbdd-purchase")) {
      return {
        name: "book_purchase_click",
        params: {
          destination_path: sanitizeDestination(href),
          resource_type: "purchase_link",
          placement: placementFor(a)
        }
      };
    }

    if (a.closest("#nav-resources-menu")) {
      return {
        name: "resources_menu_select",
        params: { destination_path: sanitizeDestination(href) }
      };
    }

    if (href.indexOf("mailto:") === 0) {
      var subject = "";
      try {
        subject = new URL(href).searchParams.get("subject") || "";
      } catch (e) {
        /* ignore malformed mailto */
      }
      if (/consulting/i.test(subject)) {
        return {
          name: "consulting_enquiry_click",
          params: {
            contact_method: "email",
            enquiry_type: "consulting",
            placement: placementFor(a)
          }
        };
      }
      return {
        name: "contact_click",
        params: { contact_method: "email", placement: placementFor(a) }
      };
    }

    if (href.indexOf("tel:") === 0) {
      return {
        name: "contact_click",
        params: { contact_method: "phone", placement: placementFor(a) }
      };
    }

    var host = "";
    try {
      host = new URL(href, window.location.href).hostname.toLowerCase();
    } catch (e) {
      /* relative/invalid href: treat as same-site below */
    }

    var bareHost = host.replace(/^www\./, "");
    if (bareHost && CROSS_SITE_ENQUIRY_TYPE.hasOwnProperty(bareHost)) {
      return {
        name: "cross_site_click",
        params: {
          destination_path: sanitizeDestination(href),
          enquiry_type: CROSS_SITE_ENQUIRY_TYPE[bareHost],
          placement: placementFor(a)
        }
      };
    }

    if (bareHost === "linkedin.com") {
      return {
        name: "contact_click",
        params: { contact_method: "linkedin", placement: placementFor(a) }
      };
    }

    var isSameSite = !host || hostsMatch(host, currentHost());
    if (isSameSite) {
      var path = sanitizeDestination(href);
      if (
        path.indexOf("/tool/") === 0 ||
        path.indexOf("/downloads/") === 0 ||
        path.indexOf("/master-template/") === 0
      ) {
        var resourceType = "tool";
        if (path.indexOf("/master-template/") === 0) {
          resourceType = "master_template";
        } else if (path.indexOf("/downloads/") === 0) {
          resourceType = "downloads";
        }
        return {
          name: "book_resource_click",
          params: {
            destination_path: path,
            resource_type: resourceType,
            placement: placementFor(a)
          }
        };
      }
      return {
        name: "navigation_click",
        params: { destination_path: path, placement: placementFor(a) }
      };
    }

    return {
      name: "outbound_click",
      params: { destination_path: sanitizeDestination(href), placement: placementFor(a) }
    };
  }

  document.addEventListener(
    "click",
    function (event) {
      var el = event.target;
      if (!(el instanceof Element)) return;
      var a = el.closest("a[href]");
      if (!a || a.closest("#mbdd-consent-banner")) return;
      var result = classifyLink(a);
      if (!result) return;
      send(result.name, result.params);
    },
    true
  );
})();
