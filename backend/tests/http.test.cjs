const assert = require("node:assert/strict");
const { Writable } = require("node:stream");
const { test } = require("node:test");
const express = require("express");
const pino = require("pino");
const request = require("supertest");
const { createApp } = require("../dist/app.js");
const { handleErrors, parseJsonBody } = require("../dist/middleware/errors.js");
const { requestContext } = require("../dist/middleware/request-context.js");

const USER_ID = "ae7981cb-91d5-45dd-a81d-7fce225e4876";
const TOKEN = "synthetic.header.signature";
const REQUEST_ID = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/;
const BRIDGE_PATH = "/api/v1/internal/gmail-connection";

function logs() {
  const entries = [];
  const stream = new Writable({
    write(chunk, _encoding, done) {
      entries.push(JSON.parse(chunk.toString()));
      done();
    },
  });
  return { entries, logger: pino({ base: undefined }, stream) };
}

test("the retired bridge rejects callers and sender routes require verified identity", async () => {
  const capture = logs();
  const privateDetail = "synthetic-private-db-detail";
  const app = createApp({
    verifyUser: async (token) =>
      token === TOKEN ? { status: "verified", userId: USER_ID } : { status: "invalid" },
    gmailWriter: {
      connect: async () => {
        throw new Error(privateDetail);
      },
    },
    logger: capture.logger,
  });
  await request(app).post(BRIDGE_PATH).send({ secret: privateDetail }).expect(404);
  const post = () => request(app).post("/api/v1/gmail/" + USER_ID + "/disconnect");
  await post().send({}).expect(401);
  await post()
    .set("Authorization", "Bearer " + TOKEN)
    .send({ userId: USER_ID })
    .expect(400);
  const response = await post()
    .set("Authorization", "Bearer " + TOKEN)
    .send({})
    .expect(500);
  const visible = JSON.stringify([capture.entries, response.headers, response.body]);
  assert.doesNotMatch(visible, /synthetic-private-db-detail|synthetic\.header\.signature/);
});
test("liveness reports process status with security headers and independent request IDs", async () => {
  const app = createApp({
    verifyUser: () => assert.fail("Health contacted identity service"),
    ...logs(),
  });
  const testUrl = request(app);
  const first = await testUrl.get("/health").set("X-Request-Id", "forged").expect(200);
  const second = await testUrl.get("/health").expect(200);
  assert.deepEqual(first.body, { data: { status: "ok" } });
  assert.match(first.headers["x-request-id"], REQUEST_ID);
  assert.notEqual(first.headers["x-request-id"], second.headers["x-request-id"]);
  assert.equal(first.headers["x-content-type-options"], "nosniff");
  assert.ok(first.headers["content-security-policy"]);
  assert.equal(first.headers["x-powered-by"], undefined);
  assert.equal(first.headers["access-control-allow-origin"], undefined);
  assert.equal(app.get("trust proxy"), false);
});

test("unknown routes return a safe JSON 404 with a correlated request ID", async () => {
  const app = createApp({ verifyUser: () => assert.fail("Unexpected verification"), ...logs() });
  const response = await request(app)
    .post("/api/v1/missing")
    .expect(404)
    .expect("Content-Type", /json/);
  assert.deepEqual(response.body, {
    error: { code: "NOT_FOUND", message: "Resource not found." },
    requestId: response.headers["x-request-id"],
  });
});

test("identity rejects absent or malformed bearer credentials and forwarded identity alone", async () => {
  const app = createApp({
    verifyUser: () => assert.fail("Malformed credentials reached the verifier"),
    ...logs(),
  });
  for (const header of [
    undefined,
    "Basic fixture",
    "Bearer",
    "Bearer SB-key",
    "Bearer a.b.",
    "Bearer a.b.c, Bearer d.e.f",
  ]) {
    const identity = request(app)
      .get("/api/v1/me")
      .set("X-User-Id", USER_ID)
      .set("X-Forwarded-User", USER_ID)
      .set("Cookie", `session=${TOKEN}`);
    if (header !== undefined) identity.set("Authorization", header);
    const response = await identity
      .expect(401)
      .expect("Cache-Control", "no-store")
      .expect("WWW-Authenticate", /Bearer/);
    assert.equal(response.body.error.code, "UNAUTHENTICATED");
  }
});

test("identity projects only the verified ID and ignores forwarded identity", async () => {
  const app = createApp({
    verifyUser: async (token) => {
      assert.equal(token, TOKEN);
      return { status: "verified", userId: USER_ID, ignored: "private-provider-metadata" };
    },
    ...logs(),
  });
  const response = await request(app)
    .get("/api/v1/me?id=forged")
    .set("X-User-Id", "forged")
    .set("X-Forwarded-User", "forged")
    .set("Authorization", `bearer ${TOKEN}`)
    .expect(200)
    .expect("Cache-Control", "no-store");
  assert.deepEqual(response.body, { data: { id: USER_ID } });
  assert.equal(response.headers.etag, undefined);
});

test("identity maps rejected credentials and dependency outages separately", async () => {
  for (const [status, httpStatus, code] of [
    ["invalid", 401, "UNAUTHENTICATED"],
    ["forbidden", 403, "FORBIDDEN"],
    ["unavailable", 503, "DEPENDENCY_UNAVAILABLE"],
  ]) {
    const app = createApp({ verifyUser: async () => ({ status }), ...logs() });
    const response = await request(app)
      .get("/api/v1/me")
      .set("Authorization", `Bearer ${TOKEN}`)
      .expect(httpStatus);
    assert.equal(response.body.error.code, code);
  }
});

test("async errors and request details are excluded from logs and responses", async () => {
  const capture = logs();
  const canaries = [
    TOKEN,
    "synthetic-oauth-code",
    "synthetic-cookie",
    "synthetic-provider-details",
    "synthetic-body",
    "synthetic-request-id",
  ];
  const app = createApp({
    verifyUser: async () => {
      throw new Error(canaries[3]);
    },
    logger: capture.logger,
  });
  const response = await request(app)
    .get(`/api/v1/me?code=${canaries[1]}`)
    .set("X-Request-Id", canaries[5])
    .set("Authorization", `Bearer ${TOKEN}`)
    .set("Cookie", `private=${canaries[2]}`)
    .send({ body: canaries[4] })
    .expect(500);
  assert.deepEqual(response.body.error, {
    code: "INTERNAL_ERROR",
    message: "Unexpected server error.",
  });
  assert.equal(response.body.requestId, response.headers["x-request-id"]);
  assert.deepEqual(
    capture.entries.map((entry) => entry.event),
    ["request_failed", "request_completed"],
  );
  assert.ok(capture.entries.every((entry) => entry.requestId === response.body.requestId));
  const visible = JSON.stringify([capture.entries, response.headers, response.body]);
  assert.ok(canaries.every((canary) => !visible.includes(canary)));
});

test("route-scoped JSON parser handles malformed, oversized and unsupported inputs safely", async () => {
  const capture = logs();
  const fixture = express();
  fixture.use(requestContext(capture.logger));
  fixture.post("/fixture", parseJsonBody, (_request, response) => response.json({ data: {} }));
  fixture.get("/throw", () => {
    throw new Error("synthetic-sync-detail");
  });
  fixture.use(handleErrors(capture.logger));

  const api = request(fixture);
  await api.post("/fixture").send({ ok: true }).expect(200);
  for (const [body, status, code] of [
    ['{"marker":"synthetic-parse-detail"', 400, "VALIDATION_ERROR"],
    [
      JSON.stringify({ marker: "synthetic-oversize-detail".repeat(1024) }),
      413,
      "PAYLOAD_TOO_LARGE",
    ],
  ]) {
    const response = await api.post("/fixture").type("json").send(body).expect(status);
    assert.equal(response.body.error.code, code);
    assert.ok(!response.text.includes("synthetic-"));
  }
  const encoding = await api
    .post("/fixture")
    .type("json")
    .set("Content-Encoding", "gzip")
    .send("{}")
    .expect(415);
  assert.equal(encoding.body.error.code, "UNSUPPORTED_MEDIA_TYPE");
  const failure = await api.get("/throw").expect(500);
  assert.ok(!failure.text.includes("synthetic-"));
  assert.ok(!JSON.stringify(capture.entries).includes("synthetic-"));
});
