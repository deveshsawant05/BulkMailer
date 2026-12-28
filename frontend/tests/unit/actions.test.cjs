const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { test } = require("node:test");
const { load } = require("../fixtures/source-module.cjs");

function actions(feature, supabase) {
  const refreshed = [];
  const exports = load(
    readFileSync(`src/app/actions/${feature}.ts`, "utf8"),
    {},
    {
      "next/cache": { revalidatePath: (route) => refreshed.push(route) },
      "@/lib/supabase/server": { createClient: async () => supabase },
    },
  );
  return { ...exports, refreshed };
}

const auth = (user) => ({ getUser: async () => ({ data: { user }, error: null }) });
const draft = {
  name: "Fixture",
  gmail_connection_id: "sender",
  subject_template: "Hi",
  body_template: "<p>Body</p>",
};

test("campaign drafts normalize, deduplicate and accept empty recipient lists", async () => {
  const writes = [];
  const { createCampaign, refreshed } = actions("campaigns", {
    auth: auth({ id: "owner" }),
    rpc: async (name, input) => {
      writes.push({ name, ...input });
      return { data: { id: "draft" }, error: null };
    },
  });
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
  assert.deepEqual(
    writes.map(({ name, recipients }) => [name, recipients]),
    [
      ["create_campaign_draft", ["a@example.test", "b@example.test"]],
      ["create_campaign_draft", []],
    ],
  );
  assert.deepEqual(refreshed, ["/campaigns", "/dashboard", "/campaigns", "/dashboard"]);
});

test("missing campaign fields or identity prevent persistence", async () => {
  const rejectWrite = () => assert.fail("invalid draft reached persistence");
  const signedIn = actions("campaigns", { auth: auth({ id: "owner" }), rpc: rejectWrite });
  for (const field of Object.keys(draft)) {
    assert.equal((await signedIn.createCampaign({ ...draft, [field]: "" })).success, false, field);
  }
  const signedOut = actions("campaigns", { auth: auth(null), rpc: rejectWrite });
  assert.equal((await signedOut.createCampaign(draft)).success, false);
  assert.deepEqual(signedOut.refreshed, []);
});

test("template validation trims metadata, preserves HTML, and uses the verified owner", async () => {
  let write;
  const { createTemplate } = actions("templates", {
    auth: auth({ id: "verified-owner" }),
    from: (table) => {
      assert.equal(table, "templates");
      return {
        insert(value) {
          write = value;
          return { select: () => ({ single: async () => ({ data: value, error: null }) }) };
        },
      };
    },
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
    user_id: "verified-owner",
    name: "Name",
    description: "Notes",
    subject_template: "Hi",
    body_template: html,
  });
});
