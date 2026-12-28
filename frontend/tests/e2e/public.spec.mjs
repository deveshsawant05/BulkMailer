import { expect, test } from "@playwright/test";

test.beforeEach(async ({ context, baseURL }) => {
  await context.route("**/*", (route) => {
    const url = new URL(route.request().url());
    return url.origin === baseURL ? route.continue() : route.abort();
  });
});

for (const [route, content] of [
  ["/", /BulkMailer|Bulk Mailer/i],
  ["/auth/login", /welcome back/i],
  ["/auth/signup", /create an account|sign up/i],
  ["/auth/forgot-password", /forgot password|reset password/i],
  ["/privacy-policy", /privacy policy/i],
  ["/terms-of-service", /terms of service/i],
]) {
  test(`public page ${route} renders product content`, async ({ page }) => {
    const response = await page.goto(route);
    expect(response.status()).toBe(200);
    await expect(page.locator("body")).toContainText(content);
    await expect(page.locator("body")).not.toContainText(
      /application error|this page could not be found/i,
    );
  });
}

for (const route of [
  "/dashboard",
  "/dashboard/analytics",
  "/campaigns",
  "/campaigns/create",
  "/campaigns/00000000-0000-4000-8000-000000000000",
  "/templates",
  "/templates/new",
  "/settings",
  "/api/auth/gmail",
  "/api/auth/gmail/callback",
]) {
  test(`signed-out ${route} redirects to login`, async ({ request, baseURL }) => {
    const response = await request.get(route, { maxRedirects: 0 });
    expect(response.status()).toBe(307);
    expect(new URL(response.headers().location, baseURL).pathname).toBe("/auth/login");
  });
}

test("the public stylesheet, font, logos and favicon are served", async ({ request }) => {
  const page = await request.get("/");
  const html = await page.text();
  const css = html.match(/\/_next\/static\/[^" ]+?\.css/)?.[0];
  const font = html.match(/\/_next\/static\/[^" ]+?\.woff2/)?.[0];
  expect(css).toBeTruthy();
  expect(font).toBeTruthy();
  for (const asset of [css, font, "/BulkMailer.svg", "/google.svg", "/favicon.ico"]) {
    const response = await request.get(asset);
    expect(response.status(), asset).toBe(200);
    expect((await response.body()).length, asset).toBeGreaterThan(0);
  }
});

test("login and signup support labelled fields and keyboard focus", async ({ page }) => {
  await page.goto("/auth/login");
  const email = page.getByLabel("Email", { exact: true });
  await expect(email).toBeVisible();
  await expect(page.getByLabel("Password", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: /login|log in/i }).first()).toBeVisible();
  await email.focus();
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Tab");
  await expect(email).toBeFocused();
  expect(
    await email.evaluate((field) => {
      const style = getComputedStyle(field);
      return (
        (style.outlineStyle !== "none" && parseFloat(style.outlineWidth) > 0) ||
        style.boxShadow !== "none"
      );
    }),
  ).toBe(true);
  await page.getByRole("link", { name: /sign up/i }).click();
  await expect(page).toHaveURL(/\/auth\/signup$/);
  await expect(page.getByLabel("Full Name", { exact: true })).toBeVisible();
  await expect(page.getByLabel("Confirm Password", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: /sign up|create account/i }).first()).toBeVisible();
});

test("landing content fits desktop and mobile viewports", async ({ page }) => {
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 850 });
    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width + 1,
    );
  }
});
