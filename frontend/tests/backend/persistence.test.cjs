const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { readFileSync, readdirSync } = require("node:fs");
const { test } = require("node:test");
const { PGlite } = require("@electric-sql/pglite");
const { listen } = require("../../../backend/tests/fixtures/loopback.cjs");
const { createApp } = require("../../../backend/dist/app.js");
const { restrictedDatabase } = require("../../../backend/dist/modules/data/pools.js");
const { load } = require("../fixtures/source-module.cjs");
const sharp = require("../../../backend/node_modules/sharp");
const { openImageStorage } = require("../../../backend/dist/modules/data/image-storage.js");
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
  const storage = new Map();
  const liveStorage =
    process.env.BULKMAILER_TEST_LIVE_IMAGES === "1" ? openImageStorage(process.env) : undefined;
  const assetOrigin = liveStorage?.origin ?? "https://example-fixture.cloudfront.net";
  const imageStorage = {
    origin: assetOrigin,
    async put(key, bytes, mime) {
      storage.set(key, { size: bytes.length, mime });
      await liveStorage?.put(key, bytes, mime);
    },
    async remove() {
      throw new Error("Fixture cleanup is explicit");
    },
  };
  const app = createApp({
    imageStorage,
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

  const draftInput = {
    ...input,
    template_id: template.id,
    gmail_connection_id: sender.id,
    recipients: ["first@example.test"],
    draft_request_id: randomUUID(),
  };
  const draft = await call("campaign", "campaigns", "POST", draftInput);
  const retried = await call("campaign", "campaigns", "POST", {
    ...draftInput,
    draft_request_id: draftInput.draft_request_id.toUpperCase(),
    name: "Do not overwrite the draft",
    recipients: ["changed@example.test"],
  });
  assert.equal(retried.id, draft.id);
  assert.equal(retried.name, draft.name);
  assert.equal(retried.recipient_count, 1);
  assert.equal((await call("campaigns", "campaigns")).length, 1);
  const otherDraft = await secondary.businessRequest(
    secondary.persistenceResult.campaign,
    "campaigns",
    "POST",
    {
      name: "Second owner's draft",
      draft_request_id: draftInput.draft_request_id,
    },
  );
  assert.notEqual(otherDraft.id, draft.id);
  await secondary.businessRequest(
    secondary.persistenceResult.empty,
    `campaigns/${otherDraft.id}`,
    "DELETE",
  );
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
  const failedCreate = {
    name: "Retry after rollback",
    recipients: ["reject@example.test"],
    draft_request_id: randomUUID(),
  };
  await assert.rejects(
    call("campaign", "campaigns", "POST", failedCreate),
    /temporarily unavailable/i,
  );
  const recovered = await call("campaign", "campaigns", "POST", {
    ...failedCreate,
    recipients: ["allowed@example.test"],
  });
  await call("empty", `campaigns/${recovered.id}`, "DELETE");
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

  const api = async (path, method = "GET", body, bearer = access) => {
    const response = await fetch(origin + "/api/v1/" + path, {
      method,
      headers: {
        Authorization: "Bearer " + bearer,
        ...(body
          ? {
              "Content-Type": Buffer.isBuffer(body)
                ? "application/octet-stream"
                : "application/json",
            }
          : {}),
      },
      body: Buffer.isBuffer(body) ? body : body ? JSON.stringify(body) : undefined,
    });
    const result = await response.json();
    await reset;
    return { status: response.status, data: result.data };
  };
  const library = await api("template-library");
  assert.equal(library.data.length, 6);
  assert.equal(new Set(library.data.map((template) => template.category_slug)).size, 6);
  const visual = library.data.find((template) => template.editor_kind === "visual");
  assert.equal((await api("templates/" + visual.id, "DELETE")).status, 404);
  const copy = (await api("templates/" + visual.id + "/copy", "POST")).data;
  assert.equal(copy.editor_kind, "visual");
  assert.equal((await api("templates/" + copy.id, "GET", undefined, otherAccess)).status, 404);
  const visualProbe = await api("templates/" + copy.id, "PUT", {
    name: "Visual fixture export",
    subject_template: "Fixture subject",
    editor_kind: "visual",
    editor_content: {
      body: {
        rows: [
          {
            columns: [
              {
                contents: [
                  {
                    type: "text",
                    values: {
                      text: "<strong>Design fixture</strong><script>fixture</script>",
                    },
                  },
                ],
              },
            ],
          },
        ],
      },
    },
    body_template: "<strong>Export fixture</strong><script>fixture</script><svg></svg>",
    revision: copy.revision,
  });
  assert.equal(visualProbe.status, 200);
  const reopenedVisual = await api("templates/" + copy.id);
  assert.equal(reopenedVisual.data.body_template, "<strong>Export fixture</strong>");
  assert.equal(
    reopenedVisual.data.editor_content.body.rows[0].columns[0].contents[0].values.text,
    "<strong>Design fixture</strong>",
  );
  const legacyId = randomUUID();
  await db.query(
    `insert into public.templates (id,user_id,name,subject_template,body_template)
     values ($1,$2,'Stored fixture','Subject',$3)`,
    [
      legacyId,
      owner,
      '<strong>Legacy fixture</strong><script>fixture</script><iframe src="https://example.invalid"></iframe>',
    ],
  );
  assert.equal(
    (await api("templates/" + legacyId)).data.body_template,
    "<strong>Legacy fixture</strong>",
  );

  const png = await sharp({ create: { width: 24, height: 24, channels: 3, background: "blue" } })
    .png()
    .toBuffer();
  assert.equal((await api("template-images", "POST", Buffer.from("<svg/>"))).status, 400);
  const upload = await api("template-images", "POST", png);
  assert.equal(upload.status, 200);
  const assetId = new URL(upload.data.url).pathname.split("/").at(-1).split(".")[0];
  const sharedFixtureId = randomUUID();
  await db.query(
    `insert into public.templates (id, name, subject_template, body_template, published_at)
     values ($1, 'Shared image fixture', 'Subject', $2, now())`,
    [sharedFixtureId, '<img src="' + upload.data.url + '" alt="Shared image">'],
  );
  await db.query("insert into public.image_references (image_id, template_id) values ($1,$2)", [
    assetId,
    sharedFixtureId,
  ]);
  const sharedImageCopy = await api(
    "templates/" + sharedFixtureId + "/copy",
    "POST",
    undefined,
    otherAccess,
  );
  assert.equal(sharedImageCopy.status, 200);
  await db.query("delete from public.templates where id=$1", [sharedFixtureId]);
  assert.match(
    (await api("templates/" + sharedImageCopy.data.id, "GET", undefined, otherAccess)).data
      .body_template,
    /Shared image/,
  );
  assert.equal(
    (await db.query("select unreferenced_at from public.image_assets where id=$1", [assetId]))
      .rows[0].unreferenced_at,
    null,
  );
  assert.equal(
    (await api("templates/" + sharedImageCopy.data.id, "DELETE", undefined, otherAccess)).status,
    200,
  );
  if (liveStorage) {
    const response = await fetch(upload.data.url);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("content-type"), "image/png");
    await response.body.cancel();
    console.log("Live Express image fixture key", new URL(upload.data.url).pathname.slice(1));
  }
  assert.notEqual(storage.size, 0);
  const tagged = {
    name: "Structured fixture",
    subject_template: "Hello {{first_name}}",
    editor_kind: "standard",
    category_slug: "newsletters",
    variables: [{ key: "first_name", fallback: "Friend" }],
    editor_content: {
      type: "doc",
      content: [
        { type: "paragraph", content: [{ type: "text", text: "Welcome {{first_name}}" }] },
        { type: "image", attrs: { src: upload.data.url, alt: "Fixture image" } },
      ],
    },
  };
  const created = await api("templates", "POST", tagged);
  assert.equal(created.status, 200);
  assert.match(created.data.body_template, /Fixture image/);
  assert.equal((await api("templates", "POST", tagged, otherAccess)).status, 400);
  assert.equal(
    (await api("templates/" + created.data.id + "/favourite", "PUT", { favourite: true })).status,
    200,
  );
  assert.equal((await api("templates/" + created.data.id, "GET")).data.favourite, true);
  const signature = await api("signatures", "POST", {
    name: "Fixture sign-off",
    body_html:
      '<p>Regards</p><img src="' + upload.data.url + '" alt="Fixture"><script>fixture</script>',
  });
  assert.equal(signature.status, 200);
  const savedSignature = (await api("signatures")).data.find(
    (item) => item.id === signature.data.id,
  );
  assert.match(savedSignature.body_html, /Regards/);
  assert.doesNotMatch(savedSignature.body_html, /<script/);
  assert.equal((await api("signatures", "GET", undefined, otherAccess)).data.length, 0);
  assert.equal((await api("signatures/" + signature.data.id, "DELETE")).status, 200);
  assert.equal(
    (await db.query("select unreferenced_at from public.image_assets where id=$1", [assetId]))
      .rows[0].unreferenced_at,
    null,
  );
  const updatedTemplate = await api("templates/" + created.data.id, "PUT", {
    ...tagged,
    name: "Latest",
    revision: 0,
  });
  assert.equal(updatedTemplate.status, 200);
  assert.equal(
    (await api("templates/" + created.data.id, "PUT", { ...tagged, name: "Stale", revision: 0 }))
      .status,
    409,
  );
  const examples = await api("templates/" + created.data.id + "/examples", "POST", {
    first_name: "<Fixture>",
  });
  assert.match(examples.data.html, /&lt;Fixture&gt;/);
  const snapshot = await api("campaigns", "POST", {
    name: "Independent",
    template_id: created.data.id,
    subject_template: "Forged subject",
    body_template: "Forged HTML",
    recipients: ["fixture@example.test"],
  });
  assert.equal(snapshot.status, 200);
  assert.equal(snapshot.data.subject_template, tagged.subject_template);
  assert.deepEqual(snapshot.data.variable_definitions, [
    { key: "first_name", fallback: "Friend", required: true },
  ]);
  assert.equal(snapshot.data.gmail_connection_id, null);
  const replacement = randomUUID();
  await db.query(
    "insert into public.image_assets (id,user_id,extension,size_bytes,state) values ($1,$2,'png',100,'ready')",
    [replacement, owner],
  );
  const replacementTemplate = {
    ...tagged,
    editor_content: {
      type: "doc",
      content: [
        {
          type: "image",
          attrs: {
            src: assetOrigin + "/images/" + replacement + ".png",
            alt: "Replacement fixture",
          },
        },
      ],
    },
  };
  assert.equal(
    (await api("templates/" + created.data.id, "PUT", { ...replacementTemplate, revision: 1 }))
      .status,
    200,
  );
  assert.match(
    (await api("templates/" + created.data.id)).data.body_template,
    /Replacement fixture/,
  );
  assert.match((await api("campaigns/" + snapshot.data.id)).data.body_template, /Fixture image/);
  assert.equal(
    (
      await api("templates/" + created.data.id, "PUT", {
        ...tagged,
        subject_template: "Revised",
        revision: 2,
      })
    ).status,
    200,
  );
  assert.equal(
    (await api("campaigns/" + snapshot.data.id, "GET")).data.subject_template,
    tagged.subject_template,
  );
  assert.equal(
    (
      await api("campaigns/" + snapshot.data.id + "/template", "PUT", {
        template_id: created.data.id,
      })
    ).data.subject_template,
    "Revised",
  );
  assert.equal((await api("templates/" + created.data.id, "DELETE")).status, 200);
  const historical = await api("campaigns/" + snapshot.data.id);
  assert.match(historical.data.body_template, /Fixture image/);
  assert.equal(historical.data.template_id, null);
  assert.equal(
    (await db.query("select unreferenced_at from public.image_assets where id=$1", [assetId]))
      .rows[0].unreferenced_at,
    null,
  );
  assert.equal((await db.query("select * from public.claim_expired_image()")).rows.length, 0);
  assert.equal((await api("campaigns/" + snapshot.data.id, "DELETE")).status, 200);
  assert.ok(
    (await db.query("select unreferenced_at from public.image_assets where id=$1", [assetId]))
      .rows[0].unreferenced_at,
  );
  assert.equal((await db.query("select * from public.claim_expired_image()")).rows.length, 0);
  await db.query(
    "update public.image_assets set unreferenced_at=now()-interval '8 days' where id=$1",
    [assetId],
  );
  assert.equal((await db.query("select * from public.claim_expired_image()")).rows[0].id, assetId);
  assert.equal((await db.query("select * from public.claim_expired_image()")).rows[0].id, assetId);
  if (liveStorage) {
    const { execFileSync } = require("node:child_process");
    execFileSync(
      "aws",
      [
        "s3api",
        "delete-object",
        "--bucket",
        process.env.BULKMAILER_IMAGE_BUCKET,
        "--key",
        "images/" + assetId + ".png",
        "--profile",
        "bulkmailer-dev-image-cleanup",
        "--no-cli-pager",
      ],
      { stdio: "ignore" },
    );
  }
  await db.query("select public.finish_expired_image($1)", [assetId]);
  assert.equal(
    (await db.query("select * from public.image_assets where id=$1", [assetId])).rows.length,
    0,
  );
  await db.exec("set role anon");
  await assert.rejects(db.query("select * from public.image_assets"), { code: "42501" });
  await db.exec("reset role; set role authenticated");
  await assert.rejects(db.query("select * from public.image_references"), { code: "42501" });
  await db.exec("reset role");
});
