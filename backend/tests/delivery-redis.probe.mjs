import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { deliveryConnection, deliveryQueue, deliveryWorker } from "../dist/modules/delivery/queue.js";

const secret = randomUUID().replaceAll("-", "") + randomUUID().replaceAll("-", "");
const settings = deliveryConnection({
  ...process.env,
  BULKMAILER_DELIVERY_NAMESPACE: "bulkmailer-dev-test-" + randomUUID().slice(0, 8),
});
const id = randomUUID();
let consume;
const processed = new Promise((resolve) => { consume = resolve; });
const server = createServer((request, response) => {
  assert.equal(request.method, "POST");
  assert.equal(request.url, "/api/v1/internal/delivery/" + id);
  assert.equal(request.headers.authorization, "Bearer " + secret);
  assert.equal(request.headers["x-delivery-environment"], "development");
  response.writeHead(204).end();
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const queue = deliveryQueue(settings);
const worker = deliveryWorker(settings, "http://127.0.0.1:" + server.address().port, secret);
queue.on("error", () => {});
worker.on("error", (error) => consume(error.message));
worker.on("completed", () => consume("completed"));
worker.on("failed", () => consume("failed"));
try {
  await queue.waitUntilReady();
  await queue.add("process", { id }, { jobId: id });
  assert.equal(await Promise.race([
    processed,
    new Promise((_, reject) => setTimeout(() => reject(new Error("Job timed out")), 15000).unref()),
  ]), "completed");
  console.log("PASS: EC2 Redis BullMQ publication and worker HTTP contract");
} finally {
  await worker.close();
  await queue.obliterate();
  await queue.close();
  server.close();
}
