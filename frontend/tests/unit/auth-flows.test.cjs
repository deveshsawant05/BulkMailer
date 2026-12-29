const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { test } = require("node:test");
const { load } = require("../fixtures/source-module.cjs");

const origin = "https://app.example.test";
const project = "https://project.example.test";
const inputs = load(readFileSync("src/lib/auth/input.ts", "utf8"), {});
const routes = load(readFileSync("src/lib/auth/routes.ts", "utf8"), {});
const providerUser = load(readFileSync("src/lib/auth/provider-user.ts", "utf8"), {});
const signup = {
  firstName: "Zoë",
  lastName: "D’Arcy",
  email: "a@example.test",
  password: "a fixture passphrase",
};
const verified = {
  id: "owner-fixture",
  role: "authenticated",
  email: signup.email,
  email_confirmed_at: "verified",
};

function form(values) {
  const data = new FormData();
  for (const [name, value] of Object.entries(values)) data.set(name, value);
  return data;
}

function fixture(
  auth,
  { requestOrigin = origin, captchaSiteKey, recovery = {}, signupToken } = {},
) {
  const cookies = new Map();
  if (signupToken) cookies.set(inputs.PENDING_SIGNUP_COOKIE, signupToken);
  const config = {
    getAuthOrigin: () => origin,
    getRecoverySigningKey: () => Buffer.alloc(32, 42),
    getCaptchaSiteKey: () => captchaSiteKey,
  };
  const cookieStore = {
    get: (name) => (cookies.has(name) ? { value: cookies.get(name) } : undefined),
    set: (name, value) => cookies.set(name, value),
  };
  const recoveryModule = load(
    readFileSync("src/lib/auth/recovery.ts", "utf8"),
    {},
    {
      "server-only": {},
      "next/headers": { cookies: async () => cookieStore },
      "@/lib/auth/config": config,
      "@/lib/auth/input": inputs,
      "@/lib/auth/provider-user": providerUser,
    },
  );
  const actions = load(
    readFileSync("src/app/auth/flows.ts", "utf8"),
    {},
    {
      "@supabase/supabase-js": { createClient: () => ({ auth }) },
      "next/headers": {
        cookies: async () => cookieStore,
        headers: async () => new Headers({ origin: requestOrigin }),
      },
      "@/lib/auth/config": config,
      "@/lib/auth/input": inputs,
      "@/lib/auth/provider-user": providerUser,
      "@/lib/auth/recovery": { ...recoveryModule, ...recovery },
      "@/lib/auth/routes": routes,
      "@/lib/config/public": { getPublicSupabaseConfig: () => ({ url: project, key: "fixture" }) },
      "@/lib/supabase/server": { createClient: async () => ({ auth }) },
    },
  );
  return { ...actions, ...recoveryModule };
}

test("registration projects only display metadata and normalizes duplicate-account responses", async () => {
  let input;
  const { register } = fixture({
    signUp: async (value) => {
      input = value;
      return { data: { session: null }, error: null };
    },
  });
  assert.deepEqual(await register(form(signup)), { kind: "sent" });
  assert.equal(input.options.emailRedirectTo, `${origin}/auth/verify/link`);
  assert.deepEqual(input.options.data, {
    first_name: "Zoë",
    last_name: "D’Arcy",
    name: "Zoë D’Arcy",
  });
  const existing = fixture({
    signUp: async () => ({
      error: { code: "user_already_exists", status: 422, message: "private-provider-detail" },
    }),
  });
  assert.deepEqual(await existing.register(form(signup)), { kind: "sent" });
});

test("public email actions normalize provider account differences and forward CAPTCHA when configured", async () => {
  const captured = [];
  const actions = fixture(
    {
      resend: async (value) => {
        captured.push(value);
        return { error: { status: 422, code: "user_not_found" } };
      },
      resetPasswordForEmail: async (_email, options) => {
        captured.push(options);
        return { error: { status: 404, code: "user_not_found" } };
      },
    },
    { captchaSiteKey: "synthetic_site_public" },
  );
  assert.equal((await actions.resendSignupLink(form({ email: signup.email }))).kind, "error");
  const values = { email: signup.email, captchaToken: "synthetic-check" };
  assert.deepEqual(await actions.resendSignupLink(form(values)), { kind: "sent" });
  assert.deepEqual(await actions.requestPasswordRecovery(form(values)), { kind: "sent" });
  assert.deepEqual(captured[0], {
    email: values.email,
    type: "signup",
    options: { captchaToken: values.captchaToken, emailRedirectTo: `${origin}/auth/verify/link` },
  });
  const link = new URL(captured[1].redirectTo);
  assert.equal(`${link.origin}${link.pathname}`, `${origin}/auth/recovery/link`);
  assert.ok(link.searchParams.get("state"));
});

test("Google initiates identity-only OAuth with a trusted callback and a validated provider URL", async () => {
  let attempt;
  const auth = {
    signInWithOAuth: async (input) => {
      attempt = input;
      return { data: { url: `${project}/auth/v1/authorize?provider=google` }, error: null };
    },
  };
  const rejected = await fixture(auth, {
    requestOrigin: "https://other.example.test",
  }).googleSignIn("/settings");
  assert.equal(rejected.kind, "error");
  assert.equal(attempt, undefined);
  assert.equal((await fixture(auth).googleSignIn("//other.example.test")).kind, "navigate");
  assert.deepEqual(attempt, {
    provider: "google",
    options: {
      scopes: "openid email profile",
      redirectTo: `${origin}/auth/callback?next=%2Fdashboard`,
      skipBrowserRedirect: true,
    },
  });
  const unexpected = fixture({
    signInWithOAuth: async () => ({
      data: { url: "https://other.example.test/auth/v1/authorize" },
    }),
  });
  assert.equal((await unexpected.googleSignIn("/settings")).kind, "error");
});

test("email delivery and provider configuration failures do not show inbox success", async () => {
  const error = { status: 422, code: "email_provider_disabled" };
  const actions = fixture({
    signUp: async () => ({ error }),
    resend: async () => ({ error }),
    resetPasswordForEmail: async () => ({ error }),
  });
  const email = { email: signup.email };
  for (const result of [
    await actions.register(form(signup)),
    await actions.resendSignupLink(form(email)),
    await actions.requestPasswordRecovery(form(email)),
  ]) {
    assert.equal(result.kind, "error");
    assert.doesNotMatch(result.message, /email_provider_disabled/);
  }
});

test("signup confirmation consumes a cookie-bound link by POST without installing a browser session", async () => {
  const signupToken = "synthetic_verification_link";
  const attempts = [];
  const auth = {
    verifyOtp: async (input) => {
      attempts.push(input);
      return { data: { user: verified, session: {} }, error: null };
    },
    signOut: async (input) => {
      attempts.push(input);
      return { error: null };
    },
  };
  assert.equal((await fixture(auth).confirmSignupLink()).kind, "error");
  assert.equal(
    (
      await fixture(auth, {
        signupToken,
        requestOrigin: "https://other.example.test",
      }).confirmSignupLink()
    ).kind,
    "error",
  );
  assert.deepEqual(attempts, []);
  const actions = fixture(auth, { signupToken });
  assert.deepEqual(await actions.confirmSignupLink(), {
    kind: "navigate",
    to: "/auth/login?notice=email-verified",
  });
  assert.deepEqual(attempts, [{ type: "signup", token_hash: signupToken }, { scope: "local" }]);
  assert.equal((await actions.confirmSignupLink()).kind, "error");
});

test("reset requires a verified recovery proof and global logout rejects provider failure", async () => {
  const scope = [];
  let updates = 0;
  const auth = {
    updateUser: async () => {
      updates++;
    },
    getUser: async () => ({ data: { user: verified }, error: null }),
    signOut: async (input) => {
      scope.push(input.scope);
      return {
        error: input.scope === "global" ? { status: 503, message: "synthetic-secret" } : null,
      };
    },
  };
  const actions = fixture(auth);
  assert.equal((await actions.resetPassword(form({ password: signup.password }))).kind, "error");
  assert.equal(updates, 0);
  const result = await actions.logout(form({ scope: "global" }));
  assert.equal(result.kind, "error");
  assert.ok(!JSON.stringify(result).includes("synthetic-secret"));
  assert.equal((await actions.logout(form({ scope: "local" }))).kind, "navigate");
  assert.deepEqual(scope, ["global", "local"]);
});

test("signed recovery request state is short-lived and bound to the intended email", () => {
  const actions = fixture({});
  const key = Buffer.alloc(32, 42);
  const state = actions.createRecoveryState(key, signup.email);
  const recipient = actions.validateRecoveryState(key, state);
  assert.ok(recipient);
  assert.equal(actions.matchesRecoveryRecipient(key, recipient, signup.email.toUpperCase()), true);
  assert.equal(actions.matchesRecoveryRecipient(key, recipient, "b@example.test"), false);
  assert.equal(actions.validateRecoveryState(Buffer.alloc(32), state), undefined);
  assert.equal(actions.validateRecoveryState(key, state.replace(/^\d+\./, "1.")), undefined);
});
