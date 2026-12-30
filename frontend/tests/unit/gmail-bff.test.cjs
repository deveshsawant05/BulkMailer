const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { test } = require("node:test");
const { load } = require("../fixtures/source-module.cjs");

const location = "https://trusted.example.test";
const path = "/api/auth/gmail";
const state = "a".repeat(43);
const read = (path) => readFileSync(path, "utf8");

test("the Gmail BFF uses native same-origin POST and never reflects callback secrets", async () => {
  const calls = [];
  const backend = {
    businessRequest: async (_schema, ...arguments_) => {
      calls.push(arguments_);
      if (arguments_[0] === "gmail/oauth/callback") throw new Error("synthetic-provider-canary");
      return { status: "redirect", url: "https://accounts.google.com/o/oauth2/v2/auth" };
    },
  };
  const auth = {
    getAuthOrigin: () => location,
    isAuthRequestOrigin: (value) => value === location,
  };
  const bff = load(
    read("src/lib/gmail/sender-bff.ts"),
    {},
    {
      "server-only": {},
      "@/lib/backend/client": backend,
      "@/lib/auth/config": auth,
    },
  );
  const mocks = {
    "@/lib/auth/config": auth,
    "@/lib/backend/client": backend,
    "@/lib/gmail/sender-bff": bff,
  };
  const initiation = load(read("src/app" + path + "/route.ts"), {}, mocks);
  assert.equal(initiation.GET, undefined);
  const post = (body, origin = location) =>
    initiation.POST(
      new Request(location + path, {
        method: "POST",
        body,
        headers: {
          origin,
          "content-type": "application/x-www-form-urlencoded",
          "content-length": String(Buffer.byteLength(body)),
        },
      }),
    );
  assert.equal((await post("operation=connect", "https://untrusted.example.test")).status, 403);
  assert.equal((await post("operation=connect&operation=verify")).status, 400);
  assert.equal((await post("operation=connect&recipient=outside%40example.test")).status, 400);
  assert.equal(calls.length, 0);
  const google = await post("operation=connect");
  assert.equal(google.status, 303);
  assert.equal(new URL(google.headers.get("location")).hostname, "accounts.google.com");

  const callback = load(read("src/app" + path + "/callback/route.ts"), {}, mocks);
  const get = (query) =>
    callback.GET(new Request("https://untrusted.example.test" + path + "/callback?" + query));
  const repeated = await get("state=" + state + "&state=" + state + "&code=old");
  assert.equal(calls.length, 1);
  assert.equal(repeated.headers.get("location"), location + "/settings?status=invalid_state");
  const response = await get("state=" + state + "&code=synthetic-code-canary");
  assert.equal(response.status, 303);
  assert.equal(response.headers.get("location"), location + "/settings?status=unavailable");
  assert.equal(response.headers.get("referrer-policy"), "no-referrer");
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.doesNotMatch(
    JSON.stringify([...response.headers]),
    /synthetic-code|synthetic-provider|aaaa/,
  );
});
