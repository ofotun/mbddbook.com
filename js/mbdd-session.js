/**
 * Shared session helpers for /tool/ and /downloads/.
 * Session bearer token lives in sessionStorage (mbdd_tool_session).
 */
(function (global) {
  "use strict";

  var SESSION_KEY = "mbdd_tool_session";

  function cfg() {
    var c = global.MBDD_KIT_CONFIG || {};
    var path = "/";
    try {
      path = global.location.pathname || "/";
    } catch (e) {
      path = "/";
    }
    var pageReferrer = "https://mbddbook.com" + path;
    try {
      pageReferrer = global.location.origin + path;
    } catch (e2) {
      /* keep default */
    }
    return {
      endpoint: String(c.WORKER_ENDPOINT || "").replace(/\/$/, ""),
      formId: c.KIT_FORM_ID || "",
      placeholder: !!c.PLACEHOLDER_MODE,
      referrer: pageReferrer,
      sessionKey: c.SESSION_STORAGE_KEY || SESSION_KEY
    };
  }

  function isPlaceholder(c) {
    if (c.placeholder) return true;
    if (!c.endpoint || /YOUR_WORKER/i.test(c.endpoint)) return true;
    if (!c.formId || /YOUR_KIT_FORM_ID/i.test(String(c.formId))) return true;
    return false;
  }

  function getSession() {
    try {
      return sessionStorage.getItem(cfg().sessionKey) || "";
    } catch (e) {
      return "";
    }
  }

  function setSession(token) {
    try {
      if (token) sessionStorage.setItem(cfg().sessionKey, token);
      else sessionStorage.removeItem(cfg().sessionKey);
    } catch (e) {
      /* ignore */
    }
  }

  function track(name, params) {
    if (typeof global.mbddTrack === "function") {
      global.mbddTrack(name, params || {});
    }
  }

  function trackException(type, context) {
    if (typeof global.mbddTrackException === "function") {
      global.mbddTrackException(type, context);
    }
  }

  function trackHttpOutcome(context, status, networkError) {
    if (networkError) {
      trackException("network", context);
    } else if (status === 401 || status === 403) {
      trackException("authentication", context);
    } else if (status >= 400 && status < 500) {
      trackException("validation", context);
    } else {
      trackException("server", context);
    }
  }

  function friendlyError(message, fallback) {
    var text = String(message || "").trim();
    if (!text) return fallback;
    if (
      /^(Not configured\.|Unauthorised\.|Unauthorized\.|Unknown asset\.|Not found|Request failed\.)$/i.test(
        text
      )
    ) {
      return fallback;
    }
    return text;
  }

  function showStatus(el, message, kind) {
    if (!el) return;
    el.hidden = false;
    el.className = "gate-status gate-status-" + (kind || "info");
    el.textContent = message;
  }

  function api(path, options) {
    var c = cfg();
    var opts = options || {};
    var headers = opts.headers || {};
    headers.Accept = "application/json";
    if (opts.body && !headers["Content-Type"]) {
      headers["Content-Type"] = "application/json";
    }
    var token = getSession();
    if (token) headers.Authorization = "Bearer " + token;
    return fetch(c.endpoint + path, {
      method: opts.method || "GET",
      headers: headers,
      body: opts.body || undefined,
      cache: "no-store"
    }).then(function (res) {
      return res
        .json()
        .catch(function () {
          return {};
        })
        .then(function (data) {
          return { ok: res.ok, status: res.status, data: data, res: res };
        });
    });
  }

  /**
   * Capture #access_token=... and optional mbdd_status=new|returning.
   * Strips the hash afterwards so tokens never linger in the URL.
   */
  function captureHashToken() {
    var hash = global.location.hash || "";
    var tokenMatch = hash.match(/access_token=([^&]+)/);
    var statusMatch = hash.match(/mbdd_status=([^&]+)/);
    var status = "";
    if (statusMatch) {
      status = decodeURIComponent(statusMatch[1]);
    }
    if (tokenMatch) {
      setSession(decodeURIComponent(tokenMatch[1]));
    }
    if (tokenMatch || statusMatch) {
      try {
        history.replaceState(
          null,
          "",
          global.location.pathname + global.location.search
        );
      } catch (e) {
        /* ignore */
      }
    }
    return {
      captured: !!tokenMatch,
      status: status === "new" || status === "returning" ? status : ""
    };
  }

  global.MBDD_SESSION = {
    cfg: cfg,
    isPlaceholder: isPlaceholder,
    getSession: getSession,
    setSession: setSession,
    track: track,
    trackException: trackException,
    trackHttpOutcome: trackHttpOutcome,
    friendlyError: friendlyError,
    showStatus: showStatus,
    api: api,
    captureHashToken: captureHashToken
  };
})(window);
