const assert = require("node:assert/strict");
const { test } = require("node:test");
const { ConfigurationError, readConfig } = require("../dist/config/env.js");

const settings = {
  SUPABASE_URL: "https://project.example/",
  SUPABASE_PUBLISHABLE_KEY: "sb_publishable_synthetic_test_fixture",
};

function rejects(overrides, field) {
  assert.throws(
    () => readConfig({ ...settings, ...overrides }),
    (error) =>
      error instanceof ConfigurationError &&
      error.message === "Backend configuration is invalid." &&
      error.fields.includes(field),
  );
}

function jwt(role, alg = "HS256", signature = Buffer.from("fixture").toString("base64url")) {
  const encode = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${encode({ alg })}.${encode({ role })}.${signature}`;
}

test("config uses safe defaults and supports explicit container binding", () => {
  assert.deepEqual(readConfig(settings), {
    host: "127.0.0.1",
    port: 4000,
    supabaseUrl: "https://project.example",
    supabasePublishableKey: settings.SUPABASE_PUBLISHABLE_KEY,
  });
  const configured = readConfig({
    ...settings,
    HOST: "0.0.0.0",
    PORT: "65535",
    SUPABASE_URL: "http://[::1]:54321",
    SUPABASE_PUBLISHABLE_KEY: jwt("anon"),
  });
  assert.equal(configured.host, "0.0.0.0");
  assert.equal(configured.port, 65535);
  assert.equal(configured.supabaseUrl, "http://[::1]:54321");
});

test("config reports missing provider setting names without printing values", () => {
  assert.throws(() => readConfig({}), { fields: ["SUPABASE_URL", "SUPABASE_PUBLISHABLE_KEY"] });
});

test("restricted API startup requires a valid owner UUID", () => {
  const restricted = { BULKMAILER_RESTRICTED_ACCESS: "true" };
  rejects(restricted, "BULKMAILER_RESTRICTED_OWNER_ID");
  rejects(
    { ...restricted, BULKMAILER_RESTRICTED_OWNER_ID: "invalid" },
    "BULKMAILER_RESTRICTED_OWNER_ID",
  );
  const owner = "10000000-0000-4000-8000-000000000001";
  assert.equal(
    readConfig({ ...settings, ...restricted, BULKMAILER_RESTRICTED_OWNER_ID: owner })
      .restrictedOwnerId,
    owner,
  );
});

test("config rejects malformed ports and bind addresses", () => {
  for (const PORT of ["", "0", "65536", "+40", "40.0", "4e2", " 4000", "4000\n"])
    rejects({ PORT }, "PORT");
  for (const HOST of ["", "0.0.0.0:1234", "https://example.com", "public.example", "127.0.0.1\n"])
    rejects({ HOST }, "HOST");
});

test("config rejects malformed and unsafe provider URLs", () => {
  for (const SUPABASE_URL of [
    "",
    "http://project.example",
    "http://127.1",
    "http://2130706433",
    "https://user:pass@project.example",
    "https://@project.example",
    "https://project.example?",
    "https://project.example#fragment",
    "https://project.example/path",
    "https://project.example\\path",
    "https://project.example:99999",
    "https://project.example\t",
    "//project.example",
  ])
    rejects({ SUPABASE_URL }, "SUPABASE_URL");
});

test("config rejects privileged, unknown and malformed Supabase credentials", () => {
  for (const SUPABASE_PUBLISHABLE_KEY of [
    "",
    "sb_secret_" + "synthetic_test_fixture",
    jwt("service_role"),
    jwt("authenticated"),
    jwt("anon", "none"),
    jwt("anon", "HS256", "Zh"),
    `${settings.SUPABASE_PUBLISHABLE_KEY}\n`,
    "sb_publishable_short",
  ])
    rejects({ SUPABASE_PUBLISHABLE_KEY }, "SUPABASE_PUBLISHABLE_KEY");
});
