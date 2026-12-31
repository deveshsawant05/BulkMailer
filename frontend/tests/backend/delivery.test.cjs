const assert = require("node:assert/strict");
const { readFileSync, readdirSync } = require("node:fs");
const { join } = require("node:path");
const { createServer, connect } = require("node:net");
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const { setTimeout: delay } = require("node:timers/promises");
const { test } = require("node:test");
const { Pool } = require("../../../backend/node_modules/pg");
const { PGlite } = require("@electric-sql/pglite");
const pino = require("../../../backend/node_modules/pino");
const { createApp } = require("../../../backend/dist/app.js");
const { openDelivery } = require("../../../backend/dist/modules/delivery/runtime.js");
const {
  deliveryConnection,
  deliveryQueue,
} = require("../../../backend/dist/modules/delivery/queue.js");
const { listen } = require("../../../backend/tests/fixtures/loopback.cjs");
const { seal } = require("../../../backend/dist/modules/gmail/secrets.js");
const { GMAIL_SCOPE } = require("../../../backend/dist/modules/gmail/google.js");
const {
  acceptanceSubject,
  acceptanceAttachments,
} = require("../../../backend/dist/modules/delivery/live-approval.js");
const { randomUUID } = require("node:crypto");

test("synthetic campaign launch, owner progress, and durable submission protection", async (t) => {
  const port = process.env.BULKMAILER_TEST_DELIVERY_POSTGRES_PORT;
  const sql = port
    ? new Pool({
        host: "127.0.0.1",
        port: Number(port),
        user: "postgres",
        password: "delivery-fixture",
        database: "bulkmailer_delivery_fixture",
      })
    : new PGlite();
  const execute = (statement) => (port ? sql.query(statement) : sql.exec(statement));
  const logger = pino({ enabled: process.env.BULKMAILER_TEST_DIAGNOSTICS === "1" });
  const [owner, other, mailbox, sender, otherSender, campaign, otherCampaign] = Array.from(
    { length: 7 },
    randomUUID,
  );
  const secret = randomUUID().replaceAll("-", "") + randomUUID().replaceAll("-", "");
  const files = join(__dirname, "../../../supabase/migrations");
  await execute(`
    create role anon; create role authenticated; create role service_role;
    create schema auth;
    create table auth.users (id uuid primary key, raw_user_meta_data jsonb, email text, email_confirmed_at timestamptz);
    create function auth.uid() returns uuid language sql stable as $$
      select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
    $$;
  `);
  for (const name of readdirSync(files)
    .filter((file) => file.endsWith(".sql"))
    .sort())
    await execute(readFileSync(join(files, name), "utf8"));
  await sql.query(
    "insert into auth.users(id, email, email_confirmed_at) values ($1,'verified@example.test',now()),($2,'other-owner@example.test',now())",
    [owner, other],
  );
  await sql.query(
    "insert into private.gmail_mailboxes(id,issuer,subject) values ($1,'https://accounts.google.com','shared')",
    [mailbox],
  );
  await sql.query(
    `insert into public.gmail_connections
      (id,user_id,gmail_email,mailbox_id,authorization_status)
      values ($1,$2,'sender@example.test',$3,'connected'),($4,$5,'sender@example.test',$3,'connected')`,
    [sender, owner, mailbox, otherSender, other],
  );
  await sql.query(
    `insert into public.campaigns
      (id,user_id,gmail_connection_id,name,subject_template,body_template)
      values ($1,$2,$3,'Synthetic','Subject {{email}}','<p>Body</p>'),
        ($4,$5,$6,'Other','Subject','<p>Body</p>')`,
    [campaign, owner, sender, otherCampaign, other, otherSender],
  );
  await sql.query(
    `insert into public.campaign_recipients
      (campaign_id,row_index,recipient_email,cc) values
      ($1,0,'recipient@example.test',array['copy@example.test']),
      ($1,1,'blocked@example.test','{}'),($1,2,'uncertain@example.test','{}'),
      ($2,0,'other@example.test','{}')`,
    [campaign, otherCampaign],
  );

  const live = {
    approvalId: randomUUID(),
    campaignId: randomUUID(),
    senderId: sender,
    from: "sender@example.test",
    to: "controlled@example.test",
    cc: [],
    bcc: ["blind@example.test"],
    config: { clientId: "fixture-client", key: Buffer.alloc(32, 7) },
    google: {
      async refresh(token) {
        assert.equal(token, "fixture-refresh");
        return { status: "authorized", accessToken: "fixture-access" };
      },
    },
  };
  await sql.query(
    `insert into private.gmail_credentials
    (connection_id, encrypted_refresh_token, scope, oauth_client_id) values ($1,$2,$3,$4)`,
    [
      sender,
      seal("fixture-refresh", live.config.key, "refresh:" + owner + ":" + live.config.clientId),
      GMAIL_SCOPE,
      live.config.clientId,
    ],
  );
  await sql.query(
    `insert into public.campaigns (id,user_id,gmail_connection_id,name,subject_template,body_template)
    values ($1,$2,$3,'Controlled acceptance fixture',$4,$5)`,
    [
      live.campaignId,
      owner,
      sender,
      acceptanceSubject,
      "<p>Hello {{first_name}},</p><p>BulkMailer Phase 10 synthetic acceptance message.</p>",
    ],
  );
  const recipient = randomUUID();
  await sql.query(
    `insert into public.campaign_recipients (campaign_id,row_index,recipient_email,bcc,id,variables)
    values ($1,0,$2,$3,$4,'{"first_name":"Sample Recipient"}')`,
    [live.campaignId, live.to, live.bcc, recipient],
  );
  const objects = new Map();
  for (const { filename, common, content } of acceptanceAttachments) {
    const id = randomUUID();
    const path = "attachments/" + id;
    const bytes = Buffer.from(content);
    objects.set(path, bytes);
    await sql.query(
      `insert into public.campaign_attachments
        (id,campaign_id,filename,storage_path,mime_type,file_size_bytes,is_common,state)
        values ($1,$2,$3,$4,'text/plain',$5,$6,'ready')`,
      [id, live.campaignId, filename, path, bytes.length, common],
    );
    if (!common)
      await sql.query("insert into public.campaign_recipient_attachments values ($1,$2,$3)", [
        live.campaignId,
        recipient,
        id,
      ]);
  }
  const fetchOriginal = globalThis.fetch;
  let providerRequests = 0;
  t.mock.method(globalThis, "fetch", async (url, init) => {
    if (!String(url).startsWith("https://gmail.googleapis.com/")) return fetchOriginal(url, init);
    providerRequests++;
    assert.equal(init.headers.Authorization, "Bearer fixture-access");
    assert.equal(init.redirect, "error");
    assert.match(init.body.toString("ascii"), /To: controlled@example.test/);
    assert.match(init.body.toString("ascii"), /Bcc: blind@example.test/);
    assert.match(init.body.toString("ascii"), /Hello Sample Recipient/);
    for (const { filename, content } of acceptanceAttachments) {
      assert.ok(init.body.includes(filename));
      assert.ok(init.body.includes(Buffer.from(content).toString("base64")));
    }
    return Response.json({ id: "synthetic-live-acceptance" });
  });
  let next = Promise.resolve();
  function connection(role) {
    return {
      async connect() {
        if (port) {
          const client = await sql.connect();
          await client.query("set role " + role);
          return { query: client.query.bind(client), release: () => client.release(true) };
        }
        const turn = next;
        let unlock;
        next = new Promise((resolve) => {
          unlock = resolve;
        });
        await turn;
        await sql.exec("set role " + role);
        return {
          query: sql.query.bind(sql),
          release() {
            sql.exec("reset role").finally(unlock);
          },
        };
      },
    };
  }
  const writer = connection("bulkmailer_gmail_writer");
  const app = createApp({
    database: connection("bulkmailer_app"),
    gmailWriter: writer,
    deliverySecret: secret,
    deliveryLive: live,
    attachmentStorage: { get: async (path) => objects.get(path) },
    logger,
    verifyUser: async (token) => {
      const userId = token.split(".")[1];
      return [owner, other].includes(userId)
        ? { status: "verified", userId }
        : { status: "invalid" };
    },
  });
  const origin = await listen(t, app);
  let publisher;
  let worker;
  let queue;
  let workerExit;
  let proxy;
  const redisSockets = new Set();
  t.after(async () => {
    let shutdown;
    try {
      if (worker?.connected) worker.send("shutdown");
      if (workerExit) {
        const timeout = setTimeout(() => worker.kill(), 5000);
        try {
          shutdown = await workerExit;
        } finally {
          clearTimeout(timeout);
        }
      }
    } finally {
      for (const socket of redisSockets) socket.destroy();
      proxy?.close();
      try {
        await publisher?.close();
        if (queue) {
          try {
            await queue.obliterate({ force: true });
          } finally {
            await queue.close();
          }
        }
      } finally {
        await next;
        await (port ? sql.end() : sql.close());
      }
    }
    if (workerExit) assert.deepEqual(shutdown, [0, null]);
  });
  async function request(path, userId, body) {
    return fetch(origin + "/api/v1/" + path, {
      method: body ? "POST" : "GET",
      headers: {
        authorization: "Bearer fixture." + userId + ".signature",
        "content-type": "application/json",
      },
      body: body ? JSON.stringify(body) : undefined,
    });
  }
  async function confirmation(id, userId, senderId) {
    const result = await request("campaigns/" + id + "/validation", userId);
    assert.equal(result.status, 200);
    const { data } = await result.json();
    assert.equal(data.errorCount, 0, JSON.stringify(data.issues));
    return {
      evidence: data.evidence,
      sender: senderId,
      messages: data.counts.messages,
      addresses: data.counts.envelope,
      acknowledged: true,
      mode: "synthetic",
    };
  }
  const livePath = "campaigns/" + live.campaignId;
  const liveInput = await confirmation(live.campaignId, owner, sender);
  assert.equal((await request(livePath + "/launch", owner, liveInput)).status, 409);
  assert.equal(
    (await request(livePath + "/launch", owner, { ...liveInput, mode: "controlled" })).status,
    200,
  );
  await next;
  const {
    rows: [liveMessage],
  } = await sql.query(
    `select m.id from private.delivery_messages m
    join private.delivery_executions x on x.id=m.execution_id where x.campaign_id=$1`,
    [live.campaignId],
  );
  for (let duplicate = 0; duplicate < 2; duplicate++) {
    const response = await fetch(origin + "/api/v1/internal/delivery/" + liveMessage.id, {
      method: "POST",
      headers: { authorization: "Bearer " + secret, "x-delivery-environment": "development" },
    });
    assert.equal(response.status, 204);
  }
  assert.equal(providerRequests, 1);
  const { data: liveProgress } = await (await request(livePath + "/delivery", owner)).json();
  assert.equal(liveProgress.mode, "controlled");
  assert.equal(liveProgress.counts.accepted, 1);
  await next;
  assert.equal(
    Number(
      (
        await sql.query(
          "select count(*) from private.delivery_attempts where live_approval_id=$1",
          [live.approvalId],
        )
      ).rows[0].count,
    ),
    1,
  );
  await sql.query("select private.delivery_publication_batch()");
  const path = "campaigns/" + campaign;
  const {
    rows: [sample],
  } = await sql.query(
    "select id from public.campaign_recipients where campaign_id=$1 order by row_index",
    [campaign],
  );
  const { data: testPreview } = await (
    await request(path + "/test-delivery?recipient=" + sample.id, owner)
  ).json();
  assert.equal(testPreview.destination, "verified@example.test");
  const testInput = {
    recipient: sample.id,
    evidence: testPreview.evidence,
    destination: testPreview.destination,
    attachments: false,
    confirmed: true,
  };
  assert.equal(
    (
      await request(path + "/test-delivery", owner, {
        ...testInput,
        destination: "tampered@example.test",
      })
    ).status,
    409,
  );
  const queuedTest = await request(path + "/test-delivery", owner, testInput);
  assert.equal(queuedTest.status, 200);
  const { data: queued } = await queuedTest.json();
  await next;
  const {
    rows: [testMessage],
  } = await sql.query(
    `
    select m.id, e.address, e.kind from private.delivery_messages m
    join private.delivery_envelopes e on e.message_id=m.id where m.execution_id=$1`,
    [queued.id],
  );
  assert.equal(testMessage.address, "verified@example.test");
  assert.equal(testMessage.kind, "to");
  const testCompleted = await fetch(origin + "/api/v1/internal/delivery/" + testMessage.id, {
    method: "POST",
    headers: { authorization: "Bearer " + secret, "x-delivery-environment": "development" },
  });
  assert.equal(testCompleted.status, 204);
  assert.equal((await request(path + "/delivery", owner)).status, 404);
  await next;
  await sql.query("select private.delivery_publication_batch()");
  const input = await confirmation(campaign, owner, sender);
  assert.equal((await request(path + "/launch", owner, { ...input, addresses: 2 })).status, 409);
  assert.equal((await request(path + "/launch", owner, input)).status, 200);
  assert.equal((await request(path + "/launch", owner, input)).status, 409);
  const otherInput = await confirmation(otherCampaign, other, otherSender);
  assert.equal(
    (await request("campaigns/" + otherCampaign + "/launch", other, otherInput)).status,
    409,
  );
  assert.equal((await request(path + "/delivery", other)).status, 404);

  await next;
  await assert.rejects(
    sql.query("update public.campaigns set name='Changed' where id=$1", [campaign]),
    { code: "55000" },
  );
  await assert.rejects(
    sql.query("update public.campaign_recipients set cc='{}' where campaign_id=$1", [campaign]),
    { code: "55000" },
  );
  const {
    rows: [accepted, blocked, uncertain],
  } = await sql.query(
    `
    select m.id from private.delivery_messages m join public.campaign_recipients r on r.id=m.recipient_id
    join private.delivery_executions x on x.id=m.execution_id
    where r.campaign_id=$1 and x.purpose='campaign' order by r.row_index`,
    [campaign],
  );
  const internal = (id, token, environment = "development") =>
    fetch(origin + "/api/v1/internal/delivery/" + id, {
      method: "POST",
      headers: { authorization: "Bearer " + token, "x-delivery-environment": environment },
    });
  assert.equal((await internal(accepted.id, "invalid")).status, 401);
  assert.equal((await internal(accepted.id, secret, "production")).status, 403);
  assert.equal((await internal("invalid", secret)).status, 400);
  await t.test(
    "shared mailbox keeps a whole envelope pending until quota can be rechecked",
    async () => {
      await sql.query(
        `insert into private.gmail_mailbox_quota_policies
        values ($1, 500, 4, 4, 'disposable fixture policy')`,
        [mailbox],
      );
      const { rows } = await sql.query("select * from private.delivery_claim($1)", [accepted.id]);
      assert.equal(rows[0].owner_id, owner);
      const authorization = await sql.query("select private.delivery_authorize($1,$2) as ok", [
        accepted.id,
        rows[0].claim,
      ]);
      // The controlled submission used To and BCC. The test used one To.
      // This campaign needs To and CC together, so it cannot reserve either.
      assert.equal(authorization.rows[0].ok, false);
      const waiting = await sql.query(
        `select m.state, x.quota_wait_until > clock_timestamp() as waiting,
        exists(select 1 from private.delivery_attempts a where a.message_id = m.id) as attempted
      from private.delivery_messages m join private.delivery_executions x on x.id = m.execution_id
      where m.id = $1`,
        [accepted.id],
      );
      assert.deepEqual(waiting.rows[0], { state: "pending", waiting: true, attempted: false });
      assert.equal(
        (await sql.query("select * from private.delivery_claim($1)", [accepted.id])).rows.length,
        0,
      );
      await sql.query(
        `update private.delivery_attempts set finished_at = clock_timestamp() - interval '24 hours'
        where message_id = $1`,
        [liveMessage.id],
      );
      const capacity = await sql.query(
        "select private.gmail_quota_wait($1, array['recipient@example.test','copy@example.test'], true) as next_check",
        [mailbox],
      );
      assert.equal(capacity.rows[0].next_check, null);
      await sql.query(
        "update private.delivery_executions set quota_wait_until = clock_timestamp() where campaign_id = $1",
        [campaign],
      );
      await sql.query("delete from private.gmail_mailbox_quota_policies where mailbox_id = $1", [
        mailbox,
      ]);
    },
  );
  await sql.query(
    "insert into public.recipient_suppressions(user_id,email,reason) values ($1,'blocked@example.test','manual')",
    [owner],
  );

  // An expired pre-submission claim may be re-published. The other message must stay uncertain.
  await sql.query("select * from private.delivery_claim($1)", [accepted.id]);
  await sql.query(
    "update private.delivery_messages set deadline=now()-interval '1 second' where id=$1",
    [accepted.id],
  );

  // Simulate a lost database outcome after durable authorization.
  const claims = await Promise.all(
    Array.from({ length: 2 }, () =>
      sql.query("select * from private.delivery_claim($1)", [uncertain.id]),
    ),
  );
  const reservations = claims.flatMap(({ rows }) => rows);
  assert.equal(reservations.length, 1);
  const [claim] = reservations;
  const authorizations = await Promise.all(
    Array.from({ length: 2 }, () =>
      sql.query("select private.delivery_authorize($1,$2) as ok", [uncertain.id, claim.claim]),
    ),
  );
  assert.deepEqual(authorizations.map(({ rows }) => rows[0].ok).sort(), [false, true]);
  await sql.query(
    "update private.delivery_messages set deadline=now()-interval '1 second' where id=$1",
    [uncertain.id],
  );
  if (process.env.BULKMAILER_TEST_EC2_REDIS === "1") {
    const env = {
      ...process.env,
      BULKMAILER_DELIVERY_MODE: "synthetic",
      BULKMAILER_DELIVERY_INTERNAL_SECRET: secret,
      BULKMAILER_DELIVERY_NAMESPACE: "bulkmailer-dev-test-" + randomUUID().slice(0, 8),
    };
    // Occupy an isolated loopback port with a listener that refuses Redis traffic.
    const refused = createServer((socket) => socket.destroy());
    await new Promise((resolve) => refused.listen(0, "127.0.0.1", resolve));
    const unavailable = openDelivery(
      { ...env, BULKMAILER_REDIS_TUNNEL_PORT: refused.address().port },
      writer,
      logger,
    );
    try {
      await delay(2600);
      const { data } = await (await request(path + "/delivery", owner)).json();
      assert.equal(data.counts.pending, 2);
      assert.equal(data.counts.uncertain, 1);
    } finally {
      await unavailable.close();
      refused.close();
    }
    await next;
    await sql.query(
      "update private.delivery_messages set publication_due=now() where state='pending'",
    );
    const settings = deliveryConnection(env);
    queue = deliveryQueue(settings);
    queue.on("error", () => {});
    await queue.pause();
    publisher = openDelivery(env, writer, logger);
    let lost;
    for (let attempt = 0; attempt < 15 && !lost; attempt++) {
      await delay(500);
      lost = await queue.getJob(accepted.id);
    }
    assert.ok(lost);
    await lost.remove();
    await publisher.close();
    publisher = undefined;
    // Bring the publisher deadline forward to exercise the same recovery scan without sleeping 30 seconds.
    await next;
    await sql.query("update private.delivery_messages set publication_due=now() where id=$1", [
      accepted.id,
    ]);
    // Drop only the fixture worker's Redis sockets and keep the shared SSM tunnel open.
    let interrupted = false;
    proxy = createServer((socket) => {
      if (interrupted) {
        socket.destroy();
        return;
      }
      const upstream = connect(settings.connection.port, "127.0.0.1");
      redisSockets.add(socket);
      socket.on("close", () => {
        redisSockets.delete(socket);
        upstream.destroy();
      });
      socket.on("error", () => socket.destroy());
      upstream.on("close", () => socket.destroy());
      upstream.on("error", () => upstream.destroy());
      socket.pipe(upstream).pipe(socket);
    });
    await new Promise((resolve) => proxy.listen(0, "127.0.0.1", resolve));
    worker = spawn(
      process.execPath,
      ["--require", join(__dirname, "delivery-worker-signal.cjs"), "dist/delivery-worker.js"],
      {
        cwd: join(__dirname, "../../../worker"),
        env: {
          BULKMAILER_DELIVERY_ENVIRONMENT: "development",
          BULKMAILER_DELIVERY_NAMESPACE: settings.prefix,
          BULKMAILER_DELIVERY_BACKEND_ORIGIN: origin,
          BULKMAILER_DELIVERY_INTERNAL_SECRET: secret,
          BULKMAILER_REDIS_PASSWORD: settings.connection.password,
          BULKMAILER_REDIS_TUNNEL_PORT: String(proxy.address().port),
        },
        stdio: ["ignore", "ignore", "ignore", "ipc"],
      },
    );
    workerExit = once(worker, "exit");
    for (let attempt = 0; attempt < 120 && redisSockets.size < 2; attempt++) await delay(100);
    assert.ok(redisSockets.size >= 2, "worker establishes both Redis connections");
    interrupted = true;
    for (const socket of redisSockets) socket.destroy();
    await delay(1250);
    interrupted = false;
    await queue.resume();
    publisher = openDelivery(env, writer, logger);
    for (let attempt = 0; attempt < 30; attempt++) {
      const { data } = await (await request(path + "/delivery", owner)).json();
      if (data?.counts.accepted === 1 && data.counts.blocked === 1) break;
      await delay(500);
    }
    // Re-enqueue a completed message to test idempotency through the independent worker.
    await publisher.close();
    publisher = undefined;
    for (let attempt = 0; attempt < 30 && (await queue.getJob(accepted.id)); attempt++)
      await delay(250);
    assert.equal(await queue.getJob(accepted.id), undefined);
    await queue.pause();
    await queue.add("process", { id: accepted.id }, { jobId: accepted.id, removeOnFail: false });
    await queue.resume();
    for (let attempt = 0; attempt < 30 && (await queue.getJob(accepted.id)); attempt++)
      await delay(250);
    assert.equal(await queue.getJob(accepted.id), undefined);
  } else {
    assert.deepEqual(
      (await sql.query("select * from private.delivery_publication_batch()")).rows
        .map((row) => row.message_id)
        .sort(),
      [accepted.id, blocked.id].sort(),
    );
    assert.equal((await internal(blocked.id, secret)).status, 204);
    const duplicates = await Promise.all([
      internal(accepted.id, secret),
      internal(accepted.id, secret),
    ]);
    assert.deepEqual(
      duplicates.map((response) => response.status),
      [204, 204],
    );
  }
  assert.equal((await internal(uncertain.id, secret)).status, 204);
  const { data } = await (await request(path + "/delivery", owner)).json();
  assert.deepEqual(data.counts, { accepted: 1, uncertain: 1, blocked: 1 });
  await next;
  assert.equal(
    Number(
      (
        await sql.query(
          "select count(*) from private.delivery_attempts where live_approval_id is null and message_id <> (select id from private.delivery_messages where execution_id=$1)",
          [queued.id],
        )
      ).rows[0].count,
    ),
    2,
  );
  assert.deepEqual(
    (
      await sql.query(
        "select outcome from private.delivery_attempts where live_approval_id is null and message_id<>$1 order by outcome",
        [testMessage.id],
      )
    ).rows,
    [{ outcome: "accepted" }, { outcome: "uncertain" }],
  );
  await t.test(
    "operator reconciliation records evidence and cannot reissue a message",
    async () => {
      const statement = "select private.reconcile_delivery($1,'failed',null,$2) as reconciled";
      const input = [uncertain.id, "fixture-provider-case-23"];
      assert.equal(
        (
          await sql.query(
            "select has_function_privilege('bulkmailer_gmail_writer','private.reconcile_delivery(uuid,text,text,text)','execute') as allowed",
          )
        ).rows[0].allowed,
        false,
      );
      await assert.rejects(sql.query(statement, [uncertain.id, ""]), { code: "22023" });
      assert.equal((await sql.query(statement, input)).rows[0].reconciled, true);
      assert.equal((await sql.query(statement, input)).rows[0].reconciled, false);
      assert.deepEqual(
        (
          await sql.query(
            "select outcome, evidence_reference from private.delivery_reconciliation_audit where message_id = $1",
            [uncertain.id],
          )
        ).rows,
        [{ outcome: "failed", evidence_reference: input[1] }],
      );
      await sql.query("select private.delivery_publication_batch()");
      assert.equal(
        (await sql.query("select * from private.delivery_claim($1)", [uncertain.id])).rows.length,
        0,
      );
    },
  );
});
