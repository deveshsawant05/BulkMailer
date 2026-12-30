const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const {
  availablePort,
  finished,
  marker,
  sandbox,
  waitFor,
  walk,
} = require("../fixtures/next-sandbox.cjs");

const secretShaped = () => "sb_secret_" + "synthetic_" + marker();
const hits = (files, value) => files.some((file) => fs.readFileSync(file).includes(value));
const staticFiles = (app, dev = false) =>
  walk(path.join(app.cwd, dev ? ".next/dev/static" : ".next/static"));
const fixtureRoute = "/auth/config-probe";

function fixture(app, files) {
  const dir = path.join(app.cwd, "src/app", fixtureRoute);
  fs.mkdirSync(dir, { recursive: true });
  for (const [name, code] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), code);
}

function useWebpackDiagnostics(app, engine) {
  if (engine !== "webpack") return;
  // Keep Webpack's module diagnostics in the build process rather than passing them
  // through Next's build-worker serialization.
  const config = path.join(app.cwd, "next.config.mjs");
  const source = fs.readFileSync(config, "utf8");
  fs.writeFileSync(
    config,
    source.replace("export default function nextConfig", "function nextConfig") +
      "\nexport default (phase) => { const config = nextConfig(phase); return { ...config, experimental: { ...config.experimental, webpackBuildWorker: false } }; };\n",
  );
}

for (const engine of ["turbopack", "webpack", "npm"]) {
  for (const mode of ["build", "dev"]) {
    test(`${engine} ${mode} rejects a privileged public key before compilation`, async (t) => {
      const app = await sandbox();
      t.after(() => app.close());
      const rejected = secretShaped();
      app.dotenv(".env.local", {
        ...app.publicConfig,
        NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: rejected,
      });
      const devFlags = mode === "dev" ? ["--hostname", "127.0.0.1", "--port", "0"] : [];
      const args =
        engine === "npm" ? ["run", mode, "--", ...devFlags] : [mode, `--${engine}`, ...devFlags];
      const process = app.launch(
        args,
        {},
        engine === "npm" ? global.process.env.npm_execpath : undefined,
      );
      assert.equal(await finished(process, 30000), 1);
      assert.match(process.log(), /NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY/);
      assert.ok(!process.log().includes(rejected), "diagnostic disclosed the rejected value");
      assert.equal(staticFiles(app, mode === "dev").length, 0);
    });
  }
}

for (const engine of ["turbopack", "webpack"]) {
  test(`${engine} pins validated browser and server configuration across dotenv reloads`, async (t) => {
    const app = await sandbox();
    t.after(() => app.close());
    const key = app.publicConfig.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
    const url = app.publicConfig.NEXT_PUBLIC_SUPABASE_URL;
    const rejected = secretShaped();
    const unsafeUrl = "http://unsafe-reload.invalid";
    app.dotenv(".env.local", { ...app.publicConfig, CONFIG_RELOAD_PROBE: "before" });
    fixture(app, {
      "page.jsx": `import Browser from './browser'; import {getPublicSupabaseConfig} from '@/lib/config/public';
        export const dynamic = 'force-dynamic';
        export default function Probe(){return <><span id="status">{process.env.CONFIG_RELOAD_PROBE}</span><span id="server">{getPublicSupabaseConfig().url + getPublicSupabaseConfig().key}</span><Browser /></>;}`,
      "browser.jsx": `'use client'; export default function Browser(){return <span id="browser">{process.env.NEXT_PUBLIC_SUPABASE_URL + process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY}</span>;}`,
    });
    const port = await availablePort();
    const server = app.launch([
      "dev",
      `--${engine}`,
      "--hostname",
      "127.0.0.1",
      "--port",
      String(port),
    ]);
    await waitFor(() => server.log().includes("Ready"), "Development server did not start");
    const base = `http://127.0.0.1:${port}`;
    const get = async (route) => {
      const res = await fetch(base + route, { signal: AbortSignal.timeout(45000) });
      assert.equal(res.status, 200, route);
      return res.text();
    };
    assert.ok((await get(fixtureRoute)).includes('id="status">before</span>'));
    // Wait for the development watcher to observe the edit via a server-only sentinel.
    app.dotenv(".env.local", {
      NEXT_PUBLIC_SUPABASE_URL: unsafeUrl,
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: rejected,
      CONFIG_RELOAD_PROBE: "after",
    });
    const html = await waitFor(async () => {
      const body = await get(fixtureRoute);
      assert.ok(
        !body.includes(rejected) && !body.includes(unsafeUrl),
        "unsafe reload appeared in HTML",
      );
      return body.includes('id="status">after</span>') && body;
    }, "The dotenv watcher did not reload the server sentinel");
    for (const layer of ["server", "browser"])
      assert.ok(html.includes(`id="${layer}">${url}${key}</span>`));
    const assets = staticFiles(app, true);
    assert.ok(hits(assets, key));
    assert.ok(!hits(assets, rejected) && !hits(assets, unsafeUrl));
  });

  test(`${engine} rejects a Client Component importing the Gmail BFF`, async (t) => {
    const app = await sandbox();
    t.after(() => app.close());
    useWebpackDiagnostics(app, engine);
    fixture(app, {
      "page.jsx": `'use client'; import {senderOperation} from '@/lib/gmail/sender-bff';
      export default function Probe(){return <button onClick={() => senderOperation("oauth/start", {})}>Probe</button>;}`,
    });
    const build = app.launch(["build", `--${engine}`], app.publicConfig);
    assert.equal(await finished(build), 1);
    assert.match(build.log(), /server-only/);
    assert.match(build.log(), /Client Component|client component|client-only/i);
  });

  test(`${engine} rejects a Client Component importing the backend API client`, async (t) => {
    const app = await sandbox();
    t.after(() => app.close());
    useWebpackDiagnostics(app, engine);
    fixture(app, {
      "page.jsx": `'use client'; import {getBackendIdentity} from '@/lib/backend/client';
        export default function Probe(){return <button onClick={() => getBackendIdentity()}>Probe</button>;}`,
    });
    const build = app.launch(["build", `--${engine}`], app.publicConfig);
    assert.equal(await finished(build), 1);
    assert.match(build.log(), /server-only/);
    assert.match(build.log(), /Client Component|client component|client-only/i);
  });

  test(`${engine} includes public config and excludes private build and response canaries`, async (t) => {
    const app = await sandbox();
    t.after(() => app.close());
    const rejected = secretShaped();
    const confidential = {
      GOOGLE_CLIENT_SECRET: marker(),
      ENCRYPTION_KEY: marker(),
      AUTH_RECOVERY_SIGNING_KEY: marker() + marker().slice(0, 11),
      BACKEND_BASE_URL: `https://${marker()}.invalid`,
    };
    app.dotenv(".env", { ...app.publicConfig, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: rejected });
    app.dotenv(".env.production.local", app.publicConfig);
    const build = app.launch(["build", `--${engine}`], confidential);
    assert.equal(
      await finished(build),
      0,
      "the production build failed with synthetic configuration",
    );
    assert.ok(!build.log().includes(rejected));
    const assets = staticFiles(app);
    assert.ok(hits(assets, app.publicConfig.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY));
    const renders = walk(path.join(app.cwd, ".next/server/app")).filter((file) =>
      /\.(html|rsc|body|meta)$/.test(file),
    );
    assert.ok(renders.length);
    const tokens = [rejected, ...Object.values(confidential)];
    for (const token of tokens)
      assert.ok(!hits([...assets, ...renders], token), "private canary in output");
    const port = await availablePort();
    const server = app.launch(["start", "--hostname", "127.0.0.1", "--port", String(port)], {
      ...confidential,
      AUTH_APP_ORIGIN: `https://127.0.0.1:${port}`,
    });
    await waitFor(() => server.log().includes("Ready"), "Production server did not start");
    for (const [route, expected] of [
      ["/", 200],
      ["/auth/login", 200],
      ["/auth/signup", 200],
      ["/settings", 307],
      ["/api/auth/gmail/callback", 307],
    ]) {
      const res = await fetch(`http://127.0.0.1:${port}${route}`, {
        redirect: "manual",
        signal: AbortSignal.timeout(5000),
      });
      assert.equal(res.status, expected, route);
      const visible = (await res.text()) + [...res.headers.values()].join("\n");
      for (const token of tokens) assert.ok(!visible.includes(token), `private canary in ${route}`);
    }
  });
}
