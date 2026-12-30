import { createServer } from "node:http";
import { mkdir } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { availablePort, sandbox, waitFor } from "../fixtures/next-sandbox.cjs";

const owner = "695c8861-286a-4480-b4be-8197956cd88a";
const senderId = "c5ce4103-01fa-49e6-875d-ab1e89d36996";
const templateId = "65373bf8-3349-4261-a5e9-c88e493eed85";
const now = "2026-01-01T00:00:00.000Z";
const user = {
  id: owner,
  email: "fixture@example.test",
  role: "authenticated",
  email_confirmed_at: now,
  user_metadata: { first_name: "Fixture", last_name: "Owner" },
};
const template = {
  id: templateId,
  user_id: owner,
  name: "Fixture template",
  description: null,
  subject_template: "Fixture subject",
  body_template: "<p>Fixture content</p>",
  created_at: now,
  updated_at: now,
};
const sender = {
  id: senderId,
  gmail_email: "pending@gmail.com",
  display_name: null,
  status: "verification_pending",
};
let app;
let fake;
let origin;
let calls;
let draft;
let next;

test.beforeAll(async () => {
  app = await sandbox();
  calls = [];
  const port = await availablePort();
  origin = "http://127.0.0.1:" + port;
  fake = createServer(async (req, res) => {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader(
      "Access-Control-Allow-Headers",
      req.headers["access-control-request-headers"] || "authorization, apikey, x-client-info",
    );
    res.setHeader("Content-Type", "application/json");
    if (req.method === "OPTIONS") return res.end();
    if (req.url === "/auth/v1/user") return res.end(JSON.stringify(user));
    if (!req.headers.authorization) return res.writeHead(401).end("{}");
    let data;
    switch (req.url) {
      case "/api/v1/gmail-senders":
        data = [sender];
        break;
      case "/api/v1/gmail-connections":
        data = [];
        break;
      case "/api/v1/templates":
        data = [template];
        break;
      case "/api/v1/gmail/oauth/start":
        calls.push(req.method);
        data = { status: "unavailable" };
        break;
      case "/api/v1/campaigns":
        if (req.method === "POST") {
          let body = "";
          for await (const chunk of req) body += chunk;
          draft = JSON.parse(body);
          data = {
            ...draft,
            id: senderId,
            user_id: owner,
            status: "DRAFT",
            description: "",
            recipient_count: draft.recipients.length,
            sent_count: 0,
            failed_count: 0,
            scheduled_at: null,
            started_at: null,
            finished_at: null,
            created_at: now,
            updated_at: now,
          };
        } else data = [];
        break;
      default:
        return res.writeHead(404).end("{}");
    }
    res.end(JSON.stringify({ data }));
  });
  await new Promise((resolve) => fake.listen(0, "127.0.0.1", resolve));
  const fixture = "http://127.0.0.1:" + fake.address().port;
  next = app.launch(["dev", "--hostname", "127.0.0.1", "--port", String(port)], {
    ...app.publicConfig,
    NEXT_PUBLIC_SUPABASE_URL: fixture,
    AUTH_APP_ORIGIN: origin,
    BACKEND_BASE_URL: fixture,
  });
  await waitFor(() => next.log().includes("Ready"), "Signed-in workspace fixture did not start");
});

test.afterEach(async ({}, info) => {
  if (info.status !== info.expectedStatus && next)
    await info.attach("workspace-server", { body: next.log(), contentType: "text/plain" });
});

test.afterAll(async () => {
  await app?.close();
  await new Promise((resolve) => (fake ? fake.close(resolve) : resolve()));
});

async function signIn(context) {
  const expires = Math.floor(Date.now() / 1000) + 3600;
  const payload = Buffer.from(JSON.stringify({ sub: owner, exp: expires })).toString("base64url");
  const session = {
    access_token: "synthetic." + payload + ".signature",
    refresh_token: "synthetic-refresh",
    expires_at: expires,
    expires_in: 3600,
    token_type: "bearer",
    user,
  };
  await context.addCookies([
    {
      name: "sb-127-auth-token",
      value: "base64-" + Buffer.from(JSON.stringify(session)).toString("base64url"),
      url: origin,
    },
  ]);
}

test("signed-in desktop and mobile sender management, identity and native POST", async ({
  page,
  context,
  browser,
}) => {
  await mkdir(".test-work/phase-5", { recursive: true });
  await signIn(context);
  await page.setViewportSize({ width: 1440, height: 850 });
  await page.goto(origin + "/settings");
  await expect(page.getByRole("heading", { name: "Gmail senders" })).toBeVisible();
  await expect(page.getByText("Verification pending")).toBeVisible();
  await expect(page.getByText("Fixture Owner").first()).toBeVisible();
  await expect(
    page.getByRole("navigation", { name: "Workspace" }).getByRole("link", { name: "Settings" }),
  ).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("navigation", { name: /breadcrumb/i })).toHaveCount(0);
  await page.screenshot({ path: ".test-work/phase-5/senders-desktop.png" });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole("button", { name: "Connect Gmail" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.screenshot({ path: ".test-work/phase-5/senders-mobile.png" });
  const toggle = page.getByRole("button", { name: "Toggle workspace navigation" });
  await toggle.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog", { name: "Workspace navigation" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);

  const native = await browser.newContext({ javaScriptEnabled: false });
  try {
    await signIn(native);
    const page = await native.newPage();
    await page.goto(origin + "/settings");
    const response = page.waitForResponse((value) => value.url().endsWith("/api/auth/gmail"));
    await page.getByRole("button", { name: "Connect Gmail" }).click();
    expect((await response).request().method()).toBe("POST");
    await expect(
      page.getByText("This sender action is temporarily unavailable.", { exact: true }),
    ).toBeVisible();
    expect(calls).toEqual(["POST"]);
  } finally {
    await native.close();
  }
});

test("campaign draft saves from the standard form without a sender", async ({ page, context }) => {
  await signIn(context);
  await page.goto(origin + "/campaigns/create");
  await expect(page.getByRole("heading", { name: "Create Campaign" })).toBeVisible();
  await page.getByPlaceholder("e.g. Q3 Product Launch").fill("Draft without sender");
  await page
    .locator("select")
    .filter({ has: page.getByRole("option", { name: "Fixture template" }) })
    .selectOption(templateId);
  await page.getByPlaceholder("john@example.com, jane@example.com...").fill("first@example.test");
  await page.getByRole("button", { name: "Save as Draft" }).click();
  await expect(page).toHaveURL(origin + "/campaigns");
  expect(draft.gmail_connection_id).toBeNull();
  expect(draft.recipients).toEqual(["first@example.test"]);
});
