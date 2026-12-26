/** Private MbDD wizard client. Served only to authenticated confirmed subscribers via the Worker. */
/**
 * MbDD Mode & Innovation Tax Diagnostic Wizard
 * Grounded in Template 2.1 (Mode Diagnostic) and Template 3.1 (Innovation Tax Assessment).
 * All answers stay in browser memory. No PII persistence beyond the gated Kit subscribe call.
 */
(function () {
  "use strict";

  var BAND_OPTIONS = [
    { value: "lt20", label: "Less than 20%" },
    { value: "20to40", label: "20% to 40%" },
    { value: "40to60", label: "40% to 60%" },
    { value: "gt60", label: "More than 60%" }
  ];

  var BAND_SCORE = { lt20: 0, "20to40": 1, "40to60": 2, gt60: 3 };
  var BAND_LABEL = {
    lt20: "<20%",
    "20to40": "20% to 40%",
    "40to60": "40% to 60%",
    gt60: ">60%"
  };

  var ROLE_TIER = {
    "cto-vp": "Tier1-Exec",
    "arch-lead": "Tier2-ArchLead",
    "business-analyst": "Tier3-Practitioner",
    "delivery-manager": "Tier3-Practitioner",
    "product-manager": "Tier3-Practitioner",
    other: "Tier3-Practitioner"
  };

  var ROLE_LABELS = {
    "cto-vp": "CTO / VP Engineering",
    "arch-lead": "Head of Architecture / Principal Architect",
    "business-analyst": "Business Analyst",
    "delivery-manager": "Delivery Manager",
    "product-manager": "Product Manager",
    other: "Other"
  };

  var STEPS = [
    {
      id: "context",
      title: "System context and your role",
      help: "Tell us the sector you are diagnosing and the role you hold when making modernisation decisions.",
      fields: [
        {
          name: "sector",
          label: "Sector or organisation type",
          type: "select",
          required: true,
          options: [
            { value: "financial-services", label: "Financial Services" },
            { value: "public-sector", label: "Public Sector" },
            { value: "scale-up", label: "Scale-up" },
            { value: "telecoms-enterprise", label: "Telecoms / Enterprise" },
            { value: "other", label: "Other" }
          ]
        },
        {
          name: "role",
          label: "Your role",
          type: "select",
          required: true,
          options: [
            { value: "cto-vp", label: "CTO / VP Engineering" },
            { value: "arch-lead", label: "Head of Architecture / Principal Architect" },
            { value: "business-analyst", label: "Business Analyst" },
            { value: "delivery-manager", label: "Delivery Manager" },
            { value: "product-manager", label: "Product Manager" },
            { value: "other", label: "Other" }
          ]
        }
      ]
    },
    {
      id: "cross-boundary",
      title: "Cross-boundary constraint",
      help: "Template 2.1 Condition 1. A binding constraint crosses team or ownership boundaries when one team cannot remove it inside its own protected Default capacity.",
      fields: [
        {
          name: "crossBoundary",
          label:
            "Does the binding constraint span two or more team or ownership boundaries?",
          type: "choice",
          required: true,
          options: [
            { value: "yes", label: "Yes" },
            { value: "no", label: "No" }
          ]
        }
      ]
    },
    {
      id: "default-evidence",
      title: "Default evidence check",
      help: "Template 2.1 Condition 2a. Leading indicators include deployment or change lead time, change-failure rate, cross-team dependency wait time, manual reconciliation or toil share, and core-system change cost.",
      fields: [
        {
          name: "defaultEvidence",
          label:
            "Has protected Default effort failed to move an agreed leading indicator across two consecutive quarterly reviews?",
          type: "choice",
          required: true,
          options: [
            { value: "yes", label: "Yes" },
            { value: "no", label: "No" },
            { value: "not-tracked", label: "Not tracked" }
          ]
        }
      ]
    },
    {
      id: "step-change",
      title: "Step-change trigger",
      help: "Template 2.1 Condition 2b. Look for AI, regulation, scale, or M&A moves that invalidate current assumptions.",
      fields: [
        {
          name: "stepChange",
          label:
            "Has a step-change in AI, regulation, scale, or M&A invalidated current assumptions?",
          type: "choice",
          required: true,
          options: [
            { value: "yes", label: "Yes" },
            { value: "no", label: "No" }
          ]
        }
      ]
    },
    {
      id: "litmus",
      title: "Six-month Default litmus",
      help: "Template 2.1 litmus. If everyday habits would keep improving without leadership attention, Default is carrying the load.",
      fields: [
        {
          name: "litmus",
          label:
            "If leadership stopped talking about this for six months, would improvement continue?",
          type: "choice",
          required: true,
          options: [
            { value: "yes", label: "Yes" },
            { value: "no", label: "No" }
          ]
        }
      ]
    },
    {
      id: "toil",
      title: "Toil and keep-the-lights-on share",
      help: "Template 3.1. Honest effort bands beat fabricated ROI models. Estimate the share of capacity spent keeping systems running rather than changing them.",
      fields: [
        {
          name: "toilShare",
          label: "Share of effort on keep-the-lights-on work and toil",
          type: "choice",
          required: true,
          options: BAND_OPTIONS
        }
      ]
    },
    {
      id: "coordination",
      title: "Coordination and dependency navigation",
      help: "Template 3.1. Estimate effort spent navigating dependencies, hand-offs, and coordination rather than delivering change.",
      fields: [
        {
          name: "coordinationShare",
          label: "Share of effort on coordination and dependency navigation",
          type: "choice",
          required: true,
          options: BAND_OPTIONS
        }
      ]
    },
    {
      id: "enabling",
      title: "Enabling and plumbing work",
      help: "Template 3.1. Estimate effort required on enabling or plumbing work before teams can deliver direct customer or business value.",
      fields: [
        {
          name: "enablingShare",
          label: "Share of effort on enabling or plumbing before direct value delivery",
          type: "choice",
          required: true,
          options: BAND_OPTIONS
        }
      ]
    }
  ];

  var ARTEFACTS = {
    Default: [
      {
        id: "7.1",
        name: "Template 7.1: Modernisation Capacity Allocation Model"
      },
      {
        id: "5.1",
        name: "Template 5.1: Evolvability & Flywheel Check"
      }
    ],
    Design: [
      {
        id: "8.1",
        name: "Template 8.1: Design Charter & Early-Warning Log"
      },
      {
        id: "9.1",
        name: "Template 9.1: Modernisation Strategy Sequence"
      }
    ],
    Mixed: [
      {
        id: "7.1",
        name: "Template 7.1: Modernisation Capacity Allocation Model"
      },
      {
        id: "8.1",
        name: "Template 8.1: Design Charter & Hand-Back Readiness"
      }
    ]
  };

  var state = {
    stepIndex: 0,
    answers: {},
    result: null
  };

  var els = {};

  function $(sel, root) {
    return (root || document).querySelector(sel);
  }

  function cacheEls() {
    els.root = $("#diagnostic-app");
    if (!els.root) return false;
    els.progress = $("#wizard-progress");
    els.progressLabel = $("#wizard-progress-label");
    els.stepPanel = $("#wizard-step");
    els.backBtn = $("#wizard-back");
    els.nextBtn = $("#wizard-next");
    els.nav = $("#wizard-nav");
    els.results = $("#wizard-results");
    els.modeName = $("#result-mode");
    els.modeRationale = $("#result-mode-rationale");
    els.taxBand = $("#result-tax-band");
    els.taxSummary = $("#result-tax-summary");
    els.artefacts = $("#result-artefacts");
    els.gatePanel = $("#gate-panel");
    els.gateForm = $("#gate-form");
    els.gateStatus = $("#gate-status");
    els.email = $("#gate-email");
    els.firstName = $("#gate-first-name");
    els.role = $("#gate-role");
    els.consent = $("#gate-consent");
    els.resetBtn = $("#wizard-reset");
    els.rerunBtn = $("#wizard-rerun");
    return true;
  }

  /**
   * Template 2.1 Default-to-Design Evidence Rule.
   * Design evidence: Condition 1 is Yes AND (Condition 2a Yes OR Condition 2b Yes).
   * Mixed covers partial Design pressure without full evidence, or Design evidence
   * where Default habits would still continue (bounded Design window + Default now).
   * Otherwise Default.
   */
  function recommendMode(answers) {
    var c1 = answers.crossBoundary === "yes";
    var c2aYes = answers.defaultEvidence === "yes";
    var c2aNotTracked = answers.defaultEvidence === "not-tracked";
    var c2b = answers.stepChange === "yes";
    var litmusContinues = answers.litmus === "yes";
    var evidenceRuleMet = c1 && (c2aYes || c2b);

    if (evidenceRuleMet && !litmusContinues) {
      return {
        key: "Design",
        label: "Modernisation by Design",
        rationale:
          "The Default-to-Design Evidence Rule is met: the binding constraint crosses ownership boundaries, and either protected Default effort has failed to move a leading indicator across two quarters or a step-change has invalidated current assumptions. Improvement would not continue without deliberate sponsorship, so a Design charter with named exit criteria and a permanent Default hand-back owner is the right next move."
      };
    }

    if (evidenceRuleMet && litmusContinues) {
      return {
        key: "Mixed",
        label: "Mixed: Default Now + Design Window",
        rationale:
          "Design evidence is present, yet the six-month litmus suggests Default habits can still carry progress. Stabilise those habits now while preparing a bounded Design window so the redesign does not become permanent upheaval."
      };
    }

    if (c1 && c2aNotTracked) {
      return {
        key: "Mixed",
        label: "Mixed: Default Now + Design Window",
        rationale:
          "The constraint already crosses team boundaries, but leading indicators are not tracked. Build Default measurement and protected capacity now, and keep a Design window ready until two quarters of evidence clarify whether redesign is required."
      };
    }

    if (!litmusContinues && (c2aYes || c2b || c1)) {
      return {
        key: "Mixed",
        label: "Mixed: Default Now + Design Window",
        rationale:
          "Improvement would stall without leadership attention, and at least one Design pressure signal is present. Strengthen Default habits first while framing a bounded Design window rather than jumping straight to a full redesign."
      };
    }

    return {
      key: "Default",
      label: "Modernisation by Default",
      rationale:
        "The Default-to-Design Evidence Rule is not met. Keep investing in habits, seams, protected capacity and golden paths. Default and Design are complementary modes, not maturity levels; revisit the diagnostic if cross-boundary pressure or leading-indicator failure appears."
    };
  }

  /**
   * Template 3.1 severity from three effort bands.
   * Scores: <20%=0, 20-40%=1, 40-60%=2, >60%=3.
   * Critical: any dimension >60%, or sum >= 7, or two-plus dimensions at 40%+.
   * Elevated: any dimension at 40%+, or sum >= 4.
   * Otherwise Low.
   */
  function assessInnovationTax(answers) {
    var dims = [
      { key: "toil", label: "Toil / keep-the-lights-on", value: answers.toilShare },
      {
        key: "coordination",
        label: "Coordination & dependency navigation",
        value: answers.coordinationShare
      },
      {
        key: "enabling",
        label: "Enabling / plumbing before value",
        value: answers.enablingShare
      }
    ];

    var scores = dims.map(function (d) {
      return BAND_SCORE[d.value] || 0;
    });
    var sum = scores.reduce(function (a, b) {
      return a + b;
    }, 0);
    var max = Math.max.apply(null, scores);
    var highCount = scores.filter(function (s) {
      return s >= 2;
    }).length;

    var band;
    var summary;
    if (max >= 3 || sum >= 7 || highCount >= 2) {
      band = "Critical";
      summary =
        "Friction is consuming a large share of capacity across toil, coordination, or enabling work. Treat Innovation Tax as a leadership signal, not a spreadsheet fantasy: protect capacity for Default habits and, where Design is indicated, charter the redesign with clear exit criteria.";
    } else if (max >= 2 || sum >= 4) {
      band = "Elevated";
      summary =
        "Friction is material in at least one dimension. Use honest effort bands to decide where protected Default capacity should land first, before inventing ROI models that the organisation cannot verify.";
    } else {
      band = "Low";
      summary =
        "Effort bands suggest friction is currently contained. Keep measuring the three dimensions so a quiet rise in toil, coordination, or plumbing does not become an invisible tax.";
    }

    return {
      band: band,
      summary: summary,
      dimensions: dims.map(function (d) {
        return {
          label: d.label,
          band: BAND_LABEL[d.value] || d.value,
          score: BAND_SCORE[d.value] || 0
        };
      }),
      sum: sum,
      max: max
    };
  }

  function computeResult(answers) {
    var mode = recommendMode(answers);
    var tax = assessInnovationTax(answers);
    return {
      mode: mode,
      tax: tax,
      artefacts: ARTEFACTS[mode.key],
      roleTier: ROLE_TIER[answers.role] || "Tier3-Practitioner",
      roleLabel: ROLE_LABELS[answers.role] || answers.role,
      tags: buildTags(answers, mode, tax)
    };
  }

  function buildTags(answers, mode, tax) {
    var tier = ROLE_TIER[answers.role] || "Tier3-Practitioner";
    var taxTag =
      tax.band === "Critical"
        ? "CriticalTax"
        : tax.band === "Elevated"
          ? "ElevatedTax"
          : "LowTax";
    var modeTag =
      mode.key === "Design"
        ? "Mode-Design"
        : mode.key === "Mixed"
          ? "Mode-Mixed"
          : "Mode-Default";
    return [
      "mbdd-wizard",
      tier,
      modeTag,
      taxTag,
      tier + "-" + taxTag
    ];
  }

  function renderProgress() {
    var total = STEPS.length;
    var current = Math.min(state.stepIndex + 1, total);
    var pct = Math.round((current / total) * 100);
    if (els.progress) {
      els.progress.style.width = pct + "%";
      els.progress.setAttribute("aria-valuenow", String(current));
      els.progress.setAttribute("aria-valuemax", String(total));
    }
    if (els.progressLabel) {
      els.progressLabel.textContent = "Question " + current + " of " + total;
    }
  }

  function fieldValue(name) {
    return state.answers[name] || "";
  }

  function renderField(field) {
    var html = '<div class="wizard-field">';
    html +=
      '<p class="wizard-field-label" id="label-' +
      field.name +
      '">' +
      escapeHtml(field.label) +
      "</p>";

    if (field.type === "select") {
      html +=
        '<select class="wizard-select" name="' +
        field.name +
        '" id="field-' +
        field.name +
        '" aria-labelledby="label-' +
        field.name +
        '" required>';
      html += '<option value="">Select…</option>';
      field.options.forEach(function (opt) {
        var selected = fieldValue(field.name) === opt.value ? " selected" : "";
        html +=
          '<option value="' +
          escapeAttr(opt.value) +
          '"' +
          selected +
          ">" +
          escapeHtml(opt.label) +
          "</option>";
      });
      html += "</select>";
    } else {
      html +=
        '<div class="wizard-choices" role="radiogroup" aria-labelledby="label-' +
        field.name +
        '">';
      field.options.forEach(function (opt, i) {
        var id = field.name + "-" + i;
        var checked = fieldValue(field.name) === opt.value ? " checked" : "";
        html +=
          '<label class="wizard-choice" for="' +
          id +
          '">' +
          '<input type="radio" name="' +
          field.name +
          '" id="' +
          id +
          '" value="' +
          escapeAttr(opt.value) +
          '"' +
          checked +
          " />" +
          "<span>" +
          escapeHtml(opt.label) +
          "</span></label>";
      });
      html += "</div>";
    }

    html += "</div>";
    return html;
  }

  function renderStep() {
    var step = STEPS[state.stepIndex];
    if (!step || !els.stepPanel) return;

    var html =
      '<div class="wizard-step-inner">' +
      '<p class="eyebrow">Step ' +
      (state.stepIndex + 1) +
      "</p>" +
      "<h2 id=\"wizard-step-heading\">" +
      escapeHtml(step.title) +
      "</h2>" +
      '<p class="wizard-help">' +
      escapeHtml(step.help) +
      "</p>" +
      '<form id="wizard-step-form" novalidate>';

    step.fields.forEach(function (field) {
      html += renderField(field);
    });

    html +=
      '<p class="wizard-error" id="wizard-error" hidden role="alert"></p></form></div>';
    els.stepPanel.innerHTML = html;
    els.stepPanel.hidden = false;
    if (els.results) els.results.hidden = true;
    if (els.nav) els.nav.hidden = false;

    if (els.backBtn) {
      els.backBtn.disabled = state.stepIndex === 0;
    }
    if (els.nextBtn) {
      els.nextBtn.textContent =
        state.stepIndex === STEPS.length - 1 ? "See results" : "Continue";
    }

    renderProgress();
    var heading = $("#wizard-step-heading");
    if (heading) heading.focus({ preventScroll: true });
  }

  function readStepAnswers() {
    var step = STEPS[state.stepIndex];
    var form = $("#wizard-step-form");
    var error = $("#wizard-error");
    if (!step || !form) return false;

    var missing = [];
    step.fields.forEach(function (field) {
      var value = "";
      if (field.type === "select") {
        var select = form.querySelector('[name="' + field.name + '"]');
        value = select ? select.value : "";
      } else {
        var checked = form.querySelector(
          'input[name="' + field.name + '"]:checked'
        );
        value = checked ? checked.value : "";
      }
      if (!value) missing.push(field.label);
      else state.answers[field.name] = value;
    });

    if (missing.length) {
      if (error) {
        error.hidden = false;
        error.textContent = "Please answer every question on this step before continuing.";
      }
      return false;
    }
    if (error) error.hidden = true;
    return true;
  }

  function renderTaxBars(tax) {
    return tax.dimensions
      .map(function (d) {
        var width = ((d.score + 1) / 4) * 100;
        return (
          '<div class="tax-bar-row">' +
          '<div class="tax-bar-meta"><span>' +
          escapeHtml(d.label) +
          '</span><strong>' +
          escapeHtml(d.band) +
          "</strong></div>" +
          '<div class="tax-bar-track" aria-hidden="true"><span class="tax-bar-fill tax-bar-' +
          escapeAttr(tax.band.toLowerCase()) +
          '" style="width:' +
          width +
          '%"></span></div></div>'
        );
      })
      .join("");
  }

  function renderResults() {
    state.result = computeResult(state.answers);
    var result = state.result;

    if (els.stepPanel) els.stepPanel.hidden = true;
    if (els.nav) els.nav.hidden = true;
    if (els.results) els.results.hidden = false;

    if (els.progress) {
      els.progress.style.width = "100%";
      els.progress.setAttribute("aria-valuenow", String(STEPS.length));
    }
    if (els.progressLabel) {
      els.progressLabel.textContent = "Results ready";
    }

    if (els.modeName) els.modeName.textContent = result.mode.label;
    if (els.modeRationale) els.modeRationale.textContent = result.mode.rationale;
    if (els.taxBand) {
      els.taxBand.textContent = result.tax.band;
      els.taxBand.className =
        "result-band result-band-" + result.tax.band.toLowerCase();
    }
    if (els.taxSummary) {
      els.taxSummary.innerHTML =
        '<p>' +
        escapeHtml(result.tax.summary) +
        "</p>" +
        '<div class="tax-bars" aria-label="Innovation Tax band summary">' +
        renderTaxBars(result.tax) +
        "</div>";
    }
    if (els.artefacts) {
      els.artefacts.innerHTML = result.artefacts
        .map(function (a) {
          return "<li><strong>" + escapeHtml(a.id) + "</strong> " + escapeHtml(a.name) + "</li>";
        })
        .join("");
    }

    if (els.role) {
      els.role.value = result.roleLabel;
    }

    if (els.gateStatus) {
      els.gateStatus.hidden = true;
      els.gateStatus.textContent = "";
      els.gateStatus.className = "gate-status";
    }
    if (els.gateForm) {
      els.gateForm.hidden = false;
      els.gateForm.reset();
      if (els.role) els.role.value = result.roleLabel;
      if (els.consent) els.consent.checked = false;
    }

    if (els.results) {
      els.results.focus({ preventScroll: true });
      els.results.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }

  function getKitConfig() {
    return { PLACEHOLDER_MODE: true, WORKER_ENDPOINT: "", KIT_FORM_ID: "", REFERRER: "" };
  }

  function isPlaceholderConfig(cfg) {
    if (cfg.PLACEHOLDER_MODE) return true;
    if (!cfg.WORKER_ENDPOINT || /YOUR_WORKER/i.test(cfg.WORKER_ENDPOINT)) return true;
    if (!cfg.KIT_FORM_ID || /YOUR_KIT_FORM_ID/i.test(String(cfg.KIT_FORM_ID))) return true;
    return false;
  }

  function showGateStatus(message, kind) {
    if (!els.gateStatus) return;
    els.gateStatus.hidden = false;
    els.gateStatus.className = "gate-status gate-status-" + (kind || "info");
    els.gateStatus.textContent = message;
  }

  function handleGateSubmit(event) {
    event.preventDefault();
    if (!state.result) return;

    var email = (els.email && els.email.value.trim()) || "";
    var firstName = (els.firstName && els.firstName.value.trim()) || "";
    var role = (els.role && els.role.value.trim()) || state.result.roleLabel;
    var consent = !!(els.consent && els.consent.checked);

    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      showGateStatus("Enter a valid work email address.", "error");
      if (els.email) els.email.focus();
      return;
    }
    if (!firstName) {
      showGateStatus("Enter your first name.", "error");
      if (els.firstName) els.firstName.focus();
      return;
    }
    if (!consent) {
      showGateStatus(
        "Please confirm the UK GDPR consent checkbox to continue. No download is available without newsletter subscription and double opt-in confirmation.",
        "error"
      );
      if (els.consent) els.consent.focus();
      return;
    }

    var cfg = getKitConfig();
    var payload = {
      email: email,
      first_name: firstName,
      role: role,
      consent: true,
      consent_text:
        "Subscribe to the weekly MbDD Newsletter to receive your Diagnostic Report and 3-Template Starter Pack. Unsubscribe in one click anytime.",
      mode: state.result.mode.key,
      mode_label: state.result.mode.label,
      tax_band: state.result.tax.band,
      tags: state.result.tags,
      kit_form_id: cfg.KIT_FORM_ID,
      referrer: cfg.REFERRER || window.location.href,
      answers_summary: {
        sector: state.answers.sector,
        role: state.answers.role,
        crossBoundary: state.answers.crossBoundary,
        defaultEvidence: state.answers.defaultEvidence,
        stepChange: state.answers.stepChange,
        litmus: state.answers.litmus,
        toilShare: BAND_LABEL[state.answers.toilShare],
        coordinationShare: BAND_LABEL[state.answers.coordinationShare],
        enablingShare: BAND_LABEL[state.answers.enablingShare]
      }
    };

    if (isPlaceholderConfig(cfg)) {
      showGateStatus(
        "Preview confirmation: your details were validated in the browser only. Double opt-in delivery via Kit will activate once WORKER_ENDPOINT and KIT_FORM_ID are configured in js/kit-config.js and the Cloudflare Worker secrets are set. No download link is shown before email confirmation, and no file was delivered from this page.",
        "preview"
      );
      if (els.gateForm) els.gateForm.hidden = true;
      return;
    }

    var submitBtn = els.gateForm && els.gateForm.querySelector('[type="submit"]');
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = "Sending…";
    }

    fetch(cfg.WORKER_ENDPOINT.replace(/\/$/, "") + "/api/subscribe", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(payload)
    })
      .then(function (res) {
        return res.json().then(function (data) {
          return { ok: res.ok, status: res.status, data: data };
        });
      })
      .then(function (out) {
        if (!out.ok) {
          throw new Error(
            (out.data && (out.data.message || out.data.error)) ||
              "Subscription failed. Please try again."
          );
        }
        showGateStatus(
          (out.data && out.data.message) ||
            "Check your inbox to confirm your subscription. Your Diagnostic Report and 3-Template Starter Pack will be available after you confirm. No download link is shown on this page.",
          "success"
        );
        if (els.gateForm) els.gateForm.hidden = true;
      })
      .catch(function (err) {
        showGateStatus(
          err.message || "Something went wrong. Please try again shortly.",
          "error"
        );
      })
      .finally(function () {
        if (submitBtn) {
          submitBtn.disabled = false;
          submitBtn.textContent = "Unlock full report & starter pack";
        }
      });
  }

  function resetWizard() {
    state.stepIndex = 0;
    state.answers = {};
    state.result = null;
    if (els.gateForm) {
      els.gateForm.reset();
      els.gateForm.hidden = false;
    }
    if (els.gateStatus) {
      els.gateStatus.hidden = true;
      els.gateStatus.textContent = "";
    }
    renderStep();
    if (els.root) {
      els.root.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function escapeAttr(str) {
    return escapeHtml(str).replace(/'/g, "&#39;");
  }

  function bindEvents() {
    if (els.nextBtn) {
      els.nextBtn.addEventListener("click", function () {
        if (!readStepAnswers()) return;
        if (state.stepIndex >= STEPS.length - 1) {
          renderResults();
          return;
        }
        state.stepIndex += 1;
        renderStep();
      });
    }
    if (els.backBtn) {
      els.backBtn.addEventListener("click", function () {
        if (state.stepIndex === 0) return;
        readStepAnswers();
        state.stepIndex -= 1;
        renderStep();
      });
    }
    if (els.gateForm) {
      els.gateForm.addEventListener("submit", handleGateSubmit);
    }
    if (els.resetBtn) els.resetBtn.addEventListener("click", resetWizard);
    if (els.rerunBtn) els.rerunBtn.addEventListener("click", resetWizard);

    document.addEventListener("keydown", function (event) {
      if (event.key !== "Enter") return;
      if (!els.stepPanel || els.stepPanel.hidden) return;
      var target = event.target;
      if (target && target.tagName === "TEXTAREA") return;
      if (target && target.tagName === "SELECT") return;
      if (target && target.closest && target.closest("#gate-form")) return;
      event.preventDefault();
      if (els.nextBtn) els.nextBtn.click();
    });
  }

  // Expose for verification / unit checks in Node or browser console.
  window.MBDD_DIAGNOSTIC = {
    recommendMode: recommendMode,
    assessInnovationTax: assessInnovationTax,
    computeResult: computeResult,
    buildTags: buildTags,
    STEPS: STEPS,
    BAND_SCORE: BAND_SCORE
  };

  function init() {
    if (!cacheEls()) return;
    bindEvents();
    renderStep();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
