const assert = require("node:assert/strict");
const { generateKeyPairSync, randomBytes, sign } = require("node:crypto");
const { test } = require("node:test");
const { OAuth2Client } = require("google-auth-library");
const {
  GMAIL_SCOPE,
  GOOGLE_ISSUER,
  googleGmail,
  readGmailConfig,
} = require("../dist/modules/gmail/google.js");
const { seal, unseal } = require("../dist/modules/gmail/secrets.js");

const env = {
  GMAIL_CLIENT_ID: "fixture.apps.googleusercontent.com",
  GMAIL_CLIENT_SECRET: "synthetic-client-canary",
  GMAIL_REDIRECT_URI: "https://example.test/api/auth/gmail/callback",
  GMAIL_ENCRYPTION_KEY: randomBytes(32).toString("base64url"),
};

test("Gmail requires an explicit safe callback and authenticates ciphertext context", () => {
  assert.equal(readGmailConfig({}), undefined);
  for (const url of [
    undefined,
    "https://trusted.test@evil.test/api/auth/gmail/callback",
    "http://remote.test/api/auth/gmail/callback",
    "https://example.test/api/auth/gmail/callback?",
    "https://example.test/api/auth/gmail/callback/extra",
    "http://localhost:3000/api/auth/gmail/callback",
  ]) {
    assert.throws(
      () => readGmailConfig({ ...env, NODE_ENV: "production", GMAIL_REDIRECT_URI: url }),
      /Invalid Gmail/,
    );
  }
  assert.ok(
    readGmailConfig({
      ...env,
      NODE_ENV: "development",
      GMAIL_REDIRECT_URI: "http://127.0.0.1:3000/api/auth/gmail/callback",
    }),
  );
  assert.throws(() => readGmailConfig({ ...env, GMAIL_ENCRYPTION_KEY: "short" }), /Invalid Gmail/);
  const config = readGmailConfig(env);
  const first = seal("synthetic-refresh", config.key, "owner-a");
  assert.notEqual(first, seal("synthetic-refresh", config.key, "owner-a"));
  assert.equal(unseal(first, config.key, "owner-a"), "synthetic-refresh");
  assert.throws(() => unseal(first, config.key, "owner-b"));
  assert.throws(() => unseal(first.replace(/\.[^.]+\./, ".AAAA."), config.key, "owner-a"));
});

test("Google exchange validates signed identity, PKCE response, permissions and safe errors", async (t) => {
  const config = readGmailConfig(env);
  const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const otherKey = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey;
  t.mock.method(OAuth2Client.prototype, "getFederatedSignonCertsAsync", async () => ({
    certs: { fixture: publicKey.export({ type: "spki", format: "pem" }) },
    format: "PEM",
  }));
  const nonce = "fixture-nonce";
  const now = Math.floor(Date.now() / 1000);
  function idToken(overrides = {}, key = privateKey) {
    const claims = {
      iss: GOOGLE_ISSUER,
      aud: config.clientId,
      sub: "fixture-google-id",
      iat: now - 10,
      exp: now + 600,
      nonce,
      email: "fixture@gmail.com",
      email_verified: true,
      ...overrides,
    };
    const payload = [{ alg: "RS256", kid: "fixture" }, claims]
      .map((part) => Buffer.from(JSON.stringify(part)).toString("base64url"))
      .join(".");
    return payload + "." + sign("RSA-SHA256", Buffer.from(payload), key).toString("base64url");
  }
  let token = {};
  let failure = false;
  const google = googleGmail(config, async (url, request) => {
    assert.equal(url, "https://oauth2.googleapis.com/token");
    assert.equal(request.body.get("code_verifier"), "fixture-pkce");
    assert.equal(request.body.get("redirect_uri"), config.redirectUri);
    if (failure)
      return globalThis.Response.json(
        { error: "invalid_grant", error_description: "synthetic-provider-canary" },
        { status: 400 },
      );
    return globalThis.Response.json({
      access_token: "synthetic-access",
      refresh_token: "synthetic-refresh",
      expires_in: 3600,
      token_type: "Bearer",
      scope: GMAIL_SCOPE,
      id_token: idToken(),
      ...token,
    });
  });
  const exchange = () => google.exchange("fixture-code", "fixture-pkce", nonce);
  assert.equal((await exchange()).status, "authorized");
  token = { scope: GMAIL_SCOPE.replace("email", "https://www.googleapis.com/auth/userinfo.email") };
  assert.equal((await exchange()).status, "authorized");
  for (const scope of [
    "openid email",
    GMAIL_SCOPE + " https://www.googleapis.com/auth/gmail.readonly",
  ]) {
    token = { scope };
    assert.deepEqual(await exchange(), { status: "grant_mismatch" });
  }
  for (const [claims, status] of [
    [{ aud: "wrong" }, "provider_failed"],
    [{ iss: "https://wrong.test" }, "provider_failed"],
    [{ exp: now - 5 }, "unsupported"],
    [{ nonce: "wrong" }, "unsupported"],
    [{ email_verified: false }, "unsupported"],
    [{ email: "third-party@example.test" }, "unsupported"],
    [{ email: "workspace@example.test", hd: "example.test" }, "authorized"],
  ]) {
    token = { id_token: idToken(claims) };
    assert.equal((await exchange()).status, status);
  }
  token = { id_token: idToken({}, otherKey) };
  assert.deepEqual(await exchange(), { status: "provider_failed" });
  failure = true;
  assert.deepEqual(await exchange(), { status: "provider_failed" });
});

test("verification sends only the fixed self-addressed message and classifies provider outcomes", async () => {
  const config = readGmailConfig(env);
  let status = 200;
  let requests = 0;
  let responsePayload = { id: "synthetic-provider-id" };
  const google = googleGmail(config, async (url, request) => {
    requests++;
    if (url.endsWith("/token")) {
      assert.equal(request.body.get("grant_type"), "refresh_token");
      assert.equal(request.body.get("refresh_token"), "synthetic-refresh");
    } else {
      assert.equal(url, "https://gmail.googleapis.com/gmail/v1/users/me/messages/send");
      const raw = Buffer.from(JSON.parse(request.body).raw, "base64url").toString();
      assert.match(
        raw,
        /^From: own@gmail\.com\r\nTo: own@gmail\.com\r\nSubject: BulkMailer sender verification\r\n/,
      );
      assert.doesNotMatch(raw, /(?:CC|BCC|Content-Disposition):/i);
    }
    return globalThis.Response.json(responsePayload, { status });
  });
  status = 400;
  responsePayload = { error: "invalid_grant", error_description: "synthetic-provider-canary" };
  assert.deepEqual(await google.refresh("synthetic-refresh"), { status: "reconnect_required" });
  assert.equal(
    await google.send("synthetic-access", "own@gmail.com\r\nBcc: other@example.test"),
    "rejected",
  );
  assert.equal(requests, 1);
  assert.equal(await google.send("synthetic-access", "own@gmail.com"), "rejected");
  status = 500;
  assert.equal(await google.send("synthetic-access", "own@gmail.com"), "uncertain");
  status = 200;
  assert.equal(await google.send("synthetic-access", "own@gmail.com"), "uncertain");
  responsePayload = { id: "synthetic-provider-id" };
  assert.equal(await google.send("synthetic-access", "own@gmail.com"), "accepted");
});
