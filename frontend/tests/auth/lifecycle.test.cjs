const assert = require("node:assert/strict");
const { randomBytes } = require("node:crypto");
const fs = require("node:fs/promises");
const path = require("node:path");
const { test } = require("node:test");
const { createClient } = require("@supabase/supabase-js");
const { chromium, expect: playwrightExpect } = require("@playwright/test");
const { localAuth } = require("../fixtures/local-auth.cjs");

const PASSWORD = "a fixture passphrase";
const NEW_PASSWORD = "a new fixture passphrase";
const SIGNUP_MAIL = "Verify your BulkMailer email";
const LOGIN_MAIL = "Your BulkMailer sign-in code";
const RECOVERY_MAIL = "Reset your BulkMailer password";
const screenshots = path.resolve(".test-work/phase-3-screenshots");
const address = () => `auth-${randomBytes(6).toString("hex")}@example.test`;
const expect = playwrightExpect.configure({ timeout: 15_000 });

function codeFrom(mail) {
  const code = />\s*(\d{6})\s*</.exec(mail)?.[1];
  assert.ok(code, "No six-digit code in captured mail");
  return code;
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

async function openRecovery(page, link) {
  try {
    await page.goto(link);
  } catch {
    throw new Error("The recovery link did not navigate to its confirmation screen");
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
  const sensitive = [];
  const owner = address();
  let registered = false;

  async function newBrowser(width = 1240) {
    const context = await browser.newContext({ viewport: { width, height: 920 } });
    await context.route("**/*", (route) => {
      const origin = new URL(route.request().url()).origin;
      return origin === local.origin || origin === local.url ? route.continue() : route.abort();
    });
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

  async function mailCode(email, subject) {
    const code = codeFrom(await local.mailFor(email, subject));
    sensitive.push(code);
    return code;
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
        await page.getByLabel("New password", { exact: true }).fill("too short");
        await page.getByRole("button", { name: "Create account" }).click();
        await expect(page.locator("#auth-error")).toContainText("password requirements");
        await expect(page.getByLabel("First name")).toHaveValue("Zoë");
        await expect(page.getByLabel("Email address")).toHaveValue(owner);
        await page.getByLabel("New password", { exact: true }).fill(PASSWORD);
        await page.getByRole("button", { name: "Create account" }).click();
        await expect(page.getByRole("heading", { name: "Verify your email" })).toBeVisible();
        const code = await mailCode(owner, SIGNUP_MAIL);

        const pending = await client().signInWithPassword({ email: owner, password: PASSWORD });
        assert.equal(pending.error?.code, "email_not_confirmed");
        await screenshot(page, "verify-desktop");
        const input = page.getByLabel("Six-digit code");
        await expect(input).toHaveAttribute("autocomplete", "one-time-code");
        await expect(input).toHaveAttribute("inputmode", "numeric");
        await input.fill(code === "123456" ? "234567" : "123456");
        await page.getByRole("button", { name: "Verify code" }).click();
        await expect(page.locator("#auth-error")).toContainText("invalid or expired");
        await expect(page.getByRole("button", { name: /resend in/ })).toBeDisabled();
        await context.grantPermissions(["clipboard-read", "clipboard-write"]);
        await page.evaluate((value) => navigator.clipboard.writeText(value), code);
        await input.focus();
        await page.keyboard.press("Control+V");
        assert.ok(
          (await input.inputValue()) === code,
          "The complete OTP can be pasted into the code field",
        );
        await page.getByRole("button", { name: "Verify code" }).click();
        await page.waitForURL(`${local.origin}/dashboard`);
        registered = true;
        const signedIn = await context.request.get(`${local.origin}/dashboard`, {
          maxRedirects: 0,
        });
        assert.equal(signedIn.status(), 200);
        assert.match(signedIn.headers()["cache-control"], /private.*no-store/);
        const replay = await client().verifyOtp({ type: "signup", email: owner, token: code });
        assert.ok(
          replay.error && !replay.data.session,
          "Used signup code must not establish a session",
        );
      } finally {
        await context.close();
      }
    },
  );

  await t.test(
    "provider confirms expiry, resend limits, duplicate registration and OTP separation",
    async () => {
      const auth = client();
      const email = address();
      const signup = await auth.signUp({ email, password: PASSWORD });
      assert.ok(
        !signup.error && !signup.data.session && !signup.data.user?.user_metadata.first_name,
      );
      const firstCode = await mailCode(email, SIGNUP_MAIL);
      const early = await auth.resend({ type: "signup", email });
      assert.ok(early.error, "Provider must enforce signup resend cooldown");
      await ageMail(email, 11);
      const expired = await auth.verifyOtp({ type: "signup", email, token: firstCode });
      assert.ok(
        expired.error && !expired.data.session,
        "Expired signup code must not establish a session",
      );

      const alternate = await auth.signInWithOtp({ email, options: { shouldCreateUser: false } });
      assert.equal(Boolean(alternate.error), false);
      const replacement = await mailCode(email, SIGNUP_MAIL);
      const wrongFlow = await auth.verifyOtp({ type: "magiclink", email, token: replacement });
      assert.ok(
        wrongFlow.error && !wrongFlow.data.session,
        "Signup code must not sign in through the passwordless login form",
      );
      const confirmed = await auth.verifyOtp({ type: "signup", email, token: replacement });
      assert.ok(confirmed.data.session && confirmed.data.user.email_confirmed_at);

      const unknownEmail = address();
      const unknown = await client().signInWithOtp({
        email: unknownEmail,
        options: { shouldCreateUser: false },
      });
      assert.ok(unknown.error);
      assert.equal((await local.messages(unknownEmail)).length, 0);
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

  await t.test(
    "passwordless login, single-use codes and multiple device logout",
    { skip: !registered },
    async () => {
      const a = client();
      const b = client();
      const denied = await a.signInWithPassword({ email: owner, password: NEW_PASSWORD });
      assert.ok(denied.error && !denied.data.session);
      const password = await a.signInWithPassword({ email: owner, password: PASSWORD });
      assert.ok(password.data.session);
      await ageMail(owner, 2);
      const request = await b.signInWithOtp({ email: owner, options: { shouldCreateUser: false } });
      assert.equal(Boolean(request.error), false);
      const code = await mailCode(owner, LOGIN_MAIL);
      const signed = await b.verifyOtp({ type: "magiclink", email: owner, token: code });
      assert.ok(signed.data.session && signed.data.user.id === password.data.user.id);
      const used = await client().verifyOtp({ type: "magiclink", email: owner, token: code });
      assert.ok(used.error && !used.data.session);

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
    },
  );

  await t.test(
    "verified recovery link works across browsers, rejects replay and revokes refresh sessions",
    { skip: !registered },
    async () => {
      const sender = await newBrowser(390);
      const receiver = await newBrowser();
      try {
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
        await openRecovery(sender.page, link);
        await expect(
          sender.page.getByRole("heading", { name: "Confirm password reset" }),
        ).toBeVisible();
        await openRecovery(receiver.page, link);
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

        await receiver.page.getByLabel("New password", { exact: true }).fill("too short");
        await receiver.page.getByRole("button", { name: "Reset password" }).click();
        await expect(receiver.page.locator("#auth-error")).toContainText("password requirements");
        await receiver.page.getByLabel("New password", { exact: true }).fill(NEW_PASSWORD);
        await receiver.page.getByRole("button", { name: "Reset password" }).click();
        await expect(receiver.page.getByRole("status")).toContainText("Password updated");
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
        await openRecovery(sender.page, expiredLink);
        await sender.page.getByRole("button", { name: "Continue to reset" }).click();
        await expect(sender.page.locator("#auth-error")).toContainText("invalid or expired");
      } finally {
        await sender.context.close();
        await receiver.context.close();
      }
    },
  );

  await t.test(
    "Supabase email-code login and recovery support a Google-only identity without profile names",
    async () => {
      const email = address();
      const auth = client();
      await auth.signUp({ email, password: PASSWORD });
      const initial = await auth.verifyOtp({
        type: "signup",
        email,
        token: await mailCode(email, SIGNUP_MAIL),
      });
      const userId = initial.data.user?.id;
      assert.ok(userId && /^[0-9a-f-]{36}$/.test(userId));
      await auth.signOut({ scope: "global" });
      // Seed the identity shape for this disposable project. Google's actual login is tested separately with mocks.
      await local.sql(
        `UPDATE auth.identities SET provider = 'google', provider_id = 'fixture-' || user_id::text WHERE user_id = '${userId}' AND provider = 'email'; UPDATE auth.users SET encrypted_password = NULL, raw_app_meta_data = '{"provider":"google","providers":["google"]}', raw_user_meta_data = '{}' WHERE id = '${userId}';`,
      );
      await ageMail(email, 2);
      const sent = await client().signInWithOtp({ email, options: { shouldCreateUser: false } });
      assert.equal(Boolean(sent.error), false);
      const signed = await client().verifyOtp({
        type: "magiclink",
        email,
        token: await mailCode(email, LOGIN_MAIL),
      });
      assert.equal(signed.data.user?.id === userId && Boolean(signed.data.session), true);
      assert.equal(Boolean(signed.data.user.user_metadata.first_name), false);

      await ageMail(email, 2);
      const { context, page } = await newBrowser();
      try {
        await page.goto(`${local.origin}/auth/forgot-password`);
        await page.getByLabel("Email address").fill(email);
        await page.getByRole("button", { name: "Send reset link" }).click();
        await expect(page.getByRole("heading", { name: "Check your inbox" })).toBeVisible();
        const link = recoveryLink(await local.mailFor(email, RECOVERY_MAIL), local.origin);
        sensitive.push(new URL(link).searchParams.get("token_hash"));
        await openRecovery(page, link);
        await page.getByRole("button", { name: "Continue to reset" }).click();
        await expect(page.getByRole("heading", { name: "Choose a new password" })).toBeVisible();
        await page.getByLabel("New password", { exact: true }).fill(NEW_PASSWORD);
        await page.getByRole("button", { name: "Reset password" }).click();
        await expect(page.getByRole("status")).toContainText("Password updated");
        const after = await client().signInWithPassword({ email, password: NEW_PASSWORD });
        assert.equal(after.data.user?.id === userId && Boolean(after.data.session), true);
      } finally {
        await context.close();
      }
    },
  );

  assert.ok(
    sensitive.every((value) => value && !frontend.log().includes(value)),
    "Auth credentials appeared in frontend logs",
  );
});
