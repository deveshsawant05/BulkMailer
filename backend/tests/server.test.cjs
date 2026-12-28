const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const { mkdtempSync, rmSync, writeFileSync } = require("node:fs");
const { createServer } = require("node:net");
const { tmpdir } = require("node:os");
const { join, resolve } = require("node:path");
const { test } = require("node:test");

const entry = resolve(__dirname, "../dist/server.js");

function launch(t, env, { windowsSignalFixture = false, dotenv = "" } = {}) {
  const cwd = mkdtempSync(join(tmpdir(), "bulkmailer-backend-test-"));
  if (dotenv) writeFileSync(join(cwd, ".env"), dotenv);
  // Windows Node children cannot receive a graceful signal via child.kill().
  const options = windowsSignalFixture
    ? [
        "--import",
        "data:text/javascript,process.on('message', () => { process.disconnect(); process.emit('SIGINT'); });",
      ]
    : [];
  const child = spawn(process.execPath, [...options, entry], {
    cwd,
    env,
    stdio: ["ignore", "pipe", "pipe", ...(windowsSignalFixture ? ["ipc"] : [])],
    windowsHide: true,
  });
  const exited = once(child, "close");
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) child.kill();
    await exited;
    rmSync(cwd, { recursive: true });
  });
  let output = "";
  child.stdout.on("data", (chunk) => {
    output += chunk;
  });
  child.stderr.on("data", (chunk) => {
    output += chunk;
  });
  return { child, exited, output: () => output };
}

test("production entry point fails safely on invalid runtime configuration", async (t) => {
  const canary = "synthetic-private-configuration";
  const { exited, output } = launch(t, { SUPABASE_PUBLISHABLE_KEY: canary });
  assert.deepEqual(await exited, [1, null]);
  assert.match(output(), /startup_failed/);
  assert.match(output(), /SUPABASE_(URL|PUBLISHABLE_KEY)/);
  assert.ok(!output().includes(canary));
});

const windows = process.platform === "win32";
for (const signal of windows ? ["SIGINT"] : ["SIGINT", "SIGTERM"]) {
  const delivery = windows ? "signal handler fixture" : "OS signal";
  test(
    `compiled listener starts and drains on ${signal} (${delivery})`,
    { timeout: 10_000 },
    async (t) => {
      const reserved = createServer().listen(0, "127.0.0.1");
      await once(reserved, "listening");
      const { port } = reserved.address();
      await new Promise((resolve) => reserved.close(resolve));

      const { child, exited, output } = launch(
        t,
        {
          PORT: String(port),
          SUPABASE_PUBLISHABLE_KEY: "sb_publishable_synthetic_test_fixture",
        },
        {
          windowsSignalFixture: windows,
          dotenv: "SUPABASE_URL=http://127.0.0.1:1\nPORT=0\n",
        },
      );
      await Promise.race([
        new Promise((resolve) => {
          child.stdout.on("data", () => {
            if (output().includes("server_listening")) resolve();
          });
        }),
        exited.then(() => assert.fail("Compiled listener exited before starting")),
      ]);
      const response = await fetch(`http://127.0.0.1:${port}/health`);
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), { data: { status: "ok" } });
      if (windows) child.send("SIGINT");
      else child.kill(signal);
      assert.deepEqual(await exited, [0, null]);
      assert.match(output(), /server_stopped/);
    },
  );
}
