const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const { load } = require("../fixtures/source-module.cjs");
const { availablePort } = require("../fixtures/next-sandbox.cjs");
const { listen } = require("../../../backend/tests/fixtures/loopback.cjs");
const { createApp } = require("../../../backend/dist/app.js");
const { readConfig } = require("../../../backend/dist/config/env.js");
const { createUserVerifier } = require("../../../backend/dist/modules/auth/verify-user.js");
const publicConfig = require("../../src/lib/config/public-validation.cjs");

const source = readFileSync(path.join(__dirname, "../../src/lib/backend/client.ts"), "utf8");
const USER_ID = "670c0c14-55ac-4a39-9fab-596c59ef7da6";
const ACCESS_TOKEN = "synthetic.access.fixture";
const REFRESH_TOKEN = "synthetic-private-refresh";
const PROJECT_KEY = "sb_publishable_synthetic_test_fixture";

function withSession(base, session, nodeEnv = "test") {
  const env = { NODE_ENV: nodeEnv, BACKEND_BASE_URL: base };
  return load(source, env, {
    "server-only": {},
    "@/lib/config/public-validation.cjs": publicConfig,
    "@/lib/supabase/server": {
      createClient: async () => ({ auth: { getSession: async () => ({ data: { session } }) } }),
    },
  }).getBackendIdentity;
}

test("Next client forwards only the session access token and accepts only Express-verified identity", async (t) => {
  const upstream = [];
  const supabaseUrl = await listen(t, (req, res) => {
    upstream.push([req.url, req.headers.authorization, req.headers.apikey]);
    res.setHeader("Content-Type", "application/json");
    if (req.headers.authorization !== `Bearer ${ACCESS_TOKEN}`) return res.writeHead(401).end("{}");
    res.end(
      JSON.stringify({
        id: USER_ID,
        role: "authenticated",
        is_anonymous: false,
        email: "fixture@example.test",
        email_confirmed_at: "2026-01-01T00:00:00Z",
      }),
    );
  });
  const app = createApp({
    verifyUser: createUserVerifier(
      readConfig({
        SUPABASE_URL: supabaseUrl,
        SUPABASE_PUBLISHABLE_KEY: PROJECT_KEY,
      }),
    ),
  });
  const received = [];
  const address = await listen(t, (req, res) => {
    received.push([req.url, req.headers]);
    app(req, res);
  });
  const session = {
    access_token: ACCESS_TOKEN,
    refresh_token: REFRESH_TOKEN,
    user: { id: "forged-user" },
  };
  assert.deepEqual(await withSession(address, session)(), {
    status: "authenticated",
    userId: USER_ID,
  });
  assert.deepEqual(
    await withSession(address, { ...session, access_token: "synthetic.rejected.fixture" })(),
    { status: "unauthenticated" },
  );
  assert.deepEqual(upstream, [
    ["/auth/v1/user", `Bearer ${ACCESS_TOKEN}`, PROJECT_KEY],
    ["/auth/v1/user", "Bearer synthetic.rejected.fixture", PROJECT_KEY],
  ]);
  for (const [route, headers] of received) {
    assert.equal(route, "/api/v1/me");
    assert.equal(headers.cookie, undefined);
    assert.equal(headers["x-user-id"], undefined);
    assert.ok(!JSON.stringify(headers).includes(REFRESH_TOKEN));
  }
});

test("Next client is lazy and rejects unsafe, absent or production HTTP backend origins", async () => {
  let sessionLoads = 0;
  for (const origin of [
    undefined,
    "",
    "//backend.example",
    "http://backend.example",
    "https://a:b@backend.example",
    "https://backend.example/?",
    "https://backend.example#frag",
    "https://backend.example/other",
    "http://127.0.0.1:4000",
  ]) {
    const client = load(
      source,
      { NODE_ENV: "production", BACKEND_BASE_URL: origin },
      {
        "server-only": {},
        "@/lib/config/public-validation.cjs": publicConfig,
        "@/lib/supabase/server": {
          createClient: () => {
            sessionLoads++;
          },
        },
      },
    );
    assert.deepEqual(await client.getBackendIdentity(), { status: "unavailable" });
  }
  assert.equal(sessionLoads, 0);
});

test("Next client does not contact the backend without a user session", async (t) => {
  let requests = 0;
  const url = await listen(t, (_req, res) => {
    requests++;
    res.end();
  });
  assert.deepEqual(await withSession(url, null)(), { status: "unauthenticated" });
  assert.equal(requests, 0);
});

test("Next client safely handles a dependency error, connection refusal and invalid DTOs", async (t) => {
  for (const [status, body, expected] of [
    [503, '{"error":"synthetic-private-upstream-details"}', "unavailable"],
    [200, '{"data":{"id":"forged-user"}}', "invalid_response"],
    [200, '{"malformed":', "invalid_response"],
  ]) {
    const url = await listen(t, (_req, res) => res.writeHead(status).end(body));
    assert.deepEqual(await withSession(url, { access_token: ACCESS_TOKEN })(), {
      status: expected,
    });
  }
  const port = await availablePort();
  assert.deepEqual(
    await withSession(`http://127.0.0.1:${port}`, { access_token: ACCESS_TOKEN })(),
    { status: "unavailable" },
  );
});

test(
  "Next client times out while awaiting an authenticated response body",
  { timeout: 6_000 },
  async (t) => {
    const url = await listen(t, (_req, res) => {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.write('{"data":');
    });
    assert.deepEqual(await withSession(url, { access_token: ACCESS_TOKEN })(), {
      status: "unavailable",
    });
  },
);

test("Next client refuses redirects without forwarding credentials or retrying", async (t) => {
  let requests = 0;
  let redirects = 0;
  const destination = await listen(t, (_req, res) => {
    redirects++;
    res.end();
  });
  const url = await listen(t, (_req, res) => {
    requests++;
    res.writeHead(302, { Location: destination }).end();
  });
  assert.deepEqual(await withSession(url, { access_token: ACCESS_TOKEN })(), {
    status: "unavailable",
  });
  assert.equal(requests, 1);
  assert.equal(redirects, 0);
});

test("both packages classify publishable, legacy public and privileged keys consistently", () => {
  const url = "https://project.example";
  const { validatePublicSupabaseConfig } = publicConfig;
  const encode = (json) => Buffer.from(json).toString("base64url");
  const jwt = (role, alg) =>
    `${encode(JSON.stringify({ alg }))}.${encode(JSON.stringify({ role }))}.aW52YWxpZA`;
  for (const [key, accepted] of [
    [PROJECT_KEY, true],
    [jwt("anon", "HS256"), true],
    [jwt("anon", "EdDSA"), true],
    ["sb_secret_" + "synthetic_test_fixture", false],
    [jwt("service_role", "HS256"), false],
    [jwt("authenticated", "RS256"), false],
    [jwt("anon", "none"), false],
    [`${PROJECT_KEY} `, false],
    ["sb_publishable_short", false],
  ]) {
    const frontend = () => validatePublicSupabaseConfig(url, key);
    const backend = () => readConfig({ SUPABASE_URL: url, SUPABASE_PUBLISHABLE_KEY: key });
    if (accepted) {
      assert.doesNotThrow(frontend);
      assert.doesNotThrow(backend);
    } else {
      assert.throws(frontend);
      assert.throws(backend);
    }
  }
});
