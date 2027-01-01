/**
 * Subscriber downloads client for /downloads/.
 * One-step access form, session bearer token, and gated file downloads.
 *
 * Analytics: newsletter_subscribe_attempt / newsletter_request_accepted with
 * form_location=downloads; login on magic-link; download_click / file_download.
 */
(function () {
  "use strict";

  var S = window.MBDD_SESSION;
  if (!S) return;

  var pendingNewSignIn = false;
  var RESOURCE_TYPE_BY_ASSET = {
    "book-preview": "book_preview",
    "sample-templates": "starter_bundle"
  };

  function $(sel) {
    return document.querySelector(sel);
  }

  function guestStatusEl() {
    return $("#ea-access-status");
  }

  function showInboxChecklist() {
    var checklist = $("#ea-access-checklist");
    var form = $("#ea-access-form");
    if (form) form.hidden = true;
    if (checklist) checklist.hidden = false;
  }

  function applyBookPreviewMeta(assets) {
    var meta = assets && assets["book-preview"];
    var btn = $("#ea-download-book-preview");
    var note = $("#ea-book-preview-meta");
    if (!meta || !meta.label) {
      if (btn) btn.textContent = "Download MbDD Book Preview v1.4 (PDF)";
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
        ". We keep a private record of which version you downloaded, so we can help if you need support later.";
    }
  }

  function applySampleTemplatesMeta(assets) {
    var meta = assets && assets["sample-templates"];
    var btn = $("#ea-download-sample-templates");
    if (!btn) return;
    var version = "1.7";
    if (meta && meta.version) {
      version = String(meta.version).replace(/^v/i, "");
    } else if (meta && meta.label) {
      var match = String(meta.label).match(/v?\s*([\d.]+)\s*$/i);
      if (match) version = match[1];
    }
    btn.textContent =
      "Download Starter Download Bundle v" + version + " (ZIP)";
  }

  function setAuthedUi(authed, email) {
    var guest = $("#ea-guest");
    var member = $("#ea-member");
    var emailEl = $("#ea-member-email");
    if (guest) guest.hidden = !!authed;
    if (member) member.hidden = !authed;
    if (emailEl && email) emailEl.textContent = email;
    if (!authed) {
      applyBookPreviewMeta(null);
      applySampleTemplatesMeta(null);
    }
  }

  function invalidateSession(message) {
    S.setSession("");
    setAuthedUi(false);
    if (message) S.showStatus(guestStatusEl(), message, "error");
  }

  function bindAccessForm() {
    var form = $("#ea-access-form");
    var status = guestStatusEl();
    if (!form) return;
    form.addEventListener("submit", function (event) {
      event.preventDefault();
      var c = S.cfg();
      var email =
        ($("#ea-access-email") && $("#ea-access-email").value.trim()) || "";
      var firstName =
        ($("#ea-access-first-name") &&
          $("#ea-access-first-name").value.trim()) ||
        "";
      var consent = !!(
        $("#ea-access-consent") && $("#ea-access-consent").checked
      );

      if (!email || !firstName || !consent) {
        S.trackException("validation", "access_form");
        S.showStatus(
          status,
          "Please enter your email address and first name, and tick the box to continue.",
          "error"
        );
        return;
      }

      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        S.trackException("validation", "access_form");
        S.showStatus(
          status,
          "Please enter a valid email address, for example name@example.com.",
          "error"
        );
        return;
      }

      if (S.isPlaceholder(c)) {
        S.showStatus(
          status,
          "Subscriber sign-in is temporarily unavailable while updates are in progress. Please check back shortly or email mbdd@bisonel.com.",
          "preview"
        );
        return;
      }

      S.track("newsletter_subscribe_attempt", { form_location: "downloads" });

      S.api("/api/access/request", {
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
          if (out.status === 503) {
            S.trackException("server", "access_form");
            S.showStatus(
              status,
              S.friendlyError(
                (out.data && (out.data.error || out.data.message)) || "",
                "We cannot send your link right now. Please try again in a few minutes, or email mbdd@bisonel.com."
              ),
              "error"
            );
            return;
          }
          if (!out.ok) {
            S.trackHttpOutcome("access_form", out.status, false);
            S.showStatus(
              status,
              S.friendlyError(
                (out.data && (out.data.error || out.data.message)) || "",
                "We could not complete your request right now. Please try again in a moment."
              ),
              "error"
            );
            return;
          }
          S.track("newsletter_request_accepted", {
            form_location: "downloads"
          });
          S.showStatus(
            status,
            (out.data && out.data.message) ||
              "Check your inbox. If that address can receive email from us, we have sent a single-use access link from mbdd@bisonel.com. It expires in 15 minutes.",
            "success"
          );
          showInboxChecklist();
        })
        .catch(function () {
          S.trackHttpOutcome("access_form", 0, true);
          S.showStatus(
            status,
            "We could not connect. Please check your internet connection and try again.",
            "error"
          );
        });
    });
  }

  function downloadAsset(assetKey) {
    var c = S.cfg();
    var status = $("#ea-member-status");
    var resourceType = RESOURCE_TYPE_BY_ASSET[assetKey] || "unknown";
    S.track("download_click", { resource_type: resourceType });
    if (S.isPlaceholder(c)) {
      S.showStatus(
        status,
        "Subscriber sign-in is temporarily unavailable while updates are in progress. Please check back shortly or email mbdd@bisonel.com.",
        "preview"
      );
      return;
    }
    if (!S.getSession()) {
      S.trackException("authentication", "asset_download");
      S.showStatus(
        status,
        "Please sign in first to download your subscriber files.",
        "error"
      );
      return;
    }
    fetch(c.endpoint + "/api/download/" + encodeURIComponent(assetKey), {
      headers: { Authorization: "Bearer " + S.getSession() },
      cache: "no-store"
    })
      .then(function (res) {
        if (res.status === 401 || res.status === 403) {
          throw Object.assign(new Error("session"), { auth: true });
        }
        if (!res.ok) {
          return res.json().then(function (data) {
            throw new Error(
              S.friendlyError(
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
        var a = document.createElement("a");
        a.href = url;
        a.download = file.filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
        var extMatch = String(file.filename || "").match(/\.([a-z0-9]+)$/i);
        S.track("file_download", {
          resource_type: resourceType,
          file_name: file.filename,
          file_extension: extMatch ? extMatch[1].toLowerCase() : "",
          file_version: file.version || "unknown"
        });
        S.showStatus(
          status,
          file.version
            ? "Your download has started (" + file.filename + ")."
            : "Your download has started.",
          "success"
        );
      })
      .catch(function (err) {
        if (err && err.auth) {
          S.trackException("authentication", "asset_download");
          invalidateSession(
            "Your session has ended or your subscription is no longer active. Submit the form below for a fresh access link, and tick the consent box if you need to rejoin the newsletter."
          );
          return;
        }
        S.trackException(
          err instanceof TypeError ? "network" : "server",
          "asset_download"
        );
        S.showStatus(
          status,
          S.friendlyError(
            err && err.message,
            "We could not start your download right now. Please try again in a moment."
          ),
          "error"
        );
      });
  }

  function refreshSession() {
    var c = S.cfg();
    if (S.isPlaceholder(c) || !S.getSession()) {
      setAuthedUi(false);
      return Promise.resolve(false);
    }
    return S.api("/api/session")
      .then(function (out) {
        if (!out.ok || !out.data.authenticated) {
          S.trackException("authentication", "session_check");
          pendingNewSignIn = false;
          invalidateSession(
            "Your session has ended or your subscription is no longer active. Submit the form below for a fresh access link, and tick the consent box if you need to rejoin the newsletter."
          );
          return false;
        }
        if (pendingNewSignIn) {
          pendingNewSignIn = false;
          S.track("login", { method: "magic_link" });
        }
        setAuthedUi(true, out.data.email);
        applyBookPreviewMeta(out.data.assets || {});
        applySampleTemplatesMeta(out.data.assets || {});
        return true;
      })
      .catch(function () {
        S.trackException("network", "session_check");
        invalidateSession(
          "We could not verify your session right now. Please request a fresh access link in a moment."
        );
        return false;
      });
  }

  function bindMember() {
    var logout = $("#ea-logout");
    if (logout) {
      logout.addEventListener("click", function () {
        var c = S.cfg();
        var token = S.getSession();
        S.track("logout");
        if (!S.isPlaceholder(c) && token) {
          S.api("/api/logout", { method: "POST" }).catch(function () {
            /* ignore */
          });
        }
        S.setSession("");
        setAuthedUi(false);
        S.showStatus(guestStatusEl(), "You have been signed out.", "success");
      });
    }
    document.querySelectorAll("[data-ea-download]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        downloadAsset(btn.getAttribute("data-ea-download"));
      });
    });
  }

  function init() {
    var captured = S.captureHashToken();
    if (captured.captured) pendingNewSignIn = true;
    bindAccessForm();
    bindMember();
    refreshSession();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
