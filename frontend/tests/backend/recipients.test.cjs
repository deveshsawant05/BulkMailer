const assert = require("node:assert/strict");
const { readFileSync, readdirSync } = require("node:fs");
const { crc32 } = require("node:zlib");
const { Writable } = require("node:stream");
const { test } = require("node:test");
const { PGlite } = require("@electric-sql/pglite");
const { Pool } = require("../../../backend/node_modules/pg");
const pino = require("../../../backend/node_modules/pino");
const { createApp } = require("../../../backend/dist/app.js");
const { listen } = require("../../../backend/tests/fixtures/loopback.cjs");

const owner = "10000000-0000-4000-8000-000000000001";
const other = "10000000-0000-4000-8000-000000000002";
const transferOrigin = "https://frontend.example.test";
const email = "alpha@example.test";
const logs = [];
const logger = pino(
  {},
  new Writable({
    write(chunk, _encoding, done) {
      logs.push(chunk.toString());
      done();
    },
  }),
);

async function fixture(t, port) {
  const sql = port
    ? new Pool({
        host: "127.0.0.1",
        port: Number(port),
        user: "postgres",
        password: "fixture-only",
        database: "bulkmailer_recipient_fixture",
      })
    : new PGlite();
  t.after(() => (port ? sql.end() : sql.close()));
  const execute = (statement) => (port ? sql.query(statement) : sql.exec(statement));
  await execute(`
    create schema auth;
    create table auth.users (id uuid primary key, raw_user_meta_data jsonb);
    create function auth.uid() returns uuid language sql stable as $$
      select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
    $$;
  `);
  if (!port) await execute("create role anon; create role authenticated; create role service_role");
  for (const name of readdirSync("../supabase/migrations")
    .filter((name) => name.endsWith(".sql"))
    .sort())
    await execute(readFileSync("../supabase/migrations/" + name, "utf8"));
  await sql.query("insert into auth.users(id) values ($1),($2)", [owner, other]);
  if (port) await sql.query("grant bulkmailer_app to postgres");

  let reset = Promise.resolve();
  const database = {
    async connect() {
      await reset;
      const client = port ? await sql.connect() : sql;
      try {
        await (port
          ? client.query("set role bulkmailer_app")
          : client.exec("set role bulkmailer_app"));
      } catch (error) {
        if (port) client.release(true);
        throw error;
      }
      return {
        query: client.query.bind(client),
        release() {
          if (port) client.release(true);
          else reset = sql.exec("reset role");
        },
      };
    },
  };
  const objects = new Map();
  const failures = { put: false };
  const app = createApp({
    database,
    logger,
    fileTransferOrigin: transferOrigin,
    imageStorage: {
      origin: "https://images.example.test",
      async put(key, bytes) {
        objects.set(key, bytes);
      },
    },
    attachmentStorage: {
      async put(key, bytes) {
        objects.set(key, bytes);
        if (failures.put) throw Error("Synthetic ambiguous write");
      },
      async get(key) {
        return objects.get(key);
      },
      async remove(key) {
        objects.delete(key);
      },
    },
    verifyUser: async (token) => {
      const account = token.split(".")[1];
      return [owner, other].includes(account)
        ? { status: "verified", userId: account }
        : { status: "invalid" };
    },
  });
  const origin = await listen(t, app);
  async function call(path, method = "GET", input, account = owner, expected = 200) {
    const response = await fetch(origin + "/api/v1/" + path, {
      method,
      headers: {
        authorization: "Bearer fixture." + account + ".signature",
        "content-type": "application/json",
      },
      body: input === undefined ? undefined : JSON.stringify(input),
    });
    const body = await response.json();
    assert.ok([expected].flat().includes(response.status), JSON.stringify(body));
    assert.equal(response.headers.get("cache-control"), "no-store");
    return body.data ?? body.error?.code;
  }
  async function upload(
    path,
    filename,
    content,
    { common = false, relativePath = null, expected = 201 } = {},
  ) {
    const response = await fetch(origin + "/api/v1/" + path, {
      method: "POST",
      headers: {
        authorization: "Bearer fixture." + owner + ".signature",
        "content-type": "application/octet-stream",
        "x-attachment-metadata": encodeURIComponent(
          JSON.stringify({ filename, common, relativePath }),
        ),
      },
      body: Buffer.from(content),
    });
    assert.ok([expected].flat().includes(response.status), String(response.status));
    const result = await response.json();
    return result.data ?? result.error?.code;
  }
  function download(path, file, account = owner, preview = false) {
    return fetch(
      origin + "/api/v1/" + path + "/" + file + "/content" + (preview ? "?preview=1" : ""),
      {
        headers: { authorization: "Bearer fixture." + account + ".signature" },
      },
    );
  }
  return { origin, call, sql, execute, upload, download, objects, failures };
}

const row = (address, values = {}, included = true) => ({ email: address, values, included });

test("name-only drafts and independent campaign duplication respect ownership", async (t) => {
  const { call, upload } = await fixture(t);
  const draft = await call("campaigns", "POST", { name: "Fixture" });
  assert.equal(draft.subject_template, "");
  assert.equal(draft.body_template, "");
  assert.equal(draft.gmail_connection_id, null);
  const template = await call("templates", "POST", {
    name: "Fixture template",
    subject_template: "Hello",
    body_template: "<p>Fixture body</p>",
  });
  await call(`campaigns/${draft.id}/template`, "PUT", { template_id: template.id });
  const path = `campaigns/${draft.id}`;
  const workbook = await call(`${path}/recipients`, "PUT", {
    revision: 0,
    mappings: {},
    rows: [row(email, { attachment_file_names: "fixture.txt", reference: "001" })],
  });
  await upload(`${path}/attachments`, "fixture.txt", "fixture", { common: true });
  await call(`${path}/duplicate`, "POST", undefined, other, 404);

  const copy = await call(`${path}/duplicate`, "POST");
  const copyPath = `campaigns/${copy.id}`;
  assert.notEqual(copy.id, draft.id);
  assert.equal(copy.status, "DRAFT");
  assert.equal(copy.name, "Fixture (copy)");
  assert.equal(copy.recipient_count, 1);
  assert.equal(copy.source_template_name, "Fixture template");
  assert.equal(copy.body_template, "<p>Fixture body</p>");
  const copied = await call(`${copyPath}/recipients`);
  assert.notEqual(copied.rows[0].id, workbook.rows[0].id);
  assert.deepEqual(copied.rows[0].values, workbook.rows[0].values);
  const files = await call(`${copyPath}/attachments`);
  assert.deepEqual(files.files, []);
  const validation = await call(`${copyPath}/validation`);
  assert.ok(
    validation.issues.some(({ message }) => /common files from the source campaign/.test(message)),
  );
});

test("recipient API imports, protects reusable data and renders independent draft snapshots", async (t) => {
  const { call, sql, execute } = await fixture(t);
  const csv = await call("recipients/parse", "POST", {
    text: '\uFEFFEmail,postal,note\r\nAlpha@EXAMPLE.test,00102,"two, lines\r\ntext"\n\n',
    delimiter: ",",
  });
  assert.deepEqual(csv, {
    rows: [
      ["Email", "postal", "note"],
      ["Alpha@EXAMPLE.test", "00102", "two, lines\r\ntext"],
    ],
    width: 3,
    suggestsHeader: true,
  });
  assert.deepEqual(
    (
      await call("recipients/parse", "POST", {
        text: "alpha@example.test\t00102\rbeta@example.test\t00004",
        delimiter: "\t",
      })
    ).rows[1],
    ["beta@example.test", "00004"],
  );
  for (const input of ['"unterminated', "email,cell\n" + Array(66).fill("one").join(",")]) {
    const code = await call(
      "recipients/parse",
      "POST",
      { text: input, delimiter: "," },
      owner,
      input.startsWith('"') ? 400 : 413,
    );
    assert.match(code, /INVALID_RECIPIENT_FILE|PAYLOAD_TOO_LARGE/);
  }
  await call("recipients/parse", "POST", { text: "a".repeat(530000), delimiter: "," }, owner, 413);
  const list = await call("recipients/lists", "POST", { name: "First list" });
  const second = await call("recipients/lists", "POST", { name: "Other list" });
  const foreign = await call("recipients/lists", "POST", { name: "Other account" }, other);
  const tag = await call("recipients/tags", "POST", { name: "Theme" });
  await call("recipients/lists/" + list.id, "PUT", { name: "Renamed list" });
  await call("recipients/lists/" + foreign.id, "PUT", { name: "Cannot rename" }, owner, 404);

  await call("contacts/import", "POST", { mode: "skip", rows: [row("bad.email")] }, owner, 400);
  await call(
    "contacts/import",
    "POST",
    { mode: "skip", rows: [row(email), row(email.toUpperCase())] },
    owner,
    409,
  );
  await call(
    "contacts/import",
    "POST",
    { mode: "skip", list: foreign.id, rows: [row(email)] },
    owner,
    404,
  );
  assert.deepEqual(
    await call("contacts/import", "POST", {
      mode: "skip",
      list: list.id,
      rows: [
        row(" Alpha@EXAMPLE.test ", {
          postal: "00102",
          note: csv.rows[1][2],
          display: "=one",
          target: "https://example.test/profile",
        }),
        row("bad.email", {}, false),
      ],
    }),
    { created: 1, updated: 0, skipped: 0, excluded: 1 },
  );
  assert.equal(
    (
      await call("contacts/import", "POST", {
        mode: "skip",
        list: second.id,
        rows: [row(email, { postal: "wrong" })],
      })
    ).skipped,
    1,
  );
  const contact = (await call("contacts?list=" + second.id)).rows[0];
  assert.equal(contact.values.postal, "00102");
  assert.equal(contact.lists.length, 2);
  const change = {
    email,
    values: { ...contact.values, display: "<Fixture>", postal: "00400" },
    lists: [list.id, second.id],
    tags: [tag.id],
  };
  await call("contacts/" + contact.id, "PUT", { ...change, lists: [foreign.id] }, owner, 404);
  await call("contacts/" + contact.id, "PUT", change, other, 404);
  assert.equal(
    (await call("contacts?search=ALPHA&list=" + list.id)).rows[0].values.display,
    "=one",
  );
  assert.deepEqual(
    await call("contacts/import/validate", "POST", { emails: [email.toUpperCase()] }),
    [email],
  );
  assert.deepEqual(await call("contacts/import/validate", "POST", { emails: [email] }, other), []);
  const exported = await call("contacts/export?list=" + list.id);
  assert.match(exported, /"'=one"/);
  assert.match(exported, /"00102"/);
  assert.equal((await call("contacts", "GET", undefined, other)).rows.length, 0);
  await call("contacts/" + contact.id, "PUT", change);
  assert.equal(
    (await call("contacts?search=ALPHA&tag=" + tag.id)).rows[0].values.display,
    "<Fixture>",
  );
  assert.equal(
    (
      await call("contacts/import", "POST", {
        mode: "update",
        rows: [row(email, { postal: "00500" })],
      })
    ).updated,
    1,
  );
  const merged = await call("recipients/sources", "POST", {
    contacts: [contact.id],
    lists: [list.id, second.id],
  });
  assert.equal(merged.length, 1);
  assert.equal(merged[0].values.postal, "00500");
  await call("recipients/sources", "POST", { contacts: [contact.id], lists: [] }, other, 404);

  const template = await call("templates", "POST", {
    name: "Recipient fixture",
    subject_template: "Hello {{name}} / {{optional}} / {{fallback}}",
    body_template:
      '<p>{{name}} / {{postal}}</p><a href="https://example.test/{{postal}}">Code</a><a href="{{target}}">Target</a>',
    variables: [
      { key: "optional", fallback: null, required: false },
      { key: "fallback", fallback: "friend" },
      { key: "name", fallback: null },
    ],
  });
  const campaign = await call("campaigns", "POST", {
    name: "Phase 7",
    template_id: template.id,
    recipients: [email.toUpperCase()],
    recipient_sources: { contacts: [contact.id], lists: [list.id, second.id] },
  });
  assert.equal(campaign.recipient_count, 1);
  assert.equal(campaign.gmail_connection_id, null);
  const path = "campaigns/" + campaign.id;
  const workbook = await call(path + "/recipients");
  assert.equal(workbook.rows[0].values.postal, "00500");
  assert.equal(await call(path + "/recipients", "GET", undefined, other, 404), "NOT_FOUND");
  const initial = workbook.rows[0];
  await call(
    path + "/recipients",
    "PUT",
    {
      revision: 0,
      rows: [{ ...initial, values: { ...initial.values, bcc: email.toUpperCase() } }],
      mappings: {},
    },
    owner,
    400,
  );
  const payload = {
    revision: 0,
    rows: [
      {
        ...initial,
        values: { ...initial.values, cc: "Copy@example.test", bcc: "Hidden@example.test" },
      },
      row(email.toUpperCase(), {}, false),
      row("beta@example.test", {
        display: "Beta",
        postal: "00002",
        target: "http://example.test/insecure",
      }),
      row(email.toUpperCase(), { display: "Second message" }),
    ],
    mappings: { name: "display" },
  };
  const saved = await call(path + "/recipients", "PUT", payload);
  assert.equal(saved.rows[0].id, initial.id);
  assert.equal(saved.rows[1].included, false);
  assert.equal(saved.rows[3].email, initial.email);
  assert.equal(saved.rows[3].included, true);
  assert.equal(saved.rows[0].values.cc, "copy@example.test");
  assert.equal(saved.rows[0].values.bcc, "hidden@example.test");
  await call(path + "/recipients", "PUT", payload, owner, 409);
  await call(
    path,
    "PUT",
    { name: "Legacy overwrite", recipients: ["replacement@example.test"] },
    owner,
    404,
  );

  const previewPath = path + "/recipient-preview";
  const preview = await call(previewPath, "POST", { recipientId: initial.id });
  assert.deepEqual(preview.missing, []);
  assert.deepEqual(preview.issues, []);
  assert.equal(preview.output.subject, "Hello <Fixture> /  / friend");
  assert.match(preview.output.html, /&lt;Fixture&gt; \/ 00500/);
  assert.match(preview.output.html, /https:\/\/example.test\/00500/);
  const beta = await call(previewPath, "POST", { recipientId: saved.rows[2].id });
  assert.match(beta.issues.join(" "), /URL/);
  assert.doesNotMatch(beta.output.html, /http:\/\/example.test\/insecure/);
  await call(previewPath, "POST", { recipientId: initial.id }, other, 404);
  await call(path + "/recipients/export", "GET", undefined, other, 404);

  const field = (await call("recipients/catalog")).fields.find(({ key }) => key === "postal");
  await call("recipients/fields/" + field.id, "PUT", { name: "Postal code", key: "post_code" });
  await call("recipients/fields/" + field.id, "DELETE");
  await call("recipients/lists/" + list.id, "DELETE");
  assert.equal((await call("contacts?list=" + second.id)).rows.length, 1);
  await call("contacts/" + contact.id, "DELETE");
  assert.equal((await call(path + "/recipients")).rows[0].values.postal, "00500");

  const updated = await call("templates", "POST", {
    name: "Replacement",
    subject_template: "{{new_field}}",
    body_template: "<p>{{name}}</p>",
  });
  await call(path + "/template", "PUT", { template_id: updated.id });
  const replaced = await call(path + "/recipients");
  assert.equal(replaced.mappings.name, "display");
  assert.equal(replaced.rows[0].values.postal, "00500");
  assert.equal(replaced.rows[0].values.bcc, "hidden@example.test");
  const blankCsv = await call(path + "/recipients/export?blank=1");
  assert.match(blankCsv, /"email","cc","bcc","attachment_file_names"/);
  assert.deepEqual((await call(previewPath, "POST", { recipientId: initial.id })).missing, [
    "new_field",
  ]);
  await call(path + "/recipients", "PUT", {
    revision: 1,
    rows: [{ ...initial, values: { ...initial.values, new_field: "\nbad header" } }],
    mappings: { name: "display" },
  });
  const rejected = await call(previewPath, "POST", { recipientId: initial.id });
  assert.equal(rejected.output, null);
  assert.match(rejected.issues[0], /subject/);

  await sql.query("update public.campaigns set status='QUEUED' where id=$1", [campaign.id]);
  await call(path + "/recipients", "PUT", { revision: 2, rows: [], mappings: {} }, owner, 404);
  await execute("set role authenticated");
  await assert.rejects(sql.query("select email from public.contacts"), { code: "42501" });
  await assert.rejects(sql.query("select variables from public.campaign_recipients"), {
    code: "42501",
  });
  await execute("reset role");
  assert.doesNotMatch(logs.join(""), /alpha@example|00400|Fixture>/);
});

const port = process.env.BULKMAILER_TEST_RECIPIENT_POSTGRES_PORT;

test("campaign attachments preserve stable IDs, enforce isolation and retain unavailable metadata", async (t) => {
  const { call, sql, execute, upload, download, objects, failures } = await fixture(t);
  const create = (name) =>
    call("campaigns", "POST", {
      name,
      subject_template: "Fixture",
      body_template: "<p>Fixture</p>",
    });
  const campaign = await create("Attachment fixture");
  const unrelated = await create("Separate attachment fixture");
  const path = "campaigns/" + campaign.id;
  const attachments = path + "/attachments";
  const initial = await call(path + "/recipients", "PUT", {
    revision: 0,
    mappings: {},
    rows: [
      row("alpha@example.test", {
        attachment_file_names: "June/invoice.txt; policy.txt",
        postal: "0001",
      }),
      row("beta@example.test", { attachment_file_names: "invoice.txt" }),
      row("excluded@example.test", { attachment_file_names: "missing.txt" }, false),
    ],
  });
  const [alpha, beta, excluded] = initial.rows;
  const common = await upload(attachments, "cover.txt", "Cover text", { common: true });
  const first = await upload(attachments, "invoice.txt", "First invoice", {
    relativePath: "June/invoice.txt",
  });
  const second = await upload(attachments, "invoice.txt", "Second invoice", {
    relativePath: "July/invoice.txt",
  });
  const policy = await upload(attachments, "policy.txt", "Policy");
  const foreign = await upload(
    "campaigns/" + unrelated.id + "/attachments",
    "foreign.txt",
    "Foreign",
  );
  await upload(attachments, "virus.exe", "MZ", { expected: 400 });
  await upload(attachments, "oversized.txt", Buffer.alloc(10_000_001), { expected: 413 });
  let overview = await call(attachments);
  assert.deepEqual(
    new Set(overview.rows.find((item) => item.id === alpha.id).suggestions),
    new Set([first.id, policy.id]),
  );
  assert.equal(overview.rows.find((item) => item.id === beta.id).issues[0].status, "ambiguous");
  assert.equal(overview.rows.find((item) => item.id === excluded.id).included, false);
  const mapping = (recipient) => attachments + "/recipients/" + recipient.id;
  assert.deepEqual(await call(attachments + "/match", "POST"), { matched: 1 });
  await call(mapping(beta), "PUT", { ids: [first.id] });
  await call(mapping(beta), "PUT", { ids: [foreign.id] }, owner, 400);
  await call(path, "DELETE", undefined, owner, 409);
  await call(attachments, "GET", undefined, other, 404);
  assert.equal((await download(attachments, common.id, other)).status, 404);
  assert.equal((await download(attachments, foreign.id)).status, 404);
  const authorized = await download(attachments, first.id, owner, true);
  assert.equal(authorized.status, 200);
  assert.match(authorized.headers.get("content-disposition"), /^attachment/);
  assert.equal(await authorized.text(), "First invoice");
  overview = await call(attachments);
  assert.equal(overview.rows.find((item) => item.id === alpha.id).count, 3);
  assert.equal(overview.files.find((file) => file.id === first.id).assignments, 2);
  assert.match(await call(path + "/recipients/export?blank=1"), /"attachment_file_names"/);

  await call(attachments + "/" + first.id, "DELETE");
  overview = await call(attachments);
  assert.deepEqual(overview.rows.find((item) => item.id === beta.id).ids, [first.id]);
  assert.deepEqual(overview.rows.find((item) => item.id === beta.id).unavailable, [first.id]);
  assert.equal((await download(attachments, first.id)).status, 404);
  await call(path + "/recipients", "PUT", {
    revision: 1,
    mappings: {},
    rows: initial.rows.map((item) =>
      item.id === beta.id
        ? { ...item, values: { attachment_file_names: "July/invoice.txt" } }
        : item,
    ),
  });
  overview = await call(attachments);
  assert.deepEqual(overview.rows.find((item) => item.id === beta.id).ids, []);
  assert.deepEqual(overview.rows.find((item) => item.id === beta.id).suggestions, [second.id]);
  await call(mapping(beta), "PUT", { automatic: true });
  assert.deepEqual((await call(attachments)).rows.find((item) => item.id === beta.id).ids, [
    second.id,
  ]);
  assert.equal((await call(path + "/recipients")).rows[0].values.postal, "0001");

  failures.put = true;
  await upload(attachments, "interrupted.txt", "Interrupted fixture", { expected: 503 });
  const pending = (await call(attachments)).files.find((file) => file.state === "pending");
  const key = async (id) =>
    (await sql.query("select storage_path from public.campaign_attachments where id=$1", [id]))
      .rows[0].storage_path;
  assert.ok(objects.has(await key(pending.id)));
  assert.notEqual(await key(pending.id), "attachments/" + pending.id);
  await sql.query(
    "update public.campaign_attachments set cleanup_after=now()-interval '1 second' where id=$1",
    [pending.id],
  );
  const claim = async () =>
    (await sql.query("select id from public.claim_expired_attachment()")).rows[0]?.id ?? null;
  assert.equal(await claim(), first.id);
  assert.equal(await claim(), first.id);
  objects.delete(await key(first.id));
  await sql.query("select public.finish_expired_attachment($1)", [first.id]);
  assert.equal(await claim(), pending.id);
  objects.delete(await key(pending.id));
  await sql.query("select public.finish_expired_attachment($1)", [pending.id]);
  assert.equal(await claim(), null);
  await sql.query(
    "update public.campaigns set status='QUEUED',finished_at=now()-interval '8 days' where id=$1",
    [campaign.id],
  );
  assert.equal(await claim(), null);
  await call(mapping(beta), "PUT", { ids: [second.id] }, owner, 404);
  await sql.query("update public.campaigns set status='COMPLETED' where id=$1", [campaign.id]);
  assert.equal((await download(attachments, common.id)).status, 404);
  assert.equal(await claim(), common.id);

  await execute("set role authenticated");
  await assert.rejects(sql.query("select id from public.campaign_attachments"), { code: "42501" });
  await assert.rejects(sql.query("select * from public.campaign_recipient_attachments"), {
    code: "42501",
  });
  await assert.rejects(sql.query("select public.claim_expired_attachment()"), { code: "42501" });
  await execute("reset role");
});

async function checkConcurrentAttachmentQuota({ call, sql, upload }) {
  const paths = await Promise.all(
    ["A", "B"].map(async (name) => {
      const campaign = await call("campaigns", "POST", {
        name,
        subject_template: "Fixture",
        body_template: "Fixture",
      });
      return { id: campaign.id, path: "campaigns/" + campaign.id + "/attachments" };
    }),
  );
  await sql.query(
    `insert into public.campaign_attachments (campaign_id,filename,storage_path,file_size_bytes,state)
   select $1,'seed.txt','attachments/'||gen_random_uuid(),least(10000000,249999995-n),'ready'
   from generate_series(0,249999994,10000000) n`,
    [paths[0].id],
  );
  const uploads = await Promise.all(
    paths.map(({ path }) => upload(path, "race.txt", "12345", { expected: [201, 422] })),
  );
  assert.equal(uploads.filter((result) => result === "ATTACHMENT_QUOTA").length, 1);
  const used = await sql.query(
    "select sum(file_size_bytes)::float8 as bytes from public.campaign_attachments",
  );
  assert.equal(used.rows[0].bytes, 250_000_000);
}

test(
  "separate PostgreSQL connections serialize imports, reject stale snapshots and enforce attachment quota",
  {
    skip: !port && "Requires a disposable PostgreSQL cluster on loopback",
  },
  async (t) => {
    const fixtureResult = await fixture(t, port);
    const { call } = fixtureResult;
    const results = await Promise.all([
      call("contacts/import", "POST", { mode: "skip", rows: [row(email, { code: "001" })] }),
      call("contacts/import", "POST", {
        mode: "skip",
        rows: [row(email.toUpperCase(), { code: "002" })],
      }),
    ]);
    assert.equal(
      results.reduce((total, item) => total + item.created, 0),
      1,
    );
    assert.equal(
      results.reduce((total, item) => total + item.skipped, 0),
      1,
    );
    assert.equal((await call("contacts")).rows.length, 1);
    const campaign = await call("campaigns", "POST", {
      name: "Race",
      subject_template: "Fixture",
      body_template: "<p>Fixture</p>",
    });
    const endpoint = "campaigns/" + campaign.id + "/recipients";
    const responses = await Promise.all(
      ["alpha", "beta"].map((prefix) =>
        call(
          endpoint,
          "PUT",
          { revision: 0, rows: [row(prefix + "@example.test")], mappings: {} },
          owner,
          [200, 409],
        ),
      ),
    );
    assert.equal(responses.filter((result) => result === "RECIPIENT_STALE").length, 1);
    const winner = responses.find((result) => typeof result === "object");
    assert.equal((await call(endpoint)).rows[0].id, winner.rows[0].id);
    await checkConcurrentAttachmentQuota(fixtureResult);
  },
);

test("campaign workbook parses and persists 5,000 synthetic messages", async (t) => {
  const { call } = await fixture(t);
  const campaign = await call("campaigns", "POST", { name: "Capacity fixture" });
  const path = "campaigns/" + campaign.id;
  const rows = Array.from({ length: 5000 }, (_, index) =>
    row(`to${index}@example.test`, {
      cc: "c@ex.test",
      bcc: "b@ex.test",
      name: String(index),
      attachment_file_names: "guide.pdf",
    }),
  );
  const csv =
    "email,cc,bcc,name,attachment_file_names\n" +
    rows
      .map(({ email, values }) =>
        [email, values.cc, values.bcc, values.name, values.attachment_file_names].join(","),
      )
      .join("\n");
  let start = performance.now();
  const parsed = await call("recipients/parse", "POST", {
    text: csv,
    delimiter: ",",
    campaign: true,
  });
  t.diagnostic(`CSV parse: ${Math.round(performance.now() - start)} ms`);
  assert.equal(parsed.rows.length, 5001);
  start = performance.now();
  const saved = await call(path + "/recipients", "PUT", { rows, mappings: {}, revision: 0 });
  t.diagnostic(`Workbook save: ${Math.round(performance.now() - start)} ms`);
  assert.equal(saved.rows.length, 5000);
  assert.equal(saved.rows[4999].values.bcc, "b@ex.test");
  assert.equal(saved.rows[4999].values.attachment_file_names, "guide.pdf");
  start = performance.now();
  const edited = await call(path + "/recipients", "PUT", {
    rows: saved.rows,
    mappings: {},
    revision: saved.revision,
  });
  t.diagnostic(`Workbook resave with row IDs: ${Math.round(performance.now() - start)} ms`);
  assert.equal(edited.rows[4999].id, saved.rows[4999].id);

  start = performance.now();
  const review = await call(path + "/validation");
  t.diagnostic(`Central validation: ${Math.round(performance.now() - start)} ms`);
  assert.equal(review.counts.messages, 5000);
  assert.equal(review.counts.envelope, 15000);
  assert.equal(review.counts.bcc, 5000);
  assert.ok(review.issues.some(({ field }) => field === "attachments"));
  assert.ok(logs.every((line) => !line.includes("hidden@example.test")));
});

test("campaign preparation validates ownership, suppression, revisions and current review evidence", async (t) => {
  const { call, sql, execute, upload } = await fixture(t);
  const campaign = await call("campaigns", "POST", {
    name: "Preparation fixture",
    subject_template: "Hello {{name}}",
    body_template: "<p>Hello {{name}}</p>",
  });
  const foreign = (
    await sql.query(
      "insert into public.gmail_connections (user_id,gmail_email) values ($1,'foreign@example.test') returning id",
      [other],
    )
  ).rows[0].id;
  const sender = (
    await sql.query(
      "insert into public.gmail_connections (user_id,gmail_email,authorization_status) values ($1,'sender@example.test','connected') returning id",
      [owner],
    )
  ).rows[0].id;
  const path = "campaigns/" + campaign.id;
  const payload = {
    name: "Renamed draft",
    description: "",
    sender,
    displayName: "Fixture From",
    step: 5,
    revision: 0,
  };
  await call(path + "/preparation", "PATCH", { ...payload, sender: foreign }, owner, 404);
  await call(path + "/preparation", "PATCH", payload, other, 404);
  assert.equal((await call(path + "/preparation", "PATCH", payload)).settings_revision, 1);
  assert.equal((await call(path)).preparation_step, 5);
  assert.equal(await call(path + "/preparation", "PATCH", payload, owner, 409), "DRAFT_STALE");
  await call(path + "/validation", "GET", undefined, other, 404);
  const saved = await call(path + "/recipients", "PUT", {
    revision: 0,
    mappings: {},
    rows: [
      row("to@example.test", {
        name: "Fixture",
        cc: "cc@example.test",
        bcc: "hidden@example.test",
      }),
    ],
  });
  let review = await call(path + "/validation");
  assert.equal(review.errorCount, 0);
  assert.equal(review.sender.displayName, "Fixture From");
  const beforeAttachment = review.evidence;
  await call(
    path + "/prepared",
    "POST",
    { evidence: beforeAttachment, acknowledged: false },
    owner,
    400,
  );
  await call(path + "/prepared", "POST", { evidence: beforeAttachment, acknowledged: true });
  assert.equal((await call(path)).status, "DRAFT");
  const attachments = path + "/attachments";
  const file = await upload(attachments, "review.txt", "First file", { common: true });
  await call(
    path + "/prepared",
    "POST",
    { evidence: beforeAttachment, acknowledged: true },
    owner,
    409,
  );
  const beforeRemoval = (await call(path + "/validation")).evidence;
  await call(attachments + "/" + file.id, "DELETE");
  await call(
    path + "/prepared",
    "POST",
    { evidence: beforeRemoval, acknowledged: true },
    owner,
    409,
  );
  const afterRemoval = await call(path + "/recipient-preview", "POST", {
    recipientId: saved.rows[0].id,
  });
  assert.deepEqual(afterRemoval.attachments, []);
  await sql.query("select public.finish_expired_attachment($1)", [file.id]);
  const afterCleanup = await call(path + "/recipient-preview", "POST", {
    recipientId: saved.rows[0].id,
  });
  assert.deepEqual(afterCleanup.attachments, []);
  const beforeReplacement = (await call(path + "/validation")).evidence;
  const replacement = await upload(attachments, "review.txt", "Replacement file", { common: true });
  await call(
    path + "/prepared",
    "POST",
    { evidence: beforeReplacement, acknowledged: true },
    owner,
    409,
  );
  const evidence = (await call(path + "/validation")).evidence;
  const afterReplacement = await call(path + "/recipient-preview", "POST", {
    recipientId: saved.rows[0].id,
  });
  assert.deepEqual(
    afterReplacement.attachments.map(({ id }) => id),
    [replacement.id],
  );
  const duplicate = await call(path + "/duplicate", "POST");
  const required = await sql.query("select common_replacements from public.campaigns where id=$1", [
    duplicate.id,
  ]);
  assert.equal(required.rows[0].common_replacements, 1);
  await call(path + "/prepared", "POST", { evidence, acknowledged: false }, owner, 400);
  await call(path + "/prepared", "POST", { evidence, acknowledged: true });
  assert.equal((await call(path)).status, "DRAFT");
  await call("recipient-suppressions", "POST", { email: "HIDDEN@example.test", reason: "opt_out" });
  assert.deepEqual((await call("recipient-suppressions", "GET", undefined, other)).items, []);
  await call(path + "/prepared", "POST", { evidence, acknowledged: true }, owner, 409);
  review = await call(path + "/validation");
  assert.equal(review.issues[0].field, "BCC");
  await call(
    path + "/prepared",
    "POST",
    { evidence: review.evidence, acknowledged: true },
    owner,
    400,
  );
  const preview = await call(path + "/recipient-preview", "POST", {
    recipientId: saved.rows[0].id,
  });
  assert.match(preview.issues[0], /BCC.*suppressed/);
  assert.deepEqual(preview.bcc, ["hidden@example.test"]);
  assert.doesNotMatch(preview.output.html, /hidden@example.test/);
  await call("recipient-suppressions/remove", "POST", { email: "hidden@example.test" }, other);
  assert.equal((await call("recipient-suppressions")).items[0].reason, "opt_out");
  await execute("set role authenticated");
  await assert.rejects(sql.query("select * from public.recipient_suppressions"), { code: "42501" });
  await execute("reset role");
  assert.equal((await call("dashboard/checklist")).draft, true);
  await call("dashboard/checklist/dismiss", "POST");
  assert.equal((await call("dashboard/checklist")).dismissed, true);
  assert.equal((await call("dashboard/checklist", "GET", undefined, other)).dismissed, false);
});

test("direct file transfers enforce purpose, ownership, expiry, replay and actual byte limits", async (t) => {
  const { origin, call, sql, objects } = await fixture(t);
  const draft = await call("campaigns", "POST", { name: "Direct transfer fixture" });
  const path = "campaigns/" + draft.id + "/attachments";
  const headers = { Origin: transferOrigin, "Content-Type": "application/octet-stream" };
  function direct(path, grant, body, headerOverrides = {}) {
    return fetch(origin + "/api/v1/" + path, {
      method: body ? "POST" : "GET",
      headers: { ...headers, ...(grant ? { "X-File-Transfer": grant } : {}), ...headerOverrides },
      body,
    });
  }
  const input = {
    size: 10_000_000,
    metadata: { filename: "boundary.txt", relativePath: null, common: true },
  };
  const preflight = await fetch(origin + "/api/v1/" + path, {
    method: "OPTIONS",
    headers: {
      Origin: transferOrigin,
      "Access-Control-Request-Method": "POST",
      "Access-Control-Request-Headers": "content-type,x-file-transfer",
    },
  });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get("access-control-allow-origin"), transferOrigin);
  assert.equal(await call(path + "/grant", "POST", input, other, 404), "NOT_FOUND");
  assert.equal(
    await call(path + "/grant", "POST", { ...input, size: 10_000_001 }, owner, 400),
    "VALIDATION_ERROR",
  );
  const { grant } = await call(path + "/grant", "POST", input);
  assert.equal(
    (await direct(path, grant, Buffer.from("a"), { Origin: "https://other.example.test" })).status,
    403,
  );
  assert.equal((await direct(path, null, Buffer.from("a"))).status, 401);
  assert.equal(
    (await direct(path, other + grant.slice(owner.length), Buffer.from("a"))).status,
    401,
  );
  assert.equal((await direct("template-images", grant, Buffer.from("a"))).status, 401);
  assert.equal((await direct(path, grant, Buffer.alloc(10_000_001, 97))).status, 413);
  const bytes = Buffer.alloc(10_000_000, 97);
  const accepted = await direct(path, grant, bytes);
  assert.equal(accepted.status, 201);
  assert.equal(accepted.headers.get("access-control-allow-origin"), transferOrigin);
  const {
    data: { id },
  } = await accepted.json();
  assert.equal((await direct(path, grant, bytes)).status, 401);
  const content = path + "/" + id + "/content";
  await call(content + "/grant", "POST", { preview: false }, other, 404);
  const expired = await call(content + "/grant", "POST", { preview: false });
  await sql.query(
    "update private.file_transfer_grants set expires_at=clock_timestamp()-interval '1 second' where user_id=$1",
    [owner],
  );
  assert.equal((await direct(content, expired.grant)).status, 401);
  const read = await call(content + "/grant", "POST", { preview: false });
  assert.equal((await direct(content + "?preview=1", read.grant)).status, 401);
  const downloaded = await direct(content, read.grant);
  assert.equal(downloaded.status, 200);
  assert.match(downloaded.headers.get("content-disposition"), /^attachment;/);
  assert.deepEqual(Buffer.from(await downloaded.arrayBuffer()), bytes);
  assert.equal((await direct(content, read.grant)).status, 401);

  const sharp = require("../../../backend/node_modules/sharp");
  const image = await sharp({ create: { width: 1, height: 1, channels: 3, background: "#000" } })
    .png()
    .toBuffer();
  const size = 5 * 1024 * 1024;
  const text = Buffer.alloc(size - image.length - 12, 65);
  Buffer.from("fixture\0").copy(text);
  const ancillary = Buffer.alloc(12 + text.length);
  ancillary.writeUInt32BE(text.length);
  ancillary.write("tEXt", 4);
  text.copy(ancillary, 8);
  ancillary.writeUInt32BE(crc32(ancillary.subarray(4, -4)), ancillary.length - 4);
  const boundary = Buffer.concat([image.subarray(0, -12), ancillary, image.subarray(-12)]);
  assert.equal(boundary.length, size);
  await call("template-images/grant", "POST", { size: size + 1 }, owner, 400);
  const imageGrant = await call("template-images/grant", "POST", { size });
  assert.equal(
    (await direct("template-images", imageGrant.grant, Buffer.alloc(size + 1))).status,
    413,
  );
  const imageResponse = await direct("template-images", imageGrant.grant, boundary);
  assert.equal(imageResponse.status, 200);
  const { data: result } = await imageResponse.json();
  assert.ok(objects.has(new URL(result.url).pathname.slice(1)));
  assert.equal((await direct("template-images", imageGrant.grant, boundary)).status, 401);
  assert.ok(logs.every((line) => !line.includes(grant) && !line.includes(read.grant)));
});
