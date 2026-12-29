const { execFile } = require("node:child_process");
const { randomBytes } = require("node:crypto");
const fs = require("node:fs/promises");
const { tmpdir } = require("node:os");
const path = require("node:path");
const { promisify } = require("node:util");
const { availablePort, sandbox, waitFor } = require("./next-sandbox.cjs");

const run = promisify(execFile);
const CLI = "supabase@3.8.0";
const EXCLUDE =
  "realtime,storage-api,imgproxy,postgres-meta,studio,edge-runtime,logflare,vector,supavisor";
const supabaseSource = path.resolve(__dirname, "../../../supabase");

function isolatedEnvironment() {
  return Object.fromEntries(
    Object.entries(process.env).filter(([key]) =>
      /^(PATH|SYSTEMROOT|SYSTEMDRIVE|TEMP|TMP|COMSPEC|USERPROFILE|HOME|APPDATA|LOCALAPPDATA|PATHEXT|WINDIR)$/i.test(
        key,
      ),
    ),
  );
}

async function localAuth(t) {
  const cwd = await fs.mkdtemp(path.join(tmpdir(), "bulkmailer-auth-"));
  const projectId = `bulkmailer-auth-fixture-${randomBytes(5).toString("hex")}`;
  const config = JSON.parse(await fs.readFile(path.join(supabaseSource, "config.jsonc"), "utf8"));
  const key = randomBytes(32).toString("base64url");
  const env = isolatedEnvironment();
  const [port, api, db, shadow, mail] = await Promise.all(Array.from({ length: 5 }, availablePort));
  if (new Set([port, api, db, shadow, mail]).size !== 5)
    throw new Error("Could not allocate distinct fixture ports");
  const origin = `http://127.0.0.1:${port}`;
  const url = `http://127.0.0.1:${api}`;
  const smtp = `http://127.0.0.1:${mail}`;
  config.project_id = projectId;
  config.api.port = api;
  config.db.port = db;
  config.db.shadow_port = shadow;
  config.local_smtp.port = mail;
  config.auth.site_url = origin;
  config.auth.additional_redirect_urls = [
    `${origin}/auth/callback`,
    `${origin}/auth/verify/link`,
    `${origin}/auth/recovery/link`,
  ];

  function cli(...args) {
    return run(
      process.execPath,
      [
        process.env.npm_execpath,
        "exec",
        "--yes",
        `--package=${CLI}`,
        "--",
        "supabase",
        ...args,
        "--workdir",
        cwd,
      ],
      {
        cwd,
        env,
        timeout: 280_000,
        maxBuffer: 8 * 1024 * 1024,
      },
    );
  }

  function sql(text) {
    const dbContainer = `supabase_db_${projectId}`;
    return run(
      "docker",
      [
        "exec",
        dbContainer,
        "psql",
        "-XqAt",
        "-U",
        "postgres",
        "-d",
        "postgres",
        "-v",
        "ON_ERROR_STOP=1",
        "-c",
        text,
      ],
      {
        cwd,
        env,
        timeout: 15_000,
      },
    ).catch(() => {
      throw new Error("Disposable Auth database fixture failed");
    });
  }

  let attempted = false;
  t.after(async () => {
    try {
      if (attempted) await cli("stop", "--no-backup");
    } catch {
      throw new Error(`Could not clean up disposable Supabase project ${projectId}`);
    } finally {
      await fs.rm(cwd, { recursive: true, force: true, maxRetries: 12, retryDelay: 250 });
    }
  });
  if (!process.env.npm_execpath)
    throw new Error("Run the isolated Auth suite with npm run test:auth");
  await fs.mkdir(path.join(cwd, "supabase"));
  await fs.cp(path.join(supabaseSource, "templates"), path.join(cwd, "supabase", "templates"), {
    recursive: true,
  });
  await fs.writeFile(path.join(cwd, "supabase", "config.jsonc"), JSON.stringify(config));
  attempted = true;
  let settings;
  try {
    await cli("start", "--exclude", EXCLUDE);
    settings = JSON.parse((await cli("status", "--output", "json")).stdout);
  } catch (error) {
    const diagnostic = String(error.stderr ?? "");
    const cliCode = diagnostic.match(/"code":"([A-Za-z][A-Za-z0-9_]+)"/)?.[1];
    const reason = error.killed ? "start timed out" : (cliCode ?? "startup command failed");
    throw new Error(
      `Could not start isolated Supabase CLI ${CLI} project ${projectId} (${reason})`,
    );
  }
  const publishableKey = settings.PUBLISHABLE_KEY || settings.ANON_KEY;
  if (!publishableKey)
    throw new Error("No publishable key was returned by the isolated Supabase stack");
  await sql(await fs.readFile(path.join(supabaseSource, "schema.sql"), "utf8"));

  async function startFrontend() {
    const app = await sandbox();
    t.after(() => app.close());
    const proc = app.launch(["dev", "--hostname", "127.0.0.1", "--port", String(port)], {
      NEXT_PUBLIC_SUPABASE_URL: url,
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: publishableKey,
      AUTH_APP_ORIGIN: origin,
      AUTH_RECOVERY_SIGNING_KEY: key,
    });
    await waitFor(() => proc.log().includes("Ready"), "The isolated Auth frontend did not start");
    return proc;
  }

  async function messages(email) {
    const response = await fetch(`${smtp}/api/v1/messages`, { signal: AbortSignal.timeout(4_000) });
    if (!response.ok) throw new Error("Could not list captured mail");
    return (await response.json()).messages.filter((item) =>
      item.To.some((to) => to.Address === email),
    );
  }

  async function mailFor(email, subject) {
    const item = await waitFor(
      async () => (await messages(email)).find((message) => message.Subject === subject),
      "Expected Auth email was not captured",
      15_000,
    );
    const response = await fetch(`${smtp}/api/v1/message/${encodeURIComponent(item.ID)}`, {
      signal: AbortSignal.timeout(4_000),
    });
    if (!response.ok) throw new Error("Could not read captured mail");
    return (await response.json()).HTML;
  }

  return { origin, url, publishableKey, sql, startFrontend, mailFor, messages };
}

module.exports = { localAuth };
