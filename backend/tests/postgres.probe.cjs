const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const { randomBytes } = require("node:crypto");
const { once } = require("node:events");
const { mkdtempSync, readFileSync, readdirSync, writeFileSync } = require("node:fs");
const { rm } = require("node:fs/promises");
const { createServer } = require("node:net");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { test } = require("node:test");
const { Client } = require("pg");
const request = require("supertest");
const { createApp } = require("../dist/app.js");
const { asOwner } = require("../dist/modules/data/database.js");
const { openPersistence } = require("../dist/modules/data/pools.js");

const owner = "10000000-0000-4000-8000-000000000001";
const other = "10000000-0000-4000-8000-000000000002";

test("real PostgreSQL pools isolate requests, roll back failures and enforce distinct roles", async () => {
  const bin = process.env.BULKMAILER_TEST_POSTGRES_BIN;
  assert.ok(bin, "Set BULKMAILER_TEST_POSTGRES_BIN to the PostgreSQL bin directory");
  const run = (executable, args) =>
    execFileSync(join(bin, executable), args, {
      stdio: executable === "pg_ctl" ? "ignore" : "pipe",
      timeout: 30_000,
    });
  const socket = createServer().listen(0, "127.0.0.1");
  await once(socket, "listening");
  const { port } = socket.address();
  await new Promise((resolve) => socket.close(resolve));
  const directory = mkdtempSync(join(tmpdir(), "bulkmailer-pg-test-"));
  const data = join(directory, "data");
  const passwordFile = join(directory, "password");
  const password = randomBytes(24).toString("hex");
  const url = (login, secret = password) =>
    `postgresql://${login}:${secret}@127.0.0.1:${port}/postgres`;
  const admin = new Client({ connectionString: url("fixture_admin") });
  let persistence;
  let started = false;
  try {
    writeFileSync(passwordFile, password, { mode: 0o600 });
    run("initdb", [
      "-D",
      data,
      "-U",
      "fixture_admin",
      "-A",
      "scram-sha-256",
      "--pwfile",
      passwordFile,
      "--no-locale",
      "-E",
      "UTF8",
    ]);
    run("pg_ctl", [
      "start",
      "-D",
      data,
      "-l",
      join(directory, "postgres.log"),
      "-o",
      `-h 127.0.0.1 -p ${port}`,
      "-w",
      "-t",
      "15",
    ]);
    started = true;
    await admin.connect();
    await admin.query(`
      create role anon; create role authenticated; create role service_role;
      create schema auth;
      create table auth.users (id uuid primary key, raw_user_meta_data jsonb);
      create function auth.uid() returns uuid language sql stable as $$
        select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
      $$;
    `);
    const migrations = join(__dirname, "../../supabase/migrations");
    for (const file of readdirSync(migrations)
      .filter((name) => name.endsWith(".sql"))
      .sort()) {
      await admin.query(readFileSync(join(migrations, file), "utf8"));
    }
    const writerPassword = randomBytes(24).toString("hex");
    await admin.query(`
      create role fixture_app login password '${password}' in role bulkmailer_app;
      create role fixture_writer login password '${writerPassword}' in role bulkmailer_gmail_writer;
      revoke usage on schema auth from bulkmailer_app;
    `);
    await admin.query("insert into auth.users (id) values ($1), ($2)", [owner, other]);
    const env = {
      NODE_ENV: "test",
      BULKMAILER_DATABASE_URL: url("fixture_app"),
      BULKMAILER_GMAIL_WRITER_DATABASE_URL: url("fixture_writer", writerPassword),
      BULKMAILER_GMAIL_BRIDGE_KEY: randomBytes(32).toString("base64url"),
    };
    persistence = openPersistence(env, () => {});
    const { database } = persistence;
    const app = request(
      createApp({
        ...persistence,
        verifyUser: async (token) => {
          if (token === "fixture.owner.token") return { status: "verified", userId: owner };
          if (token === "fixture.other.token") return { status: "verified", userId: other };
          return { status: "invalid" };
        },
      }),
    );
    const template = { name: "Fixture", subject_template: "Subject", body_template: "<p>Body</p>" };
    const asPrimary = (call) => call.set("Authorization", "Bearer fixture.owner.token");
    const saved = await asPrimary(app.post("/api/v1/templates")).send(template).expect(200);
    await app.get("/api/v1/templates").expect(401);
    await asPrimary(app.post("/api/v1/templates"))
      .send({ ...template, user_id: other })
      .expect(400);
    await Promise.all([
      asPrimary(app.get(`/api/v1/templates/${saved.body.data.id}`)).expect(200),
      app
        .get(`/api/v1/templates/${saved.body.data.id}`)
        .set("Authorization", "Bearer fixture.other.token")
        .expect(404),
    ]);

    const draft = await asPrimary(app.post("/api/v1/campaigns"))
      .send({ ...template, template_id: saved.body.data.id, recipients: ["fixture@example.test"] })
      .expect(200);
    assert.equal(draft.body.data.gmail_connection_id, null);
    assert.equal(draft.body.data.recipient_count, 1);

    // The template query relies on RLS alone. Hold both clients at once, then alternate.
    const connectionIdentity = `select pg_backend_pid() as pid,
      nullif(current_setting('request.jwt.claim.sub', true), '') as uid`;
    const list = (userId) =>
      asOwner(database, userId, async (query) => {
        const { rows } = await query(connectionIdentity);
        const templates = await query("select id from public.templates order by id");
        return { ...rows[0], ids: templates.rows.map(({ id }) => id) };
      });
    const [first, second] = await Promise.all([list(owner), list(other)]);
    assert.notEqual(first.pid, second.pid);
    assert.deepEqual([first.uid, second.uid], [owner, other]);
    assert.deepEqual([first.ids, second.ids], [[saved.body.data.id], []]);
    const reused = await database.connect();
    try {
      const { rows } = await reused.query(connectionIdentity);
      assert.ok([first.pid, second.pid].includes(rows[0].pid));
      assert.equal(rows[0].uid, null);
    } finally {
      reused.release();
    }
    await assert.rejects(
      asOwner(database, owner, async (query) => {
        await query("delete from public.templates");
        await query("select 1 / 0");
      }),
      { code: "22012" },
    );
    assert.deepEqual((await list(other)).ids, []);
    assert.deepEqual((await list(owner)).ids, [saved.body.data.id]);
    await assert.rejects(
      asOwner(database, owner, (query) => query("select * from private.gmail_credentials")),
      { code: "42501" },
    );
    await assert.rejects(
      asOwner(database, owner, (query) => query("select pg_sleep(10)")),
      { code: "57014" },
    );

    const bridge = () =>
      asPrimary(app.post("/api/v1/internal/gmail-connection")).set(
        "X-BulkMailer-Bridge-Key",
        env.BULKMAILER_GMAIL_BRIDGE_KEY,
      );
    const gmail = {
      gmailEmail: "sender@example.test",
      encryptedAccessToken: "1".repeat(32) + ":ab:" + "2".repeat(32),
      encryptedRefreshToken: "3".repeat(32) + ":cd:" + "4".repeat(32),
      expiresAt: null,
      scope: null,
    };
    await bridge()
      .send({ ...gmail, user_id: other })
      .expect(400);
    await bridge().send(gmail).expect(204, "");
    await admin.query(
      "alter table private.gmail_credentials add check (scope <> 'fixture-rejected')",
    );
    await bridge()
      .send({ ...gmail, gmailEmail: "changed@example.test", scope: "fixture-rejected" })
      .expect(500);
    const { rows } = await admin.query("select user_id, gmail_email from public.gmail_connections");
    assert.deepEqual(rows, [{ user_id: owner, gmail_email: gmail.gmailEmail }]);
    const writer = new Client({ connectionString: env.BULKMAILER_GMAIL_WRITER_DATABASE_URL });
    await writer.connect();
    try {
      for (const sql of [
        "select * from private.gmail_credentials",
        "select * from public.templates",
        "set role bulkmailer_app",
      ]) {
        await assert.rejects(writer.query(sql), { code: "42501" });
      }
    } finally {
      await writer.end();
    }

    for (const [overrides, code] of [
      [{ NODE_ENV: "production" }, "DEPENDENCY_UNAVAILABLE"],
      [{ BULKMAILER_DATABASE_URL: url("fixture_admin") }, undefined],
    ]) {
      const rejected = openPersistence({ ...env, ...overrides }, () => {});
      try {
        await assert.rejects(rejected.database.connect(), code ? { code } : /role boundary/);
      } finally {
        await rejected.close();
      }
    }
  } finally {
    await persistence?.close();
    await admin.end();
    if (started) run("pg_ctl", ["stop", "-D", data, "-m", "fast", "-w", "-t", "15"]);
    await rm(directory, { recursive: true, force: true, maxRetries: 8, retryDelay: 200 });
  }
});
