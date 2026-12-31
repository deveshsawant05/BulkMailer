const assert = require("node:assert/strict");
const { test } = require("node:test");
const request = require("supertest");
const pino = require("pino");
const { createApp } = require("../dist/app.js");
const { readConfig } = require("../dist/config/env.js");
const { createUserVerifier } = require("../dist/modules/auth/verify-user.js");
const { listen } = require("./fixtures/loopback.cjs");

const KEY = "sb_publishable_synthetic_test_fixture";
const USER = {
  id: "7bf924e4-fb1f-4b45-8f4a-3db0e5fc093e",
  role: "authenticated",
  is_anonymous: false,
  email: "private-metadata@example.invalid",
  email_confirmed_at: "2026-01-01T00:00:00Z",
};

function service(url, restrictedOwnerId) {
  const config = readConfig({
    SUPABASE_URL: url,
    SUPABASE_PUBLISHABLE_KEY: KEY,
    ...(restrictedOwnerId
      ? {
          BULKMAILER_RESTRICTED_ACCESS: "true",
          BULKMAILER_RESTRICTED_OWNER_ID: restrictedOwnerId,
        }
      : {}),
  });
  const app = createApp({
    verifyUser: createUserVerifier(config),
    logger: pino({ level: "silent" }),
  });
  return (variant) =>
    request(app).get("/api/v1/me").set("Authorization", `Bearer synthetic.${variant}.fixture`);
}

test("real Supabase SDK uses the configured Auth endpoint and accepts only permanent verified users", async (t) => {
  const upstreamRequests = [];
  const url = await listen(t, (req, res) => {
    upstreamRequests.push([req.method, req.url, req.headers.apikey, req.headers.authorization]);
    res.setHeader("Content-Type", "application/json");
    const { authorization } = req.headers;
    if (authorization === "Bearer synthetic.anonymous.fixture") {
      res.end(JSON.stringify({ ...USER, is_anonymous: true }));
    } else if (authorization === "Bearer synthetic.service.fixture") {
      res.end(JSON.stringify({ ...USER, role: "service_role" }));
    } else if (authorization === "Bearer synthetic.unconfirmed.fixture") {
      res.end(JSON.stringify({ ...USER, email_confirmed_at: null }));
    } else {
      res.end(JSON.stringify(USER));
    }
  });
  const get = service(url);
  assert.deepEqual(upstreamRequests, []);
  const [verified] = await Promise.all([
    get("valid").expect(200),
    get("anonymous").expect(401),
    get("service").expect(401),
    get("unconfirmed").expect(403),
  ]);
  assert.deepEqual(verified.body, { data: { id: USER.id } });
  assert.deepEqual(
    upstreamRequests.sort(),
    ["anonymous", "service", "unconfirmed", "valid"].map((variant) => [
      "GET",
      "/auth/v1/user",
      KEY,
      `Bearer synthetic.${variant}.fixture`,
    ]),
  );
  await service(url, USER.id)("valid").expect(200);
  await service(url, "10000000-0000-4000-8000-000000000001")("valid").expect(403);
});

test("SDK rejects expired and revoked sessions and separates provider failures", async (t) => {
  const outcomes = {
    rejected: [401, "bad_jwt"],
    expired: [400, "bad_jwt"],
    wrongAudience: [400, "validation_failed"],
    revoked: [403, "session_not_found"],
    limited: [429, "over_request_rate_limit"],
    unavailable: [502, "unexpected_failure"],
  };
  const url = await listen(t, (req, res) => {
    res.setHeader("Content-Type", "application/json");
    res.setHeader("X-Supabase-Api-Version", "2024-01-01");
    const variant = req.headers.authorization.split(".")[1];
    if (variant === "malformed") return res.end(JSON.stringify({ unexpected: true }));
    const [status, code] = outcomes[variant];
    res.writeHead(status).end(JSON.stringify({ code, msg: "synthetic-private-provider-response" }));
  });
  const get = service(url);
  for (const [variant, status, code] of [
    ["rejected", 401, "UNAUTHENTICATED"],
    ["expired", 401, "UNAUTHENTICATED"],
    ["wrongAudience", 401, "UNAUTHENTICATED"],
    ["revoked", 401, "UNAUTHENTICATED"],
    ["limited", 503, "DEPENDENCY_UNAVAILABLE"],
    ["unavailable", 503, "DEPENDENCY_UNAVAILABLE"],
    ["malformed", 503, "DEPENDENCY_UNAVAILABLE"],
  ]) {
    const response = await get(variant).expect(status);
    assert.equal(response.body.error.code, code);
    assert.ok(!response.text.includes("synthetic-"));
  }
});

test("SDK requests time out and redirects cannot forward provider credentials", async (t) => {
  let redirected = false;
  const redirect = await listen(t, (_req, res) => {
    redirected = true;
    res.end();
  });
  const url = await listen(t, (req, res) => {
    if (req.headers.authorization === "Bearer synthetic.redirect.fixture") {
      res.writeHead(302, { Location: redirect }).end();
    }
  });
  const get = service(url);
  const [timeout] = await Promise.all([
    get("timeout").timeout(4500).expect(503),
    get("redirect").expect(503),
  ]);
  assert.equal(timeout.body.error.code, "DEPENDENCY_UNAVAILABLE");
  assert.equal(redirected, false);
});
