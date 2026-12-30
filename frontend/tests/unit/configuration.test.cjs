const a = require("node:assert/strict"),
  path = require("node:path"),
  crypto = require("node:crypto"),
  url = require("node:url");
const { test } = require("node:test");
const lib = "src/lib/";
const goodUrl = "https://supabase-project.invalid";
const goodKey = "sb_publishable_synthetic_" + crypto.randomBytes(8).toString("hex");
const secretKey = "sb_secret_synthetic_" + crypto.randomBytes(8).toString("hex");
const jwt = (role) =>
  [
    Buffer.from('{"alg":"HS256","typ":"JWT"}').toString("base64url"),
    Buffer.from(JSON.stringify({ role })).toString("base64url"),
    Buffer.from("synthetic signature").toString("base64url"),
  ].join(".");
test("public Supabase configuration", async () => {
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
});
