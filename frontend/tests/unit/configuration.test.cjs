const a = require("node:assert/strict"),
  fs = require("node:fs"),
  path = require("node:path"),
  crypto = require("node:crypto"),
  url = require("node:url");
const { test } = require("node:test");
const lib = "src/lib/";
const callbackPath = "/api/auth/gmail/callback";
const goodUrl = "https://supabase-project.invalid";
const goodKey = "sb_publishable_synthetic_" + crypto.randomBytes(8).toString("hex");
const secretKey = "sb_secret_synthetic_" + crypto.randomBytes(8).toString("hex");
const jwt = (role) =>
  [
    Buffer.from('{"alg":"HS256","typ":"JWT"}').toString("base64url"),
    Buffer.from(JSON.stringify({ role })).toString("base64url"),
    Buffer.from("synthetic signature").toString("base64url"),
  ].join(".");
const clean = (values) =>
  Object.fromEntries(Object.entries(values).filter(([, v]) => v !== undefined));
const { load } = require("../fixtures/source-module.cjs");
const text = (file) => fs.readFileSync(file, "utf8");
test("configuration, Gmail boundaries and encryption", async () => {
  const validation = await import(
    url.pathToFileURL(path.resolve(lib + "config/public-validation.cjs")).href
  );
  const keyCases = [
    ["publishable", goodKey, true],
    ["legacy anon", jwt("anon"), true],
    ["missing", undefined],
    ["empty", ""],
    ["blank", " "],
    ["secret class", secretKey],
    ["service role", jwt("service_role")],
    ["authenticated", jwt("authenticated")],
    ["unexpected role", jwt("custom")],
    ["malformed encoding", jwt("anon").replace(/\.[^.]+\./, ".!bad!.")],
    ["unknown class", "unknown-synthetic-value"],
    ["surrounding whitespace", " " + goodKey],
    ["tiny payload", "sb_publishable_x"],
    ["malformed UTF-8", jwt("anon").replace(/\.[^.]+\./, ".__8.")],
    ["extra segment", jwt("anon") + ".extra"],
  ];
  for (const [name, key, pass] of keyCases) {
    if (pass) a.equal(validation.validatePublicSupabaseConfig(goodUrl, key).key, key, name);
    else
      a.throws(
        () => validation.validatePublicSupabaseConfig(goodUrl, key),
        { message: /^NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY / },
        name,
      );
  }
  const urlCases = [
    ["HTTPS", goodUrl, true],
    ["custom domain path", goodUrl + "/api", true],
    ["loopback", "http://127.0.0.1:1", true],
    ["IPv6 loopback", "http://[::1]:1", true],
    ["missing", undefined],
    ["empty", ""],
    ["malformed", "https:/bad"],
    ["non-loopback HTTP", "http://remote.invalid"],
    ["credentials", "https://user:pass@remote.invalid"],
    ["blank userinfo", "https://@remote.invalid"],
    ["query", goodUrl + "?q=1"],
    ["fragment", goodUrl + "#part"],
    ["empty delimiters", goodUrl + "?"],
    ["misleading HTTP hostname", "http://localhost.remote.invalid"],
    ["numeric hostname alias", "http://0x7f000001"],
  ];
  for (const [name, location, pass] of urlCases) {
    if (pass)
      a.equal(validation.validatePublicSupabaseConfig(location, goodKey).url, location, name);
    else
      a.throws(
        () => validation.validatePublicSupabaseConfig(location, goodKey),
        { message: /^NEXT_PUBLIC_SUPABASE_URL / },
        name,
      );
  }
  console.log(`PASS public matrix: ${keyCases.length} key and ${urlCases.length} URL cases.`);
  const goodRedirect = "https://mail.invalid" + callbackPath;
  const gmailEnv = {
    NODE_ENV: "production",
    GOOGLE_CLIENT_ID: " synthetic-id ",
    GOOGLE_CLIENT_SECRET: " synthetic-confidential ",
    GOOGLE_REDIRECT_URI: goodRedirect,
    ENCRYPTION_KEY: " " + "k".repeat(30) + " ",
  };
  const gmailCases = [
    ["complete", {}, true],
    ["missing client ID", { GOOGLE_CLIENT_ID: undefined }],
    ["blank ID", { GOOGLE_CLIENT_ID: " " }],
    ["missing secret", { GOOGLE_CLIENT_SECRET: undefined }],
    ["blank secret", { GOOGLE_CLIENT_SECRET: " " }],
    ["missing key", { ENCRYPTION_KEY: undefined }],
    ["wrong key length", { ENCRYPTION_KEY: "x".repeat(31) }],
    ["32 multibyte bytes", { ENCRYPTION_KEY: "é".repeat(16) }, true],
    ["wrong multibyte length", { ENCRYPTION_KEY: "é".repeat(32) }],
    ["dev default", { NODE_ENV: "development", GOOGLE_REDIRECT_URI: undefined }, true],
    ["prod missing redirect", { GOOGLE_REDIRECT_URI: undefined }],
    [
      "dev loopback",
      { NODE_ENV: "development", GOOGLE_REDIRECT_URI: "http://[::1]:3000" + callbackPath },
      true,
    ],
    ["prod loopback HTTP", { GOOGLE_REDIRECT_URI: "http://localhost:3000" + callbackPath }],
    [
      "non-loopback dev HTTP",
      { NODE_ENV: "development", GOOGLE_REDIRECT_URI: "http://mail.invalid" + callbackPath },
    ],
    ["wrong path", { GOOGLE_REDIRECT_URI: "https://mail.invalid/auth/callback" }],
    ["malformed", { GOOGLE_REDIRECT_URI: "https:/mail.invalid" + callbackPath }],
    ["unsupported protocol", { GOOGLE_REDIRECT_URI: "ftp://mail.invalid" + callbackPath }],
    ["relative", { GOOGLE_REDIRECT_URI: callbackPath }],
    ["userinfo", { GOOGLE_REDIRECT_URI: "https://user:pass@mail.invalid" + callbackPath }],
    ["query", { GOOGLE_REDIRECT_URI: goodRedirect + "?x=1" }],
    ["fragment", { GOOGLE_REDIRECT_URI: goodRedirect + "#x" }],
    [
      "misleading hostname",
      {
        NODE_ENV: "development",
        GOOGLE_REDIRECT_URI: "http://localhost.spoof.invalid" + callbackPath,
      },
    ],
    ["normalized path", { GOOGLE_REDIRECT_URI: "https://mail.invalid/x/.." + callbackPath }],
    ["explicit blank", { NODE_ENV: "development", GOOGLE_REDIRECT_URI: "" }],
  ];
  const gmailSource = text(lib + "config/gmail.ts");
  const getConfig = (env) =>
    load(gmailSource, env, { "server-only": {}, "./public-validation.cjs": validation })
      .getGmailConfig;
  for (const [name, override, pass] of gmailCases) {
    const env = { ...gmailEnv, ...override };
    const result = getConfig(env)();
    a.equal(!("error" in result), !!pass, name);
    if (pass) {
      a.equal(result.clientId, env.GOOGLE_CLIENT_ID);
      a.equal(result.clientSecret, env.GOOGLE_CLIENT_SECRET);
      a.equal(
        result.redirectUri,
        env.GOOGLE_REDIRECT_URI ?? "http://localhost:3000" + callbackPath,
      );
      a.ok(result.encryptionKey.equals(Buffer.from(env.ENCRYPTION_KEY)));
    } else {
      a.match(result.error, /^(GOOGLE_|ENCRYPTION_KEY)/);
      a.ok(!result.error.includes(gmailEnv.GOOGLE_CLIENT_SECRET));
    }
  }
  console.log(`PASS Gmail configuration matrix: ${gmailCases.length} cases.`);
  let init = 0,
    exchanges = 0,
    stored = 0;
  const next = {
    NextResponse: {
      json: (body, { status }) => ({ status, body }),
      redirect: (destination) => ({ status: 307, destination: String(destination) }),
    },
  };
  const stub = {
    google: {
      auth: {
        OAuth2: class {
          constructor(clientId, clientSecret, redirectUri) {
            a.equal(redirectUri, goodRedirect);
            a.equal(clientSecret, gmailEnv.GOOGLE_CLIENT_SECRET);
          }
          generateAuthUrl() {
            init++;
            return "https://oauth-stub.invalid";
          }
          async getToken() {
            exchanges++;
            return {
              tokens: { access_token: "synthetic-access", refresh_token: "synthetic-refresh" },
            };
          }
          setCredentials() {}
        },
      },
      oauth2: () => ({
        userinfo: { get: async () => ({ data: { email: "fixture@invalid.test" } }) },
      }),
    },
  };
  const encryption = text(lib + "gmail/token-encryption.ts");
  const encrypt = load(encryption, {}).encrypt;
  const supabase = {
    createClient: async () => ({
      auth: { getUser: async () => ({ data: { user: { id: "test-user" } }, error: null }) },
      from: () => ({
        upsert: async (value) => {
          stored++;
          a.ok(value.encrypted_access_token !== "synthetic-access");
          a.ok(value.encrypted_refresh_token !== "synthetic-refresh");
          return { error: null };
        },
      }),
    }),
  };
  for (const [name, override, pass] of gmailCases) {
    if (pass) continue;
    const config = getConfig({ ...gmailEnv, ...override });
    const mocks = {
      "next/server": next,
      "@/lib/backend/client": { usesExpressPersistence: () => false },
      googleapis: stub,
      "@/lib/config/gmail": { getGmailConfig: config },
      "@/lib/supabase/server": supabase,
      "@/lib/gmail/token-encryption": { encrypt },
    };
    const first = await load(text("src/app/api/auth/gmail/route.ts"), {}, mocks).GET();
    a.equal(first.status, 500, name);
    const second = await load(text("src/app/api/auth/gmail/callback/route.ts"), {}, mocks).GET(
      new Request(goodRedirect + "?code=synthetic"),
    );
    a.ok(second.destination.endsWith("error=missing_credentials"), name);
  }
  a.equal(init + exchanges + stored, 0);
  const mocks = {
    "next/server": next,
    "@/lib/backend/client": { usesExpressPersistence: () => false },
    googleapis: stub,
    "@/lib/config/gmail": { getGmailConfig: getConfig(gmailEnv) },
    "@/lib/supabase/server": supabase,
    "@/lib/gmail/token-encryption": { encrypt },
  };
  a.equal((await load(text("src/app/api/auth/gmail/route.ts"), {}, mocks).GET()).status, 307);
  const providerError = await load(text("src/app/api/auth/gmail/callback/route.ts"), {}, mocks).GET(
    new Request(goodRedirect + "?error=untrusted-value%26leak%3Dsynthetic&code=synthetic"),
  );
  a.equal(new URL(providerError.destination).search, "?error=oauth_failed");
  a.equal(exchanges, 0);
  a.ok(
    (
      await load(text("src/app/api/auth/gmail/callback/route.ts"), {}, mocks).GET(
        new Request(goodRedirect + "?code=synthetic"),
      )
    ).destination.endsWith("success=gmail_connected"),
  );
  a.deepEqual([init, exchanges, stored], [1, 1, 1]);
  const connected = await load(
    text("src/app/api/auth/gmail/callback/route.ts"),
    {},
    {
      ...mocks,
      "@/lib/backend/client": {
        usesExpressPersistence: () => true,
        persistGmailCredential: async (payload) => {
          a.deepEqual(Object.keys(payload).sort(), [
            "encryptedAccessToken",
            "encryptedRefreshToken",
            "expiresAt",
            "gmailEmail",
            "scope",
          ]);
          a.match(payload.encryptedAccessToken, /^[a-f0-9]+:[a-f0-9]+:[a-f0-9]+$/);
          a.match(payload.encryptedRefreshToken, /^[a-f0-9]+:[a-f0-9]+:[a-f0-9]+$/);
        },
      },
    },
  ).GET(new Request(goodRedirect + "?code=synthetic"));
  a.ok(connected.destination.endsWith("success=gmail_connected"));
  a.equal(stored, 1, "enabled Express callback must not fall back to legacy storage");
  console.log(
    "PASS invalid configuration never reached provider stubs; valid stubs used the same callback and stored ciphertext.",
  );
  const key = Buffer.from(gmailEnv.ENCRYPTION_KEY, "utf8"),
    sample = "synthetic token payload";
  const fixed = { ...crypto, randomBytes: (size) => Buffer.alloc(size, 17) };
  const proposed = load(encryption, {}, { "node:crypto": fixed }).encrypt;
  a.equal(
    proposed(sample, key),
    "11111111111111111111111111111111:f4389932fae9b5590b74388b86f2e52c3130f0ea367936:b5393e78b2a279da354ef45e2af490ef",
  );
  const first = encrypt(sample, key),
    second = encrypt(sample, key);
  a.notEqual(first.split(":")[0], second.split(":")[0]);
  a.equal(encrypt("", key), "");
  const [iv, cipher, tag] = first.split(":").map((part) => Buffer.from(part, "hex"));
  a.equal(iv.length, 16);
  a.equal(tag.length, 16);
  function decode(authenticationTag) {
    const reader = crypto.createDecipheriv("aes-256-gcm", key, iv);
    reader.setAuthTag(authenticationTag);
    return Buffer.concat([reader.update(cipher), reader.final()]).toString("utf8");
  }
  a.equal(decode(tag), sample);
  const tampered = Buffer.from(tag);
  tampered[0] ^= 1;
  a.throws(() => decode(tampered));
  console.log(
    "PASS encryption baseline bytes with fixed IV, randomized IVs, local decryption, tampered-tag rejection, and unchanged empty token behavior.",
  );
});
