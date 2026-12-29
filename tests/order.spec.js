// @ts-check
const { test, expect } = require("@playwright/test");
const path = require("path");
const fs = require("fs");

/**
 * Serve the site with optional store-link overrides by intercepting
 * js/store-links.js. Empty URLs keep Order now disabled; set URLs to assert
 * the active link + purchase analytics path.
 */
async function gotoHomeWithStoreLinks(page, links) {
  const storePath = path.join(__dirname, "..", "js", "store-links.js");
  const original = fs.readFileSync(storePath, "utf8");
  const kindle = links.kindle == null ? "" : String(links.kindle);
  const paperback = links.paperback == null ? "" : String(links.paperback);
  const hardcover = links.hardcover == null ? "" : String(links.hardcover);
  const body = original
    .replace(/kindle:\s*"[^"]*"/, 'kindle: "' + kindle + '"')
    .replace(/paperback:\s*"[^"]*"/, 'paperback: "' + paperback + '"')
    .replace(/hardcover:\s*"[^"]*"/, 'hardcover: "' + hardcover + '"');

  await page.route("**/js/store-links.js", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/javascript",
      body: body
    });
  });

  await page.goto("/");
}

async function dataLayerEvents(page, name) {
  return page.evaluate((eventName) => {
    return (window.dataLayer || [])
      .filter((entry) => entry[0] === "event" && entry[1] === eventName)
      .map((entry) => entry[2] || {});
  }, name);
}

test.describe("Order now buttons", () => {
  test("inactive by default: visible, disabled, and no purchase analytics", async ({
    page
  }) => {
    await page.route(/google(tagmanager|-analytics)?\.com/, async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/javascript",
        body: "/* blocked */"
      });
    });

    await gotoHomeWithStoreLinks(page, {
      kindle: "",
      paperback: "",
      hardcover: ""
    });

    await page.click("#mbdd-consent-accept");

    const hero = page.locator('[data-mbdd-order="hero"]');
    const kindle = page.locator('[data-mbdd-order="kindle"]');
    const paperback = page.locator('[data-mbdd-order="paperback"]');
    const hardcover = page.locator('[data-mbdd-order="hardcover"]');

    await expect(page.locator("#order")).toBeVisible();
    await expect(hero).toBeVisible();
    await expect(kindle).toBeVisible();
    await expect(paperback).toBeVisible();
    await expect(hardcover).toBeVisible();

    for (const control of [hero, kindle, paperback, hardcover]) {
      await expect(control).toBeDisabled();
      await expect(control).toHaveAttribute("aria-disabled", "true");
      await expect(control).toHaveText(/Order now/);
    }

    await kindle.click({ force: true });
    await page.waitForTimeout(150);
    expect(await dataLayerEvents(page, "book_purchase_click")).toHaveLength(0);
  });

  test("active when store URLs are set: links, purchase analytics, hero to #order", async ({
    page,
    context
  }) => {
    await page.route(/google(tagmanager|-analytics)?\.com/, async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/javascript",
        body: "/* blocked */"
      });
    });

    await gotoHomeWithStoreLinks(page, {
      kindle: "https://example.com/kindle-mbdd",
      paperback: "https://example.com/paperback-mbdd",
      hardcover: ""
    });

    await page.click("#mbdd-consent-accept");
    await page.waitForTimeout(150);

    const hero = page.locator('[data-mbdd-order="hero"]');
    const kindle = page.locator('[data-mbdd-order="kindle"]');
    const paperback = page.locator('[data-mbdd-order="paperback"]');
    const hardcover = page.locator('[data-mbdd-order="hardcover"]');

    await expect(hero).toHaveAttribute("href", "#order");
    await expect(hero).not.toHaveAttribute("data-mbdd-purchase", /.*/);

    await expect(kindle).toHaveAttribute("href", "https://example.com/kindle-mbdd");
    await expect(kindle).toHaveAttribute("data-mbdd-purchase", "");
    await expect(kindle).toHaveAttribute("target", "_blank");

    await expect(paperback).toHaveAttribute(
      "href",
      "https://example.com/paperback-mbdd"
    );
    await expect(paperback).toHaveAttribute("data-mbdd-purchase", "");

    await expect(hardcover).toBeDisabled();
    await expect(hardcover).toHaveAttribute("aria-disabled", "true");

    const [popup] = await Promise.all([
      context.waitForEvent("page"),
      kindle.click()
    ]);
    await expect(popup).toHaveURL("https://example.com/kindle-mbdd");
    await popup.close();
    await page.waitForTimeout(150);

    const purchaseEvents = await dataLayerEvents(page, "book_purchase_click");
    expect(purchaseEvents.length).toBeGreaterThan(0);
    expect(purchaseEvents[0].resource_type).toBe("purchase_link");
    // External destinations are origin-only (path stripped) by sanitizeDestination.
    expect(purchaseEvents[0].destination_path).toBe("https://example.com/");

    const beforeHero = (await dataLayerEvents(page, "book_purchase_click")).length;
    await hero.click();
    await page.waitForTimeout(150);
    const afterHero = (await dataLayerEvents(page, "book_purchase_click")).length;
    expect(afterHero).toBe(beforeHero);
    await expect(page.locator("#order")).toBeInViewport();
  });

  test("publication date copy uses 1 January 2027, not February", async ({
    page
  }) => {
    await page.goto("/");
    const body = await page.locator("body").innerText();
    expect(body).toContain("1 January 2027");
    expect(body).not.toContain("1 February 2027");
    expect(body).not.toContain("Purchase links will be published");
    expect(body).not.toContain("before the book launches");
  });

  test("formats section shows ISBNs and Order now without book prices", async ({
    page
  }) => {
    await page.goto("/");
    const order = page.locator("#order");
    await expect(order).toBeVisible();

    await expect(order.getByText("Kindle eBook", { exact: true })).toBeVisible();
    await expect(
      order.getByText("Paperback (6\" x 9\" Standard Colour)", { exact: true })
    ).toBeVisible();
    await expect(
      order.getByText("Hardcover (6\" x 9\" Premium Colour)", { exact: true })
    ).toBeVisible();

    await expect(
      order.getByText("ISBN 978-1-0657184-2-0", { exact: true })
    ).toBeVisible();
    await expect(
      order.getByText("ISBN 978-1-0657184-0-6", { exact: true })
    ).toBeVisible();
    await expect(
      order.getByText("ISBN 978-1-0657184-1-3", { exact: true })
    ).toBeVisible();

    const orderText = await order.innerText();
    expect(orderText).not.toMatch(/Price/i);
    expect(orderText).not.toContain("£");
    expect(orderText).not.toContain("$");
    expect(orderText).not.toContain("8.99");
    expect(orderText).not.toContain("9.99");
    expect(orderText).not.toContain("18.99");
    expect(orderText).not.toContain("24.99");
    expect(orderText).not.toContain("32.99");
    expect(orderText).not.toContain("42.99");

    await expect(order.locator('[data-mbdd-order="kindle"]')).toHaveText(
      /Order now/
    );
    await expect(order.locator('[data-mbdd-order="paperback"]')).toHaveText(
      /Order now/
    );
    await expect(order.locator('[data-mbdd-order="hardcover"]')).toHaveText(
      /Order now/
    );

    const html = await page.content();
    expect(html).not.toContain('"price"');
    expect(html).not.toContain("priceCurrency");
    expect(html).not.toContain('"@type": "Offer"');
  });
});
