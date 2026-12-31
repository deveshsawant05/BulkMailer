const assert = require("node:assert/strict");
const test = require("node:test");
const { resolveSchedule } = require("../dist/modules/delivery/schedule.js");
const { submitGmailMessage } = require("../dist/modules/gmail/submission.js");

test("schedule conversion honors the account zone and requires an explicit DST occurrence", () => {
  const schedule = (localTime, occurrence, timeZone) =>
    resolveSchedule({ localTime, occurrence, timeZone }, "America/New_York", Date.UTC(2030, 0));
  assert.equal(schedule("2030-11-03T01:30").error, "SCHEDULE_AMBIGUOUS");
  assert.equal(schedule("2030-11-03T01:30", "earlier").due, "2030-11-03T05:30:00.000Z");
  assert.equal(schedule("2030-11-03T01:30", "later").due, "2030-11-03T06:30:00.000Z");
  assert.equal(schedule("2030-03-10T02:30").error, "SCHEDULE_NONEXISTENT");
  assert.equal(
    schedule("2030-01-01T09:00", undefined, "Asia/Kolkata").due,
    "2030-01-01T03:30:00.000Z",
  );
  assert.equal(schedule("2030-02-30T09:00"), null);
  assert.equal(schedule("2030-01-01T09:00", undefined, "+05:30"), null);
  assert.equal(schedule("2029-12-01T09:00"), null);
});

test("only a recognized structured Gmail rejection authorizes a retry", async () => {
  const call = (response) => submitGmailMessage("synthetic", Buffer.from("test"), response);
  const rejection = (status, reason) =>
    globalThis.Response.json(
      { error: { code: status, errors: [{ reason }] } },
      { status, headers: { "Retry-After": "360" } },
    );
  const start = Date.now();
  const retry = await call(async () => rejection(403, "userRateLimitExceeded"));
  assert.equal(retry.status, "retryable_rejection");
  assert.ok(Date.parse(retry.providerUntil) >= start + 360_000);
  assert.equal((await call(async () => rejection(403, "domainPolicy"))).status, "rejected");
  assert.equal((await call(async () => rejection(403, "unknown"))).status, "uncertain");
  assert.equal(
    (await call(async () => rejection(429, "userRateLimitExceeded"))).status,
    "uncertain",
  );
  assert.equal((await call(async () => rejection(503, "backendError"))).status, "uncertain");
  assert.equal(
    (
      await call(async () => {
        throw new Error("lost response");
      })
    ).status,
    "uncertain",
  );
});
