const assert = require("node:assert/strict");
const { createHash, randomUUID } = require("node:crypto");
const { readFileSync, readdirSync } = require("node:fs");
const { test } = require("node:test");
const { PGlite } = require("@electric-sql/pglite");
const { listen } = require("../../../backend/tests/fixtures/loopback.cjs");
const { createApp } = require("../../../backend/dist/app.js");
const { GMAIL_SCOPE, GOOGLE_ISSUER } = require("../../../backend/dist/modules/gmail/google.js");

test("Sender OAuth, shared mailbox and verification use restricted versioned SQL", async (t) => {
  const db = new PGlite();
  t.after(() => db.close());
  const owner = randomUUID();
  const other = randomUUID();
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth;
    create table auth.users (id uuid primary key, raw_user_meta_data jsonb);
    create function auth.uid() returns uuid language sql stable as $$
      select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
    $$;
  `);
  const files = readdirSync("../supabase/migrations")
    .filter((name) => name.endsWith(".sql"))
    .sort();
  const migrate = (file) => db.exec(readFileSync("../supabase/migrations/" + file, "utf8"));
  const senderMigration = files.findIndex((file) => file.startsWith("20261229000500_"));
  assert.ok(senderMigration >= 0);
  for (const file of files.slice(0, senderMigration)) await migrate(file);
  await db.query("insert into auth.users (id) values ($1), ($2)", [owner, other]);
  await db.query(
    "select private.save_gmail_connection($1, 'legacy@gmail.com', 'legacy-access', 'legacy-refresh', null, 'legacy-scope')",
    [owner],
  );
  const legacyId = (
    await db.query("select id from public.gmail_connections where user_id=$1", [owner])
  ).rows[0].id;
  const campaign = randomUUID();
  await db.query(
    `insert into public.campaigns
    (id, user_id, gmail_connection_id, name, subject_template, body_template)
    values ($1, $2, $3, 'legacy draft', 'subject', 'body')`,
    [campaign, owner, legacyId],
  );
  for (const file of files.slice(senderMigration)) await migrate(file);
  for (const role of [
    "anon",
    "authenticated",
    "service_role",
    "bulkmailer_app",
    "bulkmailer_gmail_writer",
  ]) {
    await db.exec("set role " + role);
    await assert.rejects(db.query("select * from private.gmail_mailboxes"), { code: "42501" });
    await assert.rejects(db.query("select * from private.gmail_credentials"), { code: "42501" });
    await assert.rejects(db.query("select * from private.gmail_verification_attempts"), {
      code: "42501",
    });
    await db.exec("reset role");
  }
  await db.exec("set role bulkmailer_app");
  await assert.rejects(db.query("select mailbox_id from public.gmail_connections"), {
    code: "42501",
  });
  await assert.rejects(db.query("select private.disconnect_gmail($1, $2)", [owner, legacyId]), {
    code: "42501",
  });
  await db.exec("reset role");

  let idle = Promise.resolve();
  const asRole = (role) => ({
    async connect() {
      const previous = idle;
      let unlock;
      idle = new Promise((resolve) => {
        unlock = resolve;
      });
      await previous;
      await db.exec("set role " + role);
      return {
        query: db.query.bind(db),
        release: () => {
          void db.exec("reset role").then(unlock);
        },
      };
    },
  });
  const token = (session) =>
    "synthetic." +
    Buffer.from(JSON.stringify({ session_id: session })).toString("base64url") +
    ".signature";
  const primary = token(randomUUID());
  const session2 = token(randomUUID());
  const secondary = token(randomUUID());
  const providerInput = new Map();
  const sends = [];
  const config = {
    clientId: "fixture.apps.googleusercontent.com",
    key: Buffer.alloc(32, 18),
    redirectUri: "http://localhost:3000/api/auth/gmail/callback",
  };
  const app = createApp({
    database: asRole("bulkmailer_app"),
    gmailWriter: asRole("bulkmailer_gmail_writer"),
    verifyUser: async (bearer) =>
      bearer === primary || bearer === session2
        ? { status: "verified", userId: owner }
        : bearer === secondary
          ? { status: "verified", userId: other }
          : { status: "invalid" },
    gmailProvider: {
      config,
      google: {
        exchange: async (code, verifier, nonce) => {
          const item = providerInput.get(code);
          assert.equal(nonce, item.nonce);
          assert.equal(createHash("sha256").update(verifier).digest("base64url"), item.challenge);
          return {
            status: "authorized",
            identity: { issuer: GOOGLE_ISSUER, subject: item.subject, email: item.email },
            refreshToken: item.refresh,
          };
        },
        refresh: async (value) =>
          value === "invalid-refresh-canary"
            ? { status: "reconnect_required" }
            : { status: "authorized", accessToken: value + "-access" },
        send: async (access, address) => {
          sends.push({ access, address });
          return access.startsWith("uncertain")
            ? "uncertain"
            : access.startsWith("rejected")
              ? "rejected"
              : "accepted";
        },
      },
    },
  });
  const origin = await listen(t, app);
  async function call(
    path,
    bearer,
    body,
    method = body === undefined ? "GET" : "POST",
    expected = 200,
  ) {
    const response = await fetch(origin + "/api/v1/" + path, {
      method,
      headers: {
        authorization: "Bearer " + bearer,
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const payload = await response.json();
    assert.equal(response.status, expected, JSON.stringify(payload));
    return payload.data;
  }
  async function begin(bearer, connectionId) {
    const { status, url } = await call(
      "gmail/oauth/start",
      bearer,
      connectionId ? { connectionId } : {},
    );
    assert.equal(status, "redirect");
    const query = new URL(url).searchParams;
    assert.equal(query.get("scope"), GMAIL_SCOPE);
    assert.equal(query.get("code_challenge_method"), "S256");
    return query;
  }
  const finish = (bearer, query, cancelled = false, code = randomUUID()) =>
    call("gmail/oauth/callback", bearer, {
      state: query.get("state"),
      cancelled,
      ...(cancelled ? {} : { code }),
    });
  function setProvider(query, subject, email, refresh) {
    const code = randomUUID();
    providerInput.set(code, {
      subject,
      email,
      refresh,
      nonce: query.get("nonce"),
      challenge: query.get("code_challenge"),
    });
    return code;
  }
  async function connect(bearer, subject, email, refresh, id) {
    const query = await begin(bearer, id);
    return (await finish(bearer, query, false, setProvider(query, subject, email, refresh))).status;
  }
  const list = (bearer) => call("gmail-senders", bearer);
  const mutation = async (item, op, bearer = primary) =>
    (await call("gmail/" + item.id + "/" + op, bearer, {})).status;

  assert.equal((await list(primary))[0].status, "reconnect_required");
  await call("gmail/oauth/callback", primary, { cancelled: true }, "POST", 400);
  assert.equal(
    (await finish(primary, new URLSearchParams({ state: "x".repeat(43) }), true)).status,
    "invalid_state",
  );
  const expired = await begin(primary);
  await idle;
  await db.exec("update private.gmail_oauth_attempts set expires_at=now()-interval '1 second'");
  assert.equal((await finish(primary, expired, true)).status, "invalid_state");
  const cancelled = await begin(primary);
  assert.equal((await finish(secondary, cancelled, true)).status, "invalid_state");
  assert.equal((await finish(session2, cancelled, true)).status, "invalid_state");
  assert.equal((await finish(primary, cancelled, true)).status, "cancelled");
  assert.equal((await finish(primary, cancelled, true)).status, "invalid_state");

  const first = await begin(primary);
  const firstCode = setProvider(first, "google-one", "first@gmail.com", "first-refresh-canary");
  const results = await Promise.all([
    finish(primary, first, false, firstCode),
    finish(primary, first, false, firstCode),
  ]);
  assert.deepEqual(results.map(({ status }) => status).sort(), ["invalid_state", "saved"]);
  assert.equal(
    await connect(primary, "google-two", "second@gmail.com", "invalid-refresh-canary"),
    "saved",
  );
  assert.equal(
    await connect(primary, "google-one", "first@gmail.com", undefined),
    "already_connected",
  );
  assert.equal(
    await connect(secondary, "google-one", "first@gmail.com", "other-refresh-canary"),
    "saved",
  );
  const [item] = await list(primary);
  const [shared] = await list(secondary);
  assert.notEqual(item.id, shared.id);
  assert.equal(item.status, "verification_pending");
  assert.equal(sends.length, 0);
  await idle;
  assert.equal(
    (await db.query("select count(*)::int as n from private.gmail_mailboxes")).rows[0].n,
    2,
  );
  assert.equal(
    await connect(primary, "google-two", "second@gmail.com", "other-secret", item.id),
    "wrong_mailbox",
  );
  await call(
    "gmail/" + item.id + "/verify",
    primary,
    { recipient: "unrelated@example.test" },
    "POST",
    400,
  );
  assert.equal(await mutation(item, "verify", secondary), "unavailable");
  const checked = await Promise.all([mutation(item, "verify"), mutation(item, "verify")]);
  assert.ok(checked.includes("accepted"));
  assert.equal(sends.length, 1);
  assert.deepEqual(sends[0], { address: "first@gmail.com", access: "first-refresh-canary-access" });
  assert.equal(await mutation(shared, "verify", secondary), "try_later");
  assert.equal((await list(primary))[0].status, "connected");
  assert.equal(
    await connect(primary, "google-one", "first@gmail.com", undefined, item.id),
    "saved",
  );

  const second = (await list(primary)).find((row) => row.gmail_email === "second@gmail.com");
  assert.equal(await mutation(second, "verify"), "reconnect_required");
  assert.equal(
    (await list(primary)).find((row) => row.id === second.id).status,
    "reconnect_required",
  );
  assert.equal(
    await connect(
      primary,
      "verified-legacy",
      "legacy@gmail.com",
      "uncertain-refresh-canary",
      legacyId,
    ),
    "saved",
  );
  assert.equal(await mutation({ id: legacyId }, "verify"), "uncertain");
  assert.equal(await mutation({ id: legacyId }, "verify"), "try_later");
  assert.equal(await mutation({ id: legacyId }, "disconnect"), "disconnected");
  assert.equal(await mutation(item, "disconnect"), "disconnected");
  assert.equal((await list(secondary))[0].status, "verification_pending");
  assert.equal(
    await connect(primary, "google-one", "first@gmail.com", "new-refresh-canary", item.id),
    "saved",
  );
  assert.equal((await list(primary))[0].id, item.id);
  assert.equal(
    await connect(primary, "google-rejected", "rejected@gmail.com", "rejected-refresh-canary"),
    "saved",
  );
  const rejected = (await list(primary)).find((row) => row.gmail_email === "rejected@gmail.com");
  assert.equal(await mutation(rejected, "verify"), "rejected");

  await idle;
  assert.equal(
    (await db.query("select gmail_connection_id from public.campaigns where id=$1", [campaign]))
      .rows[0].gmail_connection_id,
    legacyId,
  );
  assert.equal(
    (
      await db.query(
        "select count(*)::int as n from private.gmail_credentials where connection_id=$1",
        [legacyId],
      )
    ).rows[0].n,
    0,
  );
  const { rows } = await db.query(
    "select outcome, message_count, address_count from private.gmail_verification_attempts order by attempted_at",
  );
  assert.deepEqual(
    rows.map((row) => row.outcome),
    ["accepted", "rejected", "uncertain", "rejected"],
  );
  assert.ok(rows.every((row) => row.message_count === 1 && row.address_count === 1));
});
