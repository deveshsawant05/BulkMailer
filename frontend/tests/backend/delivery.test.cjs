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
  let retryFixtureRequests = 0;
  const app = createApp({
    database: connection("bulkmailer_app"),
    gmailWriter: writer,
    deliverySecret: secret,
    deliveryLive: live,
    deliverySyntheticRequest: async (_url, init) => {
      if (init.body.toString("ascii").includes("To: restart-retry@example.test")) {
        retryFixtureRequests++;
        if (retryFixtureRequests === 1) {
          return Response.json(
            {
              error: { code: 403, errors: [{ reason: "rateLimitExceeded" }] },
            },
            { status: 403, headers: { "Retry-After": "600" } },
          );
        }
      }
      return Response.json({ id: "synthetic-acceptance" });
    },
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
  let startWorker;
  let workerEnv;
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
  const otherPath = "campaigns/" + otherCampaign;
  const scheduled = {
    ...otherInput,
    schedule: {
      localTime: new Date(Date.now() + 7_200_000).toISOString().slice(0, 16),
      timeZone: "UTC",
    },
  };
  assert.equal((await request(otherPath + "/launch", other, scheduled)).status, 200);
  const {
    rows: [scheduledMessage],
  } = await sql.query(
    "select m.id from private.delivery_messages m join private.delivery_executions x on x.id=m.execution_id where x.campaign_id=$1",
    [otherCampaign],
  );
  assert.equal(
    (await sql.query("select * from private.delivery_claim($1)", [scheduledMessage.id])).rows
      .length,
    0,
  );
  assert.equal(
    (await request(otherPath + "/delivery-lifecycle", owner, { action: "draft" })).status,
    404,
  );
  assert.equal(
    (await request(otherPath + "/delivery-lifecycle", other, { action: "draft" })).status,
    200,
  );
  assert.equal(
    (await sql.query("select * from private.delivery_claim($1)", [scheduledMessage.id])).rows
      .length,
    0,
  );
  await sql.query("select private.delivery_publication_batch()");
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
    const env = (workerEnv = {
      ...process.env,
      BULKMAILER_DELIVERY_MODE: "synthetic",
      BULKMAILER_DELIVERY_INTERNAL_SECRET: secret,
      BULKMAILER_DELIVERY_NAMESPACE: "bulkmailer-dev-test-" + randomUUID().slice(0, 8),
    });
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
    await queue.waitUntilReady();
    t.diagnostic("fixture queue connected");
    await queue.pause();
    t.diagnostic("fixture queue paused");
    publisher = openDelivery(env, writer, logger);
    let lost;
    for (let attempt = 0; attempt < 15 && !lost; attempt++) {
      await delay(500);
      lost = await queue.getJob(accepted.id);
    }
    assert.ok(lost);
    t.diagnostic("first publication available");
    await lost.remove();
    t.diagnostic("fixture job removed");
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
    startWorker = () => {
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
    };
    startWorker();
    for (let attempt = 0; attempt < 120 && redisSockets.size < 2; attempt++) await delay(100);
    assert.ok(redisSockets.size >= 2, "worker establishes both Redis connections");
    t.diagnostic("worker Redis channels connected");
    interrupted = true;
    for (const socket of redisSockets) socket.destroy();
    await delay(1250);
    interrupted = false;
    await queue.resume();
    t.diagnostic("fixture queue resumed");
    publisher = openDelivery(env, writer, logger);
    for (let attempt = 0; attempt < 30; attempt++) {
      const { data } = await (await request(path + "/delivery", owner)).json();
      if (data?.counts.accepted === 1 && data.counts.blocked === 1) break;
      await delay(500);
    }
    t.diagnostic("worker progress poll finished");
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
    await sql.query(
      "update private.delivery_messages set publication_due=now() where id in ($1,$2)",
      [accepted.id, blocked.id],
    );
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

  await t.test(
    "due and missed schedules, lifecycle races, safe retry, recovery and notifications",
    async () => {
      await next;
      await sql.query("delete from private.gmail_mailbox_quota_policies where mailbox_id=$1", [
        mailbox,
      ]);
      const launchOther = async () => {
        const input = await confirmation(otherCampaign, other, otherSender);
        assert.equal(
          (await request(otherPath + "/launch", other, { ...scheduled, ...input })).status,
          200,
        );
        const {
          rows: [job],
        } = await sql.query(
          `select x.id as execution, m.id from private.delivery_executions x
         join private.delivery_messages m on m.execution_id=x.id
         where x.campaign_id=$1 and x.disposition='ready' order by m.id limit 1`,
          [otherCampaign],
        );
        return job;
      };
      const missed = await launchOther();
      await sql.query(
        "update private.delivery_executions set eligible_at=now()-interval '16 minutes',initial_deadline=now()-interval '1 minute' where id=$1",
        [missed.execution],
      );
      await sql.query("select private.delivery_publication_batch()");
      const missedProgress = await (await request(otherPath + "/delivery", other)).json();
      assert.equal(missedProgress.data.lifecycle.state, "missed");
      const notices = await (await request("delivery-notifications", other)).json();
      assert.deepEqual(
        notices.data.items.map((item) => item.category),
        ["missed_start"],
      );
      assert.equal(notices.data.items[0].emailIntent, "pending_infrastructure");
      assert.equal(
        (
          await request("delivery-notifications", owner, {
            action: "read",
            id: notices.data.items[0].id,
          })
        ).status,
        200,
      );
      const unchanged = await (await request("delivery-notifications", other)).json();
      assert.equal(unchanged.data.unread, 1);
      assert.equal(
        (await request("delivery-notifications", other, { action: "readAll" })).status,
        200,
      );
      assert.equal(
        (
          await request("delivery-notifications", other, {
            action: "email",
            category: "campaign_finished",
            enabled: true,
          })
        ).status,
        200,
      );
      assert.equal(
        (await request(otherPath + "/delivery-lifecycle", other, { action: "draft" })).status,
        200,
      );
      await next;
      await sql.query(
        "insert into public.campaign_recipients(campaign_id,row_index,recipient_email) values ($1,1,'recovery@example.test')",
        [otherCampaign],
      );
      const due = await launchOther();
      await sql.query(
        "update private.delivery_executions set eligible_at=now()-interval '1 minute',initial_deadline=now()+interval '14 minutes' where id=$1",
        [due.execution],
      );
      await sql.query("select private.delivery_publication_batch()");
      const claimJob = async () =>
        (await sql.query("select * from private.delivery_claim($1)", [due.id])).rows[0];
      const authorize = async (job) =>
        (await sql.query("select private.delivery_authorize($1,$2) as ok", [due.id, job.claim]))
          .rows[0].ok;
      let job = await claimJob();
      assert.ok(job);
      assert.equal(
        (await request(otherPath + "/delivery-lifecycle", other, { action: "pause" })).status,
        200,
      );
      await next;
      assert.equal(await authorize(job), false);
      assert.equal(await claimJob(), undefined);
      assert.equal(
        (await request(otherPath + "/delivery-lifecycle", other, { action: "resume" })).status,
        200,
      );
      await next;
      await sql.query("select private.delivery_publication_batch()");
      job = await claimJob();
      assert.equal(await authorize(job), true);

      const pauseAttempt = () =>
        request(otherPath + "/delivery-lifecycle", other, { action: "pause" });
      const defer = () =>
        sql.query(
          "select private.defer_delivery_retry($1,$2,3,60,300,now()+interval '10 minutes') as ok",
          [due.id, job.claim],
        );
      const [paused, deferred] = port
        ? await Promise.all([pauseAttempt(), defer()])
        : await (async () => {
            const paused = await pauseAttempt();
            await next;
            return [paused, await defer()];
          })();
      assert.equal(paused.status, 200);
      assert.equal(deferred.rows[0].ok, true);
      await next;
      assert.equal(await claimJob(), undefined);
      assert.equal(
        (
          await sql.query(
            "select retry_at > now()+interval '9 minutes' as honored from private.delivery_retry_history where message_id=$1",
            [due.id],
          )
        ).rows[0].honored,
        true,
      );
      assert.equal(
        (await request(otherPath + "/delivery-lifecycle", other, { action: "resume" })).status,
        200,
      );
      await next;
      // Advance the stored eligibility clocks without changing real time.
      await sql.query(
        "update private.gmail_mailboxes set provider_wait_until=now()-interval '1 second' where id=$1",
        [mailbox],
      );
      await sql.query(
        "update private.delivery_messages set retry_at=now()-interval '1 second',publication_due=now() where id=$1",
        [due.id],
      );
      await sql.query(
        "update private.delivery_executions set initial_deadline=now()-interval '1 minute' where id=$1",
        [due.execution],
      );
      await sql.query("select private.delivery_publication_batch()");
      job = await claimJob();
      assert.equal(await authorize(job), true);
      assert.equal(
        (
          await sql.query("select private.defer_delivery_retry($1,$2,3,60,300,null) as ok", [
            due.id,
            job.claim,
          ])
        ).rows[0].ok,
        true,
      );
      assert.equal(
        (
          await sql.query(
            "select retry_at > now()+interval '4 minutes' as delayed from private.delivery_retry_history where message_id=$1 and attempt_number=2",
            [due.id],
          )
        ).rows[0].delayed,
        true,
      );
      await sql.query(
        "update private.delivery_messages set retry_at=now(),publication_due=now() where id=$1",
        [due.id],
      );
      job = await claimJob();
      assert.equal(await authorize(job), true);
      assert.equal(
        (
          await sql.query("select private.defer_delivery_retry($1,$2,3,60,300,null) as ok", [
            due.id,
            job.claim,
          ])
        ).rows[0].ok,
        false,
      );
      assert.equal(
        (await request(otherPath + "/delivery-lifecycle", other, { action: "cancel" })).status,
        200,
      );
      const stopping = await (await request(otherPath + "/delivery", other)).json();
      assert.equal(stopping.data.lifecycle.stopping, true);
      await next;
      assert.equal(
        (
          await sql.query(
            "select private.delivery_finish($1,$2,'accepted','fixture-accepted') as ok",
            [due.id, job.claim],
          )
        ).rows[0].ok,
        true,
      );
      await sql.query("select private.delivery_publication_batch()");
      assert.equal(
        (await request(otherPath + "/delivery-lifecycle", other, { action: "archive" })).status,
        200,
      );
      const recovery = await (await request(otherPath + "/recovery-draft", other, {})).json();
      assert.ok(recovery.data.id);
      await next;
      assert.deepEqual(
        (
          await sql.query(
            "select recipient_email from public.campaign_recipients where campaign_id=$1",
            [recovery.data.id],
          )
        ).rows.length,
        1,
      );
      const final = await (await request(otherPath + "/delivery", other)).json();
      assert.deepEqual(final.data.counts, { accepted: 1, cancelled: 1 });
      assert.ok(final.data.lifecycle.archivedAt);
      assert.equal((await request(otherPath + "/duplicate", other, {})).status, 409);
      const permissions = await sql.query(`select
      has_function_privilege('authenticated','private.list_delivery_notifications()','execute') as notifications,
      has_table_privilege('anon','private.delivery_retry_history','select') as retry,
      has_table_privilege('bulkmailer_app','private.gmail_credentials','select') as credentials`);
      assert.deepEqual(permissions.rows[0], {
        notifications: false,
        retry: false,
        credentials: false,
      });
    },
  );

  await t.test("terminal attachment maintenance preserves historical metadata", async () => {
    await next;
    await sql.query("update public.campaigns set finished_at=now()-interval '8 days' where id=$1", [
      live.campaignId,
    ]);
    const {
      rows: [file],
    } = await sql.query("select * from public.claim_expired_attachment()");
    assert.ok(file.id);
    await sql.query("select public.finish_expired_attachment($1)", [file.id]);
    const {
      rows: [metadata],
    } = await sql.query(
      "select filename, state, expired_at from public.campaign_attachments where id=$1",
      [file.id],
    );
    assert.ok(metadata.filename);
    assert.equal(metadata.state, "expired");
    assert.ok(metadata.expired_at);
  });

  await t.test(
    "durable execution environment rejects crossed publication, claims and authorization",
    async () => {
      await next;
      const fixtures = [];
      for (const environment of ["development", "deployed"]) {
        const id = randomUUID();
        const message = randomUUID();
        const execution = randomUUID();
        await sql.query(
          `insert into private.delivery_executions
        (id,campaign_id,user_id,connection_id,mailbox_id,execution_environment,holds_mailbox)
        values ($1,$2,$3,$4,$5,$6,false)`,
          [execution, id, owner, sender, mailbox, environment],
        );
        await sql.query(
          "insert into private.delivery_messages (id,execution_id,recipient_id) values ($1,$2,$3)",
          [message, execution, randomUUID()],
        );
        fixtures.push({ execution, message, environment });
      }
      const [development, deployed] = fixtures;
      await assert.rejects(
        sql.query(
          "update private.delivery_executions set execution_environment='deployed' where id=$1",
          [development.execution],
        ),
        /immutable/,
      );
      await assert.rejects(
        sql.query("update private.delivery_executions set live_approval_id=$2 where id=$1", [
          development.execution,
          randomUUID(),
        ]),
        /immutable/,
      );
      await assert.rejects(
        sql.query(
          `insert into private.delivery_executions
      (campaign_id,user_id,connection_id,mailbox_id,execution_environment,live_approval_id)
      values ($1,$2,$3,$4,'deployed',$5)`,
          [randomUUID(), owner, sender, mailbox, randomUUID()],
        ),
        { code: "23514" },
      );
      for (const [own, foreign] of [
        [development, deployed],
        [deployed, development],
      ]) {
        const tx = port ? await sql.connect() : sql;
        try {
          await tx.query("begin");
          await tx.query("select set_config('bulkmailer.delivery_environment',$1,true)", [
            own.environment,
          ]);
          // Retain the shared-mailbox serialization constraint while making one fixture eligible.
          await tx.query(
            "update private.delivery_executions set holds_mailbox=false where mailbox_id=$1",
            [mailbox],
          );
          await tx.query("update private.delivery_executions set holds_mailbox=true where id=$1", [
            foreign.execution,
          ]);
          assert.equal(
            (await tx.query("select * from private.delivery_claim($1)", [foreign.message])).rows
              .length,
            0,
          );
          const claim = randomUUID();
          await tx.query(
            "update private.delivery_messages set state='processing',claim_id=$2,deadline=now()+interval '2 minutes' where id=$1",
            [foreign.message, claim],
          );
          assert.equal(
            (
              await tx.query("select private.delivery_authorize($1,$2) as allowed", [
                foreign.message,
                claim,
              ])
            ).rows[0].allowed,
            false,
          );
          await tx.query("update private.delivery_executions set holds_mailbox=false where id=$1", [
            foreign.execution,
          ]);
          await tx.query("update private.delivery_executions set holds_mailbox=true where id=$1", [
            own.execution,
          ]);
          const published = (await tx.query("select * from private.delivery_publication_batch()"))
            .rows;
          assert.ok(published.some(({ message_id }) => message_id === own.message));
          assert.ok(!published.some(({ message_id }) => message_id === foreign.message));
          assert.equal(
            (await tx.query("select * from private.delivery_claim($1)", [own.message])).rows.length,
            1,
          );
        } finally {
          await tx.query("rollback");
          if (port) tx.release();
        }
      }
      const deployedId = randomUUID();
      const deployedSecret = randomUUID().replaceAll("-", "") + randomUUID().replaceAll("-", "");
      let syntheticRequests = 0;
      const deployedBackend = createApp({
        database: connection("bulkmailer_app"),
        gmailWriter: writer,
        logger,
        verifyUser: async () => ({ status: "verified", userId: owner }),
        deliveryEnvironment: "deployed",
        deliverySecret: deployedSecret,
        deliveryLive: { ...live, campaignId: deployedId },
        deliverySyntheticRequest: async () => {
          syntheticRequests++;
          return Response.json({ id: "deployed-synthetic" });
        },
      });
      const deployedOrigin = await listen(t, deployedBackend);
      const processDeployed = (id, environment = "deployed", serviceSecret = deployedSecret) =>
        fetch(deployedOrigin + "/api/v1/internal/delivery/" + id, {
          method: "POST",
          headers: {
            authorization: "Bearer " + serviceSecret,
            "X-Delivery-Environment": environment,
          },
        });
      assert.equal((await processDeployed(deployed.message, "development")).status, 403);
      assert.equal((await processDeployed(development.message, "deployed", secret)).status, 401);
      assert.equal((await processDeployed(development.message)).status, 204);
      assert.equal(syntheticRequests, 0);
      const crossed = await fetch(origin + "/api/v1/internal/delivery/" + deployed.message, {
        method: "POST",
        headers: { authorization: "Bearer " + secret, "X-Delivery-Environment": "deployed" },
      });
      assert.equal(crossed.status, 403);
      await sql.query(
        `insert into public.campaigns
      (id,user_id,gmail_connection_id,name,subject_template,body_template)
      values ($1,$2,$3,'Deployed fixture','Synthetic','<p>Deployed fixture</p>')`,
        [deployedId, owner, sender],
      );
      await sql.query(
        "insert into public.campaign_recipients (campaign_id,row_index,recipient_email) values ($1,0,'deployed@example.test')",
        [deployedId],
      );
      const validation = await confirmation(deployedId, owner, sender);
      const launch = (mode) =>
        fetch(deployedOrigin + "/api/v1/campaigns/" + deployedId + "/launch", {
          method: "POST",
          headers: {
            authorization: "Bearer fixture." + owner + ".signature",
            "content-type": "application/json",
          },
          body: JSON.stringify({ ...validation, mode }),
        });
      assert.equal((await launch("controlled")).status, 409);
      assert.equal((await launch("synthetic")).status, 200);
      await next;
      const row = (
        await sql.query(
          `select m.id,x.execution_environment,x.live_approval_id from private.delivery_messages m
      join private.delivery_executions x on x.id=m.execution_id where x.campaign_id=$1`,
          [deployedId],
        )
      ).rows[0];
      assert.equal(row.execution_environment, "deployed");
      assert.equal(row.live_approval_id, null);
      await sql.query(
        "update private.delivery_executions set holds_mailbox=false where mailbox_id=$1",
        [mailbox],
      );
      await sql.query(
        "update private.delivery_executions set holds_mailbox=true where campaign_id=$1",
        [deployedId],
      );
      assert.equal((await processDeployed(row.id)).status, 204);
      assert.equal((await processDeployed(row.id)).status, 204);
      assert.equal(syntheticRequests, 1);
      assert.equal(providerRequests, 1);
      await next;
      await sql.query(
        "update private.delivery_executions set holds_mailbox=false where campaign_id=$1",
        [deployedId],
      );
      await sql.query("delete from private.delivery_messages where id=any($1::uuid[])", [
        fixtures.map(({ message }) => message),
      ]);
      await sql.query("delete from private.delivery_executions where id=any($1::uuid[])", [
        fixtures.map(({ execution }) => execution),
      ]);
    },
  );

  if (workerEnv) {
    await t.test(
      "EC2 worker runs a due schedule and retries safely after a worker restart",
      async () => {
        await next;
        const id = randomUUID();
        const jobPath = "campaigns/" + id;
        await sql.query(
          `insert into public.campaigns
        (id,user_id,gmail_connection_id,name,subject_template,body_template)
        values ($1,$2,$3,'Worker retry fixture','Fixture subject','<p>Fixture body</p>')`,
          [id, owner, sender],
        );
        await sql.query(
          "insert into public.campaign_recipients(campaign_id,row_index,recipient_email) values ($1,0,'restart-retry@example.test')",
          [id],
        );
        const input = await confirmation(id, owner, sender);
        assert.equal(
          (await request(jobPath + "/launch", owner, { ...input, schedule: scheduled.schedule }))
            .status,
          200,
        );
        await next;
        const {
          rows: [job],
        } = await sql.query(
          `select x.id execution, m.id from private.delivery_executions x
        join private.delivery_messages m on m.execution_id=x.id where x.campaign_id=$1`,
          [id],
        );
        publisher = openDelivery(workerEnv, writer, logger);
        await delay(3000);
        assert.equal(await queue.getJob(job.id), undefined);
        assert.equal(retryFixtureRequests, 0);
        await sql.query(
          "update private.delivery_executions set eligible_at=now(),initial_deadline=now()+interval '15 minutes' where id=$1",
          [job.execution],
        );
        const progress = async (state) => {
          for (let attempt = 0; attempt < 40; attempt++) {
            const { data } = await (await request(jobPath + "/delivery", owner)).json();
            if (data?.counts[state] === 1) return data;
            await delay(500);
          }
          assert.fail("Worker did not produce expected " + state + " state");
        };
        await progress("retry_wait");
        assert.equal(retryFixtureRequests, 1);
        assert.equal(
          (await request(jobPath + "/delivery-lifecycle", owner, { action: "pause" })).status,
          200,
        );
        await publisher.close();
        publisher = undefined;
        worker.send("shutdown");
        assert.deepEqual(await workerExit, [0, null]);
        startWorker();
        await next;
        await sql.query(
          "update private.delivery_messages set retry_at=now(),publication_due=now() where id=$1",
          [job.id],
        );
        await sql.query(
          "update private.gmail_mailboxes set provider_wait_until=now() where id=$1",
          [mailbox],
        );
        await queue.add("process", { id: job.id }, { jobId: job.id });
        for (let attempt = 0; attempt < 40 && (await queue.getJob(job.id)); attempt++)
          await delay(250);
        assert.equal(await queue.getJob(job.id), undefined);
        assert.equal(retryFixtureRequests, 1);
        assert.equal(
          (await request(jobPath + "/delivery-lifecycle", owner, { action: "resume" })).status,
          200,
        );
        publisher = openDelivery(workerEnv, writer, logger);
        await progress("accepted");
        assert.equal(retryFixtureRequests, 2);
        await publisher.close();
        publisher = undefined;
      },
    );
  }
});
