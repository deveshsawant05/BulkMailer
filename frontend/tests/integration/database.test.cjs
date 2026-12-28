const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { test } = require("node:test");
const { PGlite } = require("@electric-sql/pglite");

const owner = "10000000-0000-4000-8000-000000000001";
const other = "10000000-0000-4000-8000-000000000002";
const sender = "20000000-0000-4000-8000-000000000001";
const otherSender = "20000000-0000-4000-8000-000000000002";
const otherTemplate = "30000000-0000-4000-8000-000000000002";

async function database(t) {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(`create role authenticated; create role anon; create schema auth;
    create table auth.users (id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$
      select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
    $$;
    grant usage on schema auth to authenticated, anon;`);
  await db.exec(
    readFileSync(
      new URL("../../../supabase/schema.sql", require("node:url").pathToFileURL(__filename)),
      "utf8",
    ),
  );
  await db.query("insert into auth.users values ($1), ($2)", [owner, other]);
  for (const [id, user] of [
    [sender, owner],
    [otherSender, other],
  ]) {
    await db.query(
      "insert into public.gmail_connections (id,user_id,gmail_email,encrypted_access_token,encrypted_refresh_token) values ($1,$2,'sender@example.test','fixture','fixture')",
      [id, user],
    );
  }
  await db.query(
    "insert into public.templates (id,user_id,name,subject_template,body_template) values ($1,$2,'Fixture','Hi','Body')",
    [otherTemplate, other],
  );
  return db;
}

async function authenticate(db, user) {
  await db.exec("set role authenticated");
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [user]);
}

const create = (db, emails, connection = sender, template = null) =>
  db.query(
    `select id, status, recipient_count from public.create_campaign_draft('Fixture', '', $1, $2, 'Hi', 'Body', $3::text[])`,
    [template, connection, emails],
  );

test("authenticated draft creation stores ordered recipients and isolates rows", async (t) => {
  const db = await database(t);
  await authenticate(db, owner);
  const {
    rows: [campaign],
  } = await create(db, ["a@example.test", "b@example.test"]);
  assert.equal(campaign.status, "DRAFT");
  assert.equal(campaign.recipient_count, 2);
  const { rows } = await db.query(
    "select row_index, recipient_email from public.campaign_recipients where campaign_id = $1 order by row_index",
    [campaign.id],
  );
  assert.deepEqual(rows, [
    { row_index: 0, recipient_email: "a@example.test" },
    { row_index: 1, recipient_email: "b@example.test" },
  ]);
  await authenticate(db, other);
  assert.deepEqual((await db.query("select id from public.campaigns")).rows, []);
  assert.deepEqual((await db.query("select id from public.campaign_recipients")).rows, []);
});

test("a recipient uniqueness failure rolls back both campaign and recipient writes", async (t) => {
  const db = await database(t);
  await authenticate(db, owner);
  await assert.rejects(create(db, ["a@example.test", "a@example.test"]), { code: "23505" });
  assert.deepEqual((await db.query("select id from public.campaigns")).rows, []);
  assert.deepEqual((await db.query("select id from public.campaign_recipients")).rows, []);
});

test("authenticated drafts cannot use another account's sender or template", async (t) => {
  const db = await database(t);
  await authenticate(db, owner);
  await assert.rejects(create(db, [], otherSender), { code: "42501" });
  await assert.rejects(create(db, [], sender, otherTemplate), { code: "42501" });
});

test("anonymous callers cannot create drafts or read campaigns", async (t) => {
  const db = await database(t);
  await db.exec("set role anon");
  await assert.rejects(create(db, []), { code: "42501" });
  await assert.rejects(db.query("select id from public.campaigns"), { code: "42501" });
});
