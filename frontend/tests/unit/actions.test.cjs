const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { test } = require("node:test");
const { load } = require("../fixtures/source-module.cjs");

function actions(feature, businessRequest) {
  const refreshed = [];
  const exports = load(
    readFileSync(`src/app/actions/${feature}.ts`, "utf8"),
    {},
    {
      "next/cache": { revalidatePath: (route) => refreshed.push(route) },
      "@/lib/backend/client": {
        businessRequest,
        persistenceResult: { campaign: "campaign", template: "template" },
      },
    },
  );
  return { ...exports, refreshed };
}

const draft = {
  name: "Fixture",
  gmail_connection_id: "sender",
  subject_template: "Hi",
  body_template: "<p>Body</p>",
};

test("campaign drafts normalize, deduplicate and accept empty recipient lists", async () => {
  const writes = [];
  const { createCampaign, refreshed } = actions(
    "campaigns",
    async (schema, path, method, input) => {
      assert.deepEqual([schema, path, method], ["campaign", "campaigns", "POST"]);
      writes.push(input.recipients);
      return { id: "draft" };
    },
  );
  assert.equal(
    (
      await createCampaign({
        ...draft,
        recipients: " a@example.test, ,a@example.test, b@example.test ",
      })
    ).success,
    true,
  );
  assert.equal((await createCampaign(draft)).success, true);
  assert.deepEqual(writes, [["a@example.test", "b@example.test"], []]);
  assert.deepEqual(refreshed, ["/campaigns", "/dashboard", "/campaigns", "/dashboard"]);
});

test("missing campaign fields prevent a write and Express failures stay on the same path", async () => {
  let requests = 0;
  const { createCampaign, refreshed } = actions("campaigns", async () => {
    requests++;
    throw new Error("Application data is temporarily unavailable.");
  });
  for (const field of ["name", "subject_template", "body_template"]) {
    assert.equal((await createCampaign({ ...draft, [field]: "" })).success, false, field);
  }
  assert.equal(requests, 0);
  assert.deepEqual(await createCampaign(draft), {
    success: false,
    error: "Application data is temporarily unavailable.",
  });
  assert.equal(requests, 1);
  assert.deepEqual(refreshed, []);
});

test("template validation trims metadata, preserves HTML, and leaves ownership to Express", async () => {
  let write;
  const { createTemplate } = actions("templates", async (schema, path, method, input) => {
    assert.deepEqual([schema, path, method], ["template", "templates", "POST"]);
    write = input;
    return { id: "template" };
  });
  assert.equal(
    (await createTemplate({ name: " ", subject_template: "Hi", body_template: "Body" })).success,
    false,
  );
  assert.equal(write, undefined);
  const html = " <p>Keep whitespace</p> ";
  assert.equal(
    (
      await createTemplate({
        user_id: "untrusted",
        name: " Name ",
        description: " Notes ",
        subject_template: " Hi ",
        body_template: html,
      })
    ).success,
    true,
  );
  assert.deepEqual(write, {
    name: "Name",
    description: "Notes",
    subject_template: "Hi",
    body_template: html,
  });
});
