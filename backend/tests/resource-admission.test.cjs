const assert = require("node:assert/strict");
const { test } = require("node:test");
const request = require("supertest");
const { createApp } = require("../dist/app.js");

test("deployed file processing backs off before reading the body when delivery holds the slot", async () => {
  const id = "00000000-0000-4000-8000-000000000001";
  const secret = "a".repeat(43);
  const entered = Promise.withResolvers();
  const resume = Promise.withResolvers();
  const database = {
    async connect() {
      return {
        async query(sql) {
          if (sql.includes("delivery_claim")) {
            entered.resolve();
            await resume.promise;
          }
          return { rows: [] };
        },
        release() {},
      };
    },
  };
  const app = request(
    createApp({
      verifyUser: async () => ({ status: "verified", userId: id }),
      database,
      gmailWriter: database,
      imageStorage: { origin: "https://images.example.test" },
      deliveryEnvironment: "deployed",
      deliverySecret: secret,
    }),
  );
  const image = () =>
    app
      .post("/api/v1/template-images")
      .set("Authorization", "Bearer synthetic.test.token")
      .type("application/octet-stream")
      .send(Buffer.from("invalid image"));
  const delivery = app
    .post("/api/v1/internal/delivery/" + id)
    .set("Authorization", "Bearer " + secret)
    .set("X-Delivery-Environment", "deployed")
    .expect(204)
    .then(() => {});
  try {
    await Promise.race([entered.promise, delivery]);
    const busy = await image().expect(503).expect("Retry-After", "2");
    assert.equal(busy.body.error.code, "RESOURCE_BUSY");
  } finally {
    resume.resolve();
    await delivery;
  }
  await image().expect(400);
  await image().expect(400);
});
