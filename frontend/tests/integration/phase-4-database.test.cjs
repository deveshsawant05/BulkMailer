const assert = require("node:assert/strict");
const { readFileSync, readdirSync } = require("node:fs");
const { test } = require("node:test");
const { PGlite } = require("@electric-sql/pglite");

const migrations = new URL(
  "../../../supabase/migrations/",
  require("node:url").pathToFileURL(__filename),
);
const files = readdirSync(migrations)
  .filter((file) => file < "20261229000500" && file.endsWith(".sql"))
  .sort();
const owner = "10000000-0000-4000-8000-000000000001";
const other = "10000000-0000-4000-8000-000000000002";
const sender = "20000000-0000-4000-8000-000000000001";
const template = "30000000-0000-4000-8000-000000000001";
const campaign = "40000000-0000-4000-8000-000000000001";
const recipient = "50000000-0000-4000-8000-000000000001";
const attachment = "60000000-0000-4000-8000-000000000001";

function migration(db, file) {
  return db.exec(readFileSync(new URL(file, migrations), "utf8"));
}

async function database(t) {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role;
    create schema auth;
    create table auth.users (id uuid primary key, raw_user_meta_data jsonb);
    create function auth.uid() returns uuid language sql stable as $$
      select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
    $$;
    alter default privileges in schema public
      grant all on tables to anon, authenticated, service_role;
    alter default privileges in schema public
      grant execute on functions to anon, authenticated, service_role;
  `);
  await db.query("insert into auth.users values ($1, $2), ($3, null)", [
    owner,
    { first_name: "Fixture", last_name: "User" },
    other,
  ]);
  return db;
}

async function seedLegacy(db) {
  await db.query(
    `insert into public.gmail_connections
      (id, user_id, gmail_email, encrypted_access_token, encrypted_refresh_token, scope)
      values ($1, $2, 'sender@example.test', 'fixture-access', 'fixture-refresh', 'fixture-scope')`,
    [sender, owner],
  );
  await db.query(
    `insert into public.templates
      (id, user_id, name, subject_template, body_template)
      values ($1, $2, 'Fixture', 'Subject', '<p>Persisted editor content</p>')`,
    [template, owner],
  );
  await db.query(
    `insert into public.campaigns
      (id, user_id, gmail_connection_id, template_id, name, subject_template, body_template)
      values ($1, $2, $3, $4, 'Fixture', 'Subject copy', 'Body copy')`,
    [campaign, owner, sender, template],
  );
  await db.query(
    `insert into public.campaign_attachments (id, campaign_id, filename, storage_path)
      values ($1, $2, 'fixture.txt', 'fixture/path')`,
    [attachment, campaign],
  );
  await db.query(
    `insert into public.campaign_recipients
      (id, campaign_id, row_index, recipient_email, attachment_id, variables)
      values ($1, $2, 0, 'recipient@example.test', $3, '{"code":"001"}')`,
    [recipient, campaign, attachment],
  );
}

async function appTransaction(db, user, operation) {
  await db.exec("begin; set local role bulkmailer_app");
  try {
    await db.query("select set_config('request.jwt.claim.sub', $1, true)", [user]);
    const result = await operation();
    await db.exec("commit");
    return result;
  } catch (error) {
    await db.exec("rollback");
    throw error;
  }
}

const saveDraft = (db, emails) =>
  db.query(
    `select id from public.create_campaign_draft('Fixture', '', null, null, 'Hi', 'Body', $1)`,
    [emails],
  );

test("fresh migration denies browser roles and isolates sender-free drafts on a reused connection", async (t) => {
  const db = await database(t);
  for (const file of files) await migration(db, file);

  for (const role of ["anon", "authenticated", "service_role"]) {
    await db.exec(`set role ${role}`);
    await assert.rejects(db.query("select id from public.campaigns"), { code: "42501" });
    await assert.rejects(db.query("select id from public.gmail_connections"), { code: "42501" });
    await assert.rejects(db.query("select * from private.gmail_credentials"), { code: "42501" });
    await assert.rejects(saveDraft(db, []), { code: "42501" });
    await db.exec("reset role");
  }

  await appTransaction(db, owner, () => saveDraft(db, ["recipient@example.test"]));
  await appTransaction(db, other, async () => {
    assert.equal((await db.query("select id from public.campaigns")).rows.length, 0);
    assert.equal((await db.query("select id from public.campaign_recipients")).rows.length, 0);
  });
  await db.exec("set role bulkmailer_app");
  assert.equal((await db.query("select id from public.campaigns")).rows.length, 0);
  await db.exec("reset role");
  await assert.rejects(
    appTransaction(db, owner, () =>
      saveDraft(db, ["duplicate@example.test", "duplicate@example.test"]),
    ),
    { code: "23505" },
  );
  assert.equal((await db.query("select id from public.campaigns")).rows.length, 1);
});

test("populated upgrade preserves IDs, ciphertext and attachment links and confines credential writes", async (t) => {
  const db = await database(t);
  await migration(db, files[0]);
  await seedLegacy(db);
  for (const file of files.slice(1)) await migration(db, file);
  assert.deepEqual((await db.query("select id, body_template from public.templates")).rows, [
    { id: template, body_template: "<p>Persisted editor content</p>" },
  ]);
  assert.deepEqual(
    (await db.query("select id, gmail_connection_id, template_id from public.campaigns")).rows,
    [{ id: campaign, gmail_connection_id: sender, template_id: template }],
  );
  assert.deepEqual((await db.query("select * from public.campaign_recipient_attachments")).rows, [
    { campaign_id: campaign, recipient_id: recipient, attachment_id: attachment },
  ]);
  assert.deepEqual(
    (await db.query("select id, variables, cc, bcc from public.campaign_recipients")).rows,
    [{ id: recipient, variables: { code: "001" }, cc: [], bcc: [] }],
  );
  assert.deepEqual(
    (await db.query("select connection_id, encrypted_refresh_token from private.gmail_credentials"))
      .rows,
    [{ connection_id: sender, encrypted_refresh_token: "fixture-refresh" }],
  );

  const secondAttachment = await db.query(
    `insert into public.campaign_attachments (campaign_id, filename, storage_path, is_common)
     values ($1, 'second.txt', 'fixture/second', false) returning id`,
    [campaign],
  );
  await db.query("insert into public.campaign_recipient_attachments values ($1, $2, $3)", [
    campaign,
    recipient,
    secondAttachment.rows[0].id,
  ]);
  const secondCampaign = await appTransaction(db, other, () => saveDraft(db, []));
  const unrelatedAttachment = await db.query(
    `insert into public.campaign_attachments (campaign_id, filename, storage_path)
     values ($1, 'other.txt', 'fixture/other') returning id`,
    [secondCampaign.rows[0].id],
  );
  await assert.rejects(
    db.query("insert into public.campaign_recipient_attachments values ($1, $2, $3)", [
      campaign,
      recipient,
      unrelatedAttachment.rows[0].id,
    ]),
    { code: "23503" },
  );
  const write = () =>
    db.query("select private.save_gmail_connection($1, 'new@example.test', 'a', 'r', null, null)", [
      owner,
    ]);
  await assert.rejects(appTransaction(db, owner, write), { code: "42501" });
  await db.exec("set role bulkmailer_gmail_writer");
  await assert.rejects(db.query("select * from private.gmail_credentials"), { code: "42501" });
  await assert.rejects(db.query("delete from private.gmail_credentials"), { code: "42501" });
  await write();
  await db.exec("reset role");
  assert.deepEqual((await db.query("select id, gmail_email from public.gmail_connections")).rows, [
    { id: sender, gmail_email: "new@example.test" },
  ]);
  await db.query(
    "insert into public.account_controls (user_id, suspended_at, suspension_reason) values ($1, now(), 'Fixture')",
    [owner],
  );
  await db.exec("set role bulkmailer_gmail_writer");
  await assert.rejects(write(), { code: "42501" });
  await db.exec("reset role");
  await db.query("delete from public.gmail_connections where id = $1", [sender]);
  assert.deepEqual(
    (await db.query("select gmail_connection_id from public.campaigns where id = $1", [campaign]))
      .rows,
    [{ gmail_connection_id: null }],
  );
});

test("incompatible legacy attachment mapping aborts the upgrade without dropping old data", async (t) => {
  const db = await database(t);
  await migration(db, files[0]);
  await seedLegacy(db);
  const unrelatedCampaign = await db.query(
    `insert into public.campaigns
      (user_id, gmail_connection_id, name, subject_template, body_template)
      values ($1, $2, 'Other campaign', 'Hi', 'Hello') returning id`,
    [owner, sender],
  );
  await db.query("update public.campaign_attachments set campaign_id = $1 where id = $2", [
    unrelatedCampaign.rows[0].id,
    attachment,
  ]);
  await assert.rejects(migration(db, files[1]), { code: "23503" });
  await db.exec("rollback");
  assert.equal(
    (
      await db.query("select attachment_id from public.campaign_recipients where id = $1", [
        recipient,
      ])
    ).rows[0].attachment_id,
    attachment,
  );
  assert.equal(
    (
      await db.query("select encrypted_refresh_token from public.gmail_connections where id = $1", [
        sender,
      ])
    ).rows[0].encrypted_refresh_token,
    "fixture-refresh",
  );
});
