import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { availablePort, sandbox, waitFor } from "../fixtures/next-sandbox.cjs";

const owner = "695c8861-286a-4480-b4be-8197956cd88a";
const senderId = "c5ce4103-01fa-49e6-875d-ab1e89d36996";
const copyId = "06b7f0d0-3b44-4b42-8275-13c6a82e07fc";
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
let disconnectDraftResponse = false;
let savedTemplate;
let previewFixture;
let templateWrites = [];
let rejectSave = false;
let next;
let savedRows = [];
let revision = 0;
let preparation = { step: 0, revision: 0 };
let checklistDismissed = false;
let deliveryFixture = null;
const suppressions = new Map();
let savedContacts = [];
const attachmentPath = "/api/v1/campaigns/" + senderId + "/attachments";
const attachmentFiles = new Map();
const attachmentMappings = new Map();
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
    if (req.url === attachmentPath && req.method === "POST") {
      const metadata = JSON.parse(decodeURIComponent(req.headers["x-attachment-metadata"]));
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      if (metadata.filename === "quota.txt") return res.writeHead(422).end("{}");
      const id = randomUUID();
      const bytes = Buffer.concat(chunks);
      attachmentFiles.set(id, {
        ...metadata,
        bytes,
        id,
        sizeBytes: bytes.length,
        mimeType: "text/plain",
        state: "ready",
        available: true,
      });
      return res.writeHead(201).end(JSON.stringify({ data: { id } }));
    }
    if (req.url.startsWith(attachmentPath + "/recipients/") && req.method === "PUT") {
      const id = req.url.split("/").at(-1);
      const { ids, automatic } = await jsonBody(req);
      const row = savedRows.find((item) => item.id === id);
      attachmentMappings.set(id, automatic ? attachmentMatches(row).suggestions : ids);
      return res.end(JSON.stringify({ data: null }));
    }
    if (req.url.startsWith(attachmentPath + "/") && req.method === "DELETE") {
      const file = attachmentFiles.get(req.url.split("/").at(-1));
      Object.assign(file, { state: "deleting", available: false });
      return res.end(JSON.stringify({ data: null }));
    }
    if (req.url.startsWith(attachmentPath + "/") && req.url.endsWith("/content")) {
      const file = attachmentFiles.get(req.url.split("/").at(-2));
      if (!file?.available) return res.writeHead(404).end("{}");
      return res
        .writeHead(200, {
          "Content-Type": "application/octet-stream",
          "Content-Disposition": `attachment; filename="${file.filename}"`,
        })
        .end(file.bytes);
    }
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
    const path = new URL(req.url, origin);
    if (deliveryFixture && path.pathname === "/api/v1/campaigns/" + senderId + "/test-delivery") {
      if (req.method === "POST") {
        deliveryFixture.testConfirmation = await jsonBody(req);
        return res.end(JSON.stringify({ data: { id: copyId } }));
      }
      return res.end(
        JSON.stringify({
          data: {
            destination: "fixture@example.test",
            sender: "pending@gmail.com",
            recipient: path.searchParams.get("recipient"),
            evidence: "b".repeat(64),
            files: [{ id: copyId, filename: "invoice.txt", available: true }],
            progress: deliveryFixture.testConfirmation
              ? { state: "accepted", address: "fixture@example.test" }
              : null,
          },
        }),
      );
    }
    if (
      deliveryFixture &&
      path.pathname === "/api/v1/campaigns/" + senderId + "/delivery-time-zone"
    ) {
      return res.end(
        JSON.stringify({
          data: {
            timeZone: "America/New_York",
            capacity: { limit: 500, recorded: 8, reserved: 2, remaining: 490 },
          },
        }),
      );
    }
    if (
      deliveryFixture &&
      path.pathname === "/api/v1/campaigns/" + senderId + "/delivery-lifecycle"
    ) {
      const { action } = await jsonBody(req);
      deliveryFixture.lifecycle = { pause: "paused", resume: "ready", cancel: "cancelled" }[action];
      return res.end(JSON.stringify({ data: { id: senderId } }));
    }
    if (deliveryFixture && path.pathname === "/api/v1/delivery-notifications") {
      if (req.method === "POST") {
        const input = await jsonBody(req);
        if (input.action === "readAll") deliveryFixture.notificationRead = true;
        return res.end(JSON.stringify({ data: { updated: true } }));
      }
      return res.end(
        JSON.stringify({
          data: {
            emailPreferences: {},
            unread: deliveryFixture.notificationRead ? 0 : 1,
            items: [
              {
                id: copyId,
                campaignId: senderId,
                category: "missed_start",
                createdAt: "2030-09-04T13:45:01Z",
                read: Boolean(deliveryFixture.notificationRead),
                emailIntent: "pending_infrastructure",
              },
            ],
          },
        }),
      );
    }
    if (deliveryFixture && path.pathname === "/api/v1/campaigns/" + senderId + "/delivery") {
      const q = path.searchParams.get("q") ?? "";
      const cancelled = deliveryFixture.lifecycle === "cancelled";
      const recipientState = cancelled ? "cancelled" : "pending";
      const rows = [
        { position: 0, address: "person@example.test", state: recipientState },
        { position: 1, address: "blocked@example.test", state: recipientState },
      ].filter(({ address }) => address.includes(q));
      return res.end(
        JSON.stringify({
          data: {
            mode: "synthetic",
            state: cancelled ? "finished" : "active",
            lifecycle: {
              state: deliveryFixture.lifecycle ?? "ready",
              eligibleAt: "2030-09-04T13:30:00Z",
              timeZone: "America/New_York",
              firstAuthorizedAt: null,
              quotaWaitUntil: null,
              providerWaitUntil: null,
              archivedAt: null,
              stopping: false,
            },
            counts: { [recipientState]: 2 },
            rows,
          },
        }),
      );
    }
    switch (req.url) {
      case attachmentPath: {
        const rows = savedRows.map((row) => {
          const ids = attachmentMappings.get(row.id) ?? [];
          const included = [...attachmentFiles.values()].filter(
            (file) => file.available && (file.common || ids.includes(file.id)),
          );
          return {
            id: row.id,
            included: row.included,
            ids,
            ...attachmentMatches(row),
            unavailable: ids.filter((id) => !attachmentFiles.get(id)?.available),
            count: included.length,
            storedBytes: 0,
            encodedBodyBytes: included.length * 20,
            tooLarge: false,
          };
        });
        data = {
          files: [...attachmentFiles.values()].map(({ bytes: _bytes, ...file }) => ({
            ...file,
            assignments: rows.filter((row) => row.ids.includes(file.id)).length,
          })),
          rows,
          maxEncodedBytes: Math.max(0, ...rows.map((row) => row.encodedBodyBytes)),
        };
        break;
      }
      case "/api/v1/me":
        data = { id: owner };
        break;
      case "/api/v1/recipients/catalog":
        data = fixtureCatalog;
        break;
      case "/api/v1/recipients/parse": {
        const { text, delimiter } = await jsonBody(req);
        if (text.startsWith(["email", "postal"].join(delimiter))) {
          data = {
            rows: text
              .split(/\r?\n/)
              .filter(Boolean)
              .map((line) => line.split(delimiter)),
            width: text.split(/\r?\n/, 1)[0].split(delimiter).length,
            suggestsHeader: true,
          };
          break;
        }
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
      }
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
      case "/api/v1/campaigns/" + senderId + "/preparation": {
        const payload = await jsonBody(req);
        if (payload.revision !== preparation.revision)
          return res
            .writeHead(409, { "content-type": "application/json" })
            .end(JSON.stringify({ error: { message: "Stale fixture" } }));
        preparation = { ...payload, revision: preparation.revision + 1 };
        data = { settings_revision: preparation.revision };
        break;
      }
      case "/api/v1/campaigns/" + senderId + "/launch":
        if (!deliveryFixture) return res.writeHead(404).end("{}");
        deliveryFixture.confirmation = await jsonBody(req);
        return res.end(JSON.stringify({ data: { id: senderId, mode: "synthetic" } }));
      case "/api/v1/campaigns/" + senderId + "/validation":
        data = {
          evidence: "a".repeat(64),
          senderId,
          deliveryMode: deliveryFixture ? "synthetic" : "disabled",
          campaign: { name: preparation.name ?? "Fixture snapshot", template: "Fixture template" },
          sender: {
            email: sender.gmail_email,
            displayName: preparation.displayName ?? null,
            status: "connected",
          },
          counts: {
            included: savedRows.length,
            excluded: 0,
            messages: savedRows.length,
            to: savedRows.length,
            cc: 1,
            bcc: 1,
            envelope: savedRows.length + 2,
            personalized: savedRows.length,
          },
          errorCount: 0,
          issues: [],
          warnings: ["Additional recipients receive the same personalized files."],
          maxEncodedBytes: 2048,
        };
        break;
      case "/api/v1/campaigns/" + senderId + "/prepared":
        data = null;
        break;
      case "/api/v1/recipient-suppressions?page=1":
        data = {
          items: [...suppressions].map(([email, reason]) => ({ email, reason })),
          next: null,
        };
        break;
      case "/api/v1/recipient-suppressions": {
        const { email, reason } = await jsonBody(req);
        suppressions.set(email, reason);
        data = null;
        break;
      }
      case "/api/v1/recipient-suppressions/remove": {
        const { email } = await jsonBody(req);
        suppressions.delete(email);
        data = null;
        break;
      }
      case "/api/v1/dashboard/checklist":
        data = {
          dismissed: checklistDismissed,
          template: true,
          recipients: true,
          sender: false,
          draft: true,
        };
        break;
      case "/api/v1/dashboard/checklist/dismiss":
        checklistDismissed = true;
        data = null;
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
      case "/api/v1/campaigns/" + senderId + "/duplicate":
        if (req.method !== "POST") return res.writeHead(405).end("{}");
      // The duplication response has the same shape as a campaign read.
      case "/api/v1/campaigns/" + copyId:
      case "/api/v1/campaigns/" + senderId:
        data = {
          id: req.url.endsWith(senderId) ? senderId : copyId,
          user_id: owner,
          template_id: templateId,
          gmail_connection_id: preparation.sender ?? null,
          preparation_step: preparation.step,
          settings_revision: preparation.revision,
          sender_display_name: preparation.displayName ?? null,
          name: req.url.endsWith(senderId)
            ? (preparation.name ?? "Fixture snapshot")
            : "Fixture snapshot (copy)",
          description: "",
          status:
            req.url.endsWith(senderId) && deliveryFixture?.confirmation ? "COMPLETED" : "DRAFT",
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
          if (disconnectDraftResponse) {
            disconnectDraftResponse = false;
            return res.destroy();
          }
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

function attachmentMatches(row) {
  const suggestions = [];
  const issues = [];
  const names = (row.values.attachment_file_names ?? "")
    .split(";")
    .map((name) => name.trim())
    .filter(Boolean);
  if (attachmentMappings.get(row.id)?.length) return { suggestions, issues };
  for (const name of names) {
    const files = [...attachmentFiles.values()].filter(
      (file) =>
        !file.common && file.available && (name === file.filename || name === file.relativePath),
    );
    if (files.length === 1) suggestions.push(files[0].id);
    else issues.push({ name, status: files.length ? "ambiguous" : "missing" });
  }
  return { suggestions, issues };
}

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

test("campaign creation accepts a name alone at desktop and mobile sizes", async ({
  page,
  context,
}) => {
  await signIn(context);
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(origin + "/campaigns/create");
    await page.getByLabel("Name", { exact: false }).fill("Name-only draft");
    await page.screenshot({ path: `.test-work/phase-9/create-${width}.png`, fullPage: true });
    await page.getByRole("button", { name: "Save as Draft" }).click();
    await expect(page).toHaveURL(origin + "/campaigns/" + senderId, { timeout: 12_000 });
    expect(draft.template_id).toBeNull();
    expect(draft.gmail_connection_id).toBeNull();
    expect(draft.recipients).toEqual([]);
  }
});

test.describe("campaign creation without JavaScript", () => {
  test.use({ javaScriptEnabled: false });

  test("submits the signed-in draft form", async ({ page, context }) => {
    await signIn(context);
    await page.goto(origin + "/campaigns/create");
    await page.getByLabel("Name", { exact: false }).fill("Native draft");
    await page.getByRole("button", { name: "Save as Draft" }).click();
    await expect(page).toHaveURL(origin + "/campaigns/" + senderId, { timeout: 12_000 });
    expect(draft.name).toBe("Native draft");
    expect(draft.draft_request_id).toMatch(/^[0-9a-f-]{36}$/);
  });
});

test("draft retry after a lost save response keeps its request ID after reload", async ({
  page,
  context,
}) => {
  await signIn(context);
  await page.setViewportSize({ width: 393, height: 852 });
  await page.goto(origin + "/campaigns/create");
  const name = page.getByLabel("Name", { exact: false });
  const submit = page.getByRole("button", { name: "Save as Draft" });
  const formUrl = page.url();
  const requestId = new URL(formUrl).searchParams.get("draftRequest");
  expect(requestId).toMatch(/^[0-9a-f-]{36}$/);
  await name.fill("Interrupted draft");
  disconnectDraftResponse = true;
  try {
    await submit.click();
    await expect.poll(() => draft?.draft_request_id).toBe(requestId);
    await expect(
      page.getByText("Application data is temporarily unavailable.", { exact: true }),
    ).toBeVisible();
    await page.reload();
    await expect(page).toHaveURL(formUrl);
    await name.fill("Interrupted draft");
    await submit.click();
    await expect(page).toHaveURL(origin + "/campaigns/" + senderId);
    expect(draft.draft_request_id).toBe(requestId);
  } finally {
    disconnectDraftResponse = false;
  }
});

test("personal templates prefill campaign creation and duplicate opens the copy", async ({
  page,
  context,
}) => {
  await signIn(context);
  await page.goto(origin + "/templates");
  await page.getByRole("link", { name: "Start campaign" }).first().click();
  await expect(page.getByLabel("Template (optional)")).toHaveValue(templateId);
  await expect(page.getByLabel("Subject preview")).toHaveValue(template.subject_template);
  await page.goto(origin + "/campaigns/" + senderId);
  await page.getByRole("button", { name: "Duplicate", exact: true }).click();
  await expect(page).toHaveURL(origin + "/campaigns/" + copyId);
  await expect(page.getByRole("heading", { name: "Fixture snapshot (copy)" })).toBeVisible();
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
  preparation = { step: 0, revision: 0 };
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(origin + "/campaigns/" + senderId);
  await page.getByRole("button", { name: "Recipients", exact: true }).click();
  await page.getByRole("button", { name: "Add row" }).click();
  const email = page.getByLabel("Email for row 1");
  await email.fill("preview@example.test");
  await email.press("Alt+ArrowRight");
  const postal = page.getByLabel("postal for row 1");
  await expect(postal).toBeFocused();
  await postal.fill("00077");
  await expect(page.getByRole("status").filter({ hasText: "Recipients saved" })).toBeVisible();
  await page.getByRole("button", { name: "Preview", exact: true }).click();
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

test("campaign attachments upload files and a folder, show mapping status and support authorized downloads", async ({
  page,
  context,
}) => {
  const browserErrors = [];
  page.on("pageerror", (error) => browserErrors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error" && !message.text().startsWith("Failed to load resource"))
      browserErrors.push(message.text());
  });
  await signIn(context);
  preparation = { step: 0, revision: 0 };
  attachmentFiles.clear();
  attachmentMappings.clear();
  savedRows = [];
  const directory = ".test-work/phase-8/June";
  await mkdir(directory, { recursive: true });
  await writeFile(directory + "/invoice.txt", "Synthetic folder invoice");
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(origin + "/campaigns/" + senderId);
  const importer = page.getByText("Paste rows or import CSV", { exact: true });
  await expect(async () => {
    await page.getByRole("button", { name: "Recipients", exact: true }).click();
    await expect(importer).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 10_000 });
  await importer.click();
  const csv = page.getByLabel("Upload UTF-8 CSV");
  await expect(csv).toBeEnabled();
  await csv.setInputFiles({
    name: "attachment-recipients.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(
      "email,postal,attachment_file_names\npersonal@example.test,001,June/invoice.txt",
    ),
  });
  await page.getByRole("button", { name: "Add to review" }).click();
  const paste = page.getByLabel("Spreadsheet rows or email addresses");
  await paste.fill("email\tpostal\tattachment_file_names\nshared@example.test\t002\tinvoice.txt");
  await page.getByRole("button", { name: "Review paste" }).click();
  await page.getByRole("button", { name: "Add to review" }).click();
  await importer.click();
  await expect(page.getByRole("status").filter({ hasText: "Recipients saved" })).toBeVisible();
  await expect(page.getByLabel("attachment_file_names for row 1")).toHaveValue("June/invoice.txt");
  await expect(page.getByLabel("attachment_file_names for row 2")).toHaveValue("invoice.txt");
  await expect(page.getByText("missing · June/invoice.txt")).toBeVisible();
  await page.getByRole("button", { name: "Attachments", exact: true }).click();
  const panel = page.getByRole("region", { name: "Campaign attachments" });
  const upload = panel.getByLabel("Upload files");
  await expect(upload).toBeEnabled();
  await upload.setInputFiles([
    { name: "cover.txt", mimeType: "text/plain", buffer: Buffer.from("Cover") },
    { name: "terms.txt", mimeType: "text/plain", buffer: Buffer.from("Terms") },
  ]);
  await expect(panel.getByText("2 of 2 files uploaded.")).toBeVisible();
  await expect(panel.getByText("cover.txt", { exact: true })).toBeVisible();
  await panel.getByLabel("Apply files to").selectOption("personalized");
  const chooser = page.waitForEvent("filechooser");
  await panel.getByRole("button", { name: "Upload folder" }).click();
  await (await chooser).setFiles(directory);
  await expect(panel.getByText("June/invoice.txt", { exact: true })).toBeVisible();
  await upload.setInputFiles({
    name: "invoice.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("Duplicate"),
  });
  await page.getByRole("button", { name: "Recipients", exact: true }).click();
  await expect(page.getByText("ambiguous · invoice.txt")).toBeVisible();
  const first = page.getByRole("row").filter({ has: page.getByLabel("Email for row 1") });
  const second = page.getByRole("row").filter({ has: page.getByLabel("Email for row 2") });
  await first.getByText("Map files", { exact: true }).click();
  await first.getByRole("button", { name: "Confirm filename matches" }).click();
  await expect(first.getByText(/3 files/)).toBeVisible();
  await second.getByText("Map files", { exact: true }).click();
  await second.getByRole("checkbox", { name: "June/invoice.txt" }).check();
  await second.getByRole("button", { name: "Save selection" }).click();
  await page.getByRole("button", { name: "Attachments", exact: true }).click();
  await expect(panel.getByText(/Shared by 2 recipients/)).toBeVisible();
  const folderFile = panel.getByRole("listitem").filter({ hasText: "June/invoice.txt" });
  const download = page.waitForEvent("download");
  await folderFile.getByRole("link", { name: "Download" }).click();
  expect((await download).suggestedFilename()).toBe("invoice.txt");
  await upload.setInputFiles({
    name: "quota.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("Synthetic"),
  });
  await expect(panel.getByRole("alert")).toContainText("250 MB attachment allowance");
  await panel.scrollIntoViewIfNeeded();
  await page.screenshot({ path: ".test-work/phase-8/campaign-desktop.png", fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await panel.scrollIntoViewIfNeeded();
  await page.screenshot({ path: ".test-work/phase-8/campaign-mobile.png", fullPage: true });
  await folderFile.getByRole("button", { name: "Remove" }).click();
  await page.getByRole("button", { name: "Recipients", exact: true }).click();
  await expect(first.getByText("Replacement required")).toBeVisible();
  await expect(second.getByText("Replacement required")).toBeVisible();
  expect(browserErrors).toEqual([]);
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
  const imageUrl = "https://fixture.cloudfront.net/images/7a1f9711-a002-4bbb-8d91-49e59ba035af.png";
  await page.getByLabel("HTTPS image URL").fill(imageUrl);
  await page.getByRole("button", { name: "Insert image", exact: true }).click();
  await expect(body.locator("img")).toHaveAttribute("src", imageUrl);
  await page.getByRole("button", { name: "Save now" }).click();
  await expect(page.getByRole("status").filter({ hasText: /^Saved$/ })).toBeVisible();
  await expect
    .poll(() => templateWrites.at(-1).editor_content.content)
    .toContainEqual(
      expect.objectContaining({ type: "image", attrs: expect.objectContaining({ src: imageUrl }) }),
    );
  await expect(page.getByRole("status").filter({ hasText: /^Saved$/ })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("textbox", { name: "Email body" })).toHaveText("Changed draft");
  await expect(page.getByRole("textbox", { name: "Email body" }).locator("img")).toHaveAttribute(
    "src",
    imageUrl,
  );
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
    await page.getByRole("button", { name: "Details", exact: true }).click();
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

test("campaign wizard saves step and sender settings, resumes, and acknowledges review warnings", async ({
  page,
  context,
}) => {
  await signIn(context);
  preparation = { step: 0, revision: 0 };
  savedRows = [];
  await mkdir(".test-work/phase-9", { recursive: true });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(origin + "/campaigns/" + senderId);
  await page.getByLabel("Campaign name").fill("Resumable campaign");
  await page.getByRole("button", { name: "Recipients", exact: true }).click();
  await page.getByRole("button", { name: "Add row" }).click();
  await page.getByLabel("Email for row 1").fill("person@example.test");
  await page.getByLabel("postal for row 1").fill("00230");
  await page.getByLabel("cc for row 1", { exact: true }).fill("person@example.test");
  await expect(page.getByText("Repeated address within this message")).toBeVisible();
  await page.getByLabel("cc for row 1", { exact: true }).fill("copy@example.test");
  await page.getByLabel("bcc for row 1").fill("hidden@example.test");
  await expect(page.getByText("Recipients saved", { exact: true })).toBeVisible();
  await page.screenshot({ path: ".test-work/phase-9/recipients-desktop.png", fullPage: true });
  await page.getByRole("button", { name: "Sender", exact: true }).click();
  await page.getByLabel("Gmail sender", { exact: true }).selectOption(senderId);
  await page.getByLabel("From display name override").fill("Campaign sender");
  await expect(page.getByText("Draft saved", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Save and exit" }).click();
  await expect(page).toHaveURL(/\/campaigns$/);
  await page.goto(origin + "/campaigns/" + senderId);
  await expect(page.getByRole("button", { name: "Sender", exact: true })).toHaveAttribute(
    "aria-current",
    "step",
  );
  await expect(page.getByLabel("From display name override")).toHaveValue("Campaign sender");
  await page.getByRole("button", { name: "Previous", exact: true }).click();
  await expect(page.getByRole("button", { name: "Attachments", exact: true })).toHaveAttribute(
    "aria-current",
    "step",
  );
  await page.getByRole("button", { name: "Review", exact: true }).click();
  await page.getByRole("button", { name: "Validate saved campaign" }).click();
  const finish = page.getByRole("button", { name: "Finish and return to campaigns" });
  await expect(finish).toBeDisabled();
  await page.getByRole("checkbox", { name: /I have reviewed this warning/ }).check();
  await expect(finish).toBeEnabled();
  await page.screenshot({ path: ".test-work/phase-9/review-desktop.png", fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.screenshot({ path: ".test-work/phase-9/review-mobile.png", fullPage: true });
  await finish.click();
  await expect(page).toHaveURL(/\/campaigns$/);
});

test("dashboard checklist can be dismissed", async ({ page, context }) => {
  await signIn(context);
  checklistDismissed = false;
  await page.goto(origin + "/dashboard");
  await expect(page.getByRole("heading", { name: "Getting started" })).toBeVisible();
  await page.getByRole("button", { name: "Dismiss checklist" }).click();
  await expect(page.getByRole("heading", { name: "Getting started" })).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole("heading", { name: "Getting started" })).toHaveCount(0);
});

test("5,000-row workbook remains paginated and supports editing and focused preview navigation", async ({
  page,
  context,
}, info) => {
  test.setTimeout(60_000);
  await signIn(context);
  preparation = { step: 0, revision: 0 };
  savedRows = [];
  attachmentFiles.clear();
  attachmentMappings.clear();
  await page.goto(origin + "/campaigns/" + senderId);
  await page.getByRole("button", { name: "Recipients", exact: true }).click();
  await page.getByText("Paste rows or import CSV", { exact: true }).click();
  const csv = [
    "email,postal,cc,bcc,attachment_file_names",
    ...Array.from(
      { length: 5000 },
      (_, index) => `r${index}@ex.test,${index},c@ex.test,b@ex.test,p.txt`,
    ),
  ].join("\n");
  let start = performance.now();
  await page
    .getByLabel("Upload UTF-8 CSV")
    .setInputFiles({ name: "capacity.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });
  await page.getByRole("button", { name: "Add to review" }).click();
  await expect(page.getByLabel("Email for row 1", { exact: true })).toHaveValue("r0@ex.test");
  const importMs = performance.now() - start;
  await expect(
    page
      .getByRole("table", { name: "" })
      .filter({ has: page.getByLabel("Email for row 1", { exact: true }) })
      .locator("tbody tr"),
  ).toHaveCount(20);
  await expect(page.getByText("Recipients saved", { exact: true })).toBeVisible({
    timeout: 12_000,
  });
  const postal = page.getByLabel("postal for row 1", { exact: true });
  start = performance.now();
  await postal.fill("99999");
  await expect(postal).toHaveValue("99999");
  const editMs = performance.now() - start;
  start = performance.now();
  await expect(page.getByText("Recipients saved", { exact: true })).toBeVisible({
    timeout: 12_000,
  });
  const saveMs = performance.now() - start;
  expect(savedRows).toHaveLength(5000);
  expect(savedRows[0].values).toMatchObject({
    postal: "99999",
    cc: "c@ex.test",
    bcc: "b@ex.test",
    attachment_file_names: "p.txt",
  });
  await page.getByRole("button", { name: "Preview", exact: true }).click();
  start = performance.now();
  await page.getByLabel("Search preview recipients").fill("r499");
  await page
    .getByLabel("Preview recipient", { exact: true })
    .selectOption({ label: "r4998@ex.test" });
  await expect(page.getByText("Subject Postal 4998", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Next recipient" }).click();
  await expect(page.getByText("Subject Postal 4999", { exact: true })).toBeVisible();
  const previewMs = performance.now() - start;
  await info.attach("capacity timings", {
    body: JSON.stringify({ importMs, editMs, saveMs, previewMs }),
    contentType: "application/json",
  });
  console.log("5,000-row browser timings", { importMs, editMs, saveMs, previewMs });
});

test("oversized recipient edit stays unsaved and can be corrected", async ({ page, context }) => {
  await signIn(context);
  preparation = { step: 0, revision: 0 };
  attachmentFiles.clear();
  attachmentMappings.clear();
  revision = 0;
  savedRows = Array.from({ length: 250 }, (_, index) => ({
    id: randomUUID(),
    email: `r${index}@example.test`,
    included: true,
    values: { postal: "x".repeat(3800) },
  }));
  const cap = 960 * 1024;
  const size = Buffer.byteLength(JSON.stringify({ rows: savedRows, mappings: {}, revision }));
  for (let index = 0; index < Math.floor((cap - size) / 200); index++) {
    savedRows[index + 1].values.postal += "x".repeat(200);
  }
  const spare = (cap - size) % 200;
  expect(spare).toBeGreaterThanOrEqual(0);
  expect(3800 + spare + 1).toBeLessThanOrEqual(4096);
  const atLimit = "x".repeat(3800 + spare);
  const oversized = atLimit + "y";
  await page.goto(origin + "/campaigns/" + senderId);
  const first = page.getByLabel("postal for row 1", { exact: true });
  await expect(async () => {
    await page.getByRole("button", { name: "Recipients", exact: true }).click();
    await expect(first).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 10_000 });
  await first.fill(oversized);
  await expect(page.getByRole("alert").filter({ hasText: "960 KiB" })).toBeVisible();
  await expect(page.getByText("Recipients saved", { exact: true })).toHaveCount(0);
  await expect(first).toHaveValue(oversized);
  expect(revision).toBe(0);
  expect(savedRows[0].values.postal).toBe("x".repeat(3800));
  await first.fill(atLimit);
  await expect(page.getByText("Recipients saved", { exact: true })).toBeVisible();
  expect(revision).toBe(1);
  expect(savedRows).toHaveLength(250);
  expect(savedRows[0].values.postal).toBe(atLimit);
});

test("owner can add and remove suppression with native POST", async ({ page, context }) => {
  await signIn(context);
  suppressions.clear();
  await page.goto(origin + "/recipients");
  await page.getByRole("link", { name: "Suppressed addresses" }).click();
  await page.getByLabel("Email address", { exact: true }).fill("suppressed@example.test");
  await page.getByLabel("Reason", { exact: true }).selectOption("opt_out");
  const request = page.waitForRequest(
    (request) => request.method() === "POST" && request.url().includes("/recipients/suppressions"),
  );
  await page.getByRole("button", { name: "Suppress address" }).click();
  const posted = await request;
  expect(posted.url()).not.toContain("suppressed%40example.test");
  const entry = page.getByRole("row", { name: /suppressed@example.test.*Opt-out request/ });
  await expect(entry).toBeVisible();
  await entry
    .getByRole("button", { name: "Remove suppression for suppressed@example.test" })
    .click();
  await expect(entry).toHaveCount(0);
  expect(suppressions.size).toBe(0);
});

test("campaign simulation confirms counts and renders searchable delivery progress", async ({
  page,
  context,
}) => {
  test.setTimeout(60000);
  await signIn(context);
  const prior = { preparation, savedRows };
  deliveryFixture = {};
  preparation = { step: 5, revision: 0, sender: senderId };
  savedRows = [
    { id: randomUUID(), email: "person@example.test", included: true, values: { postal: "1000" } },
    { id: randomUUID(), email: "blocked@example.test", included: true, values: { postal: "2000" } },
  ];
  try {
    await mkdir(".test-work/phase-11", { recursive: true });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(origin + "/campaigns/" + senderId);
    const warning = page.getByRole("checkbox", { name: /I have reviewed this warning/ });
    await expect(async () => {
      if (!(await warning.isVisible()))
        await page.getByRole("button", { name: "Validate saved campaign" }).click();
      await expect(warning).toBeVisible({ timeout: 1500 });
    }).toPass({ timeout: 15000 });
    await warning.check();
    await page
      .getByLabel("Personalize from recipient")
      .selectOption({ label: "person@example.test" });
    await expect(page.getByText("invoice.txt", { exact: true })).toBeVisible();
    await expect(page.getByLabel("Include these campaign attachments")).not.toBeChecked();
    await page.getByLabel("Confirm this test simulation").check();
    await page.getByRole("button", { name: "Queue test" }).click();
    await expect(page.getByText("Latest test outcome: Simulated acceptance")).toBeVisible();
    expect(deliveryFixture.testConfirmation).toEqual({
      destination: "fixture@example.test",
      recipient: savedRows[0].id,
      evidence: "b".repeat(64),
      confirmed: true,
      attachments: false,
    });
    const launch = page.getByRole("button", { name: "Send now (simulation)" });
    await expect(launch).toBeEnabled();
    await page
      .getByRole("checkbox", { name: /Confirm 2 messages to 4 envelope addresses/ })
      .check();
    await page.getByText("Schedule for later").click();
    await expect(page.getByLabel("IANA time zone")).toHaveValue("America/New_York");
    await expect(page.getByText(/Estimated mailbox capacity 490/)).toBeVisible();
    await page.getByLabel("Local date and time").fill("2030-09-04T09:30");
    await page.screenshot({ path: ".test-work/phase-11/launch-desktop.png", fullPage: true });
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      390,
    );
    await page.screenshot({ path: ".test-work/phase-11/launch-mobile.png", fullPage: true });
    await page.getByRole("button", { name: "Schedule simulation" }).click();
    await expect(page.getByRole("heading", { name: "Delivery simulation" })).toBeVisible();
    expect(deliveryFixture.confirmation).toEqual({
      evidence: "a".repeat(64),
      sender: senderId,
      messages: 2,
      addresses: 4,
      acknowledged: true,
      mode: "synthetic",
      schedule: { localTime: "2030-09-04T09:30", timeZone: "America/New_York" },
    });
    await expect(page.getByText("Scheduled", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Pause", exact: true }).click();
    await expect(page.getByText("Paused", { exact: true })).toBeVisible();
    await page.screenshot({ path: ".test-work/phase-11/paused-mobile.png", fullPage: true });
    await page.getByRole("button", { name: "Resume", exact: true }).click();
    await expect(page.getByText("Scheduled", { exact: true })).toBeVisible();
    await page.getByText("Stop campaign", { exact: true }).click();
    await page.getByLabel(/Stop future submissions/).check();
    await page.getByRole("button", { name: "Cancel campaign", exact: true }).click();
    await expect(page.getByText("Cancelled", { exact: true })).toBeVisible();
    await expect(page.getByRole("cell", { name: "person@example.test" })).toBeVisible();
    await page.screenshot({ path: ".test-work/phase-11/progress-mobile.png", fullPage: true });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.screenshot({ path: ".test-work/phase-11/progress-desktop.png", fullPage: true });
    await page.getByRole("searchbox", { name: "Search recipients" }).fill("blocked");
    await expect(page.getByRole("cell", { name: "person@example.test" })).toHaveCount(0);
    await expect(page.getByRole("cell", { name: "blocked@example.test" })).toBeVisible();
    await page.goto(origin + "/notifications");
    await expect(page.getByRole("heading", { name: "Notifications" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Scheduled start missed" })).toBeVisible();
    await page.getByRole("button", { name: "Mark all as read" }).click();
    await expect(page.getByText("0 unread", { exact: true })).toBeVisible();
    await page.screenshot({
      path: ".test-work/phase-11/notifications-desktop.png",
      fullPage: true,
    });
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      390,
    );
    await page.screenshot({ path: ".test-work/phase-11/notifications-mobile.png", fullPage: true });
  } finally {
    deliveryFixture = null;
    preparation = prior.preparation;
    savedRows = prior.savedRows;
  }
});
