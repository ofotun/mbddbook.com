/**
 * Public subscriber client for /tool/.
 * Handles subscribe, magic-link request, session bearer token, and loading the
 * private MbDD Tool + downloads from the Worker after confirmed subscription.
 */
(function () {
  "use strict";

  var SESSION_KEY = "mbdd_tool_session";

  /* Set only when a hash access_token was just captured (a freshly verified
     magic-link sign-in), so the "login" event fires once per new sign-in
     and never on an ordinary restored session (page reload / revisit). */
  var pendingNewSignIn = false;
  var toolStartFired = false;

  function track(name, params) {
    if (typeof window.mbddTrack === "function") window.mbddTrack(name, params || {});
  }

  function trackException(type, context) {
    if (typeof window.mbddTrackException === "function") {
      window.mbddTrackException(type, context);
    }
  }

  /** Fixed exception type for a failed fetch()/API call. Never pass raw error text. */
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

  var RESOURCE_TYPE_BY_ASSET = {
    "book-preview": "book_preview",
    "sample-templates": "starter_bundle"
  };

  function cfg() {
    var c = window.MBDD_KIT_CONFIG || {};
    return {
      endpoint: String(c.WORKER_ENDPOINT || "").replace(/\/$/, ""),
      formId: c.KIT_FORM_ID || "",
      placeholder: !!c.PLACEHOLDER_MODE,
      referrer: c.REFERRER || "https://mbddbook.com/tool/",
      sessionKey: c.SESSION_STORAGE_KEY || SESSION_KEY
    };
  }

  function isPlaceholder(c) {
    if (c.placeholder) return true;
    if (!c.endpoint || /YOUR_WORKER/i.test(c.endpoint)) return true;
    if (!c.formId || /YOUR_KIT_FORM_ID/i.test(String(c.formId))) return true;
    return false;
  }

  function $(sel) {
    return document.querySelector(sel);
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

  function clearTool() {
    var host = $("#ea-tool-host");
    if (host) {
      host.innerHTML = "";
      host.removeAttribute("data-loaded");
    }
    document.querySelectorAll('script[data-mbdd-tool="1"]').forEach(function (el) {
      el.remove();
    });
    if (window.MBDD_DIAGNOSTIC) {
      try {
        delete window.MBDD_DIAGNOSTIC;
      } catch (e) {
        window.MBDD_DIAGNOSTIC = undefined;
      }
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

  function invalidateSession(message) {
    setSession("");
    clearTool();
    setAuthedUi(false);
    if (message) {
      /* Always use the signed-out status line; #ea-member-status is hidden. */
      showStatus($("#ea-login-status"), message, "error");
    }
  }

  function captureHashToken() {
    var hash = window.location.hash || "";
    var match = hash.match(/access_token=([^&]+)/);
    if (!match) return;
    var token = decodeURIComponent(match[1]);
    setSession(token);
    pendingNewSignIn = true;
    history.replaceState(
      null,
      "",
      window.location.pathname + window.location.search
    );
  }

  function showStatus(el, message, kind) {
    if (!el) return;
    el.hidden = false;
    el.className = "gate-status gate-status-" + (kind || "info");
    el.textContent = message;
  }

  function showInboxChecklist() {
    var checklist = $("#ea-subscribe-checklist");
    var form = $("#ea-subscribe-form");
    if (form) form.hidden = true;
    if (checklist) checklist.hidden = false;
  }

  function showConfirmedBanner() {
    if (getSession()) return;
    var params;
    try {
      params = new URLSearchParams(window.location.search || "");
    } catch (e) {
      return;
    }
    if (params.get("confirmed") !== "1") return;
    var banner = $("#ea-confirmed-banner");
    if (banner) banner.hidden = false;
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

  function applyBookPreviewMeta(assets) {
    var meta = assets && assets["book-preview"];
    var btn = $("#ea-download-book-preview");
    var note = $("#ea-book-preview-meta");
    if (!meta || !meta.label) {
      if (btn) btn.textContent = "Download MbDD Book Preview (PDF)";
      if (note) {
        note.hidden = true;
        note.textContent = "";
      }
      return;
    }
    if (btn) btn.textContent = "Download " + meta.label + " (PDF)";
    if (note) {
      note.hidden = false;
      note.textContent =
        "Current edition: " +
        meta.label +
        (meta.filename ? " (" + meta.filename + ")" : "") +
        ". We keep a private record of the version you download so we can support you as new editions are released.";
    }
  }

  function applySampleTemplatesMeta(assets) {
    var meta = assets && assets["sample-templates"];
    var btn = $("#ea-download-sample-templates");
    if (!btn) return;
    var version = "1.6";
    if (meta && meta.version) {
      version = String(meta.version).replace(/^v/i, "");
    } else if (meta && meta.label) {
      var match = String(meta.label).match(/v?\s*([\d.]+)\s*$/i);
      if (match) version = match[1];
    }
    btn.textContent =
      "Download Starter Download Bundle v" + version + " (ZIP)";
  }

  function bindSubscribe() {
    var form = $("#ea-subscribe-form");
    var status = $("#ea-subscribe-status");
    if (!form) return;
    form.addEventListener("submit", function (event) {
      event.preventDefault();
      var c = cfg();
      var email = ($("#ea-sub-email") && $("#ea-sub-email").value.trim()) || "";
      var firstName =
        ($("#ea-sub-first-name") && $("#ea-sub-first-name").value.trim()) || "";
      var consent = !!($("#ea-sub-consent") && $("#ea-sub-consent").checked);

      if (!email || !firstName || !consent) {
        trackException("validation", "subscribe_form");
        showStatus(
          status,
          "Please enter your work email, your first name, and tick the consent box to continue.",
          "error"
        );
        return;
      }

      if (isPlaceholder(c)) {
        showStatus(
          status,
          "Subscriber sign-in is temporarily unavailable while updates are in progress. Please check back shortly or email mbdd@bisonel.com.",
          "preview"
        );
        return;
      }

      track("newsletter_subscribe_attempt");

      api("/api/subscribe", {
        method: "POST",
        body: JSON.stringify({
          email: email,
          first_name: firstName,
          consent: true,
          kit_form_id: c.formId,
          referrer: c.referrer
        })
      })
        .then(function (out) {
          if (!out.ok) {
            trackHttpOutcome("subscribe_form", out.status, false);
            showStatus(
              status,
              friendlyError(
                (out.data && (out.data.error || out.data.message)) || "",
                "We could not complete your request right now. Please try again in a moment."
              ),
              "error"
            );
            return;
          }
          track("newsletter_request_accepted");
          showStatus(
            status,
            (out.data && out.data.message) ||
              "Check your inbox. If that email address can be subscribed, we have sent you a confirmation email. Click the link inside to confirm, then sign in below.",
            "success"
          );
          showInboxChecklist();
        })
        .catch(function () {
          trackHttpOutcome("subscribe_form", 0, true);
          showStatus(
            status,
            "We could not complete your request right now. Please try again in a moment.",
            "error"
          );
        });
    });
  }

  function bindLogin() {
    var form = $("#ea-login-form");
    var status = $("#ea-login-status");
    if (!form) return;
    form.addEventListener("submit", function (event) {
      event.preventDefault();
      var c = cfg();
      var email =
        ($("#ea-login-email") && $("#ea-login-email").value.trim()) || "";
      if (!email) {
        trackException("validation", "login_form");
        showStatus(
          status,
          "Please enter the email address you used to subscribe.",
          "error"
        );
        return;
      }
      if (isPlaceholder(c)) {
        showStatus(
          status,
          "Subscriber sign-in is temporarily unavailable while updates are in progress. Please check back shortly or email mbdd@bisonel.com.",
          "preview"
        );
        return;
      }
      track("sign_in_request");
      api("/api/login/request", {
        method: "POST",
        body: JSON.stringify({ email: email })
      })
        .then(function (out) {
          if (out.status === 503) {
            trackException("server", "login_form");
            showStatus(
              status,
              friendlyError(
                (out.data && out.data.error) || "",
                "We are temporarily unable to verify subscriptions. Please try again in a few minutes."
              ),
              "error"
            );
            return;
          }
          if (!out.ok) {
            trackHttpOutcome("login_form", out.status, false);
            showStatus(
              status,
              friendlyError(
                (out.data && (out.data.error || out.data.message)) || "",
                "We could not complete your request right now. Please try again in a moment."
              ),
              "error"
            );
            return;
          }
          track("sign_in_request_accepted");
          showStatus(
            status,
            (out.data && out.data.message) ||
              "Check your inbox. If your subscription is confirmed, we have emailed you a single-use sign-in link from hello@bisonel.com. It expires in 15 minutes.",
            "success"
          );
        })
        .catch(function () {
          trackHttpOutcome("login_form", 0, true);
          showStatus(
            status,
            "We could not complete your request right now. Please try again in a moment.",
            "error"
          );
        });
    });
  }

  function setAuthedUi(authed, email) {
    var guest = $("#ea-guest");
    var member = $("#ea-member");
    var emailEl = $("#ea-member-email");
    var returning = $("#ea-guest-returning");
    var guestPitch = $("#ea-guest-hero-pitch");
    var banner = $("#ea-confirmed-banner");
    if (guest) guest.hidden = !!authed;
    if (member) member.hidden = !authed;
    if (emailEl && email) emailEl.textContent = email;
    if (returning) returning.hidden = !!authed;
    if (guestPitch) guestPitch.hidden = !!authed;
    if (authed && banner) banner.hidden = true;
    if (!authed) {
      applyBookPreviewMeta(null);
      applySampleTemplatesMeta(null);
    }
  }

  function bindFirstToolInteraction(host) {
    toolStartFired = false;
    var events = ["click", "input", "change", "keydown"];
    function onFirstInteraction() {
      if (toolStartFired) return;
      toolStartFired = true;
      track("tool_start");
      events.forEach(function (type) {
        host.removeEventListener(type, onFirstInteraction, true);
      });
    }
    events.forEach(function (type) {
      host.addEventListener(type, onFirstInteraction, true);
    });
  }

  function loadTool() {
    var host = $("#ea-tool-host");
    if (!host || host.getAttribute("data-loaded") === "1") return;
    var c = cfg();
    if (isPlaceholder(c) || !getSession()) return;

    Promise.all([
      fetch(c.endpoint + "/api/tool/panel", {
        headers: { Authorization: "Bearer " + getSession(), Accept: "text/html" },
        cache: "no-store"
      }).then(function (r) {
        if (r.status === 401 || r.status === 403) {
          throw Object.assign(new Error("session"), { auth: true });
        }
        if (!r.ok) throw new Error("panel");
        return r.text();
      }),
      fetch(c.endpoint + "/api/tool/app.js", {
        headers: {
          Authorization: "Bearer " + getSession(),
          Accept: "application/javascript"
        },
        cache: "no-store"
      }).then(function (r) {
        if (r.status === 401 || r.status === 403) {
          throw Object.assign(new Error("session"), { auth: true });
        }
        if (!r.ok) throw new Error("app");
        return r.text();
      })
    ])
      .then(function (parts) {
        clearTool();
        host.innerHTML = parts[0];
        host.setAttribute("data-loaded", "1");
        var script = document.createElement("script");
        script.setAttribute("data-mbdd-tool", "1");
        script.text = parts[1];
        document.body.appendChild(script);
        track("tool_loaded");
        bindFirstToolInteraction(host);
        bindToolCompleteListener(host);
      })
      .catch(function (err) {
        if (err && err.auth) {
          trackException("authentication", "tool_load");
        } else {
          /* "panel"/"app" are the fixed internal markers for a non-ok HTTP
             response; anything else reaching here is a fetch()-level
             network failure, never a raw error message. */
          trackException(
            err && (err.message === "panel" || err.message === "app") ? "server" : "network",
            "tool_load"
          );
        }
        invalidateSession(
          err && err.auth
            ? "Your session has ended or your subscription is no longer active. Request a new sign-in link below, or re-subscribe if you recently unsubscribed."
            : "We could not load the Mode & Innovation Tax Tool just now. Please refresh the page or sign in again."
        );
      });
  }

  /**
   * Listens for a "mbdd:tool-complete" event dispatched on #ea-tool-host by
   * the private tool script (served privately from Cloudflare; its source is
   * not in this public repository). Inert unless that script is updated to
   * dispatch it with { detail: { completion_seconds } }. See README.md
   * ("Analytics" / tool_complete) for why this cannot be invented here.
   */
  function bindToolCompleteListener(host) {
    host.addEventListener("mbdd:tool-complete", function (event) {
      var seconds = event && event.detail && event.detail.completion_seconds;
      if (typeof seconds === "number" && isFinite(seconds) && seconds >= 0) {
        track("tool_complete", { completion_seconds: Math.round(seconds) });
      }
    });
  }

  function downloadAsset(assetKey) {
    var c = cfg();
    var status = $("#ea-member-status");
    var resourceType = RESOURCE_TYPE_BY_ASSET[assetKey] || "unknown";
    track("download_click", { resource_type: resourceType });
    if (isPlaceholder(c)) {
      showStatus(
        status,
        "Subscriber sign-in is temporarily unavailable while updates are in progress. Please check back shortly or email mbdd@bisonel.com.",
        "preview"
      );
      return;
    }
    if (!getSession()) {
      trackException("authentication", "asset_download");
      showStatus(
        status,
        "Please sign in first to download your subscriber files.",
        "error"
      );
      return;
    }
    fetch(c.endpoint + "/api/download/" + encodeURIComponent(assetKey), {
      headers: { Authorization: "Bearer " + getSession() },
      cache: "no-store"
    })
      .then(function (res) {
        if (res.status === 401 || res.status === 403) {
          throw Object.assign(new Error("session"), { auth: true });
        }
        if (!res.ok) {
          return res.json().then(function (data) {
            throw new Error(
              friendlyError(
                (data && data.error) || "",
                "We could not start your download right now. Please try again in a moment."
              )
            );
          });
        }
        var disposition = res.headers.get("Content-Disposition") || "";
        var match = disposition.match(/filename=\"([^\"]+)\"/);
        var filename = (match && match[1]) || assetKey;
        var version = res.headers.get("X-MbDD-Asset-Version") || "";
        return res.blob().then(function (blob) {
          return { blob: blob, filename: filename, version: version };
        });
      })
      .then(function (file) {
        var url = URL.createObjectURL(file.blob);
        /* This click triggers the browser's save dialog for the already
           fetched blob; it is not a visitor interaction and is not tracked
           as its own event (see README.md "download_click" vs "file_download"). */
        var a = document.createElement("a");
        a.href = url;
        a.download = file.filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
        var extMatch = String(file.filename || "").match(/\.([a-z0-9]+)$/i);
        track("file_download", {
          resource_type: resourceType,
          file_name: file.filename,
          file_extension: extMatch ? extMatch[1].toLowerCase() : "",
          file_version: file.version || "unknown"
        });
        showStatus(
          status,
          file.version
            ? "Your download has started (" + file.filename + ")."
            : "Your download has started.",
          "success"
        );
      })
      .catch(function (err) {
        if (err && err.auth) {
          trackException("authentication", "asset_download");
          invalidateSession(
            "Your session has ended or your subscription is no longer active. Request a new sign-in link below, or re-subscribe if you recently unsubscribed."
          );
          return;
        }
        trackException(err instanceof TypeError ? "network" : "server", "asset_download");
        showStatus(
          status,
          friendlyError(
            err && err.message,
            "We could not start your download right now. Please try again in a moment."
          ),
          "error"
        );
      });
  }

  function refreshSession() {
    var c = cfg();
    if (isPlaceholder(c) || !getSession()) {
      clearTool();
      setAuthedUi(false);
      showConfirmedBanner();
      return Promise.resolve(false);
    }
    return api("/api/session")
      .then(function (out) {
        if (!out.ok || !out.data.authenticated) {
          trackException("authentication", "session_check");
          pendingNewSignIn = false;
          invalidateSession(
            "Your session has ended or your subscription is no longer active. Request a new sign-in link below, or re-subscribe if you recently unsubscribed."
          );
          showConfirmedBanner();
          return false;
        }
        if (pendingNewSignIn) {
          pendingNewSignIn = false;
          track("login", { method: "magic_link" });
        }
        setAuthedUi(true, out.data.email);
        applyBookPreviewMeta(out.data.assets || {});
        applySampleTemplatesMeta(out.data.assets || {});
        loadTool();
        return true;
      })
      .catch(function () {
        trackException("network", "session_check");
        invalidateSession(
          "We could not verify your session right now. Please request a fresh sign-in link in a moment."
        );
        showConfirmedBanner();
        return false;
      });
  }

  function bindMember() {
    var logout = $("#ea-logout");
    if (logout) {
      logout.addEventListener("click", function () {
        var c = cfg();
        var token = getSession();
        track("logout");
        if (!isPlaceholder(c) && token) {
          api("/api/logout", { method: "POST" }).catch(function () {
            /* ignore */
          });
        }
        setSession("");
        clearTool();
        setAuthedUi(false);
        showStatus($("#ea-login-status"), "You have been signed out.", "success");
      });
    }
    document.querySelectorAll("[data-ea-download]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        downloadAsset(btn.getAttribute("data-ea-download"));
      });
    });
  }

  function init() {
    captureHashToken();
    bindSubscribe();
    bindLogin();
    bindMember();
    refreshSession();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
