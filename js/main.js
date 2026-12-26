(function () {
  "use strict";

  applySiteContact();

  var header = document.querySelector(".site-header");
  var toggle = document.querySelector(".nav-toggle");
  var navList = document.querySelector(".nav-list");

  function onScroll() {
    if (!header) return;
    header.classList.toggle("is-scrolled", window.scrollY > 8);
  }

  window.addEventListener("scroll", onScroll, { passive: true });
  onScroll();

  if (toggle && navList) {
    toggle.addEventListener("click", function () {
      var open = navList.classList.toggle("is-open");
      toggle.setAttribute("aria-expanded", open ? "true" : "false");
      toggle.setAttribute("aria-label", open ? "Close menu" : "Open menu");
    });

    navList.querySelectorAll("a").forEach(function (link) {
      link.addEventListener("click", function () {
        navList.classList.remove("is-open");
        toggle.setAttribute("aria-expanded", "false");
        toggle.setAttribute("aria-label", "Open menu");
      });
    });
  }

  document.querySelectorAll("[data-year]").forEach(function (el) {
    el.textContent = String(new Date().getFullYear());
  });

  var reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  var reveals = document.querySelectorAll(".reveal");

  if (reduceMotion || !("IntersectionObserver" in window)) {
    reveals.forEach(function (el) {
      el.classList.add("is-visible");
    });
    return;
  }

  var observer = new IntersectionObserver(
    function (entries) {
      entries.forEach(function (entry) {
        if (entry.isIntersecting) {
          entry.target.classList.add("is-visible");
          observer.unobserve(entry.target);
        }
      });
    },
    { rootMargin: "0px 0px -8% 0px", threshold: 0.12 }
  );

  reveals.forEach(function (el) {
    observer.observe(el);
  });

  /**
   * Apply window.MBDD_SITE_CONTACT.EMAIL to labelled contact nodes.
   * Use data-mbdd-email for visible text, data-mbdd-mailto for mailto hrefs
   * (optional data-mbdd-subject), and data-mbdd-email-label for button copy
   * like "Email hello@...".
   */
  function applySiteContact() {
    var cfg = window.MBDD_SITE_CONTACT || {};
    var email = String(cfg.EMAIL || "").trim();
    if (!email) return;

    document.querySelectorAll("[data-mbdd-email]").forEach(function (el) {
      el.textContent = email;
    });

    document.querySelectorAll("[data-mbdd-mailto]").forEach(function (el) {
      var subject = el.getAttribute("data-mbdd-subject");
      var href = "mailto:" + email;
      if (subject) {
        href += "?subject=" + encodeURIComponent(subject);
      }
      el.setAttribute("href", href);
      if (el.hasAttribute("data-mbdd-email")) {
        el.textContent = email;
      }
    });

    document.querySelectorAll("[data-mbdd-email-label]").forEach(function (el) {
      var prefix = el.getAttribute("data-mbdd-email-label") || "Email ";
      el.textContent = prefix + email;
    });
  }
})();
