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

test("the interface renders Montserrat glyphs", async ({ page, context }) => {
  await page.goto("/auth/login");
  await page.evaluate(() => document.fonts.ready);
  const session = await context.newCDPSession(page);
  await session.send("DOM.enable");
  await session.send("CSS.enable");
  const { root } = await session.send("DOM.getDocument");
  const { nodeId } = await session.send("DOM.querySelector", {
    nodeId: root.nodeId,
    selector: "#auth-heading",
  });
  const { fonts } = await session.send("CSS.getPlatformFontsForNode", { nodeId });
  expect(fonts.some((font) => /^Montserrat/.test(font.familyName) && font.glyphCount > 0)).toBe(
    true,
  );
});

test("login and signup support labelled fields and keyboard focus", async ({ page }) => {
  await page.goto("/auth/login");
  const email = page.getByLabel("Email address", { exact: true });
  await expect(email).toBeVisible();
  await expect(email).toHaveAttribute("autocomplete", "username");
  const password = page.getByLabel("Password", { exact: true });
  await expect(password).toHaveAttribute("autocomplete", "current-password");
  await expect(page.getByRole("button", { name: "Sign in", exact: true })).toBeVisible();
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
  await password.fill("visibly safe fixture");
  await page.getByRole("button", { name: "Show password" }).click();
  await expect(password).toHaveAttribute("type", "text");
  await page.getByRole("button", { name: "Hide password" }).click();
  await expect(password).toHaveAttribute("type", "password");
  await expect(page.getByRole("button", { name: "Continue with Google" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Sign in with an email code" })).toHaveCount(0);
  await page.getByRole("link", { name: "Create an account" }).click();
  await expect(page).toHaveURL(/\/auth\/signup$/);
  await expect(page.getByLabel("First name", { exact: true })).toHaveAttribute(
    "autocomplete",
    "given-name",
  );
  await expect(page.getByLabel("Last name", { exact: true })).toHaveAttribute(
    "autocomplete",
    "family-name",
  );
  await expect(page.getByLabel("New password", { exact: true })).toHaveAttribute(
    "autocomplete",
    "new-password",
  );
  await expect(page.getByLabel("Confirm password", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Create account" })).toBeVisible();
});

test.describe("native authentication forms", () => {
  test.use({ javaScriptEnabled: false });

  for (const [path, button] of [
    ["/auth/login", "Sign in"],
    ["/auth/signup", "Create account"],
  ]) {
    test(`${path} submits credentials by POST without JavaScript`, async ({ page, baseURL }) => {
      // Intercept the form before the server receives it. This never calls Auth or sends mail.
      await page.route(`${baseURL}${path}`, async (route) => {
        if (route.request().isNavigationRequest() && page.url() === `${baseURL}${path}`) {
          await route.fulfill({ status: 200, body: "Intercepted test submission" });
        } else {
          await route.continue();
        }
      });
      await page.goto(path);
      const submit = page.getByRole("button", { name: button, exact: true });
      const form = submit.locator("xpath=ancestor::form");
      await expect(form).toHaveAttribute("method", /^post$/i);
      const email = "native-form@example.test";
      const password = "native POST fixture password";
      await form.getByLabel("Email address", { exact: true }).fill(email);
      if (path === "/auth/signup") {
        await form.getByLabel("First name", { exact: true }).fill("Fixture");
        await form.getByLabel("Last name", { exact: true }).fill("User");
      }
      await form
        .getByLabel(path === "/auth/signup" ? "New password" : "Password", {
          exact: true,
        })
        .fill(password);
      const [submission] = await Promise.all([
        page.waitForRequest((request) => request.isNavigationRequest()),
        submit.click(),
      ]);
      expect(submission.method()).toBe("POST");
      expect(new URL(submission.url()).search).toBe("");
      expect(submission.postData()).toContain(email);
      expect(submission.postData()).toContain(password);
    });
  }
});

test("auth entry screens fit desktop and mobile viewports", async ({ page }, testInfo) => {
  for (const width of [1240, 360]) {
    await page.setViewportSize({ width, height: 900 });
    for (const route of ["login", "signup", "forgot-password", "verify", "error"]) {
      await page.goto(`/auth/${route}`);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        width + 1,
      );
      await page.screenshot({ path: testInfo.outputPath(`${route}-${width}.png`), fullPage: true });
    }
  }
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
