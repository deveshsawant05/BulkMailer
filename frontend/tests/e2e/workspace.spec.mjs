import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { mkdir, readFile } from "node:fs/promises";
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
let savedTemplate;
let previewFixture;
let templateWrites = [];
let rejectSave = false;
let next;
let savedRows = [];
let revision = 0;
let savedContacts = [];
const fixtureCatalog = {
  fields: [{ id: templateId, name: "Postal code", key: "postal" }],
  tags: [],
  lists: [{ id: senderId, name: "Fixture list" }],
};
async function jsonBody(request) {
  let body = "";
  for await (const chunk of request) body += chunk;
  return JSON.parse(body);
}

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
    if (
      (req.url === "/api/v1/templates" && req.method === "POST") ||
      (req.url === "/api/v1/templates/" + templateId && req.method === "PUT")
    ) {
      let body = "";
      for await (const chunk of req) body += chunk;
      const input = JSON.parse(body);
      if (rejectSave) {
        rejectSave = false;
        return res.writeHead(503).end("{}");
      }
      templateWrites.push(input);
      await new Promise((resolve) => setTimeout(resolve, 350));
      savedTemplate = { ...template, ...input, revision: templateWrites.length };
      return res.end(JSON.stringify({ data: savedTemplate }));
    }
    if (req.url === "/api/v1/templates/" + templateId)
      return res.end(JSON.stringify({ data: previewFixture ?? savedTemplate ?? template }));
    if (req.url.startsWith("/api/v1/contacts?"))
      return res.end(JSON.stringify({ data: { rows: savedContacts, next: null } }));
    switch (req.url) {
      case "/api/v1/me":
        data = { id: owner };
        break;
      case "/api/v1/recipients/catalog":
        data = fixtureCatalog;
        break;
      case "/api/v1/recipients/parse":
        data = {
          rows: [
            ["Email", "postal"],
            ["invalid", "00001"],
            ["csv@example.test", "00025"],
          ],
          width: 2,
          suggestsHeader: true,
        };
        break;
      case "/api/v1/contacts/import": {
        const { rows } = await jsonBody(req);
        savedContacts = rows
          .filter(({ included }) => included)
          .map(({ email, values }) => ({ id: randomUUID(), email, values, tags: [], lists: [] }));
        data = {
          created: savedContacts.length,
          updated: 0,
          skipped: 0,
          excluded: rows.length - savedContacts.length,
        };
        break;
      }
      case "/api/v1/campaigns/" + senderId + "/recipients":
        if (req.method === "PUT") {
          const { rows } = await jsonBody(req);
          savedRows = rows.map((row) => ({ ...row, id: row.id ?? randomUUID() }));
          revision++;
        }
        data = {
          rows: savedRows,
          revision,
          mappings: {},
          editable: true,
          variables: [{ key: "postal", fallback: null, required: true }],
        };
        break;
      case "/api/v1/campaigns/" + senderId + "/recipient-preview": {
        const { recipientId } = await jsonBody(req);
        const row = savedRows.find(({ id }) => id === recipientId);
        if (!row) return res.writeHead(404).end("{}");
        data = {
          output: {
            subject: "Postal " + row.values.postal,
            html: "<p>Postal " + row.values.postal + "</p>",
          },
          missing: [],
          issues: [],
        };
        break;
      }
      case "/api/v1/template-preview": {
        let payload = "";
        for await (const chunk of req) payload += chunk;
        const parsed = JSON.parse(payload);
        data = { html: parsed.body_template, subject: parsed.subject_template };
        break;
      }
      case "/api/v1/template-library":
        data = previewFixture ? [{ ...previewFixture, name: "Shared fixture" }] : [];
        break;
      case "/api/v1/signatures":
        data = [
          {
            id: senderId,
            name: "Fixture signature",
            body_html: "<em>Fixture sign-off</em><svg><title>fixture</title></svg>",
          },
        ];
        break;
      case "/api/v1/campaigns/" + senderId:
        data = {
          id: senderId,
          user_id: owner,
          template_id: templateId,
          gmail_connection_id: null,
          name: "Fixture snapshot",
          description: "",
          status: "DRAFT",
          subject_template: template.subject_template,
          body_template: previewFixture?.body_template ?? template.body_template,
          recipient_count: 0,
          sent_count: 0,
          failed_count: 0,
          scheduled_at: null,
          started_at: null,
          finished_at: null,
          created_at: now,
          updated_at: now,
        };
        break;
      case "/api/v1/template-categories":
        data = [{ slug: "newsletters", label: "Newsletters" }];
        break;
      case "/api/v1/gmail-senders":
        data = [sender];
        break;
      case "/api/v1/gmail-connections":
        data = [];
        break;
      case "/api/v1/templates":
        data = [previewFixture ?? savedTemplate ?? template];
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
            subject_template: template.subject_template,
            body_template: template.body_template,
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
    NEXT_PUBLIC_IMAGE_ORIGIN: "https://fixture.cloudfront.net",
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
  const header = page
    .locator("header")
    .filter({ has: page.getByRole("heading", { name: "Gmail senders" }) });
  const toggle = header.getByRole("button", { name: "Toggle workspace navigation" });
  await expect(toggle).toBeVisible();
  await toggle.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog", { name: "Workspace navigation" })).toBeVisible();
  await page.screenshot({ path: ".test-work/phase-5/senders-mobile-drawer.png" });
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(toggle).toBeFocused();
  await toggle.click();
  const settings = page.getByRole("dialog").getByRole("link", { name: "Settings" });
  await expect(settings).toHaveAttribute("aria-current", "page");
  await settings.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Gmail senders" })).toBeVisible();
  await page.setViewportSize({ width: 1440, height: 850 });
  await expect(toggle).toBeHidden();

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

test("contacts import preview, exclusions and workspace at desktop and mobile widths", async ({
  page,
  context,
}) => {
  await mkdir(".test-work/phase-7", { recursive: true });
  await signIn(context);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(origin + "/recipients");
  await expect(page.getByRole("heading", { name: "Recipients", exact: true })).toBeVisible();
  await page.locator("summary").filter({ hasText: "Paste rows or import CSV" }).click();
  await expect(page.getByLabel("Upload UTF-8 CSV")).toBeEnabled();
  await page.getByLabel("Upload UTF-8 CSV").setInputFiles({
    name: "phase-7.csv",
    mimeType: "text/csv",
    buffer: Buffer.from("Email,postal\ninvalid,00001\ncsv@example.test,00025"),
  });
  await expect(page.getByRole("region", { name: "Column mapping" })).toBeVisible();
  await page.getByRole("button", { name: "Add to review" }).click();
  await expect(page.getByText("Invalid email", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Save contacts" })).toBeDisabled();
  await page.getByRole("checkbox", { name: "Include row 1" }).uncheck();
  await page.getByRole("button", { name: "Save contacts" }).click();
  await expect(page.getByText("Created 1, updated 0, skipped 0, excluded 1.")).toBeVisible();
  await page.getByRole("button", { name: "csv@example.test" }).click();
  await expect(page.getByRole("textbox", { name: "Postal code", exact: true })).toHaveValue(
    "00025",
  );
  await page.screenshot({ path: ".test-work/phase-7/contacts-desktop.png" });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.screenshot({ path: ".test-work/phase-7/contacts-mobile.png" });
});

test("campaign spreadsheet edits by keyboard, autosaves and opens a sandboxed recipient preview", async ({
  page,
  context,
}) => {
  await mkdir(".test-work/phase-7", { recursive: true });
  await signIn(context);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(origin + "/campaigns/" + senderId);
  await page.getByRole("button", { name: "Add row" }).click();
  const email = page.getByLabel("Email for row 1");
  await email.fill("preview@example.test");
  await email.press("Alt+ArrowRight");
  const postal = page.getByLabel("postal for row 1");
  await expect(postal).toBeFocused();
  await postal.fill("00077");
  await expect(page.getByRole("status").filter({ hasText: "Recipients saved" })).toBeVisible();
  await page
    .getByLabel("Preview recipient", { exact: true })
    .selectOption({ label: "preview@example.test" });
  await expect(page.getByText("Subject Postal 00077", { exact: true })).toBeVisible();
  await expect(page.locator('iframe[title="Personalized email body"]')).toHaveAttribute(
    "sandbox",
    "",
  );
  await expect(
    page.frameLocator('iframe[title="Personalized email body"]').getByText("Postal 00077"),
  ).toBeVisible();
  await page.locator('iframe[title="Personalized email body"]').scrollIntoViewIfNeeded();
  await page.screenshot({ path: ".test-work/phase-7/campaign-desktop.png", fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.locator('iframe[title="Personalized email body"]').scrollIntoViewIfNeeded();
  await page.screenshot({ path: ".test-work/phase-7/campaign-mobile.png", fullPage: true });
});

test("template editor saves current content and reopens the saved template at both widths", async ({
  page,
  context,
}) => {
  await signIn(context);
  await page.route("**/*", (route) =>
    route.request().url().startsWith("http://127.0.0.1:") ? route.continue() : route.abort(),
  );
  await page.goto(origin + "/templates");
  await page.getByRole("link", { name: "New template" }).click();
  await page.getByRole("link", { name: "Choose Standard" }).click();
  await page.getByLabel("Name", { exact: true }).fill("Acceptance template");
  await page.getByLabel("Subject", { exact: true }).fill("Hello {{first_name}}");
  await page.getByRole("textbox", { name: "Email body" }).fill("First version");
  await expect(page.getByRole("status").filter({ hasText: /^Saved$/ })).toBeVisible({
    timeout: 12000,
  });
  expect(templateWrites.at(-1).editor_content.type).toBe("doc");
  const body = page.getByRole("textbox", { name: "Email body" });
  await body.evaluate((element) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData(
      "text/html",
      "<strong>Pasted formatting</strong><script>fixture</script>" +
        '<img src="data:image/png;base64,AA" onerror="void(0)" alt="Fixture">',
    );
    element.dispatchEvent(
      new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData }),
    );
  });
  await expect(body.locator("strong")).toHaveText("Pasted formatting");
  await expect(body.locator("script, [onerror], img[src^='data:']")).toHaveCount(0);
  await page.getByRole("button", { name: "Insert", exact: true }).click();
  await expect(body.locator("em")).toHaveText("Fixture sign-off");
  await expect(body.locator("svg")).toHaveCount(0);
  rejectSave = true;
  await body.fill("Changed draft");
  await page.getByRole("button", { name: "Save now" }).click();
  await expect(
    page.getByRole("alert").filter({ hasText: "temporarily unavailable" }),
  ).toBeVisible();
  await expect(body).toHaveText("Changed draft");
  await page.getByRole("button", { name: "Save now" }).click();
  await expect(page.getByRole("status").filter({ hasText: /^Saved$/ })).toBeVisible();
  expect(templateWrites.at(-1).body_template).toContain("Changed draft");
  await page.reload();
  await expect(page.getByRole("textbox", { name: "Email body" })).toHaveText("Changed draft");
  await page.screenshot({ path: ".test-work/phase-6/editor-desktop.png" });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "Preview", exact: true }).click();
  const frame = page.locator('iframe[title="Desktop email preview"]');
  await expect(frame).toHaveAttribute("sandbox", "");
  await expect(frame).toHaveAttribute("srcdoc", /default-src 'none'/);
  await page.getByRole("button", { name: "Mobile", exact: true }).click();
  await page.screenshot({ path: ".test-work/phase-6/editor-mobile.png" });
  await page.goto(origin + "/templates");
  await page.getByRole("searchbox", { name: "Search" }).fill("Acceptance");
  await expect(page.getByRole("heading", { name: "Acceptance template" })).toBeVisible();
  await page.screenshot({ path: ".test-work/phase-6/library-mobile.png" });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.screenshot({ path: ".test-work/phase-6/library-desktop.png" });
});

test("personal and shared HTML stays isolated in thumbnails, previews and source", async ({
  page,
  context,
}) => {
  const managed = "https://fixture.cloudfront.net/images/fixture.png";
  const external = "https://resource.example.invalid/fixture.png";
  const html = [
    "<strong>Fixture formatting</strong>",
    "<script>document.documentElement.dataset.executed = 'yes'</script>",
    '<img src="' + managed + '" alt="Managed fixture">',
    '<img src="' + external + '" alt="External fixture">',
    '<div style="background-image:url(' + external + ')">CSS fixture</div>',
    '<iframe src="' + external + '"></iframe>',
    '<meta http-equiv="refresh" content="0;url=' + external + '">',
    '<form action="' + external + '"><button>Fixture form</button></form>',
  ].join("");
  previewFixture = { ...template, name: "Personal fixture", body_template: html };
  const requests = [];
  await page.route(
    /^https:\/\/(?:fixture\.cloudfront\.net|resource\.example\.invalid)\//,
    async (route) => {
      requests.push(route.request().url());
      await route.fulfill({ status: 204 });
    },
  );
  try {
    await signIn(context);
    await page.goto(origin + "/templates");
    for (const name of ["Personal fixture", "Shared fixture"]) {
      if (name === "Shared fixture")
        await page.getByRole("button", { name: "Premade library" }).click();
      const thumbnail = page.locator('iframe[title="' + name + '"]');
      await expect(thumbnail).toHaveAttribute("sandbox", "");
      await expect(thumbnail.contentFrame().locator("strong")).toHaveText("Fixture formatting");
      await expect(thumbnail.contentFrame().locator("html")).not.toHaveAttribute("data-executed");
      await page.getByRole("button", { name: "Preview", exact: true }).click();
      const preview = page.locator('iframe[title="Desktop email preview"]');
      await expect(preview).toHaveAttribute("sandbox", "");
      await expect(preview.contentFrame().locator("body")).toHaveAttribute("inert", "");
      await expect(preview.contentFrame().locator("html")).not.toHaveAttribute("data-executed");
      const isolated = await preview
        .contentFrame()
        .locator("html")
        .evaluate((root) => {
          const child = root.ownerDocument.defaultView;
          const denied = (read) => {
            try {
              read();
              return false;
            } catch (error) {
              return error.name === "SecurityError";
            }
          };
          return denied(() => child.parent.document) && denied(() => child.localStorage);
        });
      expect(isolated).toBe(true);
      await preview
        .contentFrame()
        .locator("form")
        .evaluate((form) => form.requestSubmit());
      await page.getByRole("button", { name: "HTML source" }).click();
      const source = page.getByRole("textbox", { name: "Rendered HTML source" });
      await expect(source).toHaveValue(html);
      await expect(source).not.toBeEditable();
      await expect(page).toHaveURL(origin + "/templates");
    }
    expect(requests).toContain(managed);
    expect(requests).not.toContain(external);
    previewFixture = { ...previewFixture, body_template: "<strong>Rendered fixture</strong>" };
    const url = origin + "/templates/" + templateId + "/html";
    const attachment = await context.request.get(url);
    expect(attachment.headers()["content-disposition"]).toMatch(/^attachment;/);
    expect(attachment.headers()["content-security-policy"]).toContain("default-src 'none'");
    expect(await attachment.text()).toContain("<strong>Rendered fixture</strong>");
    const downloaded = page.waitForEvent("download");
    await page.getByRole("link", { name: "Download HTML" }).click();
    const download = await downloaded;
    expect(await readFile(await download.path(), "utf8")).toContain(
      "<strong>Rendered fixture</strong>",
    );
    await expect(page).toHaveURL(origin + "/templates");
    previewFixture.body_template = html;
    await page.goto(origin + "/campaigns/" + senderId);
    await page.getByRole("button", { name: "Preview campaign email" }).click();
    const snapshot = page.locator('iframe[title="Desktop email preview"]');
    await expect(snapshot).toHaveAttribute("sandbox", "");
    await expect(snapshot.contentFrame().locator("strong")).toHaveText("Fixture formatting");
    await expect(snapshot.contentFrame().locator("html")).not.toHaveAttribute("data-executed");
    expect(requests).not.toContain(external);
  } finally {
    previewFixture = undefined;
  }
});

test("live visual editor authors editable image metadata and variable content", async ({
  page,
  context,
}) => {
  test.skip(process.env.BULKMAILER_TEST_LIVE_UNLAYER !== "1", "Requires the public Unlayer SDK");
  test.setTimeout(100000);
  page.on("pageerror", (error) => console.log("Visual page error:", error.message));
  const appImageRequests = [];
  page.on("request", (request) => {
    if (
      request.url().startsWith("https://example.invalid/images/") &&
      request.frame() === page.mainFrame()
    ) {
      appImageRequests.push(request.url());
    }
  });
  await signIn(context);
  await page.goto(origin + "/templates/new?editor=visual");
  await page.getByLabel("Name", { exact: true }).fill("Visual acceptance");
  await page.getByLabel("Subject", { exact: true }).fill("Welcome {{first_name}}");
  await expect(page.getByRole("button", { name: "Save now" })).toBeEnabled({ timeout: 35000 });
  await page
    .getByLabel("HTTPS image URL")
    .fill("https://example.invalid/images/{{first_name}}.png");
  await page.getByLabel("Alternative text").fill("First image description");
  await page.getByRole("button", { name: "Insert image" }).click();
  await expect
    .poll(() => templateWrites.at(-1)?.body_template, { timeout: 20000 })
    .toContain("First image description");
  await page.getByRole("button", { name: "Find images in design" }).click();
  await page.getByLabel("Change image").selectOption("0");
  await page.getByLabel("Alternative text").fill("Updated image description");
  await page.getByRole("button", { name: "Update image" }).click();
  await expect
    .poll(() => templateWrites.at(-1)?.body_template, { timeout: 20000 })
    .toContain("Updated image description");
  await page.getByLabel("Choose variable").selectOption("first_name");
  await page.getByRole("button", { name: "Insert in body" }).click();
  await page.getByRole("button", { name: "Save now" }).click();
  await expect
    .poll(
      () =>
        templateWrites
          .at(-1)
          ?.editor_content?.body?.rows?.flatMap((row) =>
            row.columns.flatMap((column) => column.contents),
          )
          .some((block) => block.type === "text" && block.values.text.includes("{{first_name}}")),
      { timeout: 20000 },
    )
    .toBe(true);
  await page.getByRole("button", { name: "Save now" }).click();
  await expect(page.getByRole("status").filter({ hasText: /^Saved$/ })).toBeVisible();
  expect(templateWrites.at(-1).editor_content.body.rows.length).toBeGreaterThan(0);
  await page.goto(origin + "/templates/" + templateId + "/edit");
  await expect(page.getByRole("button", { name: "Save now" })).toBeEnabled({ timeout: 35000 });
  await page.getByRole("button", { name: "Find images in design" }).click();
  await page.getByLabel("Change image").selectOption("0");
  await expect(page.getByLabel("Alternative text")).toHaveValue("Updated image description");
  expect(appImageRequests).toEqual([]);
  await page.screenshot({ path: ".test-work/phase-6/visual-desktop.png" });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: ".test-work/phase-6/visual-mobile.png" });
});
