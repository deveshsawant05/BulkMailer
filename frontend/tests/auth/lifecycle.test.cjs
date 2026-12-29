const assert = require("node:assert/strict");
const { randomBytes } = require("node:crypto");
const fs = require("node:fs/promises");
const path = require("node:path");
const { test } = require("node:test");
const { createClient } = require("@supabase/supabase-js");
const { chromium, expect: playwrightExpect } = require("@playwright/test");
const { localAuth } = require("../fixtures/local-auth.cjs");

const PASSWORD = `Fixture ${randomBytes(12).toString("hex")}!`;
const NEW_PASSWORD = `Replacement ${randomBytes(12).toString("hex")}!`;
const SHORT_PASSWORD = randomBytes(4).toString("hex").slice(0, 7);
const SIGNUP_MAIL = "Verify your BulkMailer email";
const RECOVERY_MAIL = "Reset your BulkMailer password";
const screenshots = path.resolve(".test-work/phase-3-screenshots");
const address = () => `auth-${randomBytes(6).toString("hex")}@example.test`;
const expect = playwrightExpect.configure({ timeout: 15_000 });

function includesSecret(text, secret) {
  const encoded = encodeURIComponent(secret);
  return [secret, encoded, encoded.replaceAll("%20", "+")].some((value) => text.includes(value));
}

async function submitSecret(page, input, secret, submit) {
  const target = new URL(page.url());
  const requests = [];
  const responses = [];
  const onRequest = (request) => requests.push(request);
  const onResponse = (response) => responses.push(response);
  page.on("request", onRequest);
  page.on("response", onResponse);
  try {
    const safeForm = await input.evaluate((field) => {
      const form = field.form;
      // After a client render React may replace the HTML action with its non-network guard.
      return form?.method === "post" || form?.getAttribute("action")?.startsWith("javascript:");
    });
    assert.ok(safeForm, "The form must render POST or React's non-network submission guard");
    await input.fill(secret);
    await submit();
    const posted = requests.find((request) => {
      const received = new URL(request.url());
      return (
        received.origin === target.origin &&
        request.method() === "POST" &&
        includesSecret(request.postData() ?? "", secret)
      );
    });
    assert.ok(posted, "The auth form sends the secret in a same-origin POST body");
    assert.ok(
      new URL(posted.url()).pathname === target.pathname,
      "The POST was sent to the expected authentication page",
    );
    const response = await posted.response();
    assert.ok(response, "The same-origin POST received a response");
    const body = response.headers().location ? "" : await response.text();
    const echoesSecret = [`"${secret}"`, `>${secret}<`, `\\"${secret}\\"`].some((sample) =>
      body.includes(sample),
    );
    assert.ok(!echoesSecret, "The application response did not echo the submitted secret");
    assert.ok(
      requests.every((request) => !includesSecret(request.url(), secret)) &&
        !includesSecret(page.url(), secret),
      "The auth secret must be absent from browser request URLs and navigation",
    );
    for (const item of responses) {
      const headers = item.headers();
      assert.ok(
        ["location", "x-action-redirect"].every(
          (name) => !includesSecret(headers[name] ?? "", secret),
        ),
        "The auth secret must be absent from redirects",
      );
    }
  } finally {
    page.off("request", onRequest);
    page.off("response", onResponse);
  }
}

function recoveryLink(mail, origin) {
  const link = /href="([^"]+token_hash=[^"]+)"/.exec(mail)?.[1]?.replaceAll("&amp;", "&");
  assert.ok(link, "No recovery hash in captured mail");
  const parsed = new URL(link);
  assert.ok(
    parsed.origin === origin &&
      parsed.pathname === "/auth/recovery/link" &&
      parsed.searchParams.has("state"),
    "Recovery link did not target the configured application origin and purpose",
  );
  return link;
}

async function openEmailLink(page, link) {
  try {
    await page.goto(link);
  } catch {
    throw new Error("The email link did not navigate to its confirmation screen");
  }
}

test("isolated Supabase Auth and Next.js lifecycle", { timeout: 420_000 }, async (t) => {
  const local = await localAuth(t);
  const frontend = await local.startFrontend();
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const client = () =>
    createClient(local.url, local.publishableKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    }).auth;
  const sensitive = [PASSWORD, NEW_PASSWORD, SHORT_PASSWORD];
  const owner = address();
  let registered = false;

  async function newBrowser(width = 1240, options = {}) {
    const { scriptsReady, ...contextOptions } = options;
    const context = await browser.newContext({
      viewport: { width, height: 920 },
      ...contextOptions,
    });
    await context.route(
      (url) => url.origin !== local.origin && url.origin !== local.url,
      (route) => route.abort(),
    );
    if (scriptsReady) {
      await context.route(`${local.origin}/_next/static/**/*.js`, async (route) => {
        await scriptsReady;
        await route.continue();
      });
    }
    const page = await context.newPage();
    return { context, page };
  }

  async function screenshot(page, file) {
    await fs.mkdir(screenshots, { recursive: true });
    await page.screenshot({
      path: path.join(screenshots, `${file}.png`),
      fullPage: true,
      style: "nextjs-portal { display: none }",
    });
  }

  async function signupLink(email) {
    const mail = await local.mailFor(email, SIGNUP_MAIL);
    const href = /href="([^"]+token_hash=[^"]+)"/.exec(mail)?.[1]?.replaceAll("&amp;", "&");
    assert.ok(href, "Verification email has a link");
    const link = new URL(href);
    assert.ok(link.origin === local.origin && link.pathname === "/auth/verify/link");
    sensitive.push(link.searchParams.get("token_hash"));
    return link.href;
  }

  async function verifySignup(page, link) {
    await openEmailLink(page, link);
    assert.equal(new URL(page.url()).search, "");
    await expect(page.getByRole("heading", { name: "Verify your email" })).toBeVisible();
    const post = page.waitForRequest(
      (request) =>
        request.method() === "POST" && new URL(request.url()).pathname === "/auth/verify",
    );
    await page.getByRole("button", { name: "Verify email", exact: true }).click();
    const request = await post;
    assert.equal(new URL(request.url()).search, "");
    const token = new URL(link).searchParams.get("token_hash");
    assert.ok(
      !includesSecret(request.postData() ?? "", token),
      "The link token stays in the HttpOnly cookie",
    );
    await expect(page.getByRole("status").filter({ hasText: "Email verified" })).toBeVisible();
  }

  function ageMail(email, minutes) {
    assert.match(email, /^auth-[0-9a-f]{12}@example\.test$/);
    return local.sql(
      `UPDATE auth.users SET confirmation_sent_at = now() - interval '${minutes} minutes', recovery_sent_at = now() - interval '${minutes} minutes' WHERE email = '${email}';`,
    );
  }

  await t.test(
    "browser registration, validation, verification and no-cache route enforcement",
    async () => {
      const { context, page } = await newBrowser();
      try {
        const rejected = await context.request.get(`${local.origin}/settings`, { maxRedirects: 0 });
        assert.equal(rejected.status(), 307);
        assert.match(rejected.headers()["cache-control"], /no-store/);
        await page.goto(`${local.origin}/auth/signup`);
        await expect(page.getByRole("heading", { name: "Create an account" })).toBeVisible();
        await screenshot(page, "signup-desktop");
        await page.getByLabel("First name").fill("Zoë");
        await page.getByLabel("Last name").fill("D’Arcy-Sato");
        await page.getByLabel("Email address").fill(owner);
        const password = page.getByLabel("New password", { exact: true });
        await submitSecret(page, password, SHORT_PASSWORD, async () => {
          await page.getByRole("button", { name: "Create account" }).click();
          await expect(page.locator("#auth-error")).toContainText("password requirements");
        });
        await expect(page.locator("#auth-error")).toContainText("password requirements");
        await expect(page.getByLabel("First name")).toHaveValue("Zoë");
        await expect(page.getByLabel("Email address")).toHaveValue(owner);
        await submitSecret(page, password, PASSWORD, async () => {
          await password.press("Enter");
          await expect(page.getByRole("heading", { name: "Check your inbox" })).toBeVisible();
        });
        const link = await signupLink(owner);
        await openEmailLink(page, link);
        const pending = await client().signInWithPassword({ email: owner, password: PASSWORD });
        assert.equal(
          pending.error?.code,
          "email_not_confirmed",
          "Opening the link does not verify email",
        );
        await screenshot(page, "verify-desktop");
        await verifySignup(page, link);
        await openEmailLink(page, link);
        await page.getByRole("button", { name: "Verify email", exact: true }).click();
        await expect(
          page.getByRole("alert").filter({ hasText: "invalid or expired" }),
        ).toBeVisible();
        await page.goto(`${local.origin}/auth/login`);
        await page.getByLabel("Email address").fill(owner);
        await submitSecret(
          page,
          page.getByLabel("Password", { exact: true }),
          PASSWORD,
          async () => {
            await page.getByRole("button", { name: "Sign in", exact: true }).click();
            await page.waitForURL(`${local.origin}/dashboard`);
          },
        );
        registered = true;
        const signedIn = await context.request.get(`${local.origin}/dashboard`, {
          maxRedirects: 0,
        });
        assert.equal(signedIn.status(), 200);
        const cacheControl = signedIn.headers()["cache-control"];
        assert.match(cacheControl, /\bno-store\b/);
        assert.doesNotMatch(cacheControl, /\b(?:public|s-maxage)\b/);
      } finally {
        await context.close();
      }
    },
  );

  await t.test(
    "provider confirms expiry, resend limits, duplicate registration and verification links",
    async () => {
      const auth = client();
      const email = address();
      const signup = await auth.signUp({
        email,
        password: PASSWORD,
        options: { emailRedirectTo: `${local.origin}/auth/verify/link` },
      });
      assert.ok(
        !signup.error && !signup.data.session && !signup.data.user?.user_metadata.first_name,
      );
      const firstLink = await signupLink(email);
      const early = await auth.resend({ type: "signup", email });
      assert.ok(early.error, "Provider must enforce signup resend cooldown");
      await ageMail(email, 11);
      const expired = await auth.verifyOtp({
        type: "signup",
        token_hash: new URL(firstLink).searchParams.get("token_hash"),
      });
      assert.ok(
        expired.error && !expired.data.session,
        "Expired verification link must not establish a session",
      );

      const resent = await auth.resend({
        type: "signup",
        email,
        options: {
          emailRedirectTo: `${local.origin}/auth/verify/link`,
        },
      });
      assert.equal(Boolean(resent.error), false);
      const replacement = await signupLink(email);
      assert.ok(replacement !== firstLink, "Resending delivers a replacement link");
      const { context, page } = await newBrowser();
      try {
        await verifySignup(page, replacement);
      } finally {
        await context.close();
      }
      if (registered) {
        const duplicate = await client().signUp({ email: owner, password: NEW_PASSWORD });
        assert.equal(Boolean(duplicate.data.session), false);
        const unchanged = await client().signInWithPassword({ email: owner, password: PASSWORD });
        assert.ok(
          unchanged.data.session,
          "Duplicate registration must preserve existing credentials",
        );
      }
    },
  );

  await t.test("password login and multiple device logout", { skip: !registered }, async () => {
    const a = client();
    const b = client();
    const denied = await a.signInWithPassword({ email: owner, password: NEW_PASSWORD });
    assert.ok(denied.error && !denied.data.session);
    const password = await a.signInWithPassword({ email: owner, password: PASSWORD });
    assert.ok(password.data.session);
    const signed = await b.signInWithPassword({ email: owner, password: PASSWORD });
    assert.ok(signed.data.session && signed.data.user.id === password.data.user.id);

    assert.equal(Boolean((await a.signOut({ scope: "local" })).error), false);
    assert.ok(
      (await a.refreshSession({ refresh_token: password.data.session.refresh_token })).error,
    );
    const other = await b.refreshSession({ refresh_token: signed.data.session.refresh_token });
    assert.ok(other.data.session);
    const third = await client().signInWithPassword({ email: owner, password: PASSWORD });
    assert.ok(third.data.session);
    assert.equal(Boolean((await b.signOut({ scope: "global" })).error), false);
    for (const session of [other.data.session, third.data.session]) {
      const ended = await client().refreshSession({ refresh_token: session.refresh_token });
      assert.ok(ended.error && !ended.data.session);
    }
  });

  await t.test(
    "verified recovery link works across browsers, rejects replay and revokes refresh sessions",
    { skip: !registered },
    async () => {
      const sender = await newBrowser(390);
      const receiver = await newBrowser();
      try {
        await ageMail(owner, 2);
        await sender.page.goto(`${local.origin}/auth/forgot-password`);
        await screenshot(sender.page, "forgot-mobile");
        for (const email of [address(), owner]) {
          await sender.page.getByLabel("Email address").fill(email);
          await sender.page.getByRole("button", { name: "Send reset link" }).click();
          await expect(
            sender.page.getByRole("heading", { name: "Check your inbox" }),
          ).toBeVisible();
          await expect(
            sender.page.getByText("If an account can use this address", { exact: false }),
          ).toBeVisible();
          if (email !== owner) await sender.page.goto(`${local.origin}/auth/forgot-password`);
        }
        const existing = await client().signInWithPassword({ email: owner, password: PASSWORD });
        assert.ok(existing.data.session);
        const link = recoveryLink(await local.mailFor(owner, RECOVERY_MAIL), local.origin);
        sensitive.push(new URL(link).searchParams.get("token_hash"));

        await sender.page.goto(`${local.origin}/auth/reset-password`);
        await expect(
          sender.page.getByRole("heading", { name: "Reset link unavailable" }),
        ).toBeVisible();
        await openEmailLink(sender.page, link);
        await expect(
          sender.page.getByRole("heading", { name: "Confirm password reset" }),
        ).toBeVisible();
        await openEmailLink(receiver.page, link);
        await expect(
          receiver.page.getByRole("heading", { name: "Confirm password reset" }),
        ).toBeVisible();
        assert.equal(new URL(receiver.page.url()).search, "");
        await screenshot(receiver.page, "recovery-desktop");
        await receiver.page.getByRole("button", { name: "Continue to reset" }).click();
        await expect(
          receiver.page.getByRole("heading", { name: "Choose a new password" }),
        ).toBeVisible();
        await screenshot(receiver.page, "reset-desktop");
        await sender.page.getByRole("button", { name: "Continue to reset" }).click();
        await expect(sender.page.locator("#auth-error")).toContainText("invalid or expired");

        const password = receiver.page.getByLabel("New password", { exact: true });
        await submitSecret(receiver.page, password, SHORT_PASSWORD, async () => {
          await receiver.page.getByRole("button", { name: "Reset password" }).click();
          await expect(receiver.page.locator("#auth-error")).toContainText("password requirements");
        });
        await submitSecret(receiver.page, password, NEW_PASSWORD, async () => {
          await receiver.page.getByRole("button", { name: "Reset password" }).click();
          await expect(
            receiver.page.getByRole("status").filter({ hasText: "Password updated" }),
          ).toBeVisible();
        });
        const signedOut = await receiver.context.request.get(`${local.origin}/dashboard`, {
          maxRedirects: 0,
        });
        assert.equal(signedOut.status(), 307);
        assert.ok(
          (await client().refreshSession({ refresh_token: existing.data.session.refresh_token }))
            .error,
        );
        assert.ok((await client().signInWithPassword({ email: owner, password: PASSWORD })).error);
        assert.ok(
          (await client().signInWithPassword({ email: owner, password: NEW_PASSWORD })).data
            .session,
        );

        await ageMail(owner, 2);
        await sender.page.goto(`${local.origin}/auth/forgot-password`);
        await sender.page.getByLabel("Email address").fill(owner);
        await sender.page.getByRole("button", { name: "Send reset link" }).click();
        await expect(sender.page.getByRole("heading", { name: "Check your inbox" })).toBeVisible();
        const expiredLink = recoveryLink(await local.mailFor(owner, RECOVERY_MAIL), local.origin);
        assert.ok(expiredLink !== link, "A new recovery email uses a different credential");
        sensitive.push(new URL(expiredLink).searchParams.get("token_hash"));
        await ageMail(owner, 11);
        await openEmailLink(sender.page, expiredLink);
        await sender.page.getByRole("button", { name: "Continue to reset" }).click();
        await expect(sender.page.locator("#auth-error")).toContainText("invalid or expired");
      } finally {
        await sender.context.close();
        await receiver.context.close();
      }
    },
  );

  await t.test("Recovery supports a Google-only identity without profile names", async () => {
    const email = address();
    const auth = client();
    const initial = await auth.signUp({
      email,
      password: PASSWORD,
      options: {
        emailRedirectTo: `${local.origin}/auth/verify/link`,
      },
    });
    const userId = initial.data.user?.id;
    const signupBrowser = await newBrowser();
    try {
      await verifySignup(signupBrowser.page, await signupLink(email));
    } finally {
      await signupBrowser.context.close();
    }
    assert.ok(userId && /^[0-9a-f-]{36}$/.test(userId));
    await auth.signOut({ scope: "global" });
    // Seed the identity shape for this disposable project. Google's actual login is tested separately with mocks.
    await local.sql(
      `UPDATE auth.identities SET provider = 'google', provider_id = 'fixture-' || user_id::text WHERE user_id = '${userId}' AND provider = 'email'; UPDATE auth.users SET encrypted_password = NULL, raw_app_meta_data = '{"provider":"google","providers":["google"]}', raw_user_meta_data = '{}' WHERE id = '${userId}';`,
    );

    await ageMail(email, 2);
    const { context, page } = await newBrowser();
    try {
      await page.goto(`${local.origin}/auth/forgot-password`);
      await page.getByLabel("Email address").fill(email);
      await page.getByRole("button", { name: "Send reset link" }).click();
      await expect(page.getByRole("heading", { name: "Check your inbox" })).toBeVisible();
      const link = recoveryLink(await local.mailFor(email, RECOVERY_MAIL), local.origin);
      sensitive.push(new URL(link).searchParams.get("token_hash"));
      await openEmailLink(page, link);
      await page.getByRole("button", { name: "Continue to reset" }).click();
      await expect(page.getByRole("heading", { name: "Choose a new password" })).toBeVisible();
      await page.getByLabel("New password", { exact: true }).fill(NEW_PASSWORD);
      await page.getByRole("button", { name: "Reset password" }).click();
      await expect(page.getByRole("status").filter({ hasText: "Password updated" })).toBeVisible();
      const after = await client().signInWithPassword({ email, password: NEW_PASSWORD });
      assert.equal(after.data.user?.id === userId && Boolean(after.data.session), true);
    } finally {
      await context.close();
    }
  });

  await t.test(
    "native forms register, verify, recover and sign in with JavaScript disabled",
    async () => {
      const email = address();
      const { context, page } = await newBrowser(390, { javaScriptEnabled: false });
      try {
        await page.goto(`${local.origin}/auth/signup`);
        await page.getByLabel("First name").fill("Local");
        await page.getByLabel("Last name").fill("Browser");
        await page.getByLabel("Email address").fill(email);
        const newPassword = page.getByLabel("New password", { exact: true });
        await submitSecret(page, newPassword, PASSWORD, async () => {
          await page.keyboard.press("Enter");
          await expect(page.getByRole("heading", { name: "Check your inbox" })).toBeVisible();
        });
        const original = await signupLink(email);
        await ageMail(email, 2);
        await page.getByRole("link", { name: "Send a new verification link" }).click();
        await page.getByLabel("Email address").fill(email);
        await page.getByRole("button", { name: "Send verification link", exact: true }).click();
        await expect(page.getByRole("heading", { name: "Check your inbox" })).toBeVisible();
        const replacement = await signupLink(email);
        assert.ok(replacement !== original, "The native resend delivered a replacement link");
        await verifySignup(page, replacement);

        await ageMail(email, 2);
        await page.goto(`${local.origin}/auth/forgot-password`);
        await page.getByLabel("Email address").fill(email);
        await page.getByRole("button", { name: "Send reset link" }).click();
        await expect(page.getByRole("heading", { name: "Check your inbox" })).toBeVisible();
        const link = recoveryLink(await local.mailFor(email, RECOVERY_MAIL), local.origin);
        sensitive.push(new URL(link).searchParams.get("token_hash"));
        await openEmailLink(page, link);
        await page.getByRole("button", { name: "Continue to reset" }).click();
        await expect(newPassword).toBeVisible();
        await submitSecret(page, newPassword, NEW_PASSWORD, async () => {
          await page.keyboard.press("Enter");
          await expect(
            page.getByRole("status").filter({ hasText: "Password updated" }),
          ).toBeVisible();
        });

        const password = page.getByLabel("Password", { exact: true });
        await page.getByLabel("Email address").fill(email);
        await submitSecret(page, password, NEW_PASSWORD, async () => {
          await page.keyboard.press("Enter");
          await page.waitForURL(`${local.origin}/dashboard`);
        });
        await page.goto(`${local.origin}/auth/logout-all`);
        await page.getByRole("button", { name: "Sign out on all devices" }).click();
        await page.waitForURL(`${local.origin}/auth/login`);
      } finally {
        await context.close();
      }
    },
  );

  await t.test(
    "keyboard submission with JavaScript still loading protects the password",
    { skip: !registered },
    async () => {
      let loadScripts;
      const scriptsReady = new Promise((resolve) => {
        loadScripts = resolve;
      });
      const { context, page } = await newBrowser(1240, { scriptsReady });
      try {
        await page.goto(`${local.origin}/auth/login`, { waitUntil: "commit" });
        const password = page.getByLabel("Password", { exact: true });
        await page.getByRole("button", { name: "Show password" }).click();
        await expect(password).toHaveAttribute("type", "password");
        await page.getByLabel("Email address").fill(owner);
        await submitSecret(page, password, NEW_PASSWORD, async () => {
          await page.keyboard.press("Enter");
          loadScripts();
          await page.waitForURL(`${local.origin}/dashboard`);
        });
        await page.getByRole("button", { name: /Zoë/ }).click();
        await page.getByRole("menuitem", { name: "Sign out", exact: true }).click();
        await page.waitForURL(`${local.origin}/auth/login`);
      } finally {
        loadScripts();
        await context.close();
      }
    },
  );

  assert.ok(
    sensitive.every((value) => value && !includesSecret(frontend.log(), value)),
    "Auth credentials appeared in frontend logs",
  );
});
