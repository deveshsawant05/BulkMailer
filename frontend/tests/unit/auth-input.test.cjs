const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { test } = require("node:test");
const { load } = require("../fixtures/source-module.cjs");

const from = (path, env = {}, mocks = {}) => load(readFileSync(`src/${path}`, "utf8"), env, mocks);
const { authInputs, parseForm } = from("lib/auth/input.ts");
const routes = from("lib/auth/routes.ts");
const responses = from("lib/auth/responses.ts");
const providerUser = from("lib/auth/provider-user.ts");
const publicValidation = require("../../src/lib/config/public-validation.cjs");
const env = (url, mode = "production") =>
  from(
    "lib/auth/config.ts",
    { AUTH_APP_ORIGIN: url, NODE_ENV: mode },
    {
      "server-only": {},
      "@/lib/config/public-validation.cjs": publicValidation,
    },
  );

function form(values) {
  const body = new FormData();
  for (const [key, value] of Object.entries(values)) body.set(key, value);
  return body;
}

test("registration allowlists bounded names, email, and a byte-safe passphrase", () => {
  const fields = {
    firstName: "  Zoë Anne ",
    lastName: "D’Arcy-Sato",
    email: "Zoe+test@example.test",
    password: " a long passphrase ",
  };
  const result = parseForm(authInputs.signup, form(fields));
  assert.equal(result.success, true);
  assert.deepEqual(result.data, { ...fields, firstName: "Zoë Anne" });

  for (const change of [
    { firstName: "<em>name</em>" },
    { lastName: "   " },
    { lastName: "界".repeat(161) },
    { email: "missing-domain" },
    { password: "x".repeat(7) },
    { password: "界".repeat(25) },
    { options: '{"data":{"role":"owner"}}' },
    { role: "owner" },
  ])
    assert.equal(parseForm(authInputs.signup, form({ ...fields, ...change })).success, false);

  assert.equal(
    parseForm(authInputs.signup, form({ ...fields, password: "x".repeat(8) })).success,
    true,
  );
  assert.equal(parseForm(authInputs.reset, form({ password: "x".repeat(7) })).success, false);
  assert.equal(parseForm(authInputs.reset, form({ password: "x".repeat(8) })).success, true);
  assert.equal(parseForm(authInputs.reset, form({ password: "界".repeat(24) })).success, true);
  assert.equal(parseForm(authInputs.reset, form({ password: "x".repeat(64) })).success, true);
  assert.equal(
    parseForm(authInputs.login, form({ email: fields.email, password: "old" })).success,
    true,
  );
});

test("form boundaries reject duplicate, non-text, missing and unexpected values", () => {
  const values = form({ email: "a@example.test", password: "test" });
  values.append("email", "b@example.test");
  assert.equal(parseForm(authInputs.login, values).success, false);
  const file = form({ email: "a@example.test" });
  file.set("password", new Blob(["synthetic"]), "fixture.txt");
  assert.equal(parseForm(authInputs.login, file).success, false);
  assert.equal(parseForm(authInputs.logout, form({ scope: "others" })).success, false);
  assert.equal(parseForm(authInputs.reset, form({ password: "x".repeat(4097) })).success, false);
  assert.equal(parseForm(authInputs.signup, {}).success, false);
});

test("origin is explicit and production requires HTTPS", () => {
  assert.equal(
    env("https://app.example.test:9443/").getAuthOrigin(),
    "https://app.example.test:9443",
  );
  assert.equal(
    env("http://127.0.0.1:3000", "development").getAuthOrigin(),
    "http://127.0.0.1:3000",
  );
  for (const value of [
    undefined,
    "http://127.0.0.1",
    "https://app.example.test:99999",
    "https://u@host.test",
    "https://app.example.test/.",
    "https://app.example.test?",
    "https://%61pp.example.test",
  ]) {
    assert.equal(env(value).getAuthOrigin(), undefined);
  }
  const { isAuthRequestOrigin } = env("https://app.example.test");
  assert.equal(isAuthRequestOrigin("https://app.example.test"), true);
  for (const value of [null, "https://app.example.test:444", "https://other.example.test"]) {
    assert.equal(isAuthRequestOrigin(value), false);
  }
});

test("redirect destinations require an exact internal route", () => {
  assert.equal(routes.authDestination("/settings"), "/settings");
  for (const value of [
    "https://other.test",
    "//other.test",
    "/\\other.test",
    "javascript:void(0)",
    "/auth/callback",
    "/auth/recovery",
    "/settings/..",
    "/settings?test=1",
    "/%5cother.test",
    "%252Fsettings",
    "/%ZZ",
    "http://127.0.0.1:4000/",
  ]) {
    assert.equal(routes.authDestination(value), "/dashboard", value);
  }
});

test("OAuth callback exchanges only a valid code and ignores inbound host and provider errors", async () => {
  const origin = "https://app.example.test";
  const received = [];
  const { GET } = from(
    "app/auth/callback/route.ts",
    {},
    {
      "@/lib/auth/config": { getAuthOrigin: () => origin },
      "@/lib/auth/provider-user": providerUser,
      "@/lib/auth/responses": responses,
      "@/lib/auth/routes": routes,
      "@/lib/supabase/server": {
        createClient: async () => ({
          auth: {
            exchangeCodeForSession: async (code, options) => {
              received.push({ code, options });
              return {
                data: {
                  session: {},
                  user: {
                    email: "a@example.test",
                    email_confirmed_at: "now",
                    role: "authenticated",
                  },
                },
                error: null,
              };
            },
          },
        }),
      },
    },
  );
  for (const query of [
    "code=a",
    "code=abcdefghij012345&code=duplicate",
    "error=access_denied&error_description=synthetic-private",
    "code=abcdefghij012345&type=recovery",
    "code=abcdefghij012345&sb_flow_id=%2Fvar%2Finvalid",
  ]) {
    const result = await GET(new Request(`https://inbound.example.test/auth/callback?${query}`));
    assert.equal(result.headers.get("location"), `${origin}/auth/error?issue=google`);
  }
  assert.deepEqual(received, []);
  const result = await GET(
    new Request(
      "https://inbound.example.test:8888/auth/callback?code=abcdefghij012345&next=%2F%2Fexample.test&sb_flow_id=safe_fixture_flow",
      {
        headers: { "x-forwarded-host": "other.example.test", Host: "other.example.test" },
      },
    ),
  );
  assert.deepEqual(received, [
    { code: "abcdefghij012345", options: { flowId: "safe_fixture_flow" } },
  ]);
  assert.equal(result.headers.get("location"), `${origin}/dashboard`);
  assert.match(result.headers.get("cache-control"), /no-store/);
  assert.equal(result.headers.get("referrer-policy"), "no-referrer");
});
