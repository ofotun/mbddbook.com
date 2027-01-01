/** Public MbDD Mode & Innovation Tax Tool. Runs entirely in the browser. */
/**
 * MbDD Mode & Innovation Tax Tool
 * Grounded in Template 2.1 (Mode Diagnostic) and Template 3.1 (Innovation Tax Assessment).
 * All answers stay in browser memory. Results can be copied or printed in the browser only.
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
      title: "Your context and role",
      help: "Start with one real system, product area, or capability that feels constrained. Choose your sector and the role you hold in modernisation decisions.",
      fields: [
        {
          name: "sector",
          label: "Your sector or organisation type",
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
      help: "Think about the main bottleneck slowing you down. A constraint crosses boundaries when a single team cannot remove it within its own normal capacity (Template 2.1, Condition 1).",
      fields: [
        {
          name: "crossBoundary",
          label:
            "Does your main constraint cross two or more team or ownership boundaries?",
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
      title: "Progress through everyday improvement",
      help: "Consider leading indicators such as deployment lead time, change-failure rate, cross-team wait time, manual toil, or core-system change cost (Template 2.1, Condition 2a).",
      fields: [
        {
          name: "defaultEvidence",
          label:
            "Has protected everyday improvement failed to move an agreed leading indicator across two consecutive quarterly reviews?",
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
      title: "External or strategic step-change",
      help: "Look for major shifts in AI, regulation, scale, or mergers and acquisitions that break your current architectural assumptions (Template 2.1, Condition 2b).",
      fields: [
        {
          name: "stepChange",
          label:
            "Has a step-change in AI, regulation, scale, or M&A invalidated your current assumptions?",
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
      title: "The six-month momentum check",
      help: "This litmus test checks whether everyday engineering habits are strong enough to keep improving without constant executive pressure (Template 2.1).",
      fields: [
        {
          name: "litmus",
          label:
            "If leadership stopped talking about this constraint for six months, would improvement still continue?",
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
      title: "Keep-the-lights-on and toil share",
      help: "Honest effort bands beat fabricated ROI spreadsheets. Estimate how much of your team's capacity goes into keeping existing systems running rather than improving them (Template 3.1).",
      fields: [
        {
          name: "toilShare",
          label: "Roughly what share of effort goes to keep-the-lights-on work and manual toil?",
          type: "choice",
          required: true,
          options: BAND_OPTIONS
        }
      ]
    },
    {
      id: "coordination",
      title: "Coordination and dependency friction",
      help: "Estimate how much effort goes into managing hand-offs, approvals, and cross-team dependencies rather than shipping value (Template 3.1).",
      fields: [
        {
          name: "coordinationShare",
          label: "Roughly what share of effort goes to coordination and navigating dependencies?",
          type: "choice",
          required: true,
          options: BAND_OPTIONS
        }
      ]
    },
    {
      id: "enabling",
      title: "Enabling and plumbing work",
      help: "Estimate how much foundational or plumbing work teams must complete before they can deliver direct customer or business value (Template 3.1).",
      fields: [
        {
          name: "enablingShare",
          label: "Roughly what share of effort goes to enabling or plumbing work before direct value delivery?",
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
  var completionStartedAt = null;
  var completionReported = false;

  function $(sel, root) {
    return (root || document).querySelector(sel);
  }

  function cacheEls() {
    els.root = $("#tool-app");
    if (!els.root) return false;
    els.progress = $("#tool-progress");
    els.progressLabel = $("#tool-progress-label");
    els.stepPanel = $("#tool-step");
    els.backBtn = $("#tool-back");
    els.nextBtn = $("#tool-next");
    els.nav = $("#tool-nav");
    els.results = $("#tool-results");
    els.modeName = $("#result-mode");
    els.modeRationale = $("#result-mode-rationale");
    els.taxBand = $("#result-tax-band");
    els.taxSummary = $("#result-tax-summary");
    els.artefacts = $("#result-artefacts");
    els.copyBtn = $("#result-copy");
    els.printBtn = $("#result-print");
    els.actionStatus = $("#result-action-status");
    els.copyFallback = $("#result-copy-fallback");
    els.copyText = $("#result-copy-text");
    els.resetBtn = $("#tool-reset");
    els.rerunBtn = $("#tool-rerun");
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
          "Your answers meet the Default-to-Design Evidence Rule. Your main constraint crosses ownership boundaries, and either everyday effort has not moved a leading indicator across two quarters or a major step-change has invalidated current assumptions. Because improvement would stall without deliberate sponsorship, your next move is a bounded Design charter with clear exit criteria and a named owner ready to sustain the result back in Default."
      };
    }

    if (evidenceRuleMet && litmusContinues) {
      return {
        key: "Mixed",
        label: "Mixed: Default Now + Design Window",
        rationale:
          "You have genuine Design pressure, yet your six-month check shows that everyday Default habits can still carry progress. Protect and steady those habits now while framing a tightly bounded Design window, so the redesign does not turn into permanent upheaval."
      };
    }

    if (c1 && c2aNotTracked) {
      return {
        key: "Mixed",
        label: "Mixed: Default Now + Design Window",
        rationale:
          "Your constraint already crosses team boundaries, but leading indicators are not yet being tracked. Establish simple Default measurement and protected capacity now, and keep a Design window on standby until two quarters of evidence show whether a full structural reset is needed."
      };
    }

    if (!litmusContinues && (c2aYes || c2b || c1)) {
      return {
        key: "Mixed",
        label: "Mixed: Default Now + Design Window",
        rationale:
          "Improvement would stall without leadership attention, and at least one Design pressure signal is already present. Strengthen your everyday Default habits first while framing a bounded Design window, rather than jumping straight into a large rewrite."
      };
    }

    return {
      key: "Default",
      label: "Modernisation by Default",
      rationale:
        "Your answers do not meet the Default-to-Design Evidence Rule. Keep investing in everyday habits, cleaner seams, protected capacity, and golden paths. Default and Design are complementary modes, not maturity levels; re-run this tool if cross-boundary bottlenecks or two-quarter indicator stalls emerge."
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
        "Friction is absorbing a major share of your capacity across toil, coordination, or enabling work. Treat this Innovation Tax as a leadership signal rather than a spreadsheet exercise: ring-fence protected capacity for Default habits, and where Design is indicated, charter a bounded reset with clear exit criteria.";
    } else if (max >= 2 || sum >= 4) {
      band = "Elevated";
      summary =
        "Friction is material in at least one dimension. Use these honest effort bands to decide where protected Default capacity will relieve the biggest bottleneck first, before spending months building an ROI model nobody trusts.";
    } else {
      band = "Low";
      summary =
        "Your effort bands suggest friction is currently contained. Keep tracking these three dimensions regularly so a quiet rise in toil, coordination, or plumbing does not turn into an invisible tax.";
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
      "mbdd-tool",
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
    var html = '<div class="tool-field">';
    html +=
      '<p class="tool-field-label" id="label-' +
      field.name +
      '">' +
      escapeHtml(field.label) +
      "</p>";

    if (field.type === "select") {
      html +=
        '<select class="tool-select" name="' +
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
        '<div class="tool-choices" role="radiogroup" aria-labelledby="label-' +
        field.name +
        '">';
      field.options.forEach(function (opt, i) {
        var id = field.name + "-" + i;
        var checked = fieldValue(field.name) === opt.value ? " checked" : "";
        html +=
          '<label class="tool-choice" for="' +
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
      '<div class="tool-step-inner">' +
      '<p class="eyebrow">Step ' +
      (state.stepIndex + 1) +
      "</p>" +
      "<h2 id=\"tool-step-heading\">" +
      escapeHtml(step.title) +
      "</h2>" +
      '<p class="tool-help">' +
      escapeHtml(step.help) +
      "</p>" +
      '<form id="tool-step-form" novalidate>';

    step.fields.forEach(function (field) {
      html += renderField(field);
    });

    html +=
      '<p class="tool-error" id="tool-error" hidden role="alert"></p></form></div>';
    els.stepPanel.innerHTML = html;
    els.stepPanel.hidden = false;
    if (els.results) els.results.hidden = true;
    if (els.nav) els.nav.hidden = false;

    if (els.backBtn) {
      els.backBtn.disabled = state.stepIndex === 0;
    }
    if (els.nextBtn) {
      els.nextBtn.textContent =
        state.stepIndex === STEPS.length - 1 ? "See your results" : "Continue";
    }

    renderProgress();
    var heading = $("#tool-step-heading");
    if (heading) heading.focus({ preventScroll: true });
  }

  function readStepAnswers() {
    var step = STEPS[state.stepIndex];
    var form = $("#tool-step-form");
    var error = $("#tool-error");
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

  function completionHostEl() {
    return els.root && els.root.closest("#ea-tool-host");
  }

  function resultsAreUnlocked() {
    var host = completionHostEl();
    if (host && host.getAttribute("data-results-unlocked") === "1") return true;
    if (window.MBDD_TOOL_RESULTS_UNLOCKED === true) return true;
    return false;
  }

  function fireToolComplete() {
    try {
      var completionHost = completionHostEl();
      if (completionReported || !completionHost) return;
      completionReported = true;
      var completionSeconds =
        completionStartedAt === null
          ? 0
          : Math.max(0, Math.round((Date.now() - completionStartedAt) / 1000));
      completionHost.dispatchEvent(
        new CustomEvent("mbdd:tool-complete", {
          detail: { completion_seconds: completionSeconds }
        })
      );
    } catch (e) {
      // Analytics must not interrupt the tool.
    }
  }

  function hideQuestionUi() {
    if (els.stepPanel) els.stepPanel.hidden = true;
    if (els.nav) els.nav.hidden = true;
    if (els.progress) {
      els.progress.style.width = "100%";
      els.progress.setAttribute("aria-valuenow", String(STEPS.length));
    }
    if (els.progressLabel) {
      els.progressLabel.textContent = "Your results are ready";
    }
  }

  function paintResults() {
    var result = state.result;
    if (!result) return;
    if (els.results) els.results.hidden = false;
    if (els.modeName) els.modeName.textContent = result.mode.label;
    if (els.modeRationale) els.modeRationale.textContent = result.mode.rationale;
    if (els.taxBand) {
      els.taxBand.textContent = result.tax.band;
      els.taxBand.className =
        "result-band result-band-" + result.tax.band.toLowerCase();
    }
    if (els.taxSummary) {
      els.taxSummary.innerHTML =
        "<p>" +
        escapeHtml(result.tax.summary) +
        "</p>" +
        '<div class="tax-bars" aria-label="Innovation Tax band summary">' +
        renderTaxBars(result.tax) +
        "</div>";
    }
    if (els.artefacts) {
      els.artefacts.innerHTML = result.artefacts
        .map(function (a) {
          return "<li>" + escapeHtml(a.name) + "</li>";
        })
        .join("");
    }
    resetResultActions();
    if (els.results) {
      els.results.focus({ preventScroll: true });
      els.results.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }

  function notifyGate(kind) {
    try {
      var host = completionHostEl();
      if (!host) return;
      host.dispatchEvent(
        new CustomEvent("mbdd:tool-gate", {
          detail: {
            kind: kind || "awaiting_unlock",
            answers: Object.assign({}, state.answers),
            stepIndex: state.stepIndex
          }
        })
      );
    } catch (e) {
      /* Host UI must not break the tool. */
    }
  }

  /**
   * Finish the last step. Always records tool_complete first. Shows results
   * only when the host has unlocked them (signed-in session). Otherwise the
   * answers stay with the host for the newsletter confirmation gate.
   */
  function finishTool() {
    state.result = computeResult(state.answers);
    fireToolComplete();
    hideQuestionUi();
    if (resultsAreUnlocked()) {
      paintResults();
      notifyGate("results_shown");
      return;
    }
    if (els.results) els.results.hidden = true;
    notifyGate("awaiting_unlock");
  }

  function renderResults() {
    state.result = computeResult(state.answers);
    hideQuestionUi();
    paintResults();
  }

  function restoreAnswersAndShow(answers, options) {
    var opts = options || {};
    state.answers = Object.assign({}, answers || {});
    state.stepIndex = STEPS.length - 1;
    state.result = computeResult(state.answers);
    if (opts.markComplete) fireToolComplete();
    hideQuestionUi();
    paintResults();
    notifyGate("results_shown");
  }

  function getStateSnapshot() {
    return {
      answers: Object.assign({}, state.answers),
      stepIndex: state.stepIndex,
      result: state.result
    };
  }

  // Results actions: copy and print happen entirely in the browser.
  // Pending answers before unlock are held by the host page in localStorage.
  // Nothing is sent to a server from this script.
  var PRINT_STYLE_ID = "mbdd-tool-print-style";
  var PRINT_CSS =
    "@media print {" +
    "body.mbdd-printing-results * { visibility: hidden !important; }" +
    "body.mbdd-printing-results #tool-results," +
    "body.mbdd-printing-results #tool-results * { visibility: visible !important; }" +
    "body.mbdd-printing-results #tool-results { position: absolute; left: 0; top: 0; width: 100%; padding: 0; border: 0; box-shadow: none; background: #fff; }" +
    "body.mbdd-printing-results #tool-results .result-actions," +
    "body.mbdd-printing-results #tool-results .result-action-status," +
    "body.mbdd-printing-results #tool-results .result-copy-fallback { display: none !important; }" +
    "body.mbdd-printing-results #tool-results .result-block { break-inside: avoid; page-break-inside: avoid; }" +
    "body.mbdd-printing-results #tool-results .tax-bar-fill { -webkit-print-color-adjust: exact; print-color-adjust: exact; }" +
    "}";

  function ensurePrintStyle() {
    if (document.getElementById(PRINT_STYLE_ID)) return;
    var style = document.createElement("style");
    style.id = PRINT_STYLE_ID;
    style.textContent = PRINT_CSS;
    document.head.appendChild(style);
  }

  function optionLabel(fieldName, value) {
    for (var i = 0; i < STEPS.length; i++) {
      var fields = STEPS[i].fields;
      for (var j = 0; j < fields.length; j++) {
        if (fields[j].name !== fieldName) continue;
        var opts = fields[j].options;
        for (var k = 0; k < opts.length; k++) {
          if (opts[k].value === value) return opts[k].label;
        }
      }
    }
    return value || "";
  }

  function buildResultsSummary(answers, result) {
    var a = answers || {};
    var r = result || computeResult(a);
    var lines = [];
    lines.push("Your Mode & Innovation Tax results");
    lines.push("From the Mode & Innovation Tax Tool, Modernisation by Default, Modernisation by Design");
    lines.push("");
    lines.push("Your context");
    lines.push("Sector or organisation type: " + optionLabel("sector", a.sector));
    lines.push("Role: " + optionLabel("role", a.role));
    lines.push("");
    lines.push("Recommended Mode: " + r.mode.label);
    lines.push(r.mode.rationale);
    lines.push("");
    lines.push("Innovation Tax Severity: " + r.tax.band);
    lines.push(r.tax.summary);
    r.tax.dimensions.forEach(function (d) {
      lines.push("- " + d.label + ": " + d.band);
    });
    lines.push("");
    lines.push("Your Top 2 Recommended MbDD Templates");
    r.artefacts.forEach(function (item) {
      lines.push("- " + item.name);
    });
    lines.push("");
    lines.push("Your answers");
    lines.push("- Does your main constraint cross two or more team or ownership boundaries? " + optionLabel("crossBoundary", a.crossBoundary));
    lines.push("- Has protected everyday improvement failed to move an agreed leading indicator across two consecutive quarterly reviews? " + optionLabel("defaultEvidence", a.defaultEvidence));
    lines.push("- Has a step-change in AI, regulation, scale, or M&A invalidated your current assumptions? " + optionLabel("stepChange", a.stepChange));
    lines.push("- If leadership stopped talking about this constraint for six months, would improvement still continue? " + optionLabel("litmus", a.litmus));
    lines.push("- Keep-the-lights-on work and manual toil: " + optionLabel("toilShare", a.toilShare));
    lines.push("- Coordination and navigating dependencies: " + optionLabel("coordinationShare", a.coordinationShare));
    lines.push("- Enabling or plumbing work before direct value delivery: " + optionLabel("enablingShare", a.enablingShare));
    lines.push("");
    lines.push("https://mbddbook.com");
    return lines.join("\n");
  }

  function showActionStatus(message) {
    if (!els.actionStatus) return;
    els.actionStatus.textContent = message;
    els.actionStatus.hidden = !message;
  }

  function resetResultActions() {
    showActionStatus("");
    if (els.copyFallback) els.copyFallback.hidden = true;
    if (els.copyText) els.copyText.value = "";
  }

  function showCopyFallback(text) {
    if (els.copyText) {
      els.copyText.value = text;
    }
    if (els.copyFallback) els.copyFallback.hidden = false;
    if (els.copyText) {
      els.copyText.focus();
      els.copyText.select();
    }
    showActionStatus("Your browser did not allow automatic copying. Select the summary below and copy it.");
  }

  function legacyCopy(text) {
    var area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.top = "-1000px";
    area.style.opacity = "0";
    document.body.appendChild(area);
    var ok = false;
    try {
      area.select();
      ok = document.execCommand && document.execCommand("copy");
    } catch (e) {
      ok = false;
    }
    area.remove();
    return !!ok;
  }

  function copyResultsSummary() {
    if (!state.result) return;
    var text = buildResultsSummary(state.answers, state.result);
    if (navigator.clipboard && navigator.clipboard.writeText && window.isSecureContext !== false) {
      navigator.clipboard.writeText(text).then(
        function () {
          if (els.copyFallback) els.copyFallback.hidden = true;
          showActionStatus("Summary copied. Paste it into your notes or meeting pack.");
        },
        function () {
          if (legacyCopy(text)) {
            showActionStatus("Summary copied. Paste it into your notes or meeting pack.");
          } else {
            showCopyFallback(text);
          }
        }
      );
      return;
    }
    if (legacyCopy(text)) {
      showActionStatus("Summary copied. Paste it into your notes or meeting pack.");
    } else {
      showCopyFallback(text);
    }
  }

  function clearPrintMode() {
    document.body.classList.remove("mbdd-printing-results");
  }

  function printResults() {
    if (!state.result || !els.results || els.results.hidden) return;
    ensurePrintStyle();
    document.body.classList.add("mbdd-printing-results");
    window.addEventListener("afterprint", clearPrintMode, { once: true });
    try {
      window.print();
      showActionStatus("In the print window, choose Save as PDF to keep a copy of your results.");
    } catch (e) {
      clearPrintMode();
      showActionStatus("Printing is not available in this browser. Use Copy summary instead.");
    }
  }

  function resetTool() {
    completionStartedAt = null;
    completionReported = false;
    state.stepIndex = 0;
    state.answers = {};
    state.result = null;
    resetResultActions();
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
    ["click", "input", "change", "keydown"].forEach(function (type) {
      els.root.addEventListener(type, function () {
        if (completionStartedAt === null && !completionReported) {
          completionStartedAt = Date.now();
        }
      }, true);
    });
    if (els.nextBtn) {
      els.nextBtn.addEventListener("click", function () {
        if (!readStepAnswers()) return;
        if (state.stepIndex >= STEPS.length - 1) {
          finishTool();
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
    if (els.copyBtn) els.copyBtn.addEventListener("click", copyResultsSummary);
    if (els.printBtn) els.printBtn.addEventListener("click", printResults);
    if (els.resetBtn) els.resetBtn.addEventListener("click", resetTool);
    if (els.rerunBtn) els.rerunBtn.addEventListener("click", resetTool);

    document.addEventListener("keydown", function (event) {
      if (event.key !== "Enter") return;
      if (!els.stepPanel || els.stepPanel.hidden) return;
      var target = event.target;
      if (target && target.tagName === "TEXTAREA") return;
      if (target && target.tagName === "SELECT") return;
      event.preventDefault();
      if (els.nextBtn) els.nextBtn.click();
    });
  }

  // Expose for verification, host gating, and browser console checks.
  window.MBDD_DIAGNOSTIC = {
    recommendMode: recommendMode,
    assessInnovationTax: assessInnovationTax,
    computeResult: computeResult,
    buildTags: buildTags,
    buildResultsSummary: buildResultsSummary,
    restoreAnswersAndShow: restoreAnswersAndShow,
    showResults: renderResults,
    resetTool: resetTool,
    getStateSnapshot: getStateSnapshot,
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
