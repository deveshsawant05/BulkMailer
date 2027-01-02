const assert = require("node:assert/strict");
const { readFileSync, readdirSync } = require("node:fs");
const { test } = require("node:test");
const { Pool } = require("../../../backend/node_modules/pg");
const sharp = require("../../../backend/node_modules/sharp");
const {
  normalizeImage,
  uploadImage,
} = require("../../../backend/dist/modules/data/image-storage.js");

const port = process.env.BULKMAILER_TEST_IMAGE_POSTGRES_PORT;
const owner = "10000000-0000-4000-8000-000000000001";
const other = "10000000-0000-4000-8000-000000000002";
const quota = 50 * 1024 * 1024;

test(
  "parallel image reservations and interrupted uploads remain quota-accounted",
  {
    skip: !port && "Requires a fresh disposable loopback PostgreSQL instance",
  },
  async (t) => {
    const pool = new Pool({
      host: "127.0.0.1",
      port: Number(port),
      user: "postgres",
      password: "fixture-only",
      database: "bulkmailer_image_fixture",
    });
    t.after(() => pool.end());
    await pool.query(`
    create schema auth;
    create table auth.users (id uuid primary key, raw_user_meta_data jsonb);
    create function auth.uid() returns uuid language sql stable as $$
      select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
    $$;
  `);
    for (const file of readdirSync("../supabase/migrations")
      .filter((file) => file.endsWith(".sql"))
      .sort()) {
      await pool.query(readFileSync("../supabase/migrations/" + file, "utf8"));
    }
    await pool.query("insert into auth.users (id) values ($1), ($2)", [owner, other]);
    await pool.query("grant bulkmailer_app to postgres");
    const maintenanceQuery = async (sql, values) => {
      const client = await pool.connect();
      try {
        await client.query("set role bulkmailer_image_maintenance");
        return await client.query(sql, values);
      } finally {
        client.release(true);
      }
    };
    await assert.rejects(maintenanceQuery("select id from public.image_assets"), { code: "42501" });
    await assert.rejects(maintenanceQuery("select * from public.claim_expired_attachment()"), {
      code: "42501",
    });

    let failReady = false;
    const database = {
      async connect() {
        const client = await pool.connect();
        try {
          await client.query("set role bulkmailer_app");
        } catch (error) {
          client.release(true);
          throw error;
        }
        return {
          async query(sql, values) {
            if (failReady && sql.includes("set state = 'ready'")) throw new Error("db fixture");
            return client.query(sql, values);
          },
          release() {
            client.release(true);
          },
        };
      },
    };
    const objects = new Set();
    let failPut = false;
    const storage = {
      origin: "https://fixture.cloudfront.net",
      async put(key) {
        // Model an ambiguous storage response after the object was accepted.
        objects.add(key);
        if (failPut) throw new Error("storage fixture");
      },
    };
    const png = await sharp({
      create: { width: 4, height: 4, channels: 3, background: "red" },
    })
      .png()
      .toBuffer();
    const size = (await normalizeImage(png)).bytes.length;
    const upload = (user = owner) => uploadImage(database, storage, user, png);
    const total = async (user = owner) =>
      Number(
        (
          await pool.query(
            "select coalesce(sum(size_bytes), 0) as bytes from public.image_assets where user_id=$1",
            [user],
          )
        ).rows[0].bytes,
      );
    const initial = await Promise.all([upload(), upload()]);
    assert.notEqual(initial[0].url, initial[1].url);
    assert.equal(await total(), 2 * size);
    const seed = quota - 3 * size;
    await pool.query(
      `
    insert into public.image_assets (id, user_id, extension, state, size_bytes)
    select gen_random_uuid(), $1, 'png', 'ready', least(5242880, $2 - offset_bytes)
    from generate_series(0, $2 - 1, 5242880) offset_bytes
  `,
      [owner, seed],
    );
    const results = await Promise.allSettled([upload(), upload(), upload(other)]);
    assert.equal(results[2].status, "fulfilled");
    assert.equal(results.slice(0, 2).filter((result) => result.status === "fulfilled").length, 1);
    assert.equal(results.find((result) => result.status === "rejected").reason.code, "IMAGE_QUOTA");
    assert.equal(await total(), quota);
    assert.equal(await total(other), size);
    await assert.rejects(upload(), { code: "IMAGE_QUOTA" });

    failPut = true;
    await assert.rejects(upload(other), { code: "DEPENDENCY_UNAVAILABLE" });
    failPut = false;
    failReady = true;
    await assert.rejects(upload(other), /db fixture/);
    failReady = false;
    assert.equal(await total(other), 3 * size);
    assert.equal(objects.size, 6);

    // Simulate an interruption between reservation commit and the first storage request.
    await pool.query(
      "insert into public.image_assets (id,user_id,extension,size_bytes) values (gen_random_uuid(),$1,'png',$2)",
      [other, size],
    );
    assert.equal(
      (await maintenanceQuery("select * from public.claim_expired_image()")).rowCount,
      0,
    );
    await pool.query(
      "update public.image_assets set unreferenced_at=now()-interval '8 days' where state='pending'",
    );
    const claim = async () =>
      (await maintenanceQuery("select * from public.claim_expired_image()")).rows[0];
    for (let index = 0; index < 3; index++) {
      const asset = await claim();
      assert.ok(asset);
      // No finish after a failed deletion. It must be possible to claim the same key again.
      assert.deepEqual(await claim(), asset);
      objects.delete(`images/${asset.id}.${asset.extension}`);
      await maintenanceQuery("select public.finish_expired_image($1)", [asset.id]);
      await maintenanceQuery("select public.finish_expired_image($1)", [asset.id]);
    }
    assert.equal(await claim(), undefined);
    assert.equal(objects.size, 4);
    assert.equal(await total(other), size);

    const ready = (
      await pool.query("select id from public.image_assets where user_id=$1 and state='ready'", [
        other,
      ])
    ).rows[0].id;
    const template = (
      await pool.query(
        "insert into public.templates (user_id,name,subject_template,body_template) values ($1,'Fixture','Subject','Body') returning id",
        [other],
      )
    ).rows[0].id;
    const ageImage = () =>
      pool.query(
        "update public.image_assets set unreferenced_at=now()-interval '8 days' where id=$1",
        [ready],
      );
    const reference = (connection) =>
      connection.query(
        "insert into public.image_references (image_id,template_id) values ($1,$2)",
        [ready, template],
      );
    await ageImage();
    const writer = await pool.connect();
    try {
      await writer.query("begin");
      await reference(writer);
      assert.equal(await claim(), undefined);
      await writer.query("commit");
      assert.equal(await claim(), undefined);
    } finally {
      writer.release(true);
    }
    await pool.query("delete from public.image_references where image_id=$1", [ready]);
    assert.equal(await claim(), undefined);
    await ageImage();
    const claimed = await claim();
    assert.equal(claimed.id, ready);
    await assert.rejects(reference(pool), /Image is unavailable/);
    await maintenanceQuery("select public.finish_expired_image($1)", [ready]);
  },
);
