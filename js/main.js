(function () {
  "use strict";

  applySiteContact();
  applyStoreLinks();

  var header = document.querySelector(".site-header");
  var toggle = document.querySelector(".nav-toggle");
  var navList = document.querySelector(".nav-list");

  function onScroll() {
    if (!header) return;
    header.classList.toggle("is-scrolled", window.scrollY > 8);
  }

  window.addEventListener("scroll", onScroll, { passive: true });
  onScroll();

  function closeMobileNav() {
    if (!toggle || !navList) return;
    navList.classList.remove("is-open");
    toggle.setAttribute("aria-expanded", "false");
    toggle.setAttribute("aria-label", "Open menu");
  }

  function isSubmenuOpen(item) {
    return Boolean(item && item.classList.contains("is-open"));
  }

  var resourcesMenuLastOpenedAt = 0;
  var RESOURCES_MENU_DEDUPE_MS = 1500;

  function trackResourcesMenuOpen() {
    var now = Date.now();
    if (now - resourcesMenuLastOpenedAt < RESOURCES_MENU_DEDUPE_MS) return;
    resourcesMenuLastOpenedAt = now;
    if (typeof window.mbddTrack === "function") {
      window.mbddTrack("resources_menu_open", {});
    }
  }

  function setSubmenuOpen(item, open) {
    if (!item) return;
    var wasOpen = isSubmenuOpen(item);
    var btn = item.querySelector(".nav-submenu-toggle");
    item.classList.toggle("is-open", open);
    if (btn) btn.setAttribute("aria-expanded", open ? "true" : "false");
    if (open && !wasOpen) trackResourcesMenuOpen();
  }

  function closeAllSubmenus() {
    document.querySelectorAll(".nav-item--has-submenu").forEach(function (item) {
      setSubmenuOpen(item, false);
    });
  }

  if (toggle && navList) {
    toggle.addEventListener("click", function () {
      var open = navList.classList.toggle("is-open");
      toggle.setAttribute("aria-expanded", open ? "true" : "false");
      toggle.setAttribute("aria-label", open ? "Close menu" : "Open menu");
      if (!open) closeAllSubmenus();
      if (open && typeof window.mbddTrack === "function") {
        window.mbddTrack("navigation_click", { placement: "mobile_menu_toggle" });
      }
    });

    navList.querySelectorAll("a").forEach(function (link) {
      link.addEventListener("click", function () {
        closeAllSubmenus();
        closeMobileNav();
      });
    });
  }

  function desktopHoverMenus() {
    return window.matchMedia("(min-width: 52.01rem)").matches;
  }

  document.querySelectorAll(".nav-item--has-submenu").forEach(function (item) {
    var btn = item.querySelector(".nav-submenu-toggle");
    if (!btn) return;
    var closeTimer = null;

    function cancelCloseTimer() {
      if (closeTimer) {
        clearTimeout(closeTimer);
        closeTimer = null;
      }
    }

    btn.addEventListener("click", function (event) {
      event.preventDefault();
      cancelCloseTimer();
      /* Desktop mouse click while hover already opened the menu: keep it open.
         Keyboard activation uses detail === 0 and can still toggle closed. */
      if (desktopHoverMenus() && isSubmenuOpen(item) && event.detail > 0) {
        return;
      }
      var willOpen = !isSubmenuOpen(item);
      document.querySelectorAll(".nav-item--has-submenu").forEach(function (other) {
        if (other !== item) setSubmenuOpen(other, false);
      });
      setSubmenuOpen(item, willOpen);
    });

    item.addEventListener("mouseenter", function () {
      if (!desktopHoverMenus()) return;
      cancelCloseTimer();
      document.querySelectorAll(".nav-item--has-submenu").forEach(function (other) {
        if (other !== item) setSubmenuOpen(other, false);
      });
      setSubmenuOpen(item, true);
    });

    item.addEventListener("mouseleave", function () {
      if (!desktopHoverMenus()) return;
      cancelCloseTimer();
      /* Short delay covers the visual gap between the trigger and menu. */
      closeTimer = setTimeout(function () {
        closeTimer = null;
        setSubmenuOpen(item, false);
      }, 180);
    });

    item.addEventListener("focusout", function () {
      requestAnimationFrame(function () {
        if (!item.contains(document.activeElement)) {
          setSubmenuOpen(item, false);
        }
      });
    });

    btn.addEventListener("keydown", function (event) {
      if (event.key === "Escape") {
        if (!isSubmenuOpen(item)) return;
        event.preventDefault();
        event.stopPropagation();
        cancelCloseTimer();
        setSubmenuOpen(item, false);
        btn.focus();
      }
      if (event.key === "ArrowDown") {
        event.preventDefault();
        cancelCloseTimer();
        document.querySelectorAll(".nav-item--has-submenu").forEach(function (other) {
          if (other !== item) setSubmenuOpen(other, false);
        });
        setSubmenuOpen(item, true);
        var first = item.querySelector(".nav-submenu a");
        if (first) first.focus();
      }
    });

    item.querySelectorAll(".nav-submenu a").forEach(function (link) {
      link.addEventListener("keydown", function (event) {
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          cancelCloseTimer();
          setSubmenuOpen(item, false);
          btn.focus();
        }
      });
    });
  });

  document.addEventListener("click", function (event) {
    var target = event.target;
    if (!(target instanceof Element)) return;
    if (target.closest(".nav-item--has-submenu")) return;
    closeAllSubmenus();
  });

  document.addEventListener("keydown", function (event) {
    if (event.key !== "Escape") return;
    var openItem = document.querySelector(".nav-item--has-submenu.is-open");
    if (openItem) {
      var openBtn = openItem.querySelector(".nav-submenu-toggle");
      setSubmenuOpen(openItem, false);
      if (openBtn && openItem.contains(document.activeElement)) {
        openBtn.focus();
      }
      event.preventDefault();
      return;
    }
    closeMobileNav();
  });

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

  /**
   * Upgrade [data-mbdd-order] controls from js/store-links.js.
   * Format keys (kindle, paperback, hardcover): empty URL keeps a disabled
   * button; a URL becomes an active link with data-mbdd-purchase.
   * Hero key: disabled until any format URL exists, then links to #order
   * (section jump only; no purchase analytics).
   */
  function applyStoreLinks() {
    var cfg = window.MBDD_STORE_LINKS || {};
    var formatKeys = ["kindle", "paperback", "hardcover"];
    var hasAnyStoreUrl = formatKeys.some(function (key) {
      return Boolean(String(cfg[key] || "").trim());
    });

    document.querySelectorAll("[data-mbdd-order]").forEach(function (el) {
      var key = el.getAttribute("data-mbdd-order");
      if (!key) return;

      if (key === "hero") {
        if (!hasAnyStoreUrl) return;
        replaceOrderControl(el, {
          href: "#order",
          purchase: false,
          orderKey: "hero"
        });
        return;
      }

      var url = String(cfg[key] || "").trim();
      if (!url) return;
      replaceOrderControl(el, {
        href: url,
        purchase: true,
        orderKey: key,
        external: true
      });
    });
  }

  function replaceOrderControl(el, opts) {
    var a = document.createElement("a");
    a.className = el.className;
    a.textContent = (el.textContent || "Order now").trim() || "Order now";
    a.href = opts.href;
    a.setAttribute("data-mbdd-order", opts.orderKey);
    if (opts.purchase) {
      a.setAttribute("data-mbdd-purchase", "");
    }
    if (opts.external) {
      a.target = "_blank";
      a.rel = "noopener noreferrer";
    }
    el.replaceWith(a);
  }
})();
