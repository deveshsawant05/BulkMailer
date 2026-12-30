const assert = require("node:assert/strict");
const { readFileSync, readdirSync } = require("node:fs");
const { Writable } = require("node:stream");
const { test } = require("node:test");
const { PGlite } = require("@electric-sql/pglite");
const { Pool } = require("../../../backend/node_modules/pg");
const pino = require("../../../backend/node_modules/pino");
const { createApp } = require("../../../backend/dist/app.js");
const { listen } = require("../../../backend/tests/fixtures/loopback.cjs");

const owner = "10000000-0000-4000-8000-000000000001";
const other = "10000000-0000-4000-8000-000000000002";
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
  const app = createApp({
    database,
    logger,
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
  return { call, sql, execute };
}

const row = (address, values = {}, included = true) => ({ email: address, values, included });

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
      rows: [initial, row(email.toUpperCase(), { display: "Conflicting" })],
      mappings: {},
    },
    owner,
    409,
  );
  const payload = {
    revision: 0,
    rows: [
      initial,
      row(email.toUpperCase(), {}, false),
      row("beta@example.test", {
        display: "Beta",
        postal: "00002",
        target: "http://example.test/insecure",
      }),
    ],
    mappings: { name: "display" },
  };
  const saved = await call(path + "/recipients", "PUT", payload);
  assert.equal(saved.rows[0].id, initial.id);
  assert.equal(saved.rows[1].included, false);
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
test(
  "separate PostgreSQL connections serialize concurrent imports and reject stale snapshots",
  {
    skip: !port && "Requires a disposable PostgreSQL cluster on loopback",
  },
  async (t) => {
    const { call } = await fixture(t, port);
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
  },
);
