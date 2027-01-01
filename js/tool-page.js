/**
 * Public /tool/ page: loads the static Mode & Innovation Tax Tool, gates
 * results until email confirmation (Option C), and restores pending answers
 * from localStorage after the magic link.
 *
 * Pending answers key: mbdd_tool_pending (answers, step, timestamp), 24 hours.
 * Nothing is sent to the server.
 */
(function () {
  "use strict";

  var S = window.MBDD_SESSION;
  if (!S) return;

  var PENDING_KEY = "mbdd_tool_pending";
  var PENDING_TTL_MS = 24 * 60 * 60 * 1000;

  var pendingNewSignIn = false;
  var welcomeStatus = "";
  var toolStartFired = false;
  var sessionEmail = "";
  var sessionAuthed = false;

  function $(sel) {
    return document.querySelector(sel);
  }

  function forwardLegacyHashes() {
    var hash = (window.location.hash || "").replace(/^#/, "");
    if (hash === "subscribe" || hash === "sign-in") {
      window.location.replace("../downloads/#subscribe");
    }
  }

  function readPending() {
    try {
      var raw = localStorage.getItem(PENDING_KEY);
      if (!raw) return null;
      var data = JSON.parse(raw);
      if (!data || typeof data !== "object" || !data.answers) return null;
      var ts = Number(data.timestamp) || 0;
      if (!ts) return { data: data, expired: true };
      if (Date.now() - ts > PENDING_TTL_MS) {
        return { data: data, expired: true };
      }
      return { data: data, expired: false };
    } catch (e) {
      return null;
    }
  }

  function savePending(answers, stepIndex) {
    try {
      localStorage.setItem(
        PENDING_KEY,
        JSON.stringify({
          answers: answers || {},
          step: typeof stepIndex === "number" ? stepIndex : 0,
          timestamp: Date.now()
        })
      );
    } catch (e) {
      /* ignore quota / private mode */
    }
  }

  function clearPending() {
    try {
      localStorage.removeItem(PENDING_KEY);
    } catch (e) {
      /* ignore */
    }
  }

  function setResultsUnlocked(unlocked) {
    var host = $("#ea-tool-host");
    window.MBDD_TOOL_RESULTS_UNLOCKED = !!unlocked;
    if (host) {
      if (unlocked) host.setAttribute("data-results-unlocked", "1");
      else host.removeAttribute("data-results-unlocked");
    }
  }

  function hideAllGatePanels() {
    [
      "#ea-results-prompt",
      "#ea-results-inbox",
      "#ea-results-saved",
      "#ea-results-offer",
      "#ea-results-welcome",
      "#ea-results-device",
      "#ea-results-expired",
      "#ea-signed-in-line"
    ].forEach(function (sel) {
      var el = $(sel);
      if (el) el.hidden = true;
    });
  }

  function showPanel(sel) {
    hideAllGatePanels();
    var el = $(sel);
    if (el) {
      el.hidden = false;
      el.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }

  function showWelcome(kind) {
    var box = $("#ea-results-welcome");
    var text = $("#ea-results-welcome-text");
    var link = $("#ea-results-welcome-link");
    if (!box || !text) return;
    hideAllGatePanels();
    if (kind === "new") {
      text.textContent =
        "Thank you for subscribing. Here are your results. Your downloads are ready on the Downloads page.";
      if (link) link.hidden = false;
    } else if (kind === "returning") {
      text.textContent = "Welcome back. Here are your results.";
      if (link) link.hidden = true;
    } else if (sessionAuthed && sessionEmail) {
      text.textContent = "Signed in as " + sessionEmail + ".";
      if (link) link.hidden = true;
    } else {
      box.hidden = true;
      return;
    }
    box.hidden = false;
  }

  function showSignedInLine() {
    var line = $("#ea-signed-in-line");
    if (!line) return;
    if (sessionAuthed && sessionEmail) {
      line.hidden = false;
      line.textContent = "Signed in as " + sessionEmail + ".";
    } else {
      line.hidden = true;
    }
  }

  function bindToolComplete(host) {
    host.addEventListener("mbdd:tool-complete", function (event) {
      var seconds = event && event.detail && event.detail.completion_seconds;
      if (typeof seconds === "number" && isFinite(seconds) && seconds >= 0) {
        S.track("tool_complete", { completion_seconds: Math.round(seconds) });
      }
    });
  }

  function bindFirstToolInteraction(host) {
    toolStartFired = false;
    var events = ["click", "input", "change", "keydown"];
    function onFirstInteraction() {
      if (toolStartFired) return;
      toolStartFired = true;
      S.track("tool_start");
      events.forEach(function (type) {
        host.removeEventListener(type, onFirstInteraction, true);
      });
    }
    events.forEach(function (type) {
      host.addEventListener(type, onFirstInteraction, true);
    });
  }

  function bindToolGate(host) {
    host.addEventListener("mbdd:tool-gate", function (event) {
      var detail = (event && event.detail) || {};
      if (detail.kind === "awaiting_unlock") {
        savePending(detail.answers, detail.stepIndex);
        S.track("tool_results_prompt_shown");
        showResultsPrompt();
        return;
      }
      if (detail.kind === "results_shown") {
        clearPending();
        if (pendingNewSignIn) {
          showWelcome(welcomeStatus || "returning");
          S.track("tool_results_unlocked");
          pendingNewSignIn = false;
        } else if (sessionAuthed) {
          showSignedInLine();
        }
      }
    });
  }

  function showResultsPrompt() {
    showPanel("#ea-results-prompt");
    var form = $("#ea-results-form");
    var checklist = $("#ea-results-inbox");
    if (form) form.hidden = false;
    if (checklist) checklist.hidden = true;
    var status = $("#ea-results-status");
    if (status) {
      status.hidden = true;
      status.textContent = "";
    }
  }

  function showSavedState() {
    showPanel("#ea-results-saved");
  }

  function showOfferIfPending() {
    var pending = readPending();
    if (!pending) return false;
    if (pending.expired) {
      clearPending();
      return false;
    }
    if (sessionAuthed) return false;
    showPanel("#ea-results-offer");
    return true;
  }

  function unlockWithPending(kind) {
    var pending = readPending();
    setResultsUnlocked(true);
    if (!pending) {
      showPanel("#ea-results-device");
      return false;
    }
    if (pending.expired) {
      clearPending();
      showPanel("#ea-results-expired");
      return false;
    }
    var api = window.MBDD_DIAGNOSTIC;
    if (api && typeof api.restoreAnswersAndShow === "function") {
      api.restoreAnswersAndShow(pending.data.answers, { markComplete: false });
      clearPending();
      showWelcome(kind || welcomeStatus || "returning");
      S.track("tool_results_unlocked");
      return true;
    }
    showPanel("#ea-results-device");
    return false;
  }

  function loadPublicTool() {
    var host = $("#ea-tool-host");
    if (!host || host.getAttribute("data-loaded") === "1") {
      return Promise.resolve();
    }
    return fetch("./tool-panel.html", { cache: "no-store" })
      .then(function (res) {
        if (!res.ok) throw new Error("panel");
        return res.text();
      })
      .then(function (html) {
        host.innerHTML = html;
        host.setAttribute("data-loaded", "1");
        return new Promise(function (resolve, reject) {
          var script = document.createElement("script");
          script.setAttribute("data-mbdd-tool", "1");
          script.src = "../js/mbdd-tool.js";
          script.onload = function () {
            resolve();
          };
          script.onerror = function () {
            reject(new Error("app"));
          };
          document.body.appendChild(script);
        });
      })
      .then(function () {
        S.track("tool_loaded");
        bindFirstToolInteraction(host);
        bindToolComplete(host);
        bindToolGate(host);
      })
      .catch(function (err) {
        S.trackException(
          err && (err.message === "panel" || err.message === "app")
            ? "server"
            : "network",
          "tool_load"
        );
        var status = $("#ea-tool-status");
        S.showStatus(
          status,
          "We could not load the Mode & Innovation Tax Tool just now. Please refresh the page.",
          "error"
        );
      });
  }

  function bindResultsForm() {
    var form = $("#ea-results-form");
    var status = $("#ea-results-status");
    if (!form) return;

    form.addEventListener("submit", function (event) {
      event.preventDefault();
      var c = S.cfg();
      var email =
        ($("#ea-results-email") && $("#ea-results-email").value.trim()) || "";
      var firstName =
        ($("#ea-results-first-name") &&
          $("#ea-results-first-name").value.trim()) ||
        "";
      var consent = !!(
        $("#ea-results-consent") && $("#ea-results-consent").checked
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
          "We cannot send your link right now. Please try again in a few minutes, or email mbdd@bisonel.com.",
          "preview"
        );
        return;
      }

      S.track("newsletter_subscribe_attempt", {
        form_location: "tool_results"
      });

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
              "We cannot send your link right now. Please try again in a few minutes, or email mbdd@bisonel.com.",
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
                "We could not complete your request right now. Please try again in a moment. Your answers are safe in this browser."
              ),
              "error"
            );
            return;
          }
          S.track("newsletter_request_accepted", {
            form_location: "tool_results"
          });
          form.hidden = true;
          showPanel("#ea-results-inbox");
        })
        .catch(function () {
          S.trackHttpOutcome("access_form", 0, true);
          S.showStatus(
            status,
            "We could not connect. Please check your internet connection and try again. Your answers are safe in this browser.",
            "error"
          );
        });
    });

    var notNow = $("#ea-results-not-now");
    if (notNow) {
      notNow.addEventListener("click", function () {
        S.track("tool_results_prompt_dismissed");
        showSavedState();
      });
    }

    var sendAgain = $("#ea-results-send-again");
    if (sendAgain) {
      sendAgain.addEventListener("click", function () {
        showResultsPrompt();
      });
    }

    var seeResults = $("#ea-saved-see-results");
    if (seeResults) {
      seeResults.addEventListener("click", function () {
        showResultsPrompt();
      });
    }

    var runAgain = $("#ea-saved-run-again");
    if (runAgain) {
      runAgain.addEventListener("click", function () {
        clearPending();
        hideAllGatePanels();
        setResultsUnlocked(sessionAuthed);
        var api = window.MBDD_DIAGNOSTIC;
        if (api && typeof api.resetTool === "function") api.resetTool();
        var host = $("#ea-tool-host");
        if (host) host.scrollIntoView({ behavior: "smooth", block: "start" });
      });
    }

    var offerSee = $("#ea-offer-see-results");
    if (offerSee) {
      offerSee.addEventListener("click", function () {
        showResultsPrompt();
      });
    }

    var deviceRerun = $("#ea-device-run-again");
    if (deviceRerun) {
      deviceRerun.addEventListener("click", function () {
        clearPending();
        hideAllGatePanels();
        setResultsUnlocked(true);
        var api = window.MBDD_DIAGNOSTIC;
        if (api && typeof api.resetTool === "function") api.resetTool();
      });
    }

    var expiredRerun = $("#ea-expired-run-again");
    if (expiredRerun) {
      expiredRerun.addEventListener("click", function () {
        clearPending();
        hideAllGatePanels();
        setResultsUnlocked(sessionAuthed);
        var api = window.MBDD_DIAGNOSTIC;
        if (api && typeof api.resetTool === "function") api.resetTool();
      });
    }
  }

  function refreshSession() {
    var c = S.cfg();
    if (S.isPlaceholder(c) || !S.getSession()) {
      sessionAuthed = false;
      sessionEmail = "";
      setResultsUnlocked(false);
      return Promise.resolve(false);
    }
    return S.api("/api/session")
      .then(function (out) {
        if (!out.ok || !out.data.authenticated) {
          S.trackException("authentication", "session_check");
          sessionAuthed = false;
          sessionEmail = "";
          S.setSession("");
          setResultsUnlocked(false);
          pendingNewSignIn = false;
          return false;
        }
        sessionAuthed = true;
        sessionEmail = out.data.email || "";
        setResultsUnlocked(true);
        if (pendingNewSignIn) {
          S.track("login", { method: "magic_link" });
          var pending = readPending();
          if (pending && pending.expired) {
            clearPending();
            pendingNewSignIn = false;
            showPanel("#ea-results-expired");
          } else if (pending && !pending.expired) {
            unlockWithPending(welcomeStatus || "returning");
            pendingNewSignIn = false;
          } else {
            pendingNewSignIn = false;
            showPanel("#ea-results-device");
          }
        } else {
          showSignedInLine();
        }
        return true;
      })
      .catch(function () {
        S.trackException("network", "session_check");
        return false;
      });
  }

  function init() {
    forwardLegacyHashes();
    var captured = S.captureHashToken();
    if (captured.captured) pendingNewSignIn = true;
    if (captured.status) welcomeStatus = captured.status;

    bindResultsForm();

    loadPublicTool().then(function () {
      return refreshSession();
    }).then(function (authed) {
      if (!authed && !pendingNewSignIn) {
        showOfferIfPending();
      }
    });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
