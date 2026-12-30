const assert = require("node:assert/strict");
const { readFileSync, readdirSync } = require("node:fs");
const { test } = require("node:test");
const { PGlite } = require("@electric-sql/pglite");
const { listen } = require("../../../backend/tests/fixtures/loopback.cjs");
const { createApp } = require("../../../backend/dist/app.js");
const { restrictedDatabase } = require("../../../backend/dist/modules/data/pools.js");
const { load } = require("../fixtures/source-module.cjs");
const config = require("../../src/lib/config/public-validation.cjs");

const owner = "10000000-0000-4000-8000-000000000001";
const other = "10000000-0000-4000-8000-000000000002";
const access = "synthetic.owner.token";
const otherAccess = "synthetic.other.token";
const source = readFileSync("src/lib/backend/client.ts", "utf8");

test("Next transport and Express SQL preserve existing data paths and isolate accounts", async (t) => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth;
    create table auth.users (id uuid primary key, raw_user_meta_data jsonb);
    create function auth.uid() returns uuid language sql stable as $$
      select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
    $$;
  `);
  for (const name of readdirSync("../supabase/migrations")
    .filter((name) => name.endsWith(".sql"))
    .sort())
    await db.exec(readFileSync(`../supabase/migrations/${name}`, "utf8"));
  await db.query("insert into auth.users (id) values ($1), ($2)", [owner, other]);

  let reset = Promise.resolve();
  const withRole = (role) => ({
    async connect() {
      await reset;
      await db.exec(`set role ${role}`);
      return {
        query: db.query.bind(db),
        release() {
          reset = db.exec("reset role");
        },
      };
    },
  });
  const app = createApp({
    database: restrictedDatabase(withRole("bulkmailer_app"), "bulkmailer_app"),
    gmailWriter: restrictedDatabase(withRole("bulkmailer_gmail_writer"), "bulkmailer_gmail_writer"),
    verifyUser: async (token) => {
      if (token === access) return { status: "verified", userId: owner };
      if (token === otherAccess) return { status: "verified", userId: other };
      return { status: "invalid" };
    },
  });
  const origin = await listen(t, app);
  const next = (token) =>
    load(
      source,
      { NODE_ENV: "test", BACKEND_BASE_URL: origin },
      {
        "server-only": {},
        "@/lib/config/public-validation.cjs": config,
        "@/lib/supabase/server": {
          createClient: async () => ({
            auth: { getSession: async () => ({ data: { session: { access_token: token } } }) },
          }),
        },
      },
    );
  const primary = next(access);
  const secondary = next(otherAccess);
  const call = (kind, path, method, body) =>
    primary.businessRequest(primary.persistenceResult[kind], path, method, body);
  const {
    rows: [sender],
  } = await db.query(
    "insert into public.gmail_connections (user_id, gmail_email, authorization_status) values ($1, $2, 'connected') returning id, gmail_email",
    [owner, "sender@example.test"],
  );
  assert.deepEqual(await call("senders", "gmail-connections"), [sender]);
  assert.deepEqual(
    await secondary.businessRequest(secondary.persistenceResult.senders, "gmail-connections"),
    [],
  );
  await reset;
  const input = {
    name: "Template",
    description: "",
    subject_template: "Hello",
    body_template: "<p>Hi</p>",
  };
  const template = await call("template", "templates", "POST", input);
  assert.equal(
    (await call("template", `templates/${template.id}`)).body_template,
    input.body_template,
  );
  const updated = await call("template", `templates/${template.id}`, "PUT", {
    ...input,
    name: "Edited",
  });
  assert.equal(updated.name, "Edited");
  assert.deepEqual(
    await secondary.businessRequest(secondary.persistenceResult.templates, "templates"),
    [],
  );
  await assert.rejects(
    secondary.businessRequest(secondary.persistenceResult.template, `templates/${template.id}`),
    /not found/i,
  );

  const draft = await call("campaign", "campaigns", "POST", {
    ...input,
    template_id: template.id,
    gmail_connection_id: sender.id,
    recipients: ["first@example.test"],
  });
  const changed = await call("campaign", `campaigns/${draft.id}`, "PUT", {
    ...input,
    template_id: template.id,
    recipients: ["second@example.test", "third@example.test"],
  });
  assert.equal(changed.recipient_count, 2);
  await reset;
  await db.exec(`
    create function public.reject_fixture_recipient() returns trigger language plpgsql as $$
    begin
      if new.recipient_email = 'reject@example.test' then
        raise exception 'Synthetic recipient failure';
      end if;
      return new;
    end;
    $$;
    create trigger reject_fixture_recipient before insert on public.campaign_recipients
      for each row execute function public.reject_fixture_recipient();
  `);
  await assert.rejects(
    call("campaign", `campaigns/${draft.id}`, "PUT", {
      ...input,
      name: "Failed update",
      recipients: ["reject@example.test"],
    }),
    /temporarily unavailable/i,
  );
  assert.equal((await call("campaign", `campaigns/${draft.id}`)).name, input.name);
  await reset;
  assert.deepEqual(
    (
      await db.query(
        "select recipient_email from public.campaign_recipients where campaign_id = $1 order by row_index",
        [draft.id],
      )
    ).rows,
    [{ recipient_email: "second@example.test" }, { recipient_email: "third@example.test" }],
  );
  assert.equal((await call("campaigns", "campaigns"))[0].templates.name, "Edited");
  assert.equal((await call("campaign", `campaigns/${draft.id}`)).id, draft.id);
  assert.deepEqual(
    await secondary.businessRequest(secondary.persistenceResult.campaigns, "campaigns"),
    [],
  );
  assert.deepEqual(await call("stats", "dashboard/stats"), {
    totalCampaigns: 1,
    activeCampaigns: 0,
    totalTemplates: 1,
    totalRecipients: 2,
  });
  assert.equal((await call("campaigns", "dashboard/campaigns?limit=1"))[0].id, draft.id);
  assert.equal((await call("recentTemplates", "dashboard/templates?limit=1"))[0].usage_count, 1);
  await call("empty", `campaigns/${draft.id}`, "DELETE");
  await call("empty", `templates/${template.id}`, "DELETE");
  assert.deepEqual(await call("campaigns", "campaigns"), []);
  assert.deepEqual(await call("templates", "templates"), []);
  await reset;
});
