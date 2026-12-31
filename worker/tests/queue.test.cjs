const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { test } = require("node:test");
const { deliveryConnection, deliveryProcessor } = require("../dist/queue.js");

test("worker accepts development Redis settings and bounds concurrency", () => {
  const env = {
    BULKMAILER_DELIVERY_ENVIRONMENT: "development",
    BULKMAILER_REDIS_PASSWORD: "x".repeat(43),
  };
  const settings = deliveryConnection(env);
  assert.equal(settings.prefix, "bulkmailer-dev-main");
  assert.equal(settings.concurrency, 1);
  assert.equal(settings.connection.host, "127.0.0.1");
  assert.equal(settings.connection.port, 16379);
  assert.throws(() => deliveryConnection({ ...env, NODE_ENV: "production" }));
  assert.throws(() => deliveryConnection({ ...env, BULKMAILER_DELIVERY_CONCURRENCY: "3" }));
  assert.throws(() => deliveryConnection({ ...env, BULKMAILER_DELIVERY_NAMESPACE: "production" }));
  assert.throws(() => deliveryConnection({ ...env, BULKMAILER_REDIS_PASSWORD: "" }));
});

test("worker validates opaque jobs and calls the authenticated internal operation", async (t) => {
  const id = randomUUID();
  const secret = "s".repeat(43);
  const job = { name: "process", id, data: { id } };
  const processJob = deliveryProcessor("http://127.0.0.1:4000", secret);
  let status = 204;
  const request = t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(String(url), "http://127.0.0.1:4000/api/v1/internal/delivery/" + id);
    assert.equal(options.method, "POST");
    assert.equal(options.redirect, "error");
    assert.deepEqual(options.headers, {
      Authorization: "Bearer " + secret,
      "X-Delivery-Environment": "development",
    });
    return { status };
  });

  await assert.rejects(processJob({ ...job, name: "other" }));
  await assert.rejects(processJob({ ...job, id: randomUUID() }));
  await assert.rejects(processJob({ ...job, data: { id: "invalid" } }));
  await assert.rejects(processJob({ ...job, data: { id, address: "fixture@example.test" } }));
  assert.equal(request.mock.callCount(), 0);

  await processJob(job);
  status = 401;
  await assert.rejects(processJob(job), /Delivery operation unavailable/);
  assert.equal(request.mock.callCount(), 2);
});

test("deployed worker requires production and an independently scoped Redis identity", () => {
  const env = {
    NODE_ENV: "production",
    BULKMAILER_DELIVERY_ENVIRONMENT: "deployed",
    BULKMAILER_REDIS_PASSWORD: "x".repeat(43),
    BULKMAILER_DELIVERY_NAMESPACE: "bulkmailer-deployed-main",
  };
  const { connection, environment, prefix } = deliveryConnection(env);
  assert.equal(environment, "deployed");
  assert.equal(prefix, "bulkmailer-deployed-main");
  assert.equal(connection.host, "redis");
  assert.equal(connection.port, 6379);
  assert.equal(connection.username, "delivery-deployed");
  assert.throws(() => deliveryConnection({ ...env, NODE_ENV: "development" }));
  assert.throws(() =>
    deliveryConnection({ ...env, BULKMAILER_DELIVERY_NAMESPACE: "bulkmailer-dev-main" }),
  );
});
