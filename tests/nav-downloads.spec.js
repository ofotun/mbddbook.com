// @ts-check
const { test, expect } = require("@playwright/test");

async function dismissConsent(page) {
  const accept = page.locator("#mbdd-consent-accept");
  if (await accept.isVisible()) {
    await accept.click();
  }
}

test.describe("Resources menu hover bridge", () => {
  test.beforeEach(async ({ page }, testInfo) => {
    test.skip(
      testInfo.project.name !== "Desktop Chrome",
      "Hover gap only applies on desktop layout"
    );
  });

  test("menu stays open while the pointer crosses from the trigger into the items", async ({
    page
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/");
    await dismissConsent(page);

    const item = page.locator(".nav-item--has-submenu").first();
    const toggle = page.locator("#nav-resources-toggle");
    const menu = page.locator("#nav-resources-menu");
    const firstLink = menu.locator("a").first();

    await toggle.hover();
    await expect(item).toHaveClass(/is-open/);
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await expect(menu).toBeVisible();

    const toggleBox = await toggle.boundingBox();
    const linkBox = await firstLink.boundingBox();
    expect(toggleBox).toBeTruthy();
    expect(linkBox).toBeTruthy();

    const x = toggleBox.x + toggleBox.width / 2;
    const gapY = toggleBox.y + toggleBox.height + 8;
    await page.mouse.move(x, gapY);
    await page.waitForTimeout(50);
    await expect(item).toHaveClass(/is-open/);
    await expect(menu).toBeVisible();

    await page.mouse.move(
      linkBox.x + linkBox.width / 2,
      linkBox.y + linkBox.height / 2
    );
    await expect(item).toHaveClass(/is-open/);
    await expect(firstLink).toBeVisible();
  });

  test("Escape still closes the Resources menu after hover open", async ({
    page
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/");
    await dismissConsent(page);

    const toggle = page.locator("#nav-resources-toggle");
    const item = page.locator(".nav-item--has-submenu").first();

    await toggle.hover();
    await expect(item).toHaveClass(/is-open/);
    await toggle.focus();
    await page.keyboard.press("Escape");
    await expect(item).not.toHaveClass(/is-open/);
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
  });
});

test.describe("Downloads signed-in layout", () => {
  test("Sign out is separated from the download buttons", async ({ page }) => {
    await page.goto("/downloads/");
    await dismissConsent(page);

    await page.evaluate(() => {
      const guest = document.getElementById("ea-guest");
      const member = document.getElementById("ea-member");
      const email = document.getElementById("ea-member-email");
      if (guest) guest.hidden = true;
      if (member) member.hidden = false;
      if (email) email.textContent = "reader@example.com";
    });

    const logout = page.locator("#ea-logout");
    const zip = page.locator("#ea-download-sample-templates");
    const pdf = page.locator("#ea-download-book-preview");

    await expect(logout).toBeVisible();
    await expect(page.locator(".download-sign-out #ea-logout")).toHaveCount(1);
    await expect(
      page.locator("#ea-download-sample-templates").locator("..").locator("#ea-logout")
    ).toHaveCount(0);

    const logoutBox = await logout.boundingBox();
    const zipBox = await zip.boundingBox();
    const pdfBox = await pdf.boundingBox();
    expect(logoutBox).toBeTruthy();
    expect(zipBox).toBeTruthy();
    expect(pdfBox).toBeTruthy();

    expect(logoutBox.y).toBeGreaterThan(zipBox.y + zipBox.height + 8);
    expect(Math.abs(logoutBox.y - zipBox.y)).toBeGreaterThan(24);
  });
});
