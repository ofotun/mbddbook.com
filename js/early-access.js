/**
 * Public subscriber client for /tool/.
 * Handles subscribe, magic-link request, session bearer token, and loading the
 * private MbDD Tool + downloads from the Worker after confirmed subscription.
 */
(function () {
  "use strict";

  var SESSION_KEY = "mbdd_early_access_session";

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

  function clearWizard() {
    var host = $("#ea-wizard-host");
    if (host) {
      host.innerHTML = "";
      host.removeAttribute("data-loaded");
    }
    document.querySelectorAll('script[data-mbdd-wizard="1"]').forEach(function (el) {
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

  function invalidateSession(message) {
    setSession("");
    clearWizard();
    setAuthedUi(false);
    if (message) {
      showStatus($("#ea-member-status") || $("#ea-login-status"), message, "error");
    }
  }

  function captureHashToken() {
    var hash = window.location.hash || "";
    var match = hash.match(/access_token=([^&]+)/);
    if (!match) return;
    var token = decodeURIComponent(match[1]);
    setSession(token);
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
      if (btn) btn.textContent = "Download Book Preview";
      if (note) {
        note.hidden = true;
        note.textContent = "";
      }
      return;
    }
    if (btn) btn.textContent = "Download " + meta.label;
    if (note) {
      note.hidden = false;
      note.textContent =
        meta.label +
        (meta.filename ? " (" + meta.filename + ")" : "") +
        ". Each authorised download is recorded with this version.";
    }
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
        showStatus(
          status,
          "Enter your work email and first name, and confirm the UK GDPR consent checkbox.",
          "error"
        );
        return;
      }

      if (isPlaceholder(c)) {
        showStatus(
          status,
          "Preview only: Kit double opt-in and Worker integration are not configured yet (PLACEHOLDER_MODE). No email was sent and no account was created.",
          "preview"
        );
        form.hidden = true;
        return;
      }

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
          showStatus(
            status,
            (out.data && out.data.message) ||
              "If that address can be subscribed, you will receive a confirmation email shortly.",
            out.ok ? "success" : "error"
          );
          if (out.ok) form.hidden = true;
        })
        .catch(function () {
          showStatus(
            status,
            "Something went wrong. Please try again shortly.",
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
        showStatus(status, "Enter the work email you used to subscribe.", "error");
        return;
      }
      if (isPlaceholder(c)) {
        showStatus(
          status,
          "Preview only: passwordless sign-in via Zoho Mail EU is disabled until the Worker is configured.",
          "preview"
        );
        return;
      }
      api("/api/login/request", {
        method: "POST",
        body: JSON.stringify({ email: email })
      })
        .then(function (out) {
          if (out.status === 503) {
            showStatus(
              status,
              (out.data && out.data.error) ||
                "Unable to verify subscription right now. Please try again later.",
              "error"
            );
            return;
          }
          showStatus(
            status,
            (out.data && out.data.message) ||
              "If that address is eligible, a sign-in link has been sent.",
            "success"
          );
        })
        .catch(function () {
          showStatus(
            status,
            "Something went wrong. Please try again shortly.",
            "error"
          );
        });
    });
  }

  function setAuthedUi(authed, email) {
    var guest = $("#ea-guest");
    var member = $("#ea-member");
    var emailEl = $("#ea-member-email");
    if (guest) guest.hidden = !!authed;
    if (member) member.hidden = !authed;
    if (emailEl && email) emailEl.textContent = email;
    if (!authed) applyBookPreviewMeta(null);
  }

  function loadTool() {
    var host = $("#ea-wizard-host");
    if (!host || host.getAttribute("data-loaded") === "1") return;
    var c = cfg();
    if (isPlaceholder(c) || !getSession()) return;

    Promise.all([
      fetch(c.endpoint + "/api/wizard/panel", {
        headers: { Authorization: "Bearer " + getSession(), Accept: "text/html" },
        cache: "no-store"
      }).then(function (r) {
        if (r.status === 401 || r.status === 403) {
          throw Object.assign(new Error("session"), { auth: true });
        }
        if (!r.ok) throw new Error("panel");
        return r.text();
      }),
      fetch(c.endpoint + "/api/wizard/app.js", {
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
        clearWizard();
        host.innerHTML = parts[0];
        host.setAttribute("data-loaded", "1");
        var script = document.createElement("script");
        script.setAttribute("data-mbdd-wizard", "1");
        script.text = parts[1];
        document.body.appendChild(script);
      })
      .catch(function (err) {
        invalidateSession(
          err && err.auth
            ? "Your session expired or is no longer eligible. Request a new sign-in link."
            : "Unable to load the MbDD Tool. Sign in again, or try later."
        );
      });
  }

  function downloadAsset(assetKey) {
    var c = cfg();
    var status = $("#ea-member-status");
    if (isPlaceholder(c)) {
      showStatus(
        status,
        "Preview only: downloads are disabled until the Worker and D1 assets are configured.",
        "preview"
      );
      return;
    }
    if (!getSession()) {
      showStatus(status, "Sign in first to download subscriber files.", "error");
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
              (data && data.error) || "Download failed (" + res.status + ")."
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
        var a = document.createElement("a");
        a.href = url;
        a.download = file.filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
        showStatus(
          status,
          file.version
            ? "Download started (" + file.filename + ")."
            : "Download started.",
          "success"
        );
      })
      .catch(function (err) {
        if (err && err.auth) {
          invalidateSession(
            "Your session expired or is no longer eligible. Request a new sign-in link."
          );
          return;
        }
        showStatus(status, err.message || "Download failed.", "error");
      });
  }

  function refreshSession() {
    var c = cfg();
    if (isPlaceholder(c) || !getSession()) {
      clearWizard();
      setAuthedUi(false);
      return Promise.resolve(false);
    }
    return api("/api/session")
      .then(function (out) {
        if (!out.ok || !out.data.authenticated) {
          invalidateSession(
            "Your session expired or is no longer eligible. Request a new sign-in link."
          );
          return false;
        }
        setAuthedUi(true, out.data.email);
        applyBookPreviewMeta(out.data.assets || {});
        loadTool();
        return true;
      })
      .catch(function () {
        invalidateSession(
          "Unable to verify your session right now. Sign in again shortly."
        );
        return false;
      });
  }

  function bindMember() {
    var logout = $("#ea-logout");
    if (logout) {
      logout.addEventListener("click", function () {
        var c = cfg();
        var token = getSession();
        if (!isPlaceholder(c) && token) {
          api("/api/logout", { method: "POST" }).catch(function () {
            /* ignore */
          });
        }
        setSession("");
        clearWizard();
        setAuthedUi(false);
        showStatus($("#ea-login-status"), "Signed out.", "success");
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
