// @ts-check
const { test, expect } = require("@playwright/test");

/**
 * Intercepts every request to Google's analytics/tag-manager domains so the
 * test suite never contacts Google, and records every URL requested so tests
 * can assert on when (and whether) a request was attempted. The gtag.js
 * script request itself is fulfilled with an empty stub (our own
 * js/analytics-consent.js already defines window.gtag/window.dataLayer
 * before this request is made, so every gtag() call - consent, config,
 * event - is already recorded in window.dataLayer regardless of whether the
 * real script ever loads).
 */
async function blockGoogle(page) {
  const requests = [];
  await page.route(/google(tagmanager|-analytics)?\.com/, async (route) => {
    requests.push(route.request().url());
    await route.fulfill({
      status: 200,
      contentType: "application/javascript",
      body: "/* blocked by test: no real request reaches Google */"
    });
  });
  return requests;
}

async function dataLayerEvents(page, name) {
  return page.evaluate((eventName) => {
    return (window.dataLayer || [])
      .filter((entry) => entry[0] === "event" && entry[1] === eventName)
      .map((entry) => entry[2] || {});
  }, name);
}

async function gaCookies(context) {
  const cookies = await context.cookies();
  return cookies.filter((c) => c.name.startsWith("_ga"));
}

/** On narrow (mobile) layouts the nav list, including the Resources toggle
 * and the "Get the downloads" CTA, is hidden until the hamburger menu
 * is opened. */
async function openMobileNavIfNeeded(page) {
  const toggle = page.locator(".nav-toggle");
  if (await toggle.isVisible()) {
    await toggle.click();
  }
}

/**
 * Clicking a same-page link that navigates (e.g. to /tool/) fires our click
 * handler synchronously, but the subsequent page navigation clears
 * window.dataLayer before Playwright can read it back out. Clicking and
 * reading dataLayer inside one page.evaluate() call captures the handler's
 * synchronous pushes before the browser's default navigation takes effect.
 */
async function clickAndReadEvents(page, selector, eventName) {
  return page.evaluate(
    ({ sel, name }) => {
      const el = document.querySelector(sel);
      el.click();
      return (window.dataLayer || [])
        .filter((entry) => entry[0] === "event" && entry[1] === name)
        .map((entry) => entry[2] || {});
    },
    { sel: selector, name: eventName }
  );
}

test.describe("Analytics consent and event tracking", () => {
  test("no Google request is made before any consent decision", async ({ page }) => {
    const requests = await blockGoogle(page);
    await page.goto("/");
    await expect(page.locator("#mbdd-consent-banner")).toBeVisible();
    await page.waitForTimeout(400);
    expect(requests.length).toBe(0);
    expect(await gaCookies(page.context())).toHaveLength(0);
  });

  test("Reject keeps analytics off, including after reload", async ({ page }) => {
    const requests = await blockGoogle(page);
    await page.goto("/");
    await page.click("#mbdd-consent-reject");
    await expect(page.locator("#mbdd-consent-banner")).toBeHidden();
    expect(requests.length).toBe(0);
    expect(await gaCookies(page.context())).toHaveLength(0);

    await page.reload();
    await expect(page.locator("#mbdd-consent-banner")).toBeHidden();
    await page.waitForTimeout(300);
    expect(requests.length).toBe(0);
    expect(await gaCookies(page.context())).toHaveLength(0);
  });

  test("Accept loads gtag once and sends exactly one sanitised page_view", async ({ page }) => {
    const requests = await blockGoogle(page);
    await page.goto("/");
    await page.click("#mbdd-consent-accept");
    await expect(page.locator("#mbdd-consent-banner")).toBeHidden();
    await page.waitForTimeout(300);

    const scriptRequests = requests.filter((u) => u.includes("gtag/js"));
    expect(scriptRequests).toHaveLength(1);

    const pageViews = await dataLayerEvents(page, "page_view");
    expect(pageViews).toHaveLength(1);
    expect(pageViews[0].page_location).not.toContain("?");
    expect(pageViews[0].page_location).not.toContain("#");
  });

  test("the consent banner can be reopened from the footer, and newsletter consent is unaffected", async ({
    page
  }) => {
    await blockGoogle(page);
    await page.goto("/downloads/");
    await page.click("#mbdd-consent-reject");
    await expect(page.locator("#mbdd-consent-banner")).toBeHidden();

    await expect(page.locator("#ea-access-consent")).not.toBeChecked();

    await page.click("[data-mbdd-consent-manage]");
    await expect(page.locator("#mbdd-consent-banner")).toBeVisible();

    await expect(page.locator("#ea-access-consent")).not.toBeChecked();
  });

  test("withdrawing consent after acceptance stops further events and clears GA cookies", async ({
    page,
    context
  }) => {
    await blockGoogle(page);
    await page.goto("/author/");
    await page.click("#mbdd-consent-accept");
    await page.waitForTimeout(200);

    // Simulate a GA cookie having been set by the (blocked) real gtag.js
    // (GA always sets its cookies scoped to the whole site, path "/").
    await context.addCookies([
      { name: "_ga", value: "test-value", domain: "127.0.0.1", path: "/" }
    ]);
    expect(await gaCookies(context)).toHaveLength(1);

    await page.click("[data-mbdd-consent-manage]");
    await expect(page.locator("#mbdd-consent-banner")).toBeVisible();
    await page.click("#mbdd-consent-reject");
    await expect(page.locator("#mbdd-consent-banner")).toBeHidden();

    expect(await gaCookies(context)).toHaveLength(0);

    const beforeClickEventCount = (await dataLayerEvents(page, "cross_site_click")).length;
    const [popup] = await Promise.all([
      context.waitForEvent("page"),
      page.locator('a[href="https://bisonel.com"]').first().click()
    ]);
    await popup.close();
    await page.waitForTimeout(200);
    const afterClickEventCount = (await dataLayerEvents(page, "cross_site_click")).length;
    expect(afterClickEventCount).toBe(beforeClickEventCount);
  });

  test("a sign-in hash token never reaches Google, regardless of script order", async ({ page }) => {
    const requests = await blockGoogle(page);
    await page.goto("/tool/#access_token=super-secret-token-xyz");
    await page.click("#mbdd-consent-accept");
    await page.waitForTimeout(300);

    for (const url of requests) {
      expect(url).not.toContain("super-secret-token-xyz");
    }
    const pageViews = await dataLayerEvents(page, "page_view");
    for (const params of pageViews) {
      expect(JSON.stringify(params)).not.toContain("super-secret-token-xyz");
    }
    // The existing sign-in client still captures and clears the hash itself.
    await expect(page).toHaveURL(/^(?!.*access_token).*$/);
  });

  test("the 404 page fires page_view and page_not_found once accepted", async ({ page }) => {
    await blockGoogle(page);
    await page.goto("/404.html");
    await page.click("#mbdd-consent-accept");
    await page.waitForTimeout(300);
    expect(await dataLayerEvents(page, "page_view")).toHaveLength(1);
    expect(await dataLayerEvents(page, "page_not_found")).toHaveLength(1);
  });

  test("cross_site_click fires with a sanitised destination and enquiry_type once accepted", async ({
    page,
    context
  }) => {
    await blockGoogle(page);
    await page.goto("/author/");
    await page.click("#mbdd-consent-accept");
    await page.waitForTimeout(200);

    const [popup] = await Promise.all([
      context.waitForEvent("page"),
      page.locator('a[href="https://bisonel.com"]').first().click()
    ]);
    await popup.close();
    await page.waitForTimeout(200);

    const events = await dataLayerEvents(page, "cross_site_click");
    expect(events.length).toBeGreaterThan(0);
    expect(events[0].enquiry_type).toBe("consulting");
    expect(events[0].destination_path).not.toContain("?");
    expect(events[0].destination_path).not.toContain("#");
  });

  test("book_resource_click fires for links to /downloads/ outside the Resources menu", async ({ page }) => {
    await blockGoogle(page);
    await page.goto("/");
    await page.click("#mbdd-consent-accept");
    await page.waitForTimeout(200);
    await openMobileNavIfNeeded(page);

    const events = await clickAndReadEvents(
      page,
      'a.nav-cta[href="downloads/#subscribe"]',
      "book_resource_click"
    );
    expect(events.length).toBeGreaterThan(0);
    expect(events[0].resource_type).toBe("downloads");
  });

  test("resources_menu_select fires for links inside the Resources menu, not book_resource_click", async ({
    page
  }) => {
    await blockGoogle(page);
    await page.goto("/");
    await page.click("#mbdd-consent-accept");
    await page.waitForTimeout(200);
    await openMobileNavIfNeeded(page);

    await page.locator("#nav-resources-toggle").click();
    await expect(page.locator("#nav-resources-menu")).toBeVisible();

    const result = await page.evaluate(() => {
      document.querySelector('#nav-resources-menu a[href="tool/"]').click();
      const events = (window.dataLayer || []).filter((e) => e[0] === "event");
      return {
        select: events.filter((e) => e[1] === "resources_menu_select").length,
        bookResource: events.filter((e) => e[1] === "book_resource_click").length
      };
    });
    expect(result.select).toBeGreaterThan(0);
    expect(result.bookResource).toBe(0);
  });

  test("scroll_depth fires at 25% once the page is scrolled", async ({ page }) => {
    await blockGoogle(page);
    await page.goto("/");
    await page.click("#mbdd-consent-accept");
    await page.waitForTimeout(200);

    await page.evaluate(() => {
      window.scrollTo(0, document.documentElement.scrollHeight * 0.3);
      window.dispatchEvent(new Event("scroll"));
    });
    await page.waitForTimeout(600);

    const events = await dataLayerEvents(page, "scroll_depth");
    expect(events.some((e) => e.percent_scrolled === 25)).toBe(true);
  });
});
